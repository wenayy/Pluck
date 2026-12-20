/*
 * Download manager for the background worker.
 *
 * Every file Pluck starts is tracked until Chrome reports how it ended:
 *   - "complete"     -> written to history, with the file name Chrome really used
 *                       (the user may rename it in a Save dialog)
 *   - "interrupted"  -> NOT written to history (cancelled Save dialog, network
 *                       error, file removed...), and the tab is told why
 * So the history only ever lists files that really exist on disk.
 *
 * Also:
 *   - the same file is never started twice while it is still downloading
 *     (a double click or a second press of the shortcut does nothing);
 *   - bulk jobs go through a small queue (3 at a time);
 *   - tracking state lives in chrome.storage.session, so it survives the
 *     service worker going to sleep in the middle of a download.
 */
(function (root) {
  'use strict';

  const U = root.Pluck.util;
  const HISTORY_KEY = 'history';
  const HISTORY_MAX = 500;
  const TRACK_KEY = 'tracked'; // session: downloadId -> { entry, tabId, jobId, url }
  const CONCURRENCY = 3;

  // ---------------------------------------------------------------- state ---
  let tracked = null; // loaded lazily from session storage
  const queue = []; // pending bulk tasks { jobId, post, item }
  const jobs = new Map(); // jobId -> { id, tabId, total, done, failed, cancelled }
  const starting = new Set();
  let loading;
  function loadTracked() {
    if (!loading) {
      loading = chrome.storage.session.get([TRACK_KEY, 'pendingBatch']).then(data => {
        const batch = data.pendingBatch || {};
        for (const task of batch.queue || []) queue.push(task);
        for (const job of batch.jobs || []) jobs.set(job.id, job);
        tracked = new Map(Object.entries(data[TRACK_KEY] || {}).map(([k, v]) => [Number(k), v]));
        return tracked;
      }).catch(err => { loading = null; throw err; });
    }
    return loading;
  }

  // Save the queue and its in-flight records together. Chrome can suspend
  // the worker between download events, even with files still transferring.
  let saveTimer = 0;
  function persistTracked() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      const files = Object.fromEntries(tracked);
      chrome.storage.session.set({
        [TRACK_KEY]: files,
        pendingBatch: { queue, jobs: [...jobs.values()] },
      }).catch(async err => {
        // Keep completion tracking working if a large batch exceeds quota.
        console.warn('Pluck could not checkpoint the batch', err.message);
        await chrome.storage.session.remove('pendingBatch');
        await chrome.storage.session.set({ [TRACK_KEY]: files });
      });
    }, 100);
  }

  // Serialise history writes so two finishing downloads never overwrite each other.
  let historyChain = Promise.resolve();
  function addHistory(entry) {
    historyChain = historyChain.catch(() => {}).then(async () => {
      const { [HISTORY_KEY]: list = [] } = await chrome.storage.local.get(HISTORY_KEY);
      await chrome.storage.local.set({ [HISTORY_KEY]: [entry, ...list].slice(0, HISTORY_MAX) });
    });
    return historyChain;
  }

  // -------------------------------------------------------------- helpers ---
  function isAllowedMediaUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:') return false;
      if (/^(i|preview|v)\.redd\.it$/.test(u.hostname)) {
        return u.hostname !== 'v.redd.it' || /\.mp4$/i.test(u.pathname);
      }
      return /(^|\.)(cdninstagram\.com|fbcdn\.net|twimg\.com|licdn\.com|threads\.(com|net)|instagram\.com)$/.test(u.hostname);
    } catch (_) {
      return false;
    }
  }

  function filenameFor(settings, post, it) {
    return U.buildFilename(settings.template, {
      site: post.site,
      author: post.author,
      id: post.id,
      index: it.index,
      total: post.total,
      type: it.type,
      takenAt: post.takenAt,
      caption: post.caption,
      ext: it.ext || U.extFromUrl(it.url, it.type),
    });
  }

  function makeEntry(post, it, filename) {
    return {
      site: post.site,
      author: post.author || '',
      id: post.id,
      type: it.type,
      filename,
      thumb: it.thumb || (it.type === 'image' ? it.url : ''),
      source: post.source || '',
    };
  }

  /** "/Users/me/Downloads/Pluck/x/a.jpg" -> "Pluck/x/a.jpg" (falls back to the base name). */
  function shortPath(full, wanted) {
    if (!full) return wanted;
    const norm = full.replace(/\\/g, '/');
    const top = (wanted || '').split('/')[0];
    const i = top ? norm.lastIndexOf(`/${top}/`) : -1;
    return i >= 0 ? norm.slice(i + 1) : norm.split('/').pop();
  }

  function notifyTab(tabId, msg) {
    if (tabId == null) return;
    chrome.tabs.sendMessage(tabId, msg).catch(() => {});
  }

  async function isInFlight(url) {
    const t = await loadTracked();
    if (starting.has(url)) return true;
    for (const v of t.values()) if (v.url === url) return true;
    return false;
  }

  // ---------------------------------------------------------------- start ---
  async function start({ url, filename, saveAs, entry, tabId, jobId, requestId }) {
    const t = await loadTracked();
    if (starting.has(url) || [...t.values()].some(rec => rec.url === url)) return null;
    starting.add(url);
    try {
      const id = await chrome.downloads.download({ url, filename, saveAs: !!saveAs, conflictAction: 'uniquify' });
      t.set(id, { url, entry, tabId, requestId, jobId: jobId || null, wanted: filename });
      persistTracked();
      return id;
    } finally {
      starting.delete(url);
    }
  }

  /**
   * One click / shortcut / popup. Returns { started, skipped }.
   * Files already downloading are skipped, not started a second time.
   */
  async function downloadNow(settings, post, items, tabId, requestId) {
    let started = 0;
    let skipped = 0;
    for (const it of items) {
      if (!isAllowedMediaUrl(it.url)) throw new Error('Unexpected file address');
      if (await isInFlight(it.url)) {
        skipped++;
        continue;
      }
      const filename = filenameFor(settings, post, it);
      const id = await start({ url: it.url, filename, saveAs: settings.saveAs && items.length === 1, entry: makeEntry(post, it, filename), tabId, requestId });
      if (id == null) skipped++;
      else started++;
    }
    return { started, skipped };
  }

  // ------------------------------------------------------------ bulk jobs ---
  function reportJob(job) {
    if (job.done + job.failed >= job.total) jobs.delete(job.id);
    persistTracked();
    notifyTab(job.tabId, { type: 'batch-progress', jobId: job.id, total: job.total, done: job.done, failed: job.failed });
  }

  async function activeJobDownloads() {
    const t = await loadTracked();
    let n = 0;
    for (const v of t.values()) if (v.jobId) n++;
    return n;
  }

  let pumping = false;
  async function pump(settingsPromise) {
    if (pumping) return;
    pumping = true;
    try {
      const settings = await settingsPromise();
      while (queue.length && (await activeJobDownloads()) < CONCURRENCY) {
        const task = queue.shift();
        const job = jobs.get(task.jobId);
        if (!job || job.cancelled) continue;
        if (await isInFlight(task.item.url)) {
          job.done++; // already on its way from an earlier click
          reportJob(job);
          continue;
        }
        const filename = filenameFor(settings, task.post, task.item);
        try {
          const id = await start({ url: task.item.url, filename, saveAs: false, entry: makeEntry(task.post, task.item, filename), tabId: job.tabId, jobId: job.id });
          if (id == null) { job.done++; reportJob(job); }
        } catch (_) {
          job.failed++;
          reportJob(job);
        }
      }
    } finally {
      pumping = false;
    }
  }

  async function enqueueBatch(tabId, entries, settingsPromise) {
    await loadTracked();
    const id = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const job = { id, tabId, total: 0, done: 0, failed: 0, cancelled: false };
    const seen = new Set();
    for (const { post, items } of entries) {
      for (const item of items) {
        if (!isAllowedMediaUrl(item.url) || seen.has(item.url)) continue;
        seen.add(item.url);
        queue.push({ jobId: id, post, item });
        job.total++;
      }
    }
    if (!job.total) throw new Error('No downloadable files');
    jobs.set(id, job);
    persistTracked();
    pump(settingsPromise);
    return job;
  }

  async function cancelBatch(jobId) {
    await loadTracked();
    jobs.delete(jobId);
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].jobId === jobId) queue.splice(i, 1);
    }
    persistTracked();
  }

  // ------------------------------------------------------- finish / fail ---
  const REASONS = {
    USER_CANCELED: 'Cancelled',
    NETWORK_FAILED: 'Network error',
    NETWORK_TIMEOUT: 'Network timed out',
    NETWORK_DISCONNECTED: 'You are offline',
    SERVER_FORBIDDEN: 'File link expired. Reopen the post and try again',
    SERVER_BAD_CONTENT: 'File link expired. Reopen the post and try again',
    FILE_NO_SPACE: 'Disk is full',
    FILE_ACCESS_DENIED: 'No permission to write to the Downloads folder',
  };

  function onChanged(settingsPromise) {
    return async (delta) => {
      if (!delta.state) return;
      const state = delta.state.current;
      if (state !== 'complete' && state !== 'interrupted') return;
      const t = await loadTracked();
      const rec = t.get(delta.id);
      if (!rec) return; // not ours
      t.delete(delta.id);
      persistTracked();

      if (state === 'complete') {
        const [item] = await chrome.downloads.search({ id: delta.id }).catch(() => []);
        const filename = shortPath(item && item.filename, rec.wanted);
        await addHistory({ ...rec.entry, filename, at: Date.now(), downloadId: delta.id, bytes: item ? item.fileSize || item.totalBytes || 0 : 0 }).catch(err => console.warn('Pluck could not update history', err.message));
        if (!rec.jobId) notifyTab(rec.tabId, { type: 'download-finished', requestId: rec.requestId, ok: true, filename });
      } else {
        const code = (delta.error && delta.error.current) || '';
        // A cancelled download leaves an entry in Chrome's list; tidy it up.
        if (code === 'USER_CANCELED') chrome.downloads.erase({ id: delta.id }).catch(() => {});
        if (!rec.jobId) notifyTab(rec.tabId, { type: 'download-finished', requestId: rec.requestId, ok: false, cancelled: code === 'USER_CANCELED', reason: REASONS[code] || 'Download failed' });
      }

      if (rec.jobId) {
        const job = jobs.get(rec.jobId);
        if (job) {
          if (state === 'complete') job.done++;
          else job.failed++;
          reportJob(job);
        }
        pump(settingsPromise);
      }
    };
  }

  /** Drop history entries whose file the user has deleted from disk. */
  async function pruneHistory() {
    const { [HISTORY_KEY]: list = [] } = await chrome.storage.local.get(HISTORY_KEY);
    if (!list.length) return 0;
    const keep = [];
    for (const e of list) {
      const [d] = e.downloadId != null ? await chrome.downloads.search({ id: e.downloadId }) : [];
      if (d && d.exists === false) continue;
      keep.push(e);
    }
    if (keep.length !== list.length) await chrome.storage.local.set({ [HISTORY_KEY]: keep });
    return list.length - keep.length;
  }

  root.Pluck.downloads = { downloadNow, enqueueBatch, cancelBatch, onChanged, pruneHistory, isAllowedMediaUrl, shortPath, filenameFor };
})(self);
