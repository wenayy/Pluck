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
      position: fixed; top: 12px; right: 12px; z-index: 2147483647; width: 360px; max-height: calc(100vh - 24px);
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
    .body { padding: 12px 14px 14px; overflow: auto; background: #222228; border-radius: 0 0 14px 14px; flex: 1; padding-top: 14px; }
    .target { padding: 8px 10px; border-radius: 8px; background: #2b2b33; margin-bottom: 10px; }
    .muted { color: #9b9ba6; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0; }
    label { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
    input[type="date"], input[type="number"], input[type="text"], textarea, select {
      font: inherit; color: #f1f1f4; background: #17171a; border: 1px solid #3a3a44; border-radius: 7px; padding: 5px 8px;
    }
    input[type="number"] { width: 80px; }
    textarea { width: 100%; min-height: 52px; resize: vertical; }
    input:focus-visible, textarea:focus-visible, select:focus-visible, button:focus-visible { outline: 2px solid #8a7dff; outline-offset: 1px; }
    .btn { font: inherit; font-weight: 600; cursor: pointer; border-radius: 8px; padding: 8px 14px; border: 1px solid #3a3a44; background: #2b2b33; color: #fff; }
    .btn:hover { border-color: #8a7dff; }
    .btn.primary { background: #8a7dff; border-color: #8a7dff; color: #0e0e12; }
    .btn.danger { background: #e5484d; border-color: #e5484d; color: #fff; }
    .btn[disabled] { opacity: .45; cursor: not-allowed; }
    .stat { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .bar { height: 6px; background: #17171a; border-radius: 99px; overflow: hidden; margin: 8px 0; }
    .bar > i { display: block; height: 100%; width: 0; background: #8a7dff; transition: width .2s; }
    .log { max-height: 140px; overflow: auto; font: 11px ui-monospace, Menlo, monospace; background: #17171a; border-radius: 8px; padding: 6px 8px; margin-top: 8px; }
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
    .thumbs { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; margin: 10px 0 12px; max-height: 230px; overflow: auto; }
    .tile { aspect-ratio: 1; border-radius: 6px; overflow: hidden; background: #17171a; display: grid; place-items: center; color: #b9b9c3; font-size: 10px; text-decoration: none; }
    .tile img { width: 100%; height: 100%; object-fit: cover; }
    .tile.text { padding: 4px; text-align: left; align-items: start; overflow: hidden; line-height: 1.3; }
    .tile.more { font-size: 13px; font-weight: 700; }
    .confirm { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
    .confirm input { font-weight: 700; letter-spacing: .08em; }
    .actions { display: flex; gap: 8px; }
    .actions .btn { flex: 1; }
    .now { display: flex; gap: 10px; align-items: center; min-height: 48px; }
    .now img { width: 48px; height: 48px; border-radius: 8px; object-fit: cover; flex: none; }
    .now div { display: flex; flex-direction: column; min-width: 0; }
    .now span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; }
    #s-run .bar > i { background: #e5484d; }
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
  function renderDownload() {
    const box = $('#dl');
    const target = Pluck.bulk.collect.detect(site);
    box.textContent = '';
    if (target.kind === 'none') {
      box.appendChild(
        h(`<div><p><strong>Open a profile, a story or a highlight.</strong></p>
          <p class="muted">Pluck then finds every photo and video on it. Examples: instagram.com/<i>name</i>, x.com/<i>name</i>/with_replies, threads.com/@<i>name</i>.</p></div>`)
      );
      return;
    }
    const isStory = target.kind === 'stories' || target.kind === 'highlight';
    box.appendChild(
      h(`<div>
        <div class="target"><span class="muted">Target</span><br><strong></strong></div>
        <div class="row">
          <label><input type="checkbox" id="f-photos" checked> Photos</label>
          <label><input type="checkbox" id="f-videos" checked> Videos</label>
          ${site === 'x' ? '<label><input type="checkbox" id="f-reposts"> Include reposts</label><label><input type="checkbox" id="f-noreplies"> Skip replies</label>' : ''}
        </div>
        ${isStory ? `<div class="row"><label><input type="checkbox" id="f-walk" checked> Step through all ${target.kind === 'highlight' ? 'highlights' : 'stories'}</label>${target.kind === 'highlight' ? '<label><input type="checkbox" id="f-allhl" checked> Every loaded highlight</label>' : ''}</div>` : ''}
        <fieldset><legend>Optional filters</legend>
          <div class="row"><label>From <input type="date" id="f-from"></label><label>To <input type="date" id="f-to"></label></div>
          <div class="row"><label>Max posts <input type="number" id="f-limit" min="1" placeholder="all"></label></div>
        </fieldset>
        <div class="row"><span class="stat" id="dl-count">0</span><span class="muted" id="dl-sub">files found</span></div>
        <div class="bar" hidden><i></i></div>
        <div class="row">
          <button class="btn" id="dl-find" type="button">${isStory ? 'Find stories' : 'Find media (auto-scroll)'}</button>
          <button class="btn primary" id="dl-go" type="button" disabled>Download</button>
          <button class="btn" id="dl-stop" type="button" hidden>Stop</button>
        </div>
        <p class="hint muted">Pluck scrolls the page for you, like a person would, and saves the best quality. Keep this tab open until it finishes.</p>
      </div>`)
    );
    box.querySelector('.target strong').textContent = target.label;

    const filters = () => ({
      photos: $('#f-photos').checked,
      videos: $('#f-videos').checked,
      reposts: !!($('#f-reposts') && $('#f-reposts').checked),
      noReplies: !!($('#f-noreplies') && $('#f-noreplies').checked),
      walk: !!($('#f-walk') && $('#f-walk').checked),
      allHighlights: !!($('#f-allhl') && $('#f-allhl').checked),
      from: $('#f-from').value || null,
      to: $('#f-to').value || null,
      limit: Number($('#f-limit').value) || 0,
    });

    let selection = [];
    const setCount = (p) => {
      $('#dl-count').textContent = String(p.files);
      $('#dl-sub').textContent = `files in ${p.posts} post${p.posts === 1 ? '' : 's'}`;
      $('#dl-go').disabled = !p.files;
      $('#dl-go').textContent = p.files ? `Download ${p.files}` : 'Download';
    };
    // Show what is already known before scrolling.
    selection = Pluck.bulk.collect.select(Pluck.bulk.collect.matching(target, filters()), filters());
    setCount({ posts: selection.length, files: selection.reduce((n, s) => n + s.indices.length, 0) });
    box.querySelectorAll('input').forEach((i) =>
      i.addEventListener('change', () => {
        selection = Pluck.bulk.collect.select(Pluck.bulk.collect.matching(target, filters()), filters());
        setCount({ posts: selection.length, files: selection.reduce((n, s) => n + s.indices.length, 0) });
      })
    );

    $('#dl-find').addEventListener('click', async () => {
      const signal = A.createSignal();
      state.dl = { signal };
      $('#dl-find').disabled = true;
      $('#dl-stop').hidden = false;
      $('#dl-stop').onclick = () => signal.stop();
      try {
        selection = await Pluck.bulk.collect.collect(target, filters(), signal, setCount);
      } finally {
        $('#dl-find').disabled = false;
        $('#dl-stop').hidden = true;
      }
    });

    $('#dl-go').addEventListener('click', async () => {
      const f = filters();
      selection = Pluck.bulk.collect.select(Pluck.bulk.collect.matching(target, f), f);
      const entries = selection.map(({ post, indices }) => ({
        post: { site: post.site, id: post.id, author: post.author, caption: post.caption, takenAt: post.takenAt, total: post.items.length, source: post.source },
        items: indices.map((i) => ({ ...post.items[i], index: i })),
      }));
      if (!entries.length) return;
      $('#dl-go').disabled = true;
      const res = await chrome.runtime.sendMessage({ type: 'download-batch', entries });
      if (!res || !res.ok) {
        $('#dl-sub').textContent = 'Could not start the download';
        return;
      }
      state.dl = { jobId: res.jobId, total: res.total };
      $('.bar').hidden = false;
      $('#dl-sub').textContent = `of ${res.total} saved`;
      $('#dl-count').textContent = '0';
    });
  }

  function onBatchProgress(msg) {
    if (!shadow || !state.dl || state.dl.jobId !== msg.jobId) return;
    const pct = msg.total ? Math.round(((msg.done + msg.failed) / msg.total) * 100) : 0;
    $('.bar > i').style.width = `${pct}%`;
    $('#dl-count').textContent = String(msg.done);
    $('#dl-sub').textContent = `of ${msg.total} saved${msg.failed ? ` · ${msg.failed} failed` : ''}`;
    if (msg.done + msg.failed >= msg.total) {
      $('#dl-go').disabled = false;
      $('#dl-go').textContent = 'Download again';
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
  };

  function renderDelete() {
    const box = $('#del');
    const R = Pluck.bulk.remove;
    const me = site === 'x' ? R.xMe() : R.igMe();
    const modes =
      site === 'x'
        ? [['posts', 'Posts & replies'], ['reposts', 'Reposts'], ['likes', 'Likes']]
        : [['posts', 'Posts & reels'], ['stories', 'Stories']];
    const noun = (n, m) => `${n} ${NOUNS[site][m][n === 1 ? 0 : 1]}`;

    box.textContent = '';
    box.appendChild(
      h(`<div>
        <section id="s-choose">
          <div class="who"><span class="muted">Account</span><strong id="me"></strong></div>
          <div class="seg" role="radiogroup" aria-label="What to delete">
            ${modes.map(([v, l], i) => `<label><input type="radio" name="mode" value="${v}" ${i === 0 ? 'checked' : ''}><span>${l}</span></label>`).join('')}
          </div>
          <div id="where" class="where"></div>
          <details class="filters">
            <summary>Filters <span id="f-summary" class="muted"></span></summary>
            <div class="row"><label>Only before <input type="date" id="d-before"></label></div>
            <div class="row"><label>Only after <input type="date" id="d-after"></label></div>
            <div class="row"><label>At most <input type="number" id="d-max" min="1" max="10000" value="50"></label></div>
            <label class="block">Never delete <span class="muted">(paste links, one per line)</span><textarea id="d-keep"></textarea></label>
            ${site === 'x' ? '<div class="row"><label><input type="checkbox" id="d-pinned" checked> Keep my pinned post</label></div>' : ''}
            <div class="row"><label><input type="checkbox" id="d-save"> Save a copy of the media first</label></div>
            <div class="row"><label>Speed <select id="d-speed"><option value="safe" selected>Safe (recommended)</option><option value="normal">Faster</option></select></label></div>
          </details>
          <button class="btn primary wide" id="d-find" type="button">Find what to delete</button>
          <p class="hint muted">Nothing is deleted at this step. You will see a preview first.</p>
        </section>

        <section id="s-preview" hidden>
          <div class="headline"><span class="big" id="p-count">0</span><span id="p-label"></span></div>
          <p class="muted" id="p-kept"></p>
          <div class="thumbs" id="p-thumbs"></div>
          <div class="confirm" id="p-confirm">
            <label for="d-confirm">Type <b>DELETE</b> to confirm</label>
            <input type="text" id="d-confirm" autocomplete="off" spellcheck="false" placeholder="DELETE">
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

    const show = (id) => ['s-choose', 's-preview', 's-run', 's-done'].forEach((x) => ($(`#${x}`).hidden = x !== id));
    const mode = () => box.querySelector('input[name="mode"]:checked').value;
    const options = (extra = {}) => ({
      site,
      mode: mode(),
      speed: $('#d-speed').value,
      max: Number($('#d-max').value) || 50,
      before: $('#d-before').value || null,
      after: $('#d-after').value || null,
      keep: $('#d-keep').value,
      keepPinned: !$('#d-pinned') || $('#d-pinned').checked,
      saveFirst: $('#d-save').checked,
      ...extra,
    });

    // ---- step 1: choose
    const updateChoose = () => {
      const req = R.requiredPage(site, mode(), me || 'you');
      const ok = !!me && R.onRequiredPage(req);
      const where = $('#where');
      where.textContent = '';
      if (ok) where.appendChild(h('<span class="ok">✓ Ready on this page</span>'));
      else if (req) {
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
      const parts = [];
      if ($('#d-before').value) parts.push(`before ${$('#d-before').value}`);
      if ($('#d-after').value) parts.push(`after ${$('#d-after').value}`);
      parts.push(`max ${Number($('#d-max').value) || 50}`);
      $('#f-summary').textContent = `· ${parts.join(', ')}`;
    };
    box.querySelectorAll('#s-choose input, #s-choose select, #s-choose textarea').forEach((i) => i.addEventListener('input', updateChoose));
    updateChoose();

    // ---- step 2: preview (a dry run that collects what it finds)
    let found = [];
    $('#d-find').addEventListener('click', async () => {
      const signal = A.createSignal();
      state.del = { signal };
      $('#d-find').disabled = true;
      $('#d-find').textContent = 'Looking…';
      found = [];
      const skipped = {};
      try {
        await R.run(options({ dryRun: true }), signal, (e) => {
          if (e.type === 'item') {
            found.push(e);
            $('#d-find').textContent = `Looking… ${found.length} found`;
          } else if (e.type === 'skip') skipped[e.reason] = (skipped[e.reason] || 0) + 1;
        });
      } catch (err) {
        $('#where').textContent = err.message || String(err);
      }
      $('#d-find').textContent = 'Find what to delete';
      $('#d-find').disabled = false;
      window.scrollTo({ top: 0 });
      if (!found.length && !Object.keys(skipped).length) return;
      renderPreview(skipped);
      show('s-preview');
    });

    function renderPreview(skipped) {
      const m = mode();
      $('#p-count').textContent = found.length;
      $('#p-label').textContent = found.length === 1 ? `${NOUNS[site][m][0]} will be deleted` : `${NOUNS[site][m][1]} will be deleted`;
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
      go.textContent = `Delete ${noun(found.length, m)}`;
      go.disabled = true;
    }
    $('#d-confirm').addEventListener('input', () => ($('#p-go').disabled = $('#d-confirm').value.trim().toUpperCase() !== 'DELETE'));
    $('#p-back').addEventListener('click', () => show('s-choose'));

    // ---- step 3: delete exactly what was previewed
    $('#p-go').addEventListener('click', async () => {
      if ($('#d-confirm').value.trim().toUpperCase() !== 'DELETE' || !found.length) return;
      const m = mode();
      const total = found.length;
      const byId = new Map(found.map((f) => [f.id, f]));
      const failed = [];
      let done = 0;
      const started = Date.now();
      const signal = A.createSignal();
      state.del = { signal };
      show('s-run');
      $('#r-bar').style.width = '0%';
      $('#r-count').textContent = `0 of ${total}`;
      $('#r-eta').textContent = '';
      $('#r-pause').textContent = 'Pause';
      $('#r-pause').onclick = () => {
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
      const setNow = (e) => {
        const thumb = $('#r-thumb');
        thumb.hidden = !e.thumb;
        if (e.thumb) thumb.src = e.thumb;
        $('#r-sub').textContent = e.text || '';
      };
      let stoppedReason = '';
      try {
        await R.run(options({ dryRun: false, only: new Set(byId.keys()), max: total }), signal, (e) => {
          if (e.type === 'working') {
            if (!signal.paused) $('#r-title').textContent = `Deleting ${done + 1} of ${total}…`;
            setNow(e);
          } else if (e.type === 'item') {
            done = e.done;
            $('#r-bar').style.width = `${Math.round((done / total) * 100)}%`;
            $('#r-count').textContent = `${done} of ${total} deleted`;
            const per = (Date.now() - started) / done;
            const left = Math.round((per * (total - done)) / 1000);
            $('#r-eta').textContent = total <= done ? '' : left < 5 ? 'almost done' : `about ${left < 60 ? `${left}s` : `${Math.ceil(left / 60)} min`} left`;
          } else if (e.type === 'error') {
            failed.push({ ...(byId.get(e.id) || {}), id: e.id, message: e.message });
          } else if (e.type === 'rest') {
            $('#r-title').textContent = 'Short pause so the site doesn’t slow you down…';
          } else if (e.type === 'stopped') {
            stoppedReason = e.reason;
          }
        });
      } catch (err) {
        stoppedReason = err.message || String(err);
      }

      // ---- result
      show('s-done');
      const ok = done > 0 && !failed.length && done === total;
      $('#d-icon').textContent = ok ? '✓' : done ? '!' : '×';
      $('#d-icon').className = `done-icon ${ok ? 'good' : 'warn'}`;
      $('#d-title').textContent = done ? `${noun(done, m)} deleted` : 'Nothing was deleted';
      const notes = [];
      if (signal.stopped && done < total && !stoppedReason) notes.push('You stopped it.');
      if (stoppedReason) notes.push(stoppedReason);
      const missing = total - done - failed.length;
      if (missing > 0 && !signal.stopped && !stoppedReason) notes.push(`${missing} couldn't be found on the page anymore.`);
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
    });
  }

  Pluck.panel = { open, close, onBatchProgress };
})(globalThis);
