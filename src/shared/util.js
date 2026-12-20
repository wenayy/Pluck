/*
 * Pluck shared helpers.
 * Loaded as a classic script in content scripts and extension pages,
 * and with require() in Node tests.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});

  /**
   * Parse a response body that may be plain JSON, JSON with an
   * anti-hijacking prefix ("for (;;);"), or several JSON documents
   * separated by new lines (streamed GraphQL responses).
   * Returns an array of parsed values (possibly empty).
   */
  function parseJsonLoose(text) {
    if (typeof text !== 'string' || !text) return [];
    let body = text.trim();
    if (body.startsWith('for (;;);')) body = body.slice(9);
    if (body.startsWith(")]}'")) body = body.slice(4);
    if (body[0] !== '{' && body[0] !== '[') return [];
    try {
      return [JSON.parse(body)];
    } catch (_) {
      const out = [];
      for (const line of body.split(/\r?\n/)) {
        const l = line.trim();
        if (!l || (l[0] !== '{' && l[0] !== '[')) continue;
        try {
          out.push(JSON.parse(l));
        } catch (_) {
          /* ignore partial chunk */
        }
      }
      return out;
    }
  }

  /**
   * Depth-first walk over any JSON value. The visitor is called for every
   * plain object. Returning true from the visitor stops descending into
   * that object. Guarded against cycles and runaway depth.
   */
  function walk(value, visit, maxDepth = 80) {
    const seen = new Set();
    const stack = [[value, 0]];
    while (stack.length) {
      const [node, depth] = stack.pop();
      if (!node || typeof node !== 'object' || depth > maxDepth) continue;
      if (seen.has(node)) continue;
      seen.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push([node[i], depth + 1]);
        continue;
      }
      if (visit(node) === true) continue;
      const keys = Object.keys(node);
      for (let i = keys.length - 1; i >= 0; i--) stack.push([node[keys[i]], depth + 1]);
    }
  }

  /** Pick the candidate with the largest area (or bitrate as tie-breaker). */
  function pickLargest(list) {
    if (!Array.isArray(list) || !list.length) return null;
    let best = null;
    let bestScore = -1;
    for (const c of list) {
      if (!c || !c.url) continue;
      const area = (Number(c.width) || 0) * (Number(c.height) || 0);
      const score = area * 1e4 + (Number(c.bitrate || c.bandwidth) || 0) / 1e3;
      if (score > bestScore) {
        best = c;
        bestScore = score;
      }
    }
    return best;
  }

  /** Guess a file extension from a media URL and type. */
  function extFromUrl(url, type) {
    try {
      const u = new URL(url);
      const fmt = u.searchParams.get('format');
      if (fmt && /^[a-z0-9]{2,5}$/i.test(fmt)) return fmt.toLowerCase();
      const m = u.pathname.match(/\.([a-z0-9]{2,5})$/i);
      if (m) {
        const e = m[1].toLowerCase();
        if (e === 'jpeg') return 'jpg';
        return e;
      }
    } catch (_) {
      /* not a URL */
    }
    return type === 'video' ? 'mp4' : 'jpg';
  }

  /** File name of a URL without query (used to match the same asset across sizes). */
  function assetKey(url) {
    if (!url || typeof url !== 'string') return '';
    try {
      const u = new URL(url, 'https://x.invalid');
      const parts = u.pathname.split('/').filter(Boolean);
      if (u.hostname === 'v.redd.it' && parts.length > 1) return `reddit:${parts[0]}`;
      // Drop the extension: X serves the same photo as "ID.jpg" and "ID?format=jpg".
      return (parts[parts.length - 1] || '').toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '');
    } catch (_) {
      return '';
    }
  }

  /** Remove characters that are not allowed in file names on Windows/macOS. */
  function sanitizeSegment(s, max = 80) {
    return String(s == null ? '' : s)
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, max)
      .trim();
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDate(ts) {
    const d = ts ? new Date(ts) : new Date();
    if (isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  const DEFAULT_TEMPLATE = 'Pluck/{site}/{author}_{id}_{index}';

  /**
   * Build a relative download path from a template.
   * Tokens: {site} {author} {id} {index} {type} {date} {caption}
   * The extension is always appended by this function.
   */
  function buildFilename(template, info) {
    const tpl = typeof template === 'string' && template.trim() ? template : DEFAULT_TEMPLATE;
    const values = {
      site: info.site || 'media',
      author: info.author || 'unknown',
      id: info.id || Date.now().toString(36),
      index: info.total > 1 ? String((info.index || 0) + 1) : '1',
      type: info.type || 'media',
      date: formatDate(info.takenAt),
      caption: info.caption || '',
    };
    const path = tpl
      .split('/')
      .map((seg) =>
        sanitizeSegment(
          seg.replace(/\{(\w+)\}/g, (_, k) => (k in values ? sanitizeSegment(values[k], 60) : '')),
          120
        )
      )
      .map((seg) => seg.replace(/_{2,}/g, '_').replace(/^_+|_+$/g, ''))
      .filter(Boolean)
      .join('/');
    const ext = sanitizeSegment(info.ext || 'bin', 5) || 'bin';
    return `${path || 'Pluck/media'}.${ext}`;
  }

  /** Instagram shortcode <-> numeric media id. */
  const IG_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function shortcodeToId(code) {
    if (!code || typeof code !== 'string') return null;
    // Private-share codes are longer than 11 chars; the id lives in the first 11.
    const sc = code.length > 11 ? code.slice(0, 11) : code;
    let id = 0n;
    for (const ch of sc) {
      const v = IG_ALPHABET.indexOf(ch);
      if (v < 0) return null;
      id = id * 64n + BigInt(v);
    }
    return id.toString();
  }

  /**
   * A normalized post:
   * { site, id, author, caption, takenAt, items: [{type, url, width, height, ext, thumb, key}],
   *   aliases: [other ids that refer to this post], source }
   */
  function makePost(fields) {
    const items = (fields.items || []).filter((i) => i && i.url);
    for (const it of items) {
      it.ext = it.ext || extFromUrl(it.url, it.type);
      it.key = assetKey(it.thumb || it.url);
      it.urlKey = assetKey(it.url);
    }
    return {
      site: fields.site,
      id: String(fields.id),
      author: fields.author || '',
      caption: (fields.caption || '').slice(0, 300),
      takenAt: metricValue(fields.takenAt),
      items,
      aliases: (fields.aliases || []).filter(Boolean).map(String),
      source: fields.source || 'unknown',
      repost: !!fields.repost,
      reply: !!fields.reply,
      repostedBy: fields.repostedBy || '',
      views: metricValue(fields.views),
      likes: metricValue(fields.likes),
      comments: metricValue(fields.comments),
    };
  }

  // APIs return both numbers and numeric strings. Empty or hidden counters
  // must stay unknown, even when sorting from low to high.
  function metricValue(value) {
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) value = Number(value);
    return Number.isFinite(value) ? value : null;
  }

  // The bulk panel and popup have different existing select values.
  const MEDIA_ORDERS = [
    ['newest', 'takenAt', 'takenAt', 'Newest first', false],
    ['oldest', 'oldest', 'takenAt', 'Oldest first', true],
    ['most-viewed', 'views', 'views', 'Most viewed', false],
    ['least-viewed', 'leastViews', 'views', 'Least viewed', true],
    ['most-liked', 'likes', 'likes', 'Most liked', false],
    ['least-liked', 'leastLikes', 'likes', 'Least liked', true],
    ['most-commented', 'comments', 'comments', 'Most commented', false],
    ['least-commented', 'leastComments', 'comments', 'Fewest comments', true],
    ['most-files', 'mostFiles', 'files', 'Most files', false],
    ['least-files', 'leastFiles', 'files', 'Fewest files', true],
  ].map(([key, value, field, label, ascending]) => ({ key, value, field, label, ascending }));

  function mediaOrders(site) {
    if (site !== 'reddit') return MEDIA_ORDERS;
    return MEDIA_ORDERS.filter(order => order.field !== 'views').map(order => {
      if (order.field !== 'likes') return order;
      return { ...order, label: order.ascending ? 'Lowest score' : 'Highest score' };
    });
  }

  // Keep unknown values last for both sort directions.
  function comparePostMetric(a, b, field, ascending = false) {
    const left = metricValue(a[field]);
    const right = metricValue(b[field]);
    if (left == null) return right == null ? 0 : 1;
    if (right == null) return -1;
    return ascending ? left - right : right - left;
  }

  /** Short number: 1234 -> 1.2K, 5026384 -> 5M. */
  function compactNumber(n) {
    if (n == null) return '';
    if (n < 1000) return String(n);
    const units = [['B', 1e9], ['M', 1e6], ['K', 1e3]];
    for (const [u, v] of units) if (n >= v) return `${(n / v).toFixed(n / v < 10 ? 1 : 0).replace(/\.0$/, '')}${u}`;
    return String(n);
  }

  /** Does the post still need its real file addresses fetched? */
  const hasPending = (post) => !!post && post.items.some((i) => i.pending);

  /**
   * fetch() that behaves like the page's own request. In Firefox a content
   * script's plain fetch carries the extension's origin, which sites reject
   * for signed-in calls; `content.fetch` sends it as the page. Chrome's
   * content-script fetch already does this.
   */
  function pageFetch(url, init = {}) {
    if (!init.signal && (!init.method || init.method === 'GET')) init = { ...init, signal: AbortSignal.timeout(12000) };
    /* global content */
    if (typeof content !== 'undefined' && content && typeof content.fetch === 'function') return content.fetch(url, init);
    return fetch(url, init);
  }

  /** Expose for Node tests as well. */
  Pluck.util = {
    pageFetch,
    comparePostMetric,
    metricValue,
    mediaOrders,
    parseJsonLoose,
    walk,
    pickLargest,
    extFromUrl,
    assetKey,
    sanitizeSegment,
    buildFilename,
    shortcodeToId,
    makePost,
    formatDate,
    compactNumber,
    hasPending,
    DEFAULT_TEMPLATE,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Pluck.util;
})(typeof globalThis !== 'undefined' ? globalThis : this);
