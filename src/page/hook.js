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
