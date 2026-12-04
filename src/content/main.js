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
  root.__pluckContent = true;

  const U = Pluck.util;
  const C = Pluck.sites.common;
  const ui = Pluck.ui;
  const store = Pluck.store;

  const adapter = ['instagram', 'threads', 'x', 'linkedin'].map((k) => Pluck.sites[k]).find((a) => a && a.matches(location.hostname));
  if (!adapter) return;

  let settings = { enabled: true, showButton: true, sites: {} };

  // When Pluck is updated or reloaded, Chrome cuts this old copy of the script
  // off from the extension ("Extension context invalidated"). Detect that,
  // switch this copy off quietly, and ask once for a page reload.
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
    ui.hide();
    ui.toast('Pluck was updated. Reload this page to keep using it.');
  }
  const isGone = (err) => !alive() || /context invalidated|receiving end does not exist/i.test(String((err && err.message) || err));
  const stats = { responses: 0, ssr: 0, posts: 0 };

  // ---------------------------------------------------------------- settings
  function loadSettings() {
    try {
      chrome.storage.sync.get({ enabled: true, showButton: true, sites: {} }, (s) => {
        settings = s || settings;
        if (!isOn()) ui.hide();
      });
      chrome.storage.onChanged.addListener((changes) => {
        for (const k of Object.keys(changes)) settings[k] = changes[k].newValue;
        if (!isOn()) ui.hide();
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
    const detail = e.detail;
    if (typeof detail !== 'string') return;
    const nl = detail.indexOf('\n');
    const body = nl >= 0 ? detail.slice(nl + 1) : detail;
    stats.responses++;
    queue.push(body);
    queueBytes += body.length;
    while (queueBytes > MAX_QUEUE_BYTES && queue.length > 1) queueBytes -= queue.shift().length;
    if (!idleHandle) idleHandle = idle(flushQueue, { timeout: 1000 });
  });

  const scanned = new WeakSet();
  function scanEmbeddedJson() {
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
    if (hit) return { post: hit.post, index: hit.index, how: 'match' };
    // 2) The post id from the page structure.
    let post = (adapter.lookup && adapter.lookup(ctx)) || store.get(ctx.site, ctx.id);
    let how = 'cache';
    // 3) Ask the site directly (never while only hovering).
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

  async function download(post, indices) {
    if (U.hasPending(post)) post = await completePost(post);
    const items = indices.map((i) => ({ ...post.items[i], index: i })).filter((it) => !it.pending);
    if (!items.length) throw new Error('could not get the video file. Open the post and try again');
    const res = await chrome.runtime.sendMessage({
      type: 'download',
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
  let lastPoint = { x: 0, y: 0 };
  let raf = 0;

  let lastTarget = null;
  function onPointer(e) {
    if (retired) return;
    if (!alive()) return retire();
    lastPoint = { x: e.clientX, y: e.clientY };
    // Same element under the pointer as last time: nothing to recompute.
    if (e.target === lastTarget && current && current.el.isConnected) return;
    lastTarget = e.target;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      update();
    });
  }

  function update() {
    if (!isOn() || settings.showButton === false) return ui.hide();
    const { x, y } = lastPoint;
    if (ui.containsPoint(x, y)) return;
    const el = C.mediaAtPoint(x, y);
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
    if (current && current.el === el) {
      ui.showAt(el.getBoundingClientRect(), current.label, el.tagName === 'VIDEO' ? el : null);
      return;
    }
    const ctx = adapter.contextFor(el);
    if (!ctx) {
      current = null;
      return ui.hide();
    }
    current = { ctx, el, label: '' };
    pending = null;
    ui.setState('idle');
    ui.showAt(el.getBoundingClientRect(), '', el.tagName === 'VIDEO' ? el : null);
    // Show the number of files early when the data is already here.
    const p = store.findByUrl(adapter.keyFor ? adapter.keyFor(el) : el.src) || { post: store.get(ctx.site, ctx.id) };
    if (p && p.post && p.post.items.length > 1) {
      current.label = String(p.post.items.length);
      ui.setLabel(current.label);
    }
    // Resolve in the background after a short hover, so the click is instant.
    const mine = current;
    setTimeout(() => {
      if (current !== mine || pending) return;
      resolve(mine.ctx, { offline: true })
        .then((r) => {
          if (current !== mine || !r) return;
          if (!pending) pending = Promise.resolve(r);
          if (r.post.items.length > 1 && r.index == null) {
            mine.label = String(r.post.items.length);
            ui.setLabel(mine.label);
          }
        })
        .catch(() => {});
    }, 180);
  }

  function keepPinned() {
    if (current && current.el.isConnected && ui.isVisible()) ui.showAt(current.el.getBoundingClientRect(), current.label, current.el.tagName === 'VIDEO' ? current.el : null);
  }

  async function getResolved() {
    if (!current) return null;
    if (!pending) pending = resolve(current.ctx);
    return pending;
  }

  // Files started from this tab that Chrome has not finished yet.
  let waiting = 0;
  let finishedOk = 0;
  let lastName = '';

  async function runDownload(post, indices) {
    ui.setState('busy');
    try {
      const res = await download(post, indices);
      if (!res.count) {
        ui.setState('idle');
        ui.toast(res.skipped ? 'Already downloading' : 'Nothing to download');
        return;
      }
      waiting += res.count;
      ui.toast(res.count > 1 ? `Saving ${res.count} files…` : 'Saving…');
      // The button turns into a check only when Chrome reports the file finished.
    } catch (err) {
      ui.setState('idle');
      if (isGone(err)) return retire();
      ui.toast(`Could not download: ${err.message || err}`, 'error');
    }
  }

  function onDownloadFinished(msg) {
    waiting = Math.max(0, waiting - 1);
    if (msg.ok) {
      finishedOk++;
      lastName = msg.filename;
    } else {
      ui.setState('idle');
      ui.toast(msg.cancelled ? 'Download cancelled' : `Could not save: ${msg.reason}`, msg.cancelled ? undefined : 'error');
    }
    if (waiting === 0 && finishedOk) {
      ui.setState('done');
      ui.toast(finishedOk > 1 ? `Saved ${finishedOk} files` : `Saved · ${lastName}`);
      finishedOk = 0;
      setTimeout(() => ui.setState('idle'), 1500);
    }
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
      const v = e.target;
      if (tabRate !== 1 && v && v.tagName === 'VIDEO' && v.playbackRate !== tabRate) v.playbackRate = tabRate;
    },
    true
  );
  // Sites reset the speed when they swap the source; put it back.
  document.addEventListener(
    'ratechange',
    (e) => {
      const v = e.target;
      if (tabRate !== 1 && v && v.tagName === 'VIDEO' && v.playbackRate === 1 && !v.paused) v.playbackRate = tabRate;
      if (current && current.el === v) ui.setRate(v.playbackRate);
    },
    true
  );

  ui.onMain = async () => {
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
    true
  );

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'list') {
      scanEmbeddedJson();
      const posts = store.all().slice(0, 80);
      const page = adapter.pageContext();
      const target = Pluck.bulk.collect.detect(adapter.name);
      const loaded = store.countLoaded(adapter.name, target.kind === 'profile' ? target.user : '');
      reply({ ok: true, site: adapter.name, label: adapter.label, page, stats, posts, loaded, target: { kind: target.kind, label: target.label }, canDelete: ['x', 'instagram'].includes(adapter.name) });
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
        await runDownload(r.post, indices);
        reply({ ok: true });
      })();
      return true;
    }
    if (msg.type === 'open-panel') {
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
      runDownload(post, msg.indices || post.items.map((_, i) => i)).then(() => reply({ ok: true }));
      return true;
    }
    return false;
  });

  // ------------------------------------------------------------------- start
  loadSettings();
  document.addEventListener('mousemove', onPointer, { passive: true, capture: true });
  window.addEventListener('scroll', keepPinned, { passive: true, capture: true });
  window.addEventListener('resize', keepPinned, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ui.hideMenu();
  });

  scanEmbeddedJson();
  let scanTimer = 0;
  new MutationObserver(() => {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      scanEmbeddedJson();
      if (current && !current.el.isConnected) {
        current = null;
        ui.hide();
      }
    }, 400);
  }).observe(document.documentElement, { childList: true, subtree: true });

  Pluck.debug = { store, stats, resolve, adapter, resolvePageTarget };
})(globalThis);
