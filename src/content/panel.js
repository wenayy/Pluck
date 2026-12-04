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
  function renderDelete() {
    const box = $('#del');
    const R = Pluck.bulk.remove;
    const me = site === 'x' ? R.xMe() : R.igMe();
    const modes =
      site === 'x'
        ? [
            ['posts', 'Posts & replies'],
            ['reposts', 'Reposts'],
            ['likes', 'Likes'],
          ]
        : [
            ['posts', 'Posts & reels'],
            ['stories', 'Stories'],
          ];
    box.textContent = '';
    box.appendChild(
      h(`<div>
        <div class="warn"><strong>This permanently removes your content.</strong> It cannot be undone. Start with a dry run.</div>
        <div class="target"><span class="muted">Signed in as</span><br><strong id="me"></strong></div>
        <div class="row" role="radiogroup" aria-label="What to delete">
          ${modes.map(([v, l], i) => `<label><input type="radio" name="mode" value="${v}" ${i === 0 ? 'checked' : ''}> ${l}</label>`).join('')}
        </div>
        <div class="row hint" id="where"></div>
        <fieldset><legend>Limits</legend>
          <div class="row"><label>Only before <input type="date" id="d-before"></label></div>
          <div class="row"><label>Only after <input type="date" id="d-after"></label></div>
          <div class="row"><label>At most <input type="number" id="d-max" min="1" max="10000" value="50"> items</label></div>
          <div class="row"><label style="width:100%;flex-direction:column;align-items:stretch">Never delete (links or ids, one per line)<textarea id="d-keep"></textarea></label></div>
          ${site === 'x' ? '<div class="row"><label><input type="checkbox" id="d-pinned" checked> Keep my pinned post</label></div>' : ''}
          <div class="row"><label><input type="checkbox" id="d-save"> Save the media first</label></div>
          <div class="row"><label>Speed <select id="d-speed"><option value="safe" selected>Safe (recommended)</option><option value="normal">Normal</option></select></label></div>
        </fieldset>
        <div class="row"><label><input type="checkbox" id="d-dry" checked> Dry run (only count and highlight, delete nothing)</label></div>
        <div class="row" id="confirm-row" hidden><label>Type <strong>DELETE</strong> to confirm <input type="text" id="d-confirm" autocomplete="off" spellcheck="false" size="9"></label></div>
        <div class="row"><span class="stat" id="d-count">0</span><span class="muted" id="d-sub">done</span></div>
        <div class="row">
          <button class="btn" id="d-start" type="button">Start dry run</button>
          <button class="btn" id="d-pause" type="button" hidden>Pause</button>
          <button class="btn" id="d-stop" type="button" hidden>Stop</button>
        </div>
        <div class="log" id="d-log" aria-live="polite"></div>
      </div>`)
    );
    $('#me').textContent = me ? `@${me}` : 'Not detected — open your own profile';

    const mode = () => box.querySelector('input[name="mode"]:checked').value;
    const updateWhere = () => {
      const req = R.requiredPage(site, mode(), me || 'you');
      const ok = me && R.onRequiredPage(req);
      const where = $('#where');
      where.textContent = '';
      if (ok) {
        where.appendChild(h('<span class="muted">✓ You are on the right page.</span>'));
      } else if (req) {
        const go = h('<button class="btn" type="button"></button>');
        go.textContent = `Open ${req.label}`;
        go.addEventListener('click', () => {
          // Prefer the site's own link (no page reload, the panel stays open).
          const link = document.querySelector(`a[href="${req.path}"], a[href="${req.path}/"]`);
          if (link) {
            link.click();
            setTimeout(updateStart, 1200);
          } else location.assign(req.path);
        });
        where.appendChild(go);
      }
      return ok;
    };
    const updateStart = () => {
      const dry = $('#d-dry').checked;
      $('#confirm-row').hidden = dry;
      const okPage = updateWhere();
      const confirmed = dry || $('#d-confirm').value.trim() === 'DELETE';
      $('#d-start').disabled = !okPage || !confirmed;
      $('#d-start').className = dry ? 'btn' : 'btn danger';
      $('#d-start').textContent = dry ? 'Start dry run' : 'Delete now';
    };
    box.querySelectorAll('input, select, textarea').forEach((i) => i.addEventListener('input', updateStart));
    updateStart();

    const log = (text) => {
      const l = $('#d-log');
      const line = document.createElement('div');
      line.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
      l.prepend(line);
      while (l.childElementCount > 200) l.lastElementChild.remove();
    };

    $('#d-start').addEventListener('click', async () => {
      const dry = $('#d-dry').checked;
      if (!dry && $('#d-confirm').value.trim() !== 'DELETE') return;
      const signal = A.createSignal();
      state.del = { signal };
      $('#d-start').disabled = true;
      $('#d-pause').hidden = false;
      $('#d-stop').hidden = false;
      $('#d-pause').textContent = 'Pause';
      $('#d-pause').onclick = () => {
        if (signal.paused) {
          signal.resume();
          $('#d-pause').textContent = 'Pause';
        } else {
          signal.pause();
          $('#d-pause').textContent = 'Resume';
        }
      };
      $('#d-stop').onclick = () => signal.stop();
      $('#d-count').textContent = '0';
      $('#d-sub').textContent = dry ? 'would be deleted' : 'deleted';
      log(dry ? 'Dry run started — nothing will be deleted.' : 'Deleting…');
      try {
        await R.run(
          {
            site,
            mode: mode(),
            dryRun: dry,
            speed: $('#d-speed').value,
            max: Number($('#d-max').value) || 50,
            before: $('#d-before').value || null,
            after: $('#d-after').value || null,
            keep: $('#d-keep').value,
            keepPinned: !$('#d-pinned') || $('#d-pinned').checked,
            saveFirst: $('#d-save').checked,
          },
          signal,
          (e) => {
            if (e.type === 'item') {
              $('#d-count').textContent = String(e.done);
              log(`${e.dryRun ? 'would delete' : 'deleted'} ${e.id || ''}`);
            } else if (e.type === 'skip') log(`skipped ${e.id || ''} (${e.reason})`);
            else if (e.type === 'error') log(`error on ${e.id || ''}: ${e.message}`);
            else if (e.type === 'rest') log(`resting ${Math.round(e.ms / 1000)}s to stay under the site's limits…`);
            else if (e.type === 'stopped') log(e.reason);
            else if (e.type === 'done') log(`Finished: ${e.done} ${e.dryRun ? 'would be deleted' : 'deleted'}.`);
          }
        );
      } catch (err) {
        log(`Stopped: ${err.message || err}`);
      } finally {
        $('#d-pause').hidden = true;
        $('#d-stop').hidden = true;
        $('#d-confirm').value = '';
        updateStart();
      }
    });
  }

  Pluck.panel = { open, close, onBatchProgress };
})(globalThis);
