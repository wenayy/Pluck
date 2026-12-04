/*
 * X (Twitter) adapter: photos at original size, videos and GIFs at the best bitrate.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const C = Pluck.sites.common;
  const U = Pluck.util;

  const STATUS_RE = /\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})/;

  /**
   * The tweet id of an <article>. X no longer ships <time> or data-testid in
   * the timeline, so we read the article's own status links (links that sit
   * inside a nested, quoted <article> belong to the quoted tweet instead).
   */
  function tweetIdOf(article) {
    for (const a of article.querySelectorAll('a[href*="/status/"]')) {
      if (a.closest('article') !== article) continue;
      const m = a.getAttribute('href').match(STATUS_RE);
      if (m) return { id: m[2], author: m[1] };
    }
    return null;
  }

  function pageTweet() {
    const m = location.pathname.match(STATUS_RE);
    return m ? { id: m[2], author: m[1] } : null;
  }

  function contextFor(el) {
    // 1) Photos are wrapped in a link to /user/status/ID/photo/N: exact tweet and index.
    const link = el.closest('a[href*="/status/"]');
    const lm = link && link.getAttribute('href').match(/\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})\/(photo|video)\/(\d)/);
    const article = el.closest('article');
    if (lm) return { site: 'x', kind: 'post', id: lm[2], author: lm[1], el, article, index: Number(lm[4]) - 1 };
    // 2) The article's own permalink.
    let t = article ? tweetIdOf(article) : null;
    // 3) The open tweet page or media viewer: /user/status/ID/photo/N
    if (!t) t = pageTweet();
    if (!t) return null;
    const photoIdx = location.pathname.match(/\/(photo|video)\/(\d)/);
    return {
      site: 'x',
      kind: 'post',
      id: t.id,
      author: t.author,
      el,
      article,
      index: !article && photoIdx ? Number(photoIdx[2]) - 1 : null,
    };
  }

  function pageContext() {
    const t = pageTweet();
    return t ? { site: 'x', kind: 'post', id: t.id, author: t.author } : null;
  }

  /** Public syndication data (works signed out), fetched by the background worker. */
  async function fallback(ctx) {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'x:syndication', id: ctx.id });
      if (!res || !res.ok) return null;
      const posts = Pluck.x.extractPosts(res.json, 'syndication');
      posts.forEach((p) => Pluck.store.add(p));
      return posts.find((p) => p.id === ctx.id) || null;
    } catch (_) {
      return null;
    }
  }

  /** Photos straight from the tweet's DOM, upgraded to original size. */
  function domPost(ctx) {
    const scope = ctx.article || (ctx.el && ctx.el.closest('[aria-modal="true"]')) || null;
    const imgs = scope
      ? [...scope.querySelectorAll('img[src*="pbs.twimg.com/media/"]')].filter((i) => accepts(i) && (!ctx.article || i.closest('article') === ctx.article))
      : ctx.el && ctx.el.tagName === 'IMG'
        ? [ctx.el]
        : [];
    const items = [];
    const seen = new Set();
    for (const img of imgs) {
      const url = Pluck.x.originalPhotoUrl(img.src);
      const k = U.assetKey(url);
      if (seen.has(k)) continue;
      seen.add(k);
      items.push({ type: 'image', url, thumb: img.src });
    }
    if (ctx.el && ctx.el.tagName === 'VIDEO') {
      const v = C.directVideoSrc(ctx.el);
      if (v) items.push({ type: 'video', url: v, thumb: ctx.el.poster });
    }
    if (!items.length) return null;
    return U.makePost({ site: 'x', id: ctx.id, author: ctx.author, items, source: 'dom' });
  }

  function accepts(el) {
    if (el.tagName === 'VIDEO') return true;
    if (!/pbs\.twimg\.com\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(el.src)) return false;
    // Link-preview cards point off-site; they are not the tweet's media.
    const a = el.closest('a[href]');
    if (a && !a.getAttribute('href').startsWith('/')) return false;
    return true;
  }

  Pluck.sites.x = {
    name: 'x',
    label: 'X',
    matches: (h) => /(^|\.)(x|twitter)\.com$/.test(h),
    contextFor,
    pageContext,
    fallback,
    domPost,
    accepts,
    // X serves video posters as the "thumb" of a video item, so a <video>
    // can be matched to its data through its poster image.
    keyFor: (el) => (el.tagName === 'VIDEO' ? el.poster : el.src),
    parse: (json, source) => Pluck.x.extractPosts(json, source),
    parseMeta: (json) => Pluck.x.extractTweetMeta(json),
    _test: { STATUS_RE },
  };
})(globalThis);
