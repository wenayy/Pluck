/*
 * Bulk tools panel: "Download everything" and "Delete my content".
 * Opened from the toolbar popup (or Alt+Shift+B). Lives in its own Shadow DOM.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const A = Pluck.auto;

  const CSS = `
    :host { all: initial; color-scheme: dark; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .panel {
      position: fixed; top: 12px; right: 12px; z-index: 2147483647; width: min(440px, calc(100vw - 24px)); max-height: calc(100vh - 24px);
      display: flex; flex-direction: column; background: #17171a; color: #f1f1f4; border-radius: 14px;
      border: 1px solid #2d2d34; box-shadow: 0 12px 40px rgba(0,0,0,.5); font-size: 13px; line-height: 1.45;
    }
    header { display: flex; align-items: center; gap: 10px; padding: 12px 12px 12px 14px; border-bottom: 1px solid #2d2d34; }
    .titles { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .titles strong { font-size: 14px; }
    .titles span { font-size: 12px; }
    .badge { width: 30px; height: 30px; border-radius: 9px; flex: none; background: #8a7dff center/18px no-repeat;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='white'%3E%3Cpath d='M12 3a1 1 0 0 1 1 1v9.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.4l3.3 3.3V4a1 1 0 0 1 1-1zM5 19a1 1 0 0 1 1-1h12a1 1 0 1 1 0 2H6a1 1 0 0 1-1-1z'/%3E%3C/svg%3E"); }
    .panel[data-mode="delete"] .badge { background-color: #e5484d;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='white'%3E%3Cpath d='M9 3h6a1 1 0 0 1 1 1v1h4a1 1 0 1 1 0 2h-1v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7H4a1 1 0 0 1 0-2h4V4a1 1 0 0 1 1-1zm-2 4v12h10V7H7zm3 2a1 1 0 0 1 1 1v6a1 1 0 1 1-2 0v-6a1 1 0 0 1 1-1zm4 0a1 1 0 0 1 1 1v6a1 1 0 1 1-2 0v-6a1 1 0 0 1 1-1z'/%3E%3C/svg%3E"); }
    .panel[data-mode="delete"] { border-color: #5a2a2e; }
    .x { all: unset; cursor: pointer; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 8px; color: #aaa; font-size: 18px; }
    .x:hover { background: #26262c; color: #fff; }
    .body { padding: 12px 14px 14px; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; scrollbar-width: thin; background: #222228; border-radius: 0 0 14px 14px; flex: 1; padding-top: 14px; }
    .target { padding: 8px 10px; border-radius: 8px; background: #2b2b33; margin-bottom: 10px; }
    .muted { color: #9b9ba6; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0; }
    label { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
    input[type="date"], input[type="number"], input[type="text"], textarea, select {
      font: inherit; color: #f1f1f4; background: #17171a; border: 1px solid #3a3a44; border-radius: 7px; padding: 5px 8px;
    }
    input[type="number"] { width: 80px; }
    textarea { width: 100%; min-height: 52px; resize: vertical; max-width: 100%; }
    select, input { max-width: 100%; }
    .body p, .body label, .sentence { overflow-wrap: anywhere; }
    input:focus-visible, textarea:focus-visible, select:focus-visible, button:focus-visible { outline: 2px solid #8a7dff; outline-offset: 1px; }
    .btn { font: inherit; font-weight: 600; cursor: pointer; border-radius: 8px; padding: 8px 14px; border: 1px solid #3a3a44; background: #2b2b33; color: #fff; }
    .btn:hover { border-color: #8a7dff; }
    .btn.primary { background: #8a7dff; border-color: #8a7dff; color: #0e0e12; }
    .btn.danger { background: #e5484d; border-color: #e5484d; color: #fff; }
    .btn[disabled] { opacity: .45; cursor: not-allowed; }
    .stat { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .bar { height: 6px; background: #17171a; border-radius: 99px; overflow: hidden; margin: 8px 0; }
    .bar > i { display: block; height: 100%; width: 0; background: #8a7dff; transition: width .2s; }
    .log { max-height: 220px; overflow-y: auto; overflow-x: hidden; font: 11px ui-monospace, Menlo, monospace; background: #17171a; border-radius: 8px; padding: 6px 8px; margin-top: 8px; }
    .log:empty { display: none; }
    .log div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .warn { background: #3a2323; border: 1px solid #6b2b2b; color: #ffd7d7; padding: 8px 10px; border-radius: 8px; margin: 8px 0; }
    .hint { font-size: 12px; }
    fieldset { border: 1px solid #33333b; border-radius: 8px; padding: 8px 10px; margin: 8px 0; }
    legend { padding: 0 4px; color: #b9b9c3; font-size: 12px; }
    .wide { width: 100%; }
    .who { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; border-radius: 8px; background: #2b2b33; margin-bottom: 10px; }
    .seg { display: flex; background: #17171a; border-radius: 10px; padding: 3px; gap: 3px; margin-bottom: 10px; }
    .seg label { flex: 1; cursor: pointer; }
    .seg input { position: absolute; opacity: 0; pointer-events: none; }
    .seg span { display: block; text-align: center; padding: 7px 4px; border-radius: 8px; font-weight: 600; color: #a3a3ad; }
    .seg input:checked + span { background: #3a2427; color: #fff; box-shadow: inset 0 0 0 1px #e5484d; }
    .seg input:focus-visible + span { outline: 2px solid #8a7dff; }
    .where { margin: 0 0 10px; }
    .ok { color: #46c37b; font-weight: 600; }
    .filters { border: 1px solid #33333b; border-radius: 8px; padding: 8px 10px; margin: 0 0 12px; }
    .filters summary { cursor: pointer; font-weight: 600; }
    .filters[open] summary { margin-bottom: 6px; }
    .block { display: flex; flex-direction: column; align-items: stretch; text-align: left; gap: 4px; margin: 8px 0; }
    .headline { display: flex; align-items: baseline; gap: 8px; }
    .headline.center { justify-content: center; font-size: 16px; }
    .center { text-align: center; }
    .big { font-size: 32px; font-weight: 800; color: #ff6b6f; font-variant-numeric: tabular-nums; }
    .thumbs { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; margin: 10px 0 12px; }
    .tile { aspect-ratio: 1; border-radius: 6px; overflow: hidden; background: #17171a; display: grid; place-items: center; color: #b9b9c3; font-size: 10px; text-decoration: none; }
    .tile img { width: 100%; height: 100%; object-fit: cover; }
    .tile.text { padding: 4px; text-align: left; align-items: start; overflow: hidden; line-height: 1.3; }
    .tile.more { font-size: 13px; font-weight: 700; }
    .tile { position: relative; }
    .tag { position: absolute; left: 3px; bottom: 3px; font-size: 10px; font-weight: 700; padding: 1px 4px; border-radius: 4px; background: rgba(0,0,0,.7); color: #fff; }
    .tag.right { left: auto; right: 3px; top: 3px; bottom: auto; }
    .seg.dl input:checked + span { background: #2c2852; box-shadow: inset 0 0 0 1px #8a7dff; }
    .big.dl { color: #b3aaff; }
    .sortrow { justify-content: space-between; }
    .sortrow input { width: 64px; }
    .empty-state p { margin: 0 0 6px; }
    .q { font-weight: 700; margin: 12px 0 6px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chips label { cursor: pointer; }
    .chips input { position: absolute; opacity: 0; pointer-events: none; }
    .chips span { display: inline-block; padding: 6px 10px; border-radius: 99px; border: 1px solid #3a3a44; color: #c9c9d1; font-size: 12px; font-weight: 600; }
    .chips input:checked + span { background: #3a2427; border-color: #e5484d; color: #fff; }
    .big-chips span { padding: 8px 12px; font-size: 13px; display: inline-flex; align-items: center; gap: 6px; }
    .tick { width: 14px; height: 14px; border-radius: 4px; border: 1.5px solid #6b6b76; display: inline-block; }
    .chips input:checked + span .tick { background: #e5484d; border-color: #e5484d; box-shadow: inset 0 0 0 2px #3a2427; }
    .chips input:focus-visible + span { outline: 2px solid #8a7dff; outline-offset: 1px; }
    .range { margin-top: 8px; gap: 10px; }
    .chips + .filters, .range + .q { margin-top: 12px; }
    .sentence { margin: 12px 0; padding: 10px 12px; border-radius: 10px; background: #17171a; border-left: 3px solid #e5484d; font-weight: 600; line-height: 1.45; }
    .confirm { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
    .confirm input { font-weight: 700; letter-spacing: .08em; flex: 1; min-width: 0; }
    .confirm-row { display: flex; gap: 6px; }
    .fill { display: inline-flex; align-items: center; gap: 5px; padding: 6px 10px; font-size: 12px; }
    .actions { display: flex; gap: 8px; }
    .actions .btn { flex: 1; }
    .now { display: flex; gap: 10px; align-items: center; min-height: 48px; }
    .now img { width: 48px; height: 48px; border-radius: 8px; object-fit: cover; flex: none; }
    .now div { display: flex; flex-direction: column; min-width: 0; }
    .now span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; }
    #s-run .bar > i { background: #e5484d; }
    #s-run .bar > i.busy { width: 35% !important; animation: slide 1.2s ease-in-out infinite; }
    @keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(290%); } }
    .quick { margin-top: 14px; border: 1px solid #4a2a2e; border-radius: 10px; padding: 10px 12px; }
    .quick summary { cursor: pointer; font-weight: 700; color: #ffb4b4; }
    .quick p { font-size: 12px; margin: 8px 0; }
    .quick .confirm-row { margin-bottom: 8px; }
    .quick input { font: inherit; font-weight: 700; letter-spacing: .08em; flex: 1; min-width: 0; }
    .spread { justify-content: space-between; }
    .done-icon { width: 52px; height: 52px; margin: 6px auto 8px; border-radius: 50%; display: grid; place-items: center; font-size: 26px; font-weight: 800; }
    .done-icon.good { background: #1f3d2b; color: #46c37b; }
    .done-icon.warn { background: #3d331f; color: #f5a623; }
    .failed { margin: 8px 0 12px; display: grid; gap: 4px; }
    .fail { color: #ffb4b4; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    [hidden] { display: none !important; }
  `;

  let host = null;
  let shadow = null;
  let site = null;
  const state = { dl: null, del: null };

  const h = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  const $ = (sel) => shadow.querySelector(sel);

  let mode = 'download';
  const DELETE_SITES = ['x', 'instagram'];
  const TITLES = {
    download: { title: 'Bulk download', sub: 'Save a whole profile, story or highlight' },
    delete: { title: 'Clean up my account', sub: 'Remove your own posts and activity' },
  };

  /** Open one tool: 'download' (save everything) or 'delete' (remove your own content). */
  function open(siteName, toolMode = 'download') {
    site = siteName;
    mode = toolMode === 'delete' && DELETE_SITES.includes(site) ? 'delete' : 'download';
    if (!host || !host.isConnected) build();
    host.style.display = '';
    const panel = $('.panel');
    panel.dataset.mode = mode;
    panel.setAttribute('aria-label', `Pluck ${TITLES[mode].title}`);
    $('#title').textContent = TITLES[mode].title;
    $('#subtitle').textContent = TITLES[mode].sub;
    $('#dl').hidden = mode !== 'download';
    $('#del').hidden = mode !== 'delete';
    if (mode === 'download') renderDownload();
    else renderDelete();
  }

  function build() {
    host = document.createElement('pluck-panel');
    host.style.cssText = 'all: initial;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS}</style>`;
    shadow.appendChild(
      h(`<section class="panel" role="dialog">
        <header>
          <span class="badge" aria-hidden="true"></span>
          <div class="titles"><strong id="title"></strong><span id="subtitle" class="muted"></span></div>
          <button class="x" type="button" aria-label="Close">×</button>
        </header>
        <div class="body"><div id="dl"></div><div id="del" hidden></div></div>
      </section>`)
    );
    document.documentElement.appendChild(host);
    for (const ev of ['keydown', 'keyup', 'keypress']) shadow.addEventListener(ev, (e) => e.stopPropagation());
    shadow.addEventListener('keydown', (e) => e.key === 'Escape' && close());
    $('.x').addEventListener('click', close);
  }

  function close() {
    if (state.dl && state.dl.signal) state.dl.signal.stop();
    if (state.del && state.del.signal) state.del.signal.stop();
    if (host) host.style.display = 'none';
  }

  // ------------------------------------------------------- download tab ---
  const WHEN_OPTIONS = [
    ['all', 'Any time'],
    ['30', 'Older than 1 month'],
    ['90', 'Older than 3 months'],
    ['180', 'Older than 6 months'],
    ['365', 'Older than 1 year'],
    ['range', 'Between two dates…'],
  ];
  const DELETE_ORDERS = [
    ['oldest', 'Oldest first'],
    ['newest', 'Newest first'],
    ['least-liked', 'Least liked'],
    ['most-liked', 'Most liked'],
    ['least-viewed', 'Least viewed'],
    ['most-viewed', 'Most viewed'],
  ];
  const ORDER_SORT = Pluck.bulk.collect.SORTS;
  const SCAN_LIMIT = 5000;

  function renderDownload() {
    const box = $('#dl');
    const C = Pluck.bulk.collect;
    const U = Pluck.util;
    const detected = C.detect(site);
    const target = detected.kind === 'none' ? { site, kind: 'feed', label: 'Media loaded in this tab' } : detected;
    box.textContent = '';
    const isReddit = site === 'reddit';
    const isProfile = target.kind === 'profile';
    const orders = U.mediaOrders(site);
    const sortLabels = orders.map(order => [order.key, order.label]);
    const findLabel = target.kind === 'feed' ? 'Refresh loaded posts' : null;
    const isStory = target.kind === 'stories' || target.kind === 'highlight';
    box.appendChild(
      h(`<div>
        <div class="who"><span class="muted">From</span><strong id="dl-target"></strong></div>
        <div class="seg dl" role="radiogroup" aria-label="What to save">
          <label><input type="radio" name="kind" value="all" checked><span>Everything</span></label>
          <label><input type="radio" name="kind" value="videos"><span>Videos</span></label>
          <label><input type="radio" name="kind" value="photos"><span>Photos</span></label>
        </div>
        <div class="row sortrow">
          <label>When <select id="f-when">${WHEN_OPTIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
        </div>
        <div class="row range" id="f-range" hidden>
          <label>From <input type="date" id="f-from"></label>
          <label>to <input type="date" id="f-to"></label>
        </div>
        <div class="row sortrow">
          <label>Sort by <select id="f-sort">${sortLabels.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
          <label>Top <input type="number" id="f-limit" min="1" placeholder="all"></label>
        </div>
        <p class="hint muted" id="sort-hint" hidden></p>
        <details class="filters" ${!isStory && site !== 'x' ? 'hidden' : ''}>
          <summary>More filters <span id="dl-fsum" class="muted"></span></summary>
          ${site === 'x' && isProfile ? '<div class="row"><label><input type="checkbox" id="f-reposts"> Include reposts</label></div>' : ''}
          ${site === 'x' ? '<div class="row"><label><input type="checkbox" id="f-noreplies"> Skip replies</label></div>' : ''}
          ${isStory ? `<div class="row"><label><input type="checkbox" id="f-walk" checked> Step through all ${target.kind === 'highlight' ? 'highlights' : 'stories'}</label></div>${target.kind === 'highlight' ? '<div class="row"><label><input type="checkbox" id="f-allhl" checked> Every loaded highlight</label></div>' : ''}` : ''}
        </details>
        <div class="headline"><span class="big dl" id="dl-count">0</span><span id="dl-sub">files found</span></div>
        <div class="thumbs" id="dl-thumbs"></div>
        <div class="bar" hidden><i></i></div>
        <div class="actions">
          <button class="btn" id="dl-find" type="button">${findLabel || (isStory ? 'Find stories' : 'Find more (scroll)')}</button>
          <button class="btn" id="dl-stop" type="button" hidden>Stop</button>
          <button class="btn primary" id="dl-go" type="button" disabled>Download</button>
        </div>
        <p class="hint muted">${findLabel ? 'Scroll the feed, then refresh to include newly loaded media.' : 'Find more scans for additional posts before applying the limit. Keep this tab open while it works.'}</p>
      </div>`)
    );
    $('#dl-target').textContent = target.label;

    const kind = () => box.querySelector('input[name="kind"]:checked').value;
    const filters = () => ({
      photos: kind() !== 'videos',
      videos: kind() !== 'photos',
      sort: $('#f-sort').value,
      reposts: !!($('#f-reposts') && $('#f-reposts').checked),
      noReplies: !!($('#f-noreplies') && $('#f-noreplies').checked),
      walk: !!($('#f-walk') && $('#f-walk').checked),
      allHighlights: !!($('#f-allhl') && $('#f-allhl').checked),
      ...whenDates(),
      limit: Math.max(0, Math.floor(Number($('#f-limit').value) || 0)),
    });

    /** "Older than N days" -> posts up to that day; "Between" -> both dates. */
    const whenDates = () => {
      const w = $('#f-when').value;
      if (w === 'range') return { from: $('#f-from').value || null, to: $('#f-to').value || null };
      if (w === 'all') return { from: null, to: null };
      const d = new Date();
      d.setDate(d.getDate() - Number(w) - 1);
      return { from: null, to: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
    };

    let selection = [];
    const metric = (post, sort) => {
      if (/viewed/.test(sort) && post.views != null) return `▶ ${U.compactNumber(post.views)}`;
      if (/liked/.test(sort) && post.likes != null) return isReddit ? `${U.compactNumber(post.likes)} points` : `♥ ${U.compactNumber(post.likes)}`;
      if (sort.endsWith('commented') && post.comments != null) return `💬 ${U.compactNumber(post.comments)}`;
      return '';
    };

    let drawTimer = 0;
    const draw = () => {
      drawTimer = 0;
      const f = filters();
      selection = C.select(C.matching(target, f), f);
      const files = selection.reduce((n, x) => n + x.indices.length, 0);
      $('#dl-count').textContent = String(files);
      $('#dl-sub').textContent = `file${files === 1 ? '' : 's'} in ${selection.length} post${selection.length === 1 ? '' : 's'}`;
      const go = $('#dl-go');
      if (!state.dl || !state.dl.jobId || state.dl.finished) {
        go.disabled = !files;
        go.textContent = files ? `Download ${files}` : 'Download';
      }
      // Sorting by a number the site did not send is meaningless: say so.
      const field = orders.find(order => order.key === f.sort)?.field;
      const missing = field === 'files' ? 0 : selection.filter(({ post }) => post[field] == null).length;
      const hint = $('#sort-hint');
      hint.hidden = !missing;
      const term = { views: 'views', takenAt: 'dates', comments: 'comments', likes: isReddit ? 'scores' : 'likes' }[field];
      if (missing) hint.textContent = missing === selection.length
        ? `No ${term} available for these posts. Showing loaded order.`
        : `${missing} with unknown ${term} listed last.`;
      $('#f-range').hidden = $('#f-when').value !== 'range';
      const parts = [];
      if (f.reposts) parts.push('reposts');
      if (f.noReplies) parts.push('no replies');
      $('#dl-fsum').textContent = parts.length ? `· ${parts.join(', ')}` : '';
      // Preview of what will be saved, in order.
      const grid = $('#dl-thumbs');
      grid.textContent = '';
      for (const { post, indices } of selection.slice(0, 30)) {
        const it = post.items[indices[0]];
        const tile = document.createElement('a');
        tile.className = 'tile';
        tile.title = post.caption || post.id;
        const src = it.thumb || (it.type === 'image' ? it.url : '');
        if (src) {
          const img = document.createElement('img');
          img.src = src;
          img.alt = '';
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          tile.appendChild(img);
        }
        const m = metric(post, f.sort);
        if (m) tile.appendChild(h(`<span class="tag"></span>`)).textContent = m;
        if (it.type === 'video' && !m) tile.appendChild(h('<span class="tag">▶</span>'));
        if (indices.length > 1) tile.appendChild(h(`<span class="tag right">${indices.length}</span>`));
        grid.appendChild(tile);
      }
      if (selection.length > 30) grid.appendChild(h(`<span class="tile more">+${selection.length - 30}</span>`));
    };
    const redraw = () => drawTimer || (drawTimer = setTimeout(draw, 120));
    draw();
    // Filter changes must update the preview before a click, even in a
    // background tab where the browser throttles timers.
    const updateFilters = () => {
      clearTimeout(drawTimer);
      draw();
    };
    box.querySelectorAll('select, input:not([type="radio"]):not([type="checkbox"])').forEach(i => i.addEventListener('input', updateFilters));
    box.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach(i => i.addEventListener('change', updateFilters));

    $('#dl-find').addEventListener('click', async () => {
      const signal = A.createSignal();
      state.dl = { signal };
      $('#dl-find').disabled = true;
      $('#dl-find').textContent = 'Scrolling…';
      $('#dl-stop').hidden = false;
      $('#dl-stop').onclick = () => signal.stop();
      try {
        await C.collect(target, filters(), signal, redraw);
      } finally {
        $('#dl-find').disabled = false;
        $('#dl-find').textContent = findLabel || (isStory ? 'Find stories' : 'Find more (scroll)');
        $('#dl-stop').hidden = true;
        draw();
      }
    });

    $('#dl-go').addEventListener('click', async () => {
      // Download the same snapshot shown in the preview. The feed may have
      // changed while the user was reviewing a ranked selection.
      if (drawTimer) {
        clearTimeout(drawTimer);
        draw();
      }
      if (!selection.length) return;
      const selected = selection.slice();
      const go = $('#dl-go');
      go.disabled = true;
      // Grid reels carry no video address: fetch those first, 2 at a time.
      const todo = selected.filter((x) => x.indices.some((i) => x.post.items[i].pending));
      let fetched = 0;
      const work = todo.slice();
      const worker = async () => {
        while (work.length) {
          const x = work.shift();
          const full = await Pluck.completePost(x.post);
          if (full !== x.post) x.post = full;
          fetched++;
          go.textContent = `Getting video links ${fetched}/${todo.length}…`;
          await A.jitter(150, 350);
        }
      };
      if (todo.length) await Promise.all([worker(), worker()]);
      let skipped = 0;
      const entries = [];
      for (const { post, indices } of selected) {
        const items = indices.map((i) => ({ ...post.items[i], index: i })).filter((it) => (it.pending ? (skipped++, false) : true));
        if (items.length) entries.push({ post: { site: post.site, id: post.id, author: post.author, caption: post.caption, takenAt: post.takenAt, total: post.items.length, source: post.source }, items });
      }
      if (!entries.length) {
        go.textContent = 'Could not get the videos';
        go.disabled = false;
        return;
      }
      const res = await chrome.runtime.sendMessage({ type: 'download-batch', entries }).catch(() => null);
      if (!res || !res.ok) {
        go.textContent = 'Could not start';
        go.disabled = false;
        return;
      }
      state.dl = { jobId: res.jobId, total: res.total, skipped };
      $('.bar').hidden = false;
      $('.bar > i').style.width = '0%';
      go.textContent = `Saving 0 of ${res.total}…`;
    });
  }

  function onBatchProgress(msg) {
    if (!shadow || !state.dl || state.dl.jobId !== msg.jobId) return;
    const pct = msg.total ? Math.round(((msg.done + msg.failed) / msg.total) * 100) : 0;
    $('.bar > i').style.width = `${pct}%`;
    const go = $('#dl-go');
    const extra = (msg.failed ? ` · ${msg.failed} failed` : '') + (state.dl.skipped ? ` · ${state.dl.skipped} unavailable` : '');
    if (msg.done + msg.failed >= msg.total) {
      state.dl.finished = true;
      go.disabled = false;
      go.textContent = `✓ Saved ${msg.done}${extra}`;
      setTimeout(() => {
        if (state.dl && state.dl.finished) go.textContent = 'Download again';
      }, 4000);
    } else {
      go.textContent = `Saving ${msg.done} of ${msg.total}…${extra}`;
    }
  }

  // --------------------------------------------------------- delete tab ---
  // ------------------------------------------------------- delete tool ---
  // Three calm steps instead of a log: 1. choose, 2. preview, 3. delete.
  const NOUNS = {
    x: { posts: ['post', 'posts'], reposts: ['repost', 'reposts'], likes: ['like', 'likes'] },
    instagram: { posts: ['post', 'posts'], stories: ['story', 'stories'] },
  };
  const SKIP_TEXT = {
    pinned: 'your pinned post',
    'in keep list': 'on your keep list',
    'outside dates': 'outside your dates',
    'date unknown': 'date not known yet',
    'not your post': 'not yours',
    'beyond your top': 'beyond your top pick',
  };

  function renderDelete() {
    const box = $('#del');
    const R = Pluck.bulk.remove;
    const me = site === 'x' ? R.xMe() : R.igMe();
    // X: tick any mix. Instagram: posts and stories live on different screens, so pick one.
    const multi = site === 'x';
    const kindsList =
      site === 'x'
        ? [['posts', 'Posts'], ['replies', 'Replies'], ['reposts', 'Reposts'], ['likes', 'Likes']]
        : [['posts', 'Posts & reels'], ['stories', 'Stories']];
    const WORDS = { posts: ['post', 'posts'], replies: ['reply', 'replies'], reposts: ['repost', 'reposts'], likes: ['like', 'likes'], stories: ['story', 'stories'] };
    const word = (k, n) => WORDS[k][n === 1 ? 0 : 1];
    const breakdown = (items) => {
      const by = {};
      for (const it of items) by[it.kind] = (by[it.kind] || 0) + 1;
      return Object.entries(by).map(([k, n]) => `${n} ${word(k, n)}`).join(' · ');
    };

    box.textContent = '';
    box.appendChild(
      h(`<div>
        <section id="s-choose">
          <div class="who"><span class="muted">Account</span><strong id="me"></strong></div>
          <div class="q">What do you want to delete?${multi ? ' <span class="muted">Pick one or more</span>' : ''}</div>
          <div class="chips big-chips" role="${multi ? 'group' : 'radiogroup'}" aria-label="What to delete">
            ${kindsList.map(([v, l], i) => `<label><input type="${multi ? 'checkbox' : 'radio'}" name="kind" value="${v}" ${i === 0 ? 'checked' : ''}><span>${multi ? '<i class="tick"></i>' : ''}${l}</span></label>`).join('')}
          </div>
          <div id="where" class="where"></div>
          <div class="row sortrow">
            <label>When <select id="d-when">${WHEN_OPTIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
          </div>
          <div class="row range" id="range" hidden>
            <label>From <input type="date" id="d-from"></label>
            <label>to <input type="date" id="d-to"></label>
          </div>
          <div class="row sortrow">
            <label>Order <select id="d-order">${DELETE_ORDERS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
            <label>Top <input type="number" id="d-top" min="1" placeholder="all"></label>
          </div>
          <details class="filters">
            <summary>Protect some posts <span id="f-summary" class="muted"></span></summary>
            <label class="block">Never delete these <span class="muted">— paste links or highlight names, one per line</span>
              <textarea id="d-keep" placeholder="${site === 'x' ? 'https://x.com/you/status/1234567890123' : 'https://www.instagram.com/p/AbCdEfGhIjK/'}"></textarea></label>
            <div class="row"><label><input type="checkbox" id="d-pinned" checked> ${site === 'x' ? 'Keep my pinned post' : 'Keep my pinned posts'}</label></div>
            <div class="row"><label><input type="checkbox" id="d-save"> Download a copy before deleting</label></div>
            <div class="row"><label>Speed <select id="d-speed">${site === 'instagram' ? '<option value="normal" selected>Fast (recommended)</option><option value="safe">Careful</option>' : '<option value="safe" selected>Safe (recommended)</option><option value="normal">Faster</option>'}</select></label></div>
          </details>
          <p class="sentence" id="sentence"></p>
          <button class="btn primary wide" id="d-find" type="button">Preview what will be deleted</button>
          <p class="hint muted">Nothing is deleted yet. Next you'll see every item, and only then choose to delete.</p>
          <details class="quick">
            <summary>Skip the preview — delete right away</summary>
            <p class="muted">Faster for big clean-ups: Pluck deletes each matching item as it finds it, from newest down. "Order" doesn't apply here.</p>
            <div class="confirm-row">
              <input type="text" id="q-confirm" autocomplete="off" spellcheck="false" placeholder="Type DELETE" aria-label="Type DELETE to confirm">
              <button class="btn fill" id="q-fill" type="button" title="Fill in DELETE for me">
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M16 1H6a2 2 0 0 0-2 2v12h2V3h10V1zm3 4H10a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H10V7h9v14z"/></svg>
                Paste
              </button>
            </div>
            <button class="btn danger wide" id="q-go" type="button" disabled>Delete now, no preview</button>
          </details>
        </section>

        <section id="s-preview" hidden>
          <div class="headline"><span class="big" id="p-count">0</span><span id="p-label"></span></div>
          <p class="muted" id="p-kept"></p>
          <div class="thumbs" id="p-thumbs"></div>
          <div class="confirm" id="p-confirm">
            <label for="d-confirm">Type <b>DELETE</b> to confirm</label>
            <div class="confirm-row">
              <input type="text" id="d-confirm" autocomplete="off" spellcheck="false" placeholder="DELETE">
              <button class="btn fill" id="d-fill" type="button" title="Fill in DELETE for me">
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M16 1H6a2 2 0 0 0-2 2v12h2V3h10V1zm3 4H10a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H10V7h9v14z"/></svg>
                Paste
              </button>
            </div>
          </div>
          <div class="actions">
            <button class="btn" id="p-back" type="button">Back</button>
            <button class="btn danger" id="p-go" type="button" disabled></button>
          </div>
          <p class="hint muted">This can't be undone. Pluck clicks the site's own Delete buttons, slowly, like a person.</p>
        </section>

        <section id="s-run" hidden>
          <div class="now"><img id="r-thumb" alt=""><div><strong id="r-title">Deleting…</strong><span class="muted" id="r-sub"></span></div></div>
          <div class="bar"><i id="r-bar"></i></div>
          <div class="row spread"><span class="muted" id="r-count"></span><span class="muted" id="r-eta"></span></div>
          <div class="actions">
            <button class="btn" id="r-pause" type="button">Pause</button>
            <button class="btn" id="r-stop" type="button">Stop</button>
          </div>
        </section>

        <section id="s-done" hidden>
          <div class="done-icon" id="d-icon">✓</div>
          <div class="headline center"><strong id="d-title"></strong></div>
          <p class="muted center" id="d-sub"></p>
          <div id="d-failed" class="failed"></div>
          <button class="btn primary wide" id="d-again" type="button">Done</button>
        </section>
      </div>`)
    );
    $('#me').textContent = me ? `@${me}` : 'Not detected — open your own profile';

    const top = () => Math.max(0, Number($('#d-top').value) || 0); // 0 = all
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const nice = (v) => new Date(`${v}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    /** Turn the plain choice into the engine's date limits (before is exclusive). */
    const dateRange = () => {
      const age = $('#d-when').value;
      if (age === 'all') return { before: null, after: null };
      if (age === 'range') {
        const from = $('#d-from').value || null;
        const to = $('#d-to').value;
        let before = null;
        if (to) {
          const d = new Date(`${to}T00:00`);
          d.setDate(d.getDate() + 1);
          before = iso(d);
        }
        return { after: from, before };
      }
      const d = new Date();
      d.setDate(d.getDate() - Number(age));
      return { before: iso(d), after: null };
    };
    /** One plain sentence that says exactly what will happen. */
    const sentence = () => {
      const m = mode();
      const k = kinds();
      if (!k.length) return 'Pick at least one thing to delete.';
      const names = k.map((x) => ({ posts: site === 'x' ? 'posts' : 'posts and reels', replies: 'replies', reposts: 'reposts', likes: 'likes', stories: 'stories'})[x]);
      const what = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
      const age = $('#d-when').value;
      let when = '';
      if (age === 'range') {
        const f = $('#d-from').value;
        const t = $('#d-to').value;
        when = f && t ? ` from ${nice(f)} to ${nice(t)}` : f ? ` from ${nice(f)} onward` : t ? ` up to ${nice(t)}` : '';
      } else if (age !== 'all') {
        const label = { 30: '1 month', 90: '3 months', 180: '6 months', 365: '1 year' }[age];
        when = ` older than ${label} (before ${nice(dateRange().before)})`;
      }
      const n = top();
      const order = $('#d-order').value;
      const orderWord = { oldest: 'oldest', newest: 'newest', 'least-liked': 'least-liked', 'most-liked': 'most-liked', 'least-viewed': 'least-viewed', 'most-viewed': 'most-viewed' }[order];
      const keep = Pluck.bulk.remove.parseKeepList($('#d-keep').value).size;
      const protect = [];
      if (keep) protect.push(`${keep} you protected`);
      if ($('#d-pinned') && $('#d-pinned').checked && k.includes('posts')) protect.push(site === 'x' ? 'your pinned post' : 'your pinned posts');
      const verb = k.length === 1 && m === 'likes' ? 'Remove' : k.length === 1 && m === 'reposts' ? 'Undo' : 'Delete';
      const head = n ? `${verb} your ${n} ${orderWord} ${what}` : `${verb} all your ${what}`;
      return `${head}${when}.${protect.length ? ` Keeps ${protect.join(' and ')}.` : ''}`;
    };

    const show = (id) => ['s-choose', 's-preview', 's-run', 's-done'].forEach((x) => ($(`#${x}`).hidden = x !== id));
    const kinds = () => [...box.querySelectorAll('input[name="kind"]:checked')].map((i) => i.value);
    const mode = () => kinds()[0] || 'posts';
    /** Which page each part runs on: X timeline items together, likes separately. */
    const viewOrder = () => site === 'instagram' && /viewed/.test($('#d-order').value);
    const phases = () => {
      const k = kinds();
      if (site !== 'x') {
        if (!k.length) return [];
        // Instagram shows view counts only on the Reels tab, so go there by ourselves.
        return k[0] === 'posts' && viewOrder() ? [{ mode: 'posts', path: `/${me}/reels/` }] : [{ mode: k[0] }];
      }
      const out = [];
      const tl = k.filter((x) => x !== 'likes');
      if (tl.length) out.push({ mode: 'timeline', kinds: tl, path: `/${me}/with_replies` });
      if (k.includes('likes')) out.push({ mode: 'likes', path: '/i/history/likes' });
      return out;
    };
    /** Run every phase in turn, moving between pages without reloading. */
    const runPhases = async (extra, signal, onEvent) => {
      let total = 0;
      const cap = extra.max || options().max;
      for (const ph of phases()) {
        if (signal.stopped) break;
        if (ph.path && !(await R.goTo(ph.path))) throw new Error(`Couldn't open ${ph.mode === 'likes' ? 'your Likes' : 'your profile'}. Open it and try again.`);
        const left = cap - total;
        if (left <= 0) break;
        await R.run(options({ ...extra, mode: ph.mode, kinds: ph.kinds, max: left }), signal, (e) => {
          if (e.type === 'item') {
            total++;
            onEvent({ ...e, done: total });
          } else if (e.type !== 'done') onEvent(e);
        });
      }
      return total;
    };
    const options = (extra = {}) => ({
      site,
      mode: mode(),
      kinds: kinds(),
      speed: $('#d-speed').value,
      viewOrder: viewOrder(),
      max: SCAN_LIMIT,
      ...dateRange(),
      keep: $('#d-keep').value,
      keepPinned: !$('#d-pinned') || $('#d-pinned').checked,
      saveFirst: $('#d-save').checked,
      ...extra,
    });

    // ---- step 1: choose
    const updateChoose = () => {
      const where = $('#where');
      where.textContent = '';
      let ok;
      if (multi) {
        ok = !!me && kinds().length > 0;
        if (!me) where.textContent = 'Sign in to X first.';
        else if (ok) where.appendChild(h('<span class="ok">✓ Pluck opens the right pages by itself</span>'));
      }
      const auto = viewOrder() && mode() === 'posts';
      const req = multi ? null : R.requiredPage(site, mode(), me || 'you', viewOrder());
      if (!multi) ok = !!me && (auto || R.onRequiredPage(req));
      if (auto && ok) where.appendChild(h('<span class="ok">✓ Pluck will use your Reels tab, where Instagram shows view counts. Photos have no views, so they are not included.</span>'));
      else if (!multi && ok) where.appendChild(h('<span class="ok">✓ Ready on this page</span>'));
      else if (!multi && req) {
        const go = h('<button class="btn wide" type="button"></button>');
        go.textContent = `Go to ${req.label}`;
        go.addEventListener('click', () => {
          const link = document.querySelector(`a[href="${req.path}"], a[href="${req.path}/"]`);
          if (link) {
            link.click();
            setTimeout(updateChoose, 1200);
          } else location.assign(req.path);
        });
        where.appendChild(go);
      }
      $('#d-find').disabled = !ok;
      $('#range').hidden = $('#d-when').value !== 'range';
      const keep = Pluck.bulk.remove.parseKeepList($('#d-keep').value).size;
      $('#f-summary').textContent = keep ? `· ${keep} protected` : '';
      $('#sentence').textContent = sentence();
    };
    box.querySelectorAll('#s-choose input, #s-choose select, #s-choose textarea').forEach((i) => {
      i.addEventListener('input', updateChoose);
      i.addEventListener('change', updateChoose);
    });
    updateChoose();

    // ---- step 2: preview (a dry run that collects what it finds)
    let found = [];
    /**
     * Look through the account (nothing is deleted), then order what matched
     * and keep the top N. The preview and "delete without preview" both use
     * this, so both always pick exactly the same posts.
     */
    async function scanMatches(signal, onFound) {
      let list = [];
      const skipped = {};
      await runPhases({ dryRun: true }, signal, (e) => {
        if (e.type === 'item') {
          list.push(e);
          onFound(list.length);
        } else if (e.type === 'skip') skipped[e.reason] = (skipped[e.reason] || 0) + 1;
      });
      window.scrollTo({ top: 0 });
      const order = $('#d-order').value;
      const sorter = ORDER_SORT[order];
      // Ordering by views or likes: anything whose count Pluck couldn't read is
      // left out instead of guessed, so it never lands in "least viewed" by mistake.
      const stat = /viewed/.test(order) ? 'views' : /liked/.test(order) ? 'likes' : null;
      if (stat) {
        const unknown = list.filter((f) => Pluck.util.metricValue(f[stat]) == null).length;
        if (unknown) {
          skipped[`${stat === 'views' ? 'view' : 'like'} count unknown`] = unknown;
          list = list.filter((f) => Pluck.util.metricValue(f[stat]) != null);
        }
      }
      if (sorter) list.sort(sorter);
      const n = top();
      if (n && list.length > n) {
        skipped['beyond your top'] = list.length - n;
        list = list.slice(0, n);
      }
      return { list, skipped };
    }

    $('#d-find').addEventListener('click', async () => {
      const signal = A.createSignal();
      state.del = { signal };
      $('#d-find').disabled = true;
      $('#d-find').textContent = 'Looking through your account…';
      found = [];
      let skipped = {};
      try {
        ({ list: found, skipped } = await scanMatches(signal, (n) => ($('#d-find').textContent = `Looking… ${n} found so far`)));
      } catch (err) {
        $('#where').textContent = err.message || String(err);
      }
      $('#d-find').textContent = 'Preview what will be deleted';
      $('#d-find').disabled = false;
      if (!found.length && !Object.keys(skipped).length) return;
      renderPreview(skipped);
      show('s-preview');
    });

    function renderPreview(skipped) {
      const m = mode();
      $('#p-count').textContent = found.length;
      $('#p-label').textContent = found.length ? `${found.length === 1 ? 'item' : 'items'} will be deleted: ${breakdown(found)}` : 'Nothing matches your choices';
      const kept = Object.entries(skipped).map(([r, n]) => `${n} ${SKIP_TEXT[r] || r}`);
      $('#p-kept').textContent = kept.length ? `Kept: ${kept.join(' · ')}` : '';
      const grid = $('#p-thumbs');
      grid.textContent = '';
      for (const f of found.slice(0, 60)) {
        const a = document.createElement('a');
        a.className = 'tile';
        if (f.url) {
          a.href = f.url;
          a.target = '_blank';
          a.rel = 'noopener';
        }
        a.title = f.text || f.id;
        if (f.thumb) {
          const img = document.createElement('img');
          img.src = f.thumb;
          img.alt = '';
          img.referrerPolicy = 'no-referrer';
          a.appendChild(img);
        } else {
          a.classList.add('text');
          a.textContent = f.text || 'Post';
        }
        grid.appendChild(a);
      }
      if (found.length > 60) grid.appendChild(h(`<span class="tile more">+${found.length - 60}</span>`));
      $('#d-confirm').value = '';
      $('#p-confirm').hidden = !found.length;
      const go = $('#p-go');
      go.hidden = !found.length;
      go.textContent = `Delete ${found.length === 1 ? 'this item' : `these ${found.length}`}`;
      go.disabled = true;
    }
    $('#d-confirm').addEventListener('input', () => ($('#p-go').disabled = $('#d-confirm').value.trim().toUpperCase() !== 'DELETE'));
    $('#d-fill').addEventListener('click', () => {
      $('#d-confirm').value = 'DELETE';
      $('#d-confirm').dispatchEvent(new Event('input'));
      $('#p-go').focus();
    });
    $('#p-back').addEventListener('click', () => show('s-choose'));

    // ---- step 3: delete exactly what was previewed
    $('#p-go').addEventListener('click', () => {
      if ($('#d-confirm').value.trim().toUpperCase() !== 'DELETE' || !found.length) return;
      startDelete(found);
    });

    // ---- or: skip the preview and delete while scanning
    const quickReady = () => ($('#q-go').disabled = !kinds().length || $('#q-confirm').value.trim().toUpperCase() !== 'DELETE');
    $('#q-confirm').addEventListener('input', quickReady);
    $('#q-fill').addEventListener('click', () => {
      $('#q-confirm').value = 'DELETE';
      quickReady();
      $('#q-go').focus();
    });
    // Without a preview Pluck still looks first, so your Order and Top are
    // respected exactly (e.g. the 20 least viewed), then deletes just those.
    $('#q-go').addEventListener('click', async () => {
      if ($('#q-confirm').value.trim().toUpperCase() !== 'DELETE') return;
      $('#q-confirm').value = '';
      quickReady();
      const signal = A.createSignal();
      state.del = { signal };
      const btn = $('#q-go');
      btn.textContent = 'Finding what matches…';
      let list = [];
      try {
        ({ list } = await scanMatches(signal, (n) => (btn.textContent = `Finding what matches… ${n} looked at`)));
      } catch (err) {
        $('#where').textContent = err.message || String(err);
      }
      btn.textContent = 'Delete now, no preview';
      if (signal.stopped) return;
      if (!list.length) {
        found = [];
        renderPreview({});
        show('s-preview');
        return;
      }
      startDelete(list);
    });

    /**
     * items: the previewed list (delete exactly these), or null to delete
     * everything that matches the choices, top to bottom, without a preview.
     */
    async function startDelete(items) {
      const direct = !items;
      const total = direct ? top() || null : items.length;
      const byId = new Map((items || []).map((f) => [f.id, f]));
      const failed = [];
      let done = 0;
      const started = Date.now();
      const signal = A.createSignal();
      state.del = { signal };
      show('s-run');
      $('#r-bar').style.width = '0%';
      $('#r-bar').classList.toggle('busy', !total);
      $('#r-count').textContent = total ? `0 of ${total}` : '0 deleted';
      $('#r-eta').textContent = '';
      $('#r-pause').textContent = 'Pause';
      let pausedAt = 0;
      $('#r-pause').onclick = () => {
        if (Date.now() - pausedAt < 600) return; // already handled on press
        pausedAt = Date.now();
        if (signal.paused) {
          signal.resume();
          $('#r-pause').textContent = 'Pause';
          $('#r-title').textContent = 'Deleting…';
        } else {
          signal.pause();
          $('#r-pause').textContent = 'Resume';
          $('#r-title').textContent = 'Paused';
        }
      };
      $('#r-stop').onclick = () => signal.stop();
      // Instagram's and X's open dialogs trap clicks outside them, so a plain
      // click on Stop could be swallowed. Catch the press first, on the window.
      const early = (e) => {
        const path = e.composedPath();
        if (path.includes($('#r-stop'))) {
          e.stopImmediatePropagation();
          e.preventDefault();
          signal.stop();
          $('#r-title').textContent = 'Stopping…';
        } else if (path.includes($('#r-pause')) && e.type === 'pointerdown') {
          e.stopImmediatePropagation();
          e.preventDefault();
          $('#r-pause').onclick();
        }
      };
      const offEarly = () => window.removeEventListener('pointerdown', early, true);
      window.addEventListener('pointerdown', early, true);
      const setNow = (e) => {
        const thumb = $('#r-thumb');
        thumb.hidden = !e.thumb;
        if (e.thumb) thumb.src = e.thumb;
        $('#r-sub').textContent = e.text || '';
      };
      let stoppedReason = '';
      const deleted = [];
      try {
        const opts = direct ? { dryRun: false, max: total || SCAN_LIMIT } : { dryRun: false, only: new Set(byId.keys()), list: items.map((f) => ({ id: f.id, thumb: f.thumb, text: f.text, url: f.url })), max: total };
        await runPhases(opts, signal, (e) => {
          if (e.type === 'item') deleted.push(e);
          if (e.type === 'working') {
            if (!signal.paused) $('#r-title').textContent = total ? `Deleting ${done + 1} of ${total}…` : `Deleting item ${done + 1}…`;
            setNow(e);
          } else if (e.type === 'item') {
            done = e.done;
            if (!total) {
              $('#r-count').textContent = `${done} deleted · ${breakdown(deleted)}`;
              return;
            }
            $('#r-bar').style.width = `${Math.round((done / total) * 100)}%`;
            $('#r-count').textContent = `${done} of ${total} deleted`;
            const per = (Date.now() - started) / done;
            const left = Math.round((per * (total - done)) / 1000);
            $('#r-eta').textContent = total <= done ? '' : left < 5 ? 'almost done' : `about ${left < 60 ? `${left}s` : `${Math.ceil(left / 60)} min`} left`;
          } else if (e.type === 'error') {
            failed.push({ ...(byId.get(e.id) || {}), id: e.id, message: e.message });
          } else if (e.type === 'rest') {
            $('#r-title').textContent = 'Short pause so the site doesn’t slow you down…';
          } else if (e.type === 'fallback') {
            $('#r-sub').textContent = 'Instagram refused the quick way, so Pluck is opening each post instead (slower).';
          } else if (e.type === 'background') {
            $('#r-sub').textContent = 'Working in the background. X loads new posts faster while this tab is open.';
          } else if (e.type === 'limit') {
            const until = Date.now() + e.ms;
            const tick = () => {
              const left = Math.max(0, Math.round((until - Date.now()) / 1000));
              if (left > 0 && !signal.stopped) {
                $('#r-title').textContent = `${site === 'x' ? 'X' : 'Instagram'} asked to slow down. Continuing in ${left}s…`;
                setTimeout(tick, 1000);
              }
            };
            tick();
          } else if (e.type === 'stopped') {
            stoppedReason = e.reason;
          }
        });
      } catch (err) {
        stoppedReason = err.message || String(err);
      }

      // ---- result
      show('s-done');
      offEarly();
      $('#r-bar').classList.remove('busy');
      const ok = done > 0 && !failed.length && (direct || done === total);
      $('#d-icon').textContent = ok ? '✓' : done ? '!' : '×';
      $('#d-icon').className = `done-icon ${ok ? 'good' : 'warn'}`;
      $('#d-title').textContent = done ? `${done} deleted` : 'Nothing was deleted';
      const notes = [];
      if (signal.stopped && (direct || done < total) && !stoppedReason) notes.push('You stopped it.');
      if (stoppedReason) notes.push(stoppedReason);
      const missing = direct ? 0 : total - done - failed.length;
      if (missing > 0 && !signal.stopped && !stoppedReason) notes.push(`${missing} couldn't be found on the page anymore.`);
      if (deleted.length) notes.unshift(`${breakdown(deleted)}.`);
      $('#d-sub').textContent = notes.join(' ');
      const list = $('#d-failed');
      list.textContent = '';
      if (failed.length) {
        list.appendChild(h(`<p class="muted">${failed.length} couldn't be deleted. Open them to delete by hand:</p>`));
        for (const f of failed.slice(0, 10)) {
          const a = document.createElement('a');
          a.className = 'fail';
          a.href = f.url || '#';
          a.target = '_blank';
          a.rel = 'noopener';
          a.textContent = f.text || f.id;
          list.appendChild(a);
        }
      }
      $('#d-again').onclick = () => show('s-choose');
    }
  }

  Pluck.panel = { open, close, onBatchProgress };
})(globalThis);
