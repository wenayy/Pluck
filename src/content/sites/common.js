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

  /** Media element (<img>/<video>) shown at a screen point, looking through overlay layers. */
  function mediaAtPoint(x, y) {
    const stack = document.elementsFromPoint(x, y);
    for (const el of stack) {
      if (el.tagName === 'VIDEO') return el;
      if (el.tagName === 'IMG') {
        const r = el.getBoundingClientRect();
        if (r.width >= 120 && r.height >= 120) return el;
      }
      if (el.tagName === 'PLUCK-UI') return null;
    }
    // Some players put the <video> inside a sibling layer: look in the
    // nearest few containers under the pointer.
    for (const el of stack.slice(0, 6)) {
      const v = el.querySelector && el.querySelector('video');
      if (v) {
        const r = v.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return v;
      }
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
