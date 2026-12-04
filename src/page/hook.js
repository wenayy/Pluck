/*
 * Runs in the page's own JavaScript world at document_start.
 *
 * The page already downloads the JSON that describes every post you see.
 * This script listens to those responses (fetch and XMLHttpRequest) and
 * passes the ones that mention media to Pluck's content script. It never
 * changes a request or a response, and never makes requests of its own.
 */
(function () {
  'use strict';

  if (window.__pluckHooked) return;
  window.__pluckHooked = true;

  const EVENT = 'pluck:response';
  const MAX_BODY = 25 * 1024 * 1024;
  const MARKERS = [
    // Instagram / Threads
    'video_versions',
    'image_versions2',
    'display_url',
    // X
    'extended_entities',
    'mediaDetails',
    // LinkedIn
    'progressiveStreams',
  ];

  const host = location.hostname;
  const isRelevantUrl = (url) => {
    if (!url) return false;
    let u;
    try {
      u = new URL(url, location.href);
    } catch (_) {
      return false;
    }
    if (/\.(js|css|png|jpe?g|webp|gif|mp4|m4s|woff2?|svg)(\?|$)/i.test(u.pathname)) return false;
    if (/instagram\.com$/.test(host) || /threads\.(com|net)$/.test(host)) {
      return /\/(api|graphql)\//.test(u.pathname) || u.pathname.startsWith('/ajax/');
    }
    if (/(^|\.)x\.com$|twitter\.com$/.test(host)) {
      return /\/graphql\/|\/i\/api\/|\/2\/timeline|\/1\.1\//.test(u.pathname);
    }
    if (/linkedin\.com$/.test(host)) {
      return u.pathname.startsWith('/voyager/api/') || u.pathname.startsWith('/flagship-web/');
    }
    return false;
  };

  const hasMarker = (text) => {
    for (let i = 0; i < MARKERS.length; i++) if (text.indexOf(MARKERS[i]) !== -1) return true;
    return false;
  };

  const emit = (url, body) => {
    if (typeof body !== 'string' || body.length > MAX_BODY || !hasMarker(body)) return;
    try {
      // A plain string crosses from the page world to the extension world
      // without copying objects; the URL goes on the first line.
      document.dispatchEvent(new CustomEvent(EVENT, { detail: String(url).replace(/\n/g, '') + '\n' + body }));
    } catch (_) {
      /* never break the page */
    }
  };

  // fetch -----------------------------------------------------------------
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    const patched = function (input, init) {
      const promise = origFetch.apply(this, arguments);
      let url = '';
      try {
        url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input && input.url) || '';
      } catch (_) {
        /* ignore */
      }
      if (isRelevantUrl(url)) {
        promise
          .then((res) => {
            if (!res || !res.ok) return;
            const type = res.headers.get('content-type') || '';
            if (type && !/json|javascript|text/i.test(type)) return;
            return res
              .clone()
              .text()
              .then((t) => emit(url, t));
          })
          .catch(() => {});
      }
      return promise;
    };
    try {
      Object.defineProperty(patched, 'name', { value: 'fetch' });
      patched.toString = () => origFetch.toString();
    } catch (_) {
      /* ignore */
    }
    window.fetch = patched;
  }

  // React props probe -----------------------------------------------------
  // Some players keep the real file address only in the page's own React
  // state (LinkedIn's new feed does this; the <video> itself plays a blob).
  // The extension's world cannot see those objects, so on request this
  // page-world code looks them up for one marked element and answers with
  // plain URLs. Bounded work: at most ~4000 objects per request.
  const MEDIA_URL = /^https:\/\/[^\s"'<>]+?(?:\.mp4(?:[?#]|$)|\/mp4-\d{3,4}p|video\.twimg\.com\/[^\s"']+\.mp4|\/o1\/v\/t\d+\/)/;
  const SKIP_KEYS = new Set(['_owner', 'return', 'child', 'sibling', 'stateNode', '_store', 'alternate', 'ref', 'children']);

  function fiberOf(node) {
    for (const k in node) if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) return node[k];
    return null;
  }

  function collect(obj, out, seen, budget) {
    const stack = [[obj, 0]];
    while (stack.length && budget.n-- > 0) {
      const [o, d] = stack.pop();
      if (!o || typeof o !== 'object' || seen.has(o) || d > 7 || o instanceof Node || o === window) continue;
      seen.add(o);
      let keys;
      try {
        keys = Object.keys(o);
      } catch (_) {
        continue;
      }
      // { url, width, height, bitrate } style candidates keep their size info.
      const url = typeof o.url === 'string' ? o.url : typeof o.src === 'string' ? o.src : null;
      if (url && MEDIA_URL.test(url)) out.push({ url, width: Number(o.width) || 0, height: Number(o.height) || 0, bitrate: Number(o.bitrate || o.bitRate) || 0 });
      for (const k of keys) {
        if (SKIP_KEYS.has(k)) continue;
        let v;
        try {
          v = o[k];
        } catch (_) {
          continue;
        }
        if (typeof v === 'string') {
          if (v !== url && v.length < 2048 && MEDIA_URL.test(v)) out.push({ url: v, width: 0, height: 0, bitrate: 0 });
        } else if (v && typeof v === 'object') stack.push([v, d + 1]);
      }
    }
  }

  document.addEventListener('pluck:probe', (e) => {
    const token = typeof e.detail === 'string' ? e.detail : '';
    if (!/^[a-z0-9]{6,20}$/.test(token)) return;
    const target = document.querySelector(`[data-pluck-probe="${token}"]`);
    const out = [];
    if (target) {
      const seen = new WeakSet();
      const budget = { n: 4000 };
      let node = target;
      for (let up = 0; node && up < 6 && !out.length; up++, node = node.parentElement) {
        let fiber = fiberOf(node);
        for (let depth = 0; fiber && depth < 25 && budget.n > 0; depth++, fiber = fiber.return) {
          collect(fiber.memoizedProps, out, seen, budget);
          if (out.length >= 3) break;
        }
      }
    }
    const unique = [];
    const urls = new Set();
    for (const c of out) {
      if (urls.has(c.url)) continue;
      urls.add(c.url);
      unique.push(c);
    }
    document.dispatchEvent(new CustomEvent('pluck:probe-result', { detail: JSON.stringify({ token, found: unique.slice(0, 20) }) }));
  });

  // XMLHttpRequest --------------------------------------------------------
  const XHR = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (XHR) {
    const origOpen = XHR.open;
    XHR.open = function (method, url) {
      try {
        if (isRelevantUrl(String(url))) {
          this.addEventListener('load', function () {
            try {
              if (this.status < 200 || this.status >= 300) return;
              const rt = this.responseType;
              if (rt === '' || rt === 'text') emit(url, this.responseText);
              else if (rt === 'json' && this.response) emit(url, JSON.stringify(this.response));
            } catch (_) {
              /* ignore */
            }
          });
        }
      } catch (_) {
        /* ignore */
      }
      return origOpen.apply(this, arguments);
    };
  }
})();
