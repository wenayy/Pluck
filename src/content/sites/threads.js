/*
 * Threads adapter (threads.com, formerly threads.net).
 * Threads uses Instagram's media format, so the Meta parser does the work.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const C = Pluck.sites.common;
  const U = Pluck.util;

  const POST_RE = /\/@[\w.]+\/post\/([A-Za-z0-9_-]{5,})/;
  const USER_RE = /^\/@([\w.]+)/;

  function authorNear(el) {
    let node = el;
    for (let d = 0; node && d < 14; d++, node = node.parentElement) {
      const a = node.querySelector && node.querySelector('a[href^="/@"]');
      if (a) {
        const m = a.getAttribute('href').match(USER_RE);
        if (m) return m[1];
      }
    }
    return '';
  }

  function contextFor(el) {
    const id = C.findIdNear(el, POST_RE) || pageId();
    if (!id) return null;
    return { site: 'threads', kind: 'post', id, author: authorNear(el), el };
  }

  function pageId() {
    const m = location.pathname.match(POST_RE);
    return m ? m[1] : null;
  }

  function pageContext() {
    const id = pageId();
    return id ? { site: 'threads', kind: 'post', id } : null;
  }

  /** Threads has no public JSON endpoint we can rely on; re-read the post page. */
  async function fallback(ctx) {
    if (!ctx.id) return null;
    const user = ctx.author || (location.pathname.match(USER_RE) || [])[1] || '_';
    try {
      const html = await (await Pluck.util.pageFetch(`/@${user}/post/${ctx.id}`, { credentials: 'include' })).text();
      const posts = [];
      const re = /<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g;
      let m;
      while ((m = re.exec(html))) {
        if (!m[1].includes('image_versions2')) continue;
        for (const json of U.parseJsonLoose(m[1])) posts.push(...Pluck.meta.extractPosts(json, 'threads', 'ssr'));
      }
      posts.forEach((p) => Pluck.store.add(p));
      return posts.find((p) => p.id === ctx.id) || null;
    } catch (_) {
      return null;
    }
  }

  function domPost(ctx) {
    const el = ctx.el;
    if (!el) return null;
    const url = el.tagName === 'VIDEO' ? C.directVideoSrc(el) : C.bestImgSrc(el);
    if (!url || url.startsWith('blob:')) return null;
    return U.makePost({
      site: 'threads',
      id: ctx.id || U.assetKey(url).split('.')[0],
      author: ctx.author,
      items: [{ type: el.tagName === 'VIDEO' ? 'video' : 'image', url }],
      source: 'dom',
    });
  }

  function accepts(el) {
    if (el.tagName === 'VIDEO') return true;
    const r = el.getBoundingClientRect();
    if (r.width < 140 || r.height < 140) return false;
    if (/s150x150|profile_pic|\/t51\.2885-19\//.test(el.src)) return false;
    return true;
  }

  Pluck.sites.threads = {
    name: 'threads',
    label: 'Threads',
    matches: (h) => /(^|\.)threads\.(com|net)$/.test(h),
    contextFor,
    pageContext,
    fallback,
    domPost,
    accepts,
    parse: (json, source) => Pluck.meta.extractPosts(json, 'threads', source),
    _test: { POST_RE },
  };
})(globalThis);
