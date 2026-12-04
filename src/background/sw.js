/*
 * Pluck background service worker.
 * - Saves files with chrome.downloads (no data leaves your browser).
 * - Fetches public X syndication data when the page had none.
 * - Keyboard shortcut, right-click menu and download history.
 */
importScripts('../shared/util.js', '../shared/parsers/x.js');

const U = self.Pluck.util;

const DEFAULTS = {
  enabled: true,
  showButton: true,
  template: U.DEFAULT_TEMPLATE,
  saveAs: false,
  sites: {},
};
const HISTORY_KEY = 'history';
const HISTORY_MAX = 300;

async function getSettings() {
  return chrome.storage.sync.get(DEFAULTS);
}

async function addHistory(entries) {
  const { [HISTORY_KEY]: list = [] } = await chrome.storage.local.get(HISTORY_KEY);
  const next = entries.concat(list).slice(0, HISTORY_MAX);
  await chrome.storage.local.set({ [HISTORY_KEY]: next });
}

function isAllowedMediaUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    return /(^|\.)(cdninstagram\.com|fbcdn\.net|twimg\.com|licdn\.com|threads\.(com|net)|instagram\.com)$/.test(u.hostname);
  } catch (_) {
    return false;
  }
}

function filenameFor(s, post, it) {
  return U.buildFilename(s.template, {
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

function historyEntry(post, it, filename, id) {
  return {
    at: Date.now(),
    site: post.site,
    author: post.author || '',
    id: post.id,
    type: it.type,
    filename,
    thumb: it.thumb || (it.type === 'image' ? it.url : ''),
    source: post.source || '',
    downloadId: id,
  };
}

async function downloadItems(post, items) {
  const s = await getSettings();
  const ids = [];
  const history = [];
  for (const it of items) {
    if (!isAllowedMediaUrl(it.url)) throw new Error('Unexpected file address');
    const filename = filenameFor(s, post, it);
    const id = await chrome.downloads.download({
      url: it.url,
      filename,
      saveAs: !!s.saveAs && items.length === 1,
      conflictAction: 'uniquify',
    });
    ids.push(id);
    history.push(historyEntry(post, it, filename, id));
  }
  await addHistory(history);
  return ids;
}

// ------------------------------------------------------------ bulk queue ---
// Bulk jobs can hold thousands of files. Starting them all at once would
// flood Chrome's download manager and the site's CDN, so files go through a
// small queue: a few at a time, the next one starting when one finishes.
const CONCURRENCY = 3;
const queue = [];
const active = new Map(); // downloadId -> job
const jobs = new Map(); // jobId -> { tabId, total, done, failed }
let historyBuffer = [];
let historyTimer = 0;

function flushHistorySoon() {
  if (historyTimer) return;
  historyTimer = setTimeout(async () => {
    historyTimer = 0;
    const batch = historyBuffer;
    historyBuffer = [];
    if (batch.length) await addHistory(batch);
  }, 1500);
}

function reportJob(job) {
  if (job.tabId == null) return;
  chrome.tabs
    .sendMessage(job.tabId, { type: 'batch-progress', jobId: job.id, total: job.total, done: job.done, failed: job.failed })
    .catch(() => {});
}

async function pump() {
  const s = await getSettings();
  while (active.size < CONCURRENCY && queue.length) {
    const task = queue.shift();
    const job = jobs.get(task.jobId);
    if (!job || job.cancelled) continue;
    const filename = filenameFor(s, task.post, task.item);
    try {
      const id = await chrome.downloads.download({ url: task.item.url, filename, conflictAction: 'uniquify', saveAs: false });
      active.set(id, job);
      historyBuffer.push(historyEntry(task.post, task.item, filename, id));
      flushHistorySoon();
    } catch (_) {
      job.failed++;
      reportJob(job);
    }
  }
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta.state || !active.has(delta.id)) return;
  const state = delta.state.current;
  if (state !== 'complete' && state !== 'interrupted') return;
  const job = active.get(delta.id);
  active.delete(delta.id);
  if (state === 'complete') job.done++;
  else job.failed++;
  reportJob(job);
  pump();
});

function enqueueBatch(tabId, entries) {
  const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const job = { id: jobId, tabId, total: 0, done: 0, failed: 0, cancelled: false };
  for (const { post, items } of entries) {
    for (const item of items) {
      if (!isAllowedMediaUrl(item.url)) continue;
      queue.push({ jobId, post, item });
      job.total++;
    }
  }
  jobs.set(jobId, job);
  pump();
  return job;
}

async function xSyndication(id) {
  if (!/^\d{5,25}$/.test(String(id))) throw new Error('Bad tweet id');
  const token = self.Pluck.x.syndicationToken(id);
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${token}&lang=en`;
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Syndication ${res.status}`);
  return res.json();
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.type === 'download') {
    downloadItems(msg.post, msg.items)
      .then((ids) => reply({ ok: true, count: ids.length }))
      .catch((e) => reply({ ok: false, error: e.message || String(e) }));
    return true;
  }
  if (msg.type === 'download-batch') {
    const job = enqueueBatch(sender.tab ? sender.tab.id : null, msg.entries || []);
    reply({ ok: true, jobId: job.id, total: job.total });
    return false;
  }
  if (msg.type === 'cancel-batch') {
    const job = jobs.get(msg.jobId);
    if (job) job.cancelled = true;
    reply({ ok: true });
    return false;
  }
  if (msg.type === 'x:syndication') {
    xSyndication(msg.id)
      .then((json) => reply({ ok: true, json }))
      .catch((e) => reply({ ok: false, error: e.message }));
    return true;
  }
  return false;
});

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch (_) {
    /* not a supported site */
  }
}

chrome.commands.onCommand.addListener((command) => {
  if (command === 'download-current') sendToActiveTab({ type: 'download-current' });
  if (command === 'download-all') sendToActiveTab({ type: 'download-current', all: true });
  if (command === 'open-panel') sendToActiveTab({ type: 'open-panel', mode: 'download' });
});

const SITE_PATTERNS = [
  'https://*.instagram.com/*',
  'https://*.threads.com/*',
  'https://*.threads.net/*',
  'https://x.com/*',
  'https://*.x.com/*',
  'https://twitter.com/*',
  'https://*.twitter.com/*',
  'https://*.linkedin.com/*',
];

chrome.runtime.onInstalled.addListener(async (details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'pluck-download',
      title: 'Download with Pluck',
      contexts: ['image', 'video', 'link', 'page'],
      documentUrlPatterns: SITE_PATTERNS,
    });
  });
  const current = await chrome.storage.sync.get(null);
  await chrome.storage.sync.set({ ...DEFAULTS, ...current });
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'pluck-download' || !tab || tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { type: 'download-context' }, { frameId: info.frameId || 0 }).catch(() => {});
});
