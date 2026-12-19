/*
 * The floating download button, its menu and the small toast messages.
 * Everything lives in one Shadow DOM, so the site's CSS cannot break it
 * and Pluck's CSS cannot break the site.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});

  const ICON_DOWN =
    '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 3a1 1 0 0 1 1 1v9.59l3.3-3.3a1 1 0 1 1 1.4 1.42l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.42l3.3 3.3V4a1 1 0 0 1 1-1zM5 19a1 1 0 0 1 1-1h12a1 1 0 1 1 0 2H6a1 1 0 0 1-1-1z"/></svg>';
  const ICON_MORE =
    '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M7.4 9.6a1 1 0 0 1 1.4 0L12 12.8l3.2-3.2a1 1 0 1 1 1.4 1.4l-3.9 3.9a1 1 0 0 1-1.4 0L7.4 11a1 1 0 0 1 0-1.4z"/></svg>';
  const ICON_SPIN =
    '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" class="spin"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="30 60" stroke-linecap="round"/></svg>';
  const ICON_OK =
    '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M9.5 16.2 5.8 12.5a1 1 0 1 0-1.4 1.4l4.4 4.4a1 1 0 0 0 1.4 0l9.4-9.4a1 1 0 1 0-1.4-1.4z"/></svg>';

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .group {
      position: fixed; z-index: 2147483646; display: none; align-items: stretch;
      height: 26px; border-radius: 13px; overflow: hidden;
      background: rgba(18, 18, 20, 0.82); color: #fff;
      box-shadow: 0 2px 10px rgba(0,0,0,.35); backdrop-filter: blur(6px);
      border: 1px solid rgba(255,255,255,.14);
    }
    .group.show { display: flex; }
    button {
      all: unset; cursor: pointer; display: flex; align-items: center; justify-content: center;
      color: #fff; padding: 0 8px; gap: 5px; font-size: 12px; font-weight: 600; line-height: 1;
    }
    button:hover { background: rgba(255,255,255,.14); }
    button:focus-visible { outline: 2px solid #8ab4ff; outline-offset: -2px; }
    .group svg { width: 13px; height: 13px; }
    .main { padding: 0 7px; background: #5b4cf0; }
    .main:hover { background: #7063fa; }
    .main[aria-busy="true"] { cursor: progress; }
    .main.done { background: #13794b; }
    .count:empty { display: none; }
    @media (prefers-reduced-motion: reduce) { .group .spin { animation: none; } }
    .speed { display: none; align-items: center; border-right: 1px solid rgba(255,255,255,.18); }
    .speed.show { display: flex; }
    .speed button { padding: 0 5px; font-size: 12px; }
    .speed .rate { min-width: 27px; text-align: center; font-size: 10px; font-variant-numeric: tabular-nums; cursor: pointer; padding: 0 2px; }
    .more { border-left: 1px solid rgba(255,255,255,.18); padding: 0 6px; }
    .count { font-variant-numeric: tabular-nums; opacity: .9; }
    .spin { animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .menu {
      position: fixed; z-index: 2147483647; display: none; min-width: 230px; max-width: 320px;
      max-height: 60vh; overflow-y: auto; overflow-x: hidden; padding: 6px; border-radius: 12px;
      background: #1c1c1f; color: #f2f2f2; border: 1px solid rgba(255,255,255,.12);
      box-shadow: 0 8px 30px rgba(0,0,0,.45); font-size: 13px;
    }
    .menu.show { display: block; }
    .menu button { box-sizing: border-box; width: 100%; justify-content: flex-start; padding: 8px 10px; border-radius: 8px; font-weight: 500; gap: 10px; }
    .menu .thumb { width: 34px; height: 34px; border-radius: 6px; object-fit: cover; background: #333; flex: none; }
    .menu .meta { display: flex; flex-direction: column; gap: 2px; }
    .menu .sub { opacity: .65; font-size: 11px; font-weight: 400; }
    .menu hr { border: 0; border-top: 1px solid rgba(255,255,255,.1); margin: 4px 2px; }
    .toast {
      position: fixed; z-index: 2147483647; left: 50%; bottom: 28px; transform: translateX(-50%) translateY(12px);
      background: #1c1c1f; color: #fff; padding: 10px 14px; border-radius: 10px; font-size: 13px;
      border: 1px solid rgba(255,255,255,.12); box-shadow: 0 6px 24px rgba(0,0,0,.4);
      opacity: 0; transition: opacity .18s, transform .18s; pointer-events: none; max-width: 80vw;
    }
    .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    .toast.error { border-color: #ff6b6b; }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } .toast { transition: none; } }
  `;

  let host, shadow, group, mainBtn, moreBtn, menu, toastEl, toastTimer;

  const lifecycle = new AbortController();
  function destroy() {
    lifecycle.abort();
    clearTimeout(toastTimer);
    host?.remove();
  }
  function ensure() {
    if (lifecycle.signal.aborted) return;
    if (host) {
      if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
      return;
    }
    host = document.createElement('pluck-ui');
    host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483646;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS}</style>
      <div class="group" part="group">
        <div class="speed" role="group" aria-label="Playback speed">
          <button class="slower" type="button" title="Slower" aria-label="Slower">−</button>
          <button class="rate" type="button" title="Back to normal speed" aria-label="Playback speed, click to reset">1×</button>
          <button class="faster" type="button" title="Faster" aria-label="Faster">+</button>
        </div>
        <button class="main" type="button" title="Download (Pluck)" aria-label="Download">${ICON_DOWN}<span class="count"></span></button>
        <button class="more" type="button" title="More options" aria-label="More download options" aria-haspopup="menu">${ICON_MORE}</button>
      </div>
      <div class="menu" role="menu"></div>
      <div class="toast" role="status" aria-live="polite"></div>`;
    group = shadow.querySelector('.group');
    mainBtn = shadow.querySelector('.main');
    moreBtn = shadow.querySelector('.more');
    menu = shadow.querySelector('.menu');
    toastEl = shadow.querySelector('.toast');
    (document.body || document.documentElement).appendChild(host);

    // Keep clicks inside Pluck from reaching the site (e.g. opening a post).
    for (const ev of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart']) {
      group.addEventListener(ev, (e) => e.stopPropagation());
      menu.addEventListener(ev, (e) => e.stopPropagation());
    }
    const speedStep = (dir) => (e) => {
      e.preventDefault();
      if (api.onSpeed) setRate(api.onSpeed(dir));
    };
    shadow.querySelector('.slower').addEventListener('click', speedStep(-1));
    shadow.querySelector('.faster').addEventListener('click', speedStep(1));
    shadow.querySelector('.rate').addEventListener('click', speedStep(0));
    mainBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (api.onMain) api.onMain();
    });
    moreBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (menu.classList.contains('show')) hideMenu();
      else if (api.onMore) api.onMore();
    });
    document.addEventListener(
      'mousedown',
      (e) => {
        if (!e.composedPath().includes(host)) hideMenu();
      },
      { capture: true, signal: lifecycle.signal }
    );
  }

  /** Place the button group at the top-right corner of a rectangle. */
  function setRate(rate) {
    if (rate == null) return;
    shadow.querySelector('.rate').textContent = `${Number(rate.toFixed(2))}×`;
  }

  /** video: the <video> under the pointer (shows the speed control), or null. */
  function showAt(rect, label, video) {
    ensure();
    const speed = shadow.querySelector('.speed');
    speed.classList.toggle('show', !!video);
    if (video) setRate(video.playbackRate);
    group.classList.add('show');
    setLabel(label);
    const w = group.offsetWidth;
    const top = Math.max(8, Math.min(window.innerHeight - group.offsetHeight - 8, rect.top + 10));
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.right - w - 10));
    group.style.top = `${top}px`;
    group.style.left = `${left}px`;
  }

  function setLabel(label) {
    ensure();
    shadow.querySelector('.count').textContent = label || '';
  }

  function setState(state) {
    ensure();
    const icon = state === 'busy' ? ICON_SPIN : state === 'done' ? ICON_OK : ICON_DOWN;
    const count = shadow.querySelector('.count').textContent;
    mainBtn.classList.toggle('done', state === 'done');
    mainBtn.setAttribute('aria-busy', String(state === 'busy'));
    mainBtn.setAttribute('aria-label', state === 'busy' ? 'Saving' : state === 'done' ? 'Saved' : 'Download');
    mainBtn.innerHTML = `${icon}<span class="count">${count}</span>`;
  }

  function hide() {
    if (!group) return;
    group.classList.remove('show');
    hideMenu();
  }

  function isVisible() {
    return !!host?.isConnected && !!group && group.classList.contains('show');
  }

  function containsPoint(x, y) {
    if (!group || !isVisible()) return false;
    for (const el of [group, menu]) {
      if (el === menu && !menu.classList.contains('show')) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) return true;
    }
    return false;
  }

  /**
   * entries: [{ label, sub, thumb, onClick } | 'divider']
   */
  function showMenu(entries) {
    ensure();
    menu.textContent = '';
    for (const e of entries) {
      if (e === 'divider') {
        menu.appendChild(document.createElement('hr'));
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      if (e.thumb) {
        const img = document.createElement('img');
        img.className = 'thumb';
        img.referrerPolicy = 'no-referrer';
        img.src = e.thumb;
        img.alt = '';
        b.appendChild(img);
      }
      const meta = document.createElement('span');
      meta.className = 'meta';
      const l = document.createElement('span');
      l.textContent = e.label;
      meta.appendChild(l);
      if (e.sub) {
        const s = document.createElement('span');
        s.className = 'sub';
        s.textContent = e.sub;
        meta.appendChild(s);
      }
      b.appendChild(meta);
      b.addEventListener('click', (ev) => {
        ev.preventDefault();
        hideMenu();
        e.onClick();
      });
      menu.appendChild(b);
    }
    const r = group.getBoundingClientRect();
    moreBtn.setAttribute('aria-expanded', 'true');
    menu.classList.add('show');
    const mh = menu.offsetHeight;
    const mw = menu.offsetWidth;
    const top = r.bottom + 6 + mh > window.innerHeight ? Math.max(8, r.top - 6 - mh) : r.bottom + 6;
    menu.style.top = `${top}px`;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw))}px`;
    const first = menu.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  }

  function hideMenu() {
    moreBtn?.setAttribute('aria-expanded', 'false');
    if (menu) menu.classList.remove('show');
  }

  function toast(text, kind) {
    ensure();
    toastEl.textContent = text;
    toastEl.classList.toggle('error', kind === 'error');
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), kind === 'error' ? 5000 : 2600);
  }

  const api = { destroy, setRate, onSpeed: null, showAt, hide, setState, setLabel, showMenu, hideMenu, toast, isVisible, containsPoint, onMain: null, onMore: null };
  Pluck.ui = api;
})(globalThis);
