/*
 * Pluck content script entry point.
 *
 * 1. Collect media data: from the page's own API responses (hook.js),
 *    and from JSON the server embedded in the HTML.
 * 2. Show a download button on the photo/video under the pointer.
 * 3. On click, find the best file for that media and ask the background
 *    worker to save it.
 */
(function (root) {
  'use strict';

  const Pluck = root.Pluck;
  if (!Pluck || root.__pluckContent) return;
  // Clear detached UI from an earlier installation. Version 1.6.0 may
  // recreate its warning on the first pointer event after an upgrade.
  document.querySelectorAll('pluck-ui, pluck-panel').forEach(node => node.remove());
  function removeLegacyToast() {
    for (const node of document.querySelectorAll('pluck-ui')) {
      const toast = node.shadowRoot?.querySelector('.toast');
      if (toast?.textContent.startsWith('Pluck was updated.')) node.remove();
    }
  }
  document.addEventListener('mousemove', removeLegacyToast, { once: true, capture: true });

  const U = Pluck.util;
  const C = Pluck.sites.common;
  const ui = Pluck.ui;
  const store = Pluck.store;

  const adapter = ['instagram', 'threads', 'x', 'linkedin', 'reddit'].map((k) => Pluck.sites[k]).find((a) => a && a.matches(location.hostname));
  if (!adapter) return;

  let settings = { enabled: true, showButton: true, sites: {} };

  // A missing receiver can be temporary. Only retire a detached context.
  let retired = false;
  function alive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }
  function retire() {
    if (retired) return;
    retired = true;
    observer.disconnect();
    clearTimeout(scanTimer);
    current = pending = null;
    lifecycle.abort();
    queue.length = 0;
    ui.destroy();
  }
  const lifecycle = new AbortController();
  const signal = lifecycle.signal;

  async function sendDownload(message) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await chrome.runtime.sendMessage(message);
      } catch (err) {
        // Retry only definite non-delivery. A closed reply port may mean
        // Chrome has already started the download.
        if (!alive() || !/receiving end does not exist/i.test(err.message)) throw err;
        if (attempt === 2) throw new Error('Could not reach Pluck. Try again in a moment.');
        await new Promise(resolve => setTimeout(resolve, attempt ? 600 : 150));
      }
    }
  }
  const stats = { responses: 0, ssr: 0, posts: 0 };

  // ---------------------------------------------------------------- settings
  function loadSettings() {
    try {
      chrome.storage.sync.get({ enabled: true, showButton: true, sites: {} }, (s) => {
        settings = s || settings;
        scheduleUpdate();
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync') return;
        for (const k of Object.keys(changes)) settings[k] = changes[k].newValue;
        scheduleUpdate();
      });
    } catch (_) {
      /* extension reloaded */
    }
  }
  const isOn = () => settings.enabled !== false && (settings.sites || {})[adapter.name] !== false;

  // --------------------------------------------------------------- ingestion
  function ingest(json, source) {
    let n = 0;
    for (const p of adapter.parse(json, source)) if (store.add(p)) n++;
    if (adapter.parseMeta) for (const m of adapter.parseMeta(json)) store.setMeta(adapter.name, m);
    if (adapter.parseReels) {
      for (const r of adapter.parseReels(json)) {
        store.addReel(adapter.name, r);
        // Story items often carry no user of their own: the reel names it.
        for (const id of r.postIds) {
          const p = store.get(adapter.name, id);
          if (p && !p.author && r.user) p.author = r.user;
        }
      }
    }
    stats.posts = store.size();
    return n;
  }

  // Responses are parsed when the browser is idle, so scrolling never stutters.
  // A click that needs data right away drains the queue first (flushQueue).
  const queue = [];
  let queueBytes = 0;
  let idleHandle = 0;
  const MAX_QUEUE_BYTES = 60 * 1024 * 1024;
  const idle = root.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 8, didTimeout: true }), 50));

  function flushQueue(deadline) {
    idleHandle = 0;
    while (queue.length && (!deadline || deadline.didTimeout || deadline.timeRemaining() > 2)) {
      const body = queue.shift();
      queueBytes -= body.length;
      try {
        for (const json of U.parseJsonLoose(body)) ingest(json, 'page');
      } catch (_) {
        /* ignore malformed */
      }
    }
    if (queue.length) idleHandle = idle(flushQueue, { timeout: 1000 });
  }

  document.addEventListener('pluck:response', (e) => {
    if (!alive()) return retire();
    const detail = e.detail;
    if (typeof detail !== 'string') return;
    const nl = detail.indexOf('\n');
    const body = nl >= 0 ? detail.slice(nl + 1) : detail;
    stats.responses++;
    queue.push(body);
    queueBytes += body.length;
    while (queueBytes > MAX_QUEUE_BYTES && queue.length > 1) queueBytes -= queue.shift().length;
    if (!idleHandle) idleHandle = idle(flushQueue, { timeout: 1000 });
  }, { signal });

  const scanned = new WeakSet();
  function scanEmbeddedJson() {
    if (adapter.scanPage) return;
    const markers = adapter.name === 'x' ? Pluck.x.MARKERS : adapter.name === 'linkedin' ? Pluck.linkedin.MARKERS : Pluck.meta.MARKERS;
    const nodes = document.querySelectorAll('script[type="application/json"], script[type="application/ld+json"], code[id^="bpr-guid"], code[id^="datalet"]');
    for (const s of nodes) {
      if (scanned.has(s)) continue;
      scanned.add(s);
      const t = s.textContent;
      if (!t || t.length > 30 * 1024 * 1024 || !markers.some((m) => t.includes(m))) continue;
      for (const json of U.parseJsonLoose(t)) {
        stats.ssr++;
        ingest(json, 'ssr');
      }
    }
  }

  // ------------------------------------------------------- completion ---
  /**
   * Some posts are known only from grid data (no video file address yet).
   * Fetch the full post once, keep its counts, and remember it in the store.
   * Concurrent calls for the same post share one request.
   */
  const completing = new Map();
  function completePost(post) {
    if (!U.hasPending(post) || !adapter.complete) return Promise.resolve(post);
    const key = `${post.site}:${post.id}`;
    if (!completing.has(key)) {
      completing.set(
        key,
        adapter
          .complete(post)
          .catch(() => null)
          .then((full) => {
            completing.delete(key);
            if (!full || U.hasPending(full)) return post;
            for (const k of ['views', 'likes', 'comments']) if (full[k] == null) full[k] = post[k];
            full.author = full.author || post.author;
            return store.add(full) || full;
          })
      );
    }
    return completing.get(key);
  }
  Pluck.completePost = completePost;

  // ------------------------------------------------------------- resolution
  /** Find the post and the item index for a context. */
  async function resolve(ctx, opts = {}) {
    if (queue.length) flushQueue(null);
    // Instagram adds the story id to the address a moment after a story opens.
    if (ctx.story && !ctx.id && !opts.offline && adapter.storyId) {
      for (let i = 0; i < 15 && !ctx.id; i++) {
        await new Promise((r) => setTimeout(r, 100));
        ctx.id = adapter.storyId();
      }
    }
    const el = ctx.el;
    const keyUrl = el ? (adapter.keyFor ? adapter.keyFor(el) : el.tagName === 'VIDEO' ? C.directVideoSrc(el) || el.poster : C.bestImgSrc(el)) : null;

    // 0) Some sites (LinkedIn images) are best read straight from the page.
    if (adapter.preferDom && adapter.preferDom(ctx)) {
      const p = adapter.domPost(ctx);
      if (p) return { post: p, index: 0, how: 'page' };
    }
    // 1) The exact file under the pointer, from data we already captured.
    const hit = keyUrl && store.findByUrl(keyUrl);
    if (hit && (ctx.site !== 'reddit' || hit.post.id === ctx.id)) return { post: hit.post, index: hit.index, how: 'match' };
    // 2) The post id from the page structure.
    let post = (adapter.lookup && adapter.lookup(ctx)) || store.get(ctx.site, ctx.id);
    let how = 'cache';
    // 3) Ask the site directly (never while only hovering).
    if (post && ctx.site === 'reddit' && el?.tagName === 'VIDEO' &&
        !post.items.some(item => item.type === 'video')) post = null;
    if (!post && opts.offline) return null;
    if (!post) {
      post = await adapter.fallback(ctx);
      how = 'fetch';
      if (post) store.add(post);
    }
    // 4) A video whose address lives only in the page's own state.
    if (!post && el && el.tagName === 'VIDEO' && !C.directVideoSrc(el)) {
      const best = C.bestProbedVideo(await C.probe(el));
      if (best) {
        post = U.makePost({ site: ctx.site, id: ctx.id || U.assetKey(best.url), author: ctx.author, items: [{ type: 'video', url: best.url, width: best.width, height: best.height }], source: 'page' });
        how = 'probe';
      }
    }
    // 5) Whatever the page shows.
    if (!post) {
      post = adapter.domPost(ctx);
      how = 'page';
    }
    if (!post) return null;
    if (U.hasPending(post) && !opts.offline) post = await completePost(post);
    let index = ctx.index != null && ctx.index < post.items.length ? ctx.index : null;
    if (index == null && keyUrl) {
      const k = U.assetKey(keyUrl);
      const i = post.items.findIndex((it) => it.key === k || it.urlKey === k);
      if (i >= 0) index = i;
    }
    if (index == null && post.items.length === 1) index = 0;
    // A lone video in a carousel is the one being played.
    if (index == null && el && el.tagName === 'VIDEO') {
      const vids = post.items.map((it, i) => (it.type === 'video' ? i : -1)).filter((i) => i >= 0);
      if (vids.length === 1) index = vids[0];
    }
    if (!post.author && ctx.author) post.author = ctx.author;
    return { post, index, how };
  }

  function describe(it) {
    const kind = it.type === 'video' ? (it.gif ? 'GIF' : 'Video') : 'Photo';
    const size = it.width && it.height ? `${it.width}×${it.height}` : it.height ? `${it.height}p` : '';
    return { kind, size };
  }

  async function download(post, indices, requestId) {
    if (U.hasPending(post)) post = await completePost(post);
    const items = indices.map((i) => ({ ...post.items[i], index: i })).filter((it) => !it.pending);
    if (!items.length) throw new Error('could not get the video file. Open the post and try again');
    const res = await sendDownload({
      type: 'download', requestId,
      post: { site: post.site, id: post.id, author: post.author, caption: post.caption, takenAt: post.takenAt, total: post.items.length, source: post.source },
      items,
      pageUrl: location.href,
    });
    if (!res || !res.ok) throw new Error((res && res.error) || 'Download failed');
    return res;
  }

  // ------------------------------------------------------------------ hover
  let current = null; // { ctx, el, rect }
  let pending = null; // promise of resolve() for current
  let lastPoint = null;
  let raf = 0;
  function onPointer(e) {
    lastPoint = { x: e.clientX, y: e.clientY };
    // DOM changes, scrolling and settings changes schedule their own checks.
    if (alive() && current && current.el === e.target && current.el.isConnected && ui.isVisible() &&
        current.page === location.href && current.source === (e.target.currentSrc || e.target.src)) return;
    scheduleUpdate();
  }
  function scheduleUpdate() {
    if (raf || retired || !lastPoint) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      update();
    });
  }

  function clearHover() {
    current = pending = null;
    ui.hide();
  }
  function update() {
    if (retired || !lastPoint) return;
    if (!alive()) return retire();
    if (!isOn() || settings.showButton === false) return clearHover();
    const { x, y } = lastPoint;
    // The controls can cover the pointer while the site recycles the video.
    // Re-read the underlying post even when the control itself is hovered.
    const overControls = current && current.el.isConnected && ui.containsPoint(x, y);
    const el = overControls ? current.el : C.mediaAtPoint(x, y);
    if (overControls) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= innerHeight || !rect.width || !rect.height) return clearHover();
    }
    if (!el || !adapter.accepts(el)) {
      // Keep the button while the pointer is on the media's own controls
      // (same post), but never for media hidden behind something else.
      if (current && current.el.isConnected) {
        const r = current.el.getBoundingClientRect();
        const top = document.elementFromPoint(x, y);
        const box = current.el.closest('article, [role="dialog"], [role="listitem"]');
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && top && box && box.contains(top)) return;
      }
      current = null;
      pending = null;
      return ui.hide();
    }
    const ctx = adapter.contextFor(el);
    if (!ctx) return clearHover();
    const source = el.currentSrc || el.src;
    if (current && current.el === el && current.ctx.id === ctx.id && current.ctx.index === ctx.index &&
        current.source === source && current.poster === el.poster && current.page === location.href) {
      ui.showAt(el.getBoundingClientRect(), current.label, el.tagName === 'VIDEO' ? el : null);
      return;
    }
    ui.hideMenu();
    // Process a small pending response now so the toolbar has its final width
    // on the first frame. Large responses still run during idle time.
    if (queue.length && queueBytes <= 256 * 1024) flushQueue(null);
    if (adapter.scanPage) {
      const rendered = adapter.domPost(ctx);
      if (rendered) store.add(rendered);
    }
    const asset = adapter.keyFor ? adapter.keyFor(el) : el.src;
    const post = store.get(ctx.site, ctx.id) || store.findByUrl(asset)?.post;
    const label = post?.items.length > 1 ? String(post.items.length) : '';
    current = { ctx, el, source, poster: el.poster, page: location.href, label };
    pending = null;
    ui.setState('idle');
    ui.showAt(el.getBoundingClientRect(), label, el.tagName === 'VIDEO' ? el : null);
    // Resolve in the background after a short hover, so the click is instant.
    const mine = current;
    setTimeout(() => {
      if (current !== mine || pending) return;
      resolve(mine.ctx, { offline: true })
        .then((r) => {
          if (current !== mine || !r) return;
          if (!pending) pending = Promise.resolve(r);
          if (r.post.items.length > 1) {
            mine.label = String(r.post.items.length);
            ui.setLabel(mine.label);
          }
        })
        .catch(() => {});
    }, 180);
  }

  // Responses can arrive after the initial hover, even with a stationary pointer.
  store.onAdd(post => {
    if (!current || retired || !current.el.isConnected || !ui.isVisible()) return;
    if (store.get(current.ctx.site, current.ctx.id) !== post) return;
    const label = post.items.length > 1 ? String(post.items.length) : '';
    if (label === current.label) return;
    current.label = label;
    pending = null;
    scheduleUpdate();
  });

  async function getResolved() {
    if (!current) return null;
    const mine = current;
    if (!pending) pending = resolve(mine.ctx);
    try {
      return await pending;
    } finally {
      // Never cache a failed lookup or a signed URL across later clicks.
      if (current === mine) pending = null;
    }
  }

  // Chrome may finish a small file before the start request replies.
  // Keep completion feedback scoped to each request, including early events.
  const saves = new Map();
  function finishSave(save) {
    clearTimeout(save.timer);
    saves.delete(save.id);
    if (save.target === current) {
      ui.setState(save.failed ? 'idle' : 'done');
      if (!save.failed) setTimeout(() => {
        if (save.target === current && ![...saves.values()].some(s => s.target === current)) ui.setState('idle');
      }, 1500);
    }
    if (save.failed) ui.toast(save.failed, 'error');
    else ui.toast(save.done > 1 ? `Saved ${save.done} files` : `Saved · ${save.filename}`);
  }
  async function runDownload(post, indices) {
    ui.setState('busy');
    const save = { id: crypto.randomUUID(), target: current, done: 0 };
    saves.set(save.id, save);
    try {
      const res = await download(post, indices, save.id);
      if (!res.count) {
        saves.delete(save.id);
        ui.setState('idle');
        ui.toast(res.skipped ? 'Already downloading' : 'Nothing to download');
        return { ok: false, error: res.skipped ? 'Already downloading' : 'Nothing to download' };
      }
      save.count = res.count;
      if (save.done >= save.count) finishSave(save);
      else {
        ui.toast(res.count > 1 ? `Saving ${res.count} files…` : 'Saving…');
        save.timer = setTimeout(() => {
          saves.delete(save.id);
          if (save.target === current) ui.setState('idle');
        }, 120000);
      }
      return { ok: true };
    } catch (err) {
      saves.delete(save.id);
      ui.setState('idle');
      if (!alive()) return retire();
      ui.toast(`Could not download: ${err.message || err}`, 'error');
      return { ok: false, error: err.message || String(err) };
    }
  }

  function onDownloadFinished(msg) {
    const save = saves.get(msg.requestId);
    if (!save) {
      ui.toast(msg.ok ? `Saved · ${msg.filename}` : msg.reason, msg.ok ? undefined : 'error');
      return;
    }
    save.done++;
    if (msg.ok) save.filename = msg.filename;
    else save.failed = msg.cancelled ? 'Download cancelled' : `Could not save: ${msg.reason}`;
    if (save.done >= save.count) finishSave(save);
  }

  // ---------------------------------------------------------- speed ---
  // −/+ on videos. The chosen speed also applies to the next videos you play
  // on this tab (reels, X videos), until you set it back to 1×.
  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  let tabRate = 1;
  ui.onSpeed = (dir) => {
    const v = current && current.el.tagName === 'VIDEO' ? current.el : null;
    if (!v) return null;
    let i = SPEEDS.indexOf(SPEEDS.reduce((a, b) => (Math.abs(b - v.playbackRate) < Math.abs(a - v.playbackRate) ? b : a)));
    i = dir === 0 ? SPEEDS.indexOf(1) : Math.max(0, Math.min(SPEEDS.length - 1, i + dir));
    tabRate = SPEEDS[i];
    v.playbackRate = tabRate;
    return tabRate;
  };
  document.addEventListener(
    'play',
    (e) => {
      if (!alive()) return retire();
      const v = e.target;
      if (tabRate !== 1 && v && v.tagName === 'VIDEO' && v.playbackRate !== tabRate) v.playbackRate = tabRate;
    },
    { capture: true, signal }
  );
  // Sites reset the speed when they swap the source; put it back.
  document.addEventListener(
    'ratechange',
    (e) => {
      if (!alive()) return retire();
      const v = e.target;
      if (tabRate !== 1 && v && v.tagName === 'VIDEO' && v.playbackRate === 1 && !v.paused) v.playbackRate = tabRate;
      if (current && current.el === v) ui.setRate(v.playbackRate);
    },
    { capture: true, signal }
  );

  ui.onMain = async () => {
    update();
    if (!current) return;
    ui.setState('busy');
    const r = await getResolved().catch(() => null);
    if (!r) {
      ui.setState('idle');
      ui.toast('No downloadable file found here. Try opening the post itself.', 'error');
      return;
    }
    const indices = r.index != null ? [r.index] : r.post.items.map((_, i) => i);
    runDownload(r.post, indices);
  };

  ui.onMore = async () => {
    update();
    if (!current) return;
    ui.setState('busy');
    const r = await getResolved().catch(() => null);
    ui.setState('idle');
    if (!r) {
      ui.toast('No downloadable file found here.', 'error');
      return;
    }
    const { post, index } = r;
    const entries = [];
    if (index != null && post.items.length > 1) {
      const d = describe(post.items[index]);
      entries.push({ label: 'This item', sub: `${d.kind} ${d.size}`.trim(), onClick: () => runDownload(post, [index]) });
    }
    entries.push({
      label: post.items.length > 1 ? `All ${post.items.length} items` : 'Download',
      sub: post.author ? `@${post.author}` : '',
      onClick: () => runDownload(post, post.items.map((_, i) => i)),
    });
    if (post.items.length > 1) {
      entries.push('divider');
      post.items.forEach((it, i) => {
        const d = describe(it);
        entries.push({ label: `${i + 1}. ${d.kind}`, sub: d.size, thumb: it.thumb, onClick: () => runDownload(post, [i]) });
      });
    }
    entries.push('divider');
    entries.push({
      label: 'Copy file link',
      onClick: async () => {
        const it = post.items[index != null ? index : 0];
        try {
          await navigator.clipboard.writeText(it.url);
          ui.toast('Link copied');
        } catch (_) {
          ui.toast('Could not copy the link', 'error');
        }
      },
    });
    ui.showMenu(entries);
  };

  // ------------------------------------------------------- page-level actions
  /** Media for the keyboard shortcut / popup: hovered item first, else the page's post. */
  async function resolvePageTarget() {
    if (current && current.el.isConnected) {
      const r = await getResolved();
      if (r) return r;
    }
    // Story or post viewer: biggest visible video/photo.
    const media = [...document.querySelectorAll('video, img')]
      .filter((el) => adapter.accepts(el))
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth)
      .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height);
    for (const { el } of media.slice(0, 3)) {
      const ctx = adapter.contextFor(el);
      if (!ctx) continue;
      const r = await resolve(ctx).catch(() => null);
      if (r) return r;
    }
    const ctx = adapter.pageContext();
    if (!ctx) return null;
    return resolve(ctx).catch(() => null);
  }

  let lastContextTarget = null;
  document.addEventListener(
    'contextmenu',
    (e) => {
      lastContextTarget = C.mediaAtPoint(e.clientX, e.clientY) || e.target;
    },
    { capture: true, signal }
  );

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (retired || !msg || typeof msg !== 'object') return false;
    if (msg.type === 'list') {
      if (queue.length) flushQueue(null);
      scanEmbeddedJson();
      adapter.refreshMedia?.();
      const visible = adapter.scanPage?.();
      const posts = visible || store.all();
      // Sort the entire loaded set. The popup needs item types and only
      // the first thumbnail of each type, never the signed video URLs.
      const lightweight = posts.map(post => {
        const seen = new Set();
        const items = post.items.map(({ type, thumb, url }) => {
          if (seen.has(type)) return { type };
          seen.add(type);
          const preview = thumb || (type === 'image' ? url : '');
          return { type, thumb: preview.length <= 4096 ? preview : '' };
        });
        return { ...post, items };
      });
      const page = adapter.pageContext();
      const target = Pluck.bulk.collect.detect(adapter.name);
      const loaded = visible?.length ?? store.countLoaded(adapter.name, target.kind === 'profile' ? target.user : '');
      reply({ ok: true, site: adapter.name, label: adapter.label, page, stats, posts: lightweight, loaded, target: { kind: target.kind, label: target.label }, canDelete: ['x', 'instagram'].includes(adapter.name) });
      return false;
    }
    if (msg.type === 'download-current' || msg.type === 'download-context') {
      (async () => {
        let r = null;
        if (msg.type === 'download-context' && lastContextTarget) {
          const el = lastContextTarget.tagName === 'VIDEO' || lastContextTarget.tagName === 'IMG' ? lastContextTarget : lastContextTarget.querySelector && lastContextTarget.querySelector('video, img');
          const ctx = el && adapter.contextFor(el);
          if (ctx) r = await resolve(ctx).catch(() => null);
        }
        if (!r) r = await resolvePageTarget();
        if (!r) {
          ui.toast('Nothing to download on this screen.', 'error');
          return reply({ ok: false });
        }
        const indices = msg.all || r.index == null ? r.post.items.map((_, i) => i) : [r.index];
        reply(await runDownload(r.post, indices));
      })().catch(err => reply({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'open-panel') {
      if (queue.length) flushQueue(null);
      scanEmbeddedJson();
      Pluck.panel.open(adapter.name, msg.mode);
      reply({ ok: true });
      return false;
    }
    if (msg.type === 'download-finished') {
      onDownloadFinished(msg);
      return false;
    }
    if (msg.type === 'batch-progress') {
      Pluck.panel.onBatchProgress(msg);
      return false;
    }
    if (msg.type === 'download-post') {
      const post = store.get(msg.site, msg.id);
      if (!post) {
        reply({ ok: false, error: 'Post is no longer on this page' });
        return false;
      }
      runDownload(post, msg.indices || post.items.map((_, i) => i)).then(reply);
      return true;
    }
    return false;
  });

  // ------------------------------------------------------------------- start
  const observer = new MutationObserver(records => {
    if (retired || scanTimer) return;
    if (!records.some(r => r.type === 'attributes' || r.addedNodes.length || r.removedNodes.length)) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      if (!alive()) return retire();
      removeLegacyToast();
      scheduleUpdate();
      scanEmbeddedJson();
    }, 250);
  });
  let scanTimer = 0;
  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'poster', 'srcset', 'href'] });
  root.__pluckContent = true;
  loadSettings();
  const capture = { passive: true, capture: true, signal };
  document.addEventListener('mousemove', onPointer, capture);
  document.addEventListener('mouseleave', () => { lastPoint = null; clearHover(); }, { signal });
  window.addEventListener('scroll', scheduleUpdate, capture);
  window.addEventListener('resize', scheduleUpdate, { signal });
  window.addEventListener('pageshow', scheduleUpdate, { signal });
  document.addEventListener('visibilitychange', scheduleUpdate, { signal });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ui.hideMenu();
  }, { signal });
  scanEmbeddedJson();

  Pluck.debug = { store, stats, resolve, adapter, resolvePageTarget };
})(globalThis);
