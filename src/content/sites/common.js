/*
 * Helpers shared by the site adapters.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  Pluck.sites = Pluck.sites || {};

  /**
   * Walk up from an element and return the first post id found in links,
   * as long as the ancestor holds exactly one distinct id. When an ancestor
   * holds two or more ids we have climbed out of the post (into a feed),
   * so we stop and return null.
   */
  function findIdNear(el, regex, maxDepth = 18) {
    let node = el;
    for (let d = 0; node && d < maxDepth; d++, node = node.parentElement) {
      const ids = new Set();
      if (node.tagName === 'A' && node.getAttribute('href')) {
        const m = node.getAttribute('href').match(regex);
        if (m) return m[1];
      }
      const links = node.querySelectorAll ? node.querySelectorAll('a[href]') : [];
      for (const a of links) {
        const m = a.getAttribute('href').match(regex);
        if (m) ids.add(m[1]);
        if (ids.size > 1) break;
      }
      if (ids.size === 1) return [...ids][0];
      if (ids.size > 1) return null;
    }
    return null;
  }

  /** Largest URL from an <img> (srcset first, then src). */
  function bestImgSrc(img) {
    if (!img) return null;
    const set = img.getAttribute('srcset');
    if (set) {
      let best = null;
      let bestW = -1;
      for (const part of set.split(',')) {
        const [url, size] = part.trim().split(/\s+/);
        const w = parseFloat(size) || 0;
        if (url && w >= bestW) {
          best = url;
          bestW = w;
        }
      }
      if (best) return best;
    }
    return img.currentSrc || img.src || null;
  }

  /** Direct, downloadable video URL from a <video> element, if it has one. */
  function directVideoSrc(video) {
    if (!video) return null;
    const cands = [video.currentSrc, video.src, ...[...video.querySelectorAll('source')].map((s) => s.src)];
    return cands.find((u) => u && /^https:/.test(u) && !/\.m3u8|\.mpd/.test(u)) || null;
  }

  /** Does this element paint a solid background (so it hides whatever is under it)? */
  function isOpaque(el) {
    if (el === document.body || el === document.documentElement) return false;
    const cs = getComputedStyle(el);
    if (cs.backgroundImage && cs.backgroundImage !== 'none' && !/gradient/.test(cs.backgroundImage)) return true;
    const m = cs.backgroundColor.match(/rgba?\(([^)]+)\)/);
    if (!m) return false;
    const parts = m[1].split(/[,\s/]+/).filter(Boolean);
    const alpha = parts.length > 3 ? parseFloat(parts[3]) : 1;
    return alpha >= 0.6 && Number(cs.opacity) >= 0.6;
  }

  /** The open post/viewer window, if the site shows one (media outside it is behind it). */
  function openDialog() {
    const list = document.querySelectorAll('[role="dialog"], [aria-modal="true"]');
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i];
      const r = d.getBoundingClientRect();
      if (r.width > 200 && r.height > 200 && d.querySelector('img, video')) return d;
    }
    return null;
  }

  /**
   * The photo or video the user actually sees at a screen point.
   * Elements are checked from the top layer down; the search stops at the
   * first solid layer (a comments panel, a modal backdrop...), so media that
   * is covered, e.g. the grid behind an open post, is never picked.
   */
  function mediaAtPoint(x, y) {
    const stack = document.elementsFromPoint(x, y);
    const dialog = openDialog();
    const visible = [];
    for (const el of stack) {
      if (el.tagName === 'PLUCK-UI' || el.tagName === 'PLUCK-PANEL') return null;
      visible.push(el);
      if (el.tagName === 'VIDEO') break;
      if (el.tagName === 'IMG') {
        const r = el.getBoundingClientRect();
        if (r.width >= 120 && r.height >= 120) break;
      }
      if (isOpaque(el)) break;
    }
    const inDialog = (el) => !dialog || dialog.contains(el);
    const last = visible[visible.length - 1];
    if (last && (last.tagName === 'VIDEO' || last.tagName === 'IMG') && inDialog(last)) {
      if (last.tagName === 'VIDEO') return last;
      const r = last.getBoundingClientRect();
      if (r.width >= 120 && r.height >= 120) return last;
    }
    // Some players put the <video> in a sibling layer under a transparent
    // overlay: look inside the visible layers only.
    for (const el of visible.slice(0, 6)) {
      const v = el.querySelector?.('video') || (el.tagName === 'SHREDDIT-PLAYER' && el.shadowRoot?.querySelector('video'));
      if (!v || !inDialog(v)) continue;
      const r = v.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return v;
    }
    return null;
  }

  /**
   * Ask the page-world helper (hook.js) for media URLs kept in the page's
   * React state for this element. Resolves with [] after a short timeout.
   */
  function probe(el, timeout = 400) {
    return new Promise((resolve) => {
      if (!el || !el.setAttribute) return resolve([]);
      const token = Math.random().toString(36).slice(2, 12).padEnd(8, '0');
      let done = false;
      const finish = (list) => {
        if (done) return;
        done = true;
        document.removeEventListener('pluck:probe-result', onResult);
        el.removeAttribute('data-pluck-probe');
        resolve(list);
      };
      const onResult = (e) => {
        try {
          const r = JSON.parse(e.detail);
          if (r.token === token) finish(Array.isArray(r.found) ? r.found : []);
        } catch (_) {
          /* ignore */
        }
      };
      document.addEventListener('pluck:probe-result', onResult);
      el.setAttribute('data-pluck-probe', token);
      document.dispatchEvent(new CustomEvent('pluck:probe', { detail: token }));
      setTimeout(() => finish([]), timeout);
    });
  }

  /** Best progressive video among probe results (resolution from size or the URL). */
  function bestProbedVideo(list) {
    const vids = (list || [])
      .filter((c) => c && c.url && !/\.m3u8|\.mpd|webvtt|caption/i.test(c.url))
      .map((c) => {
        const m = c.url.match(/(?:mp4-|\/)(\d{3,4})p\b|\/(\d{3,4})x(\d{3,4})\//);
        const h = c.height || (m ? Number(m[1] || m[3]) : 0);
        return { ...c, height: h };
      });
    vids.sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
    return vids[0] || null;
  }

  function cookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  Pluck.sites.common = { findIdNear, bestImgSrc, directVideoSrc, mediaAtPoint, cookie, probe, bestProbedVideo };
})(globalThis);
