/*
 * Instagram adapter: posts, reels, carousels, stories and highlights.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const C = Pluck.sites.common;
  const U = Pluck.util;

  const APP_ID = '936619743392459';
  const POST_RE = /\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/;

  function storyFromUrl(path = location.pathname) {
    let m = path.match(/^\/stories\/highlights\/(\d+)\/?(?:(\d+)\/?)?/);
    if (m) return { kind: 'highlight', reelId: `highlight:${m[1]}`, storyId: m[2] || null, user: null };
    m = path.match(/^\/stories\/([\w.]+)\/?(?:(\d+)\/?)?/);
    if (m && m[1] !== 'highlights') return { kind: 'story', reelId: null, storyId: m[2] || null, user: m[1] };
    return null;
  }

  function postIdFromUrl(path = location.pathname) {
    const m = path.match(POST_RE);
    return m ? m[1] : null;
  }

  function authorNear(el) {
    const art = el.closest('article') || document;
    const a = art.querySelector('header a[href^="/"][role="link"], header a[href^="/"]');
    if (a) {
      const m = a.getAttribute('href').match(/^\/([\w.]+)\/?$/);
      if (m) return m[1];
    }
    return '';
  }

  /** Describe what the user is pointing at. */
  function contextFor(el) {
    const story = storyFromUrl();
    if (story) return { site: 'instagram', kind: story.kind, id: story.storyId, story, el };
    const scope = el.closest('article') || el;
    const id = C.findIdNear(el, POST_RE) || (scope === el ? null : C.findIdNear(scope, POST_RE)) || postIdFromUrl();
    if (!id) return null;
    return { site: 'instagram', kind: 'post', id, author: authorNear(el), el };
  }

  /** Context when nothing is hovered (keyboard shortcut, popup). */
  function pageContext() {
    const story = storyFromUrl();
    if (story) return { site: 'instagram', kind: story.kind, id: story.storyId, story };
    const id = postIdFromUrl();
    return id ? { site: 'instagram', kind: 'post', id } : null;
  }

  async function igApi(path) {
    const res = await Pluck.util.pageFetch(path, {
      credentials: 'include',
      headers: {
        'X-IG-App-ID': APP_ID,
        'X-CSRFToken': C.cookie('csrftoken'),
        'X-Requested-With': 'XMLHttpRequest',
        Accept: '*/*',
      },
    });
    if (!res.ok) throw new Error(`Instagram API ${res.status}`);
    return res.json();
  }

  async function fetchPost(code) {
    // 1) Signed-in API (same call the web app makes).
    const mediaId = U.shortcodeToId(code);
    if (mediaId && C.cookie('ds_user_id')) {
      try {
        const json = await igApi(`/api/v1/media/${mediaId}/info/`);
        const posts = Pluck.meta.extractPosts(json, 'instagram', 'api');
        const p = posts.find((x) => x.id === code || x.aliases.includes(mediaId)) || posts[0];
        if (p) return p;
      } catch (_) {
        /* try the next way */
      }
    }
    // 2) Public embed page (works signed out for public posts).
    try {
      const html = await (await Pluck.util.pageFetch(`/p/${code}/embed/captioned/`, { credentials: 'omit' })).text();
      const posts = Pluck.meta.parseEmbedHtml(html);
      if (posts[0]) return posts[0];
    } catch (_) {
      /* give up */
    }
    return null;
  }

  /**
   * Last-resort lookup when the page's own data did not contain the post.
   * Instagram retired most of its old web endpoints in 2026 (they now answer
   * 404/500), so stories rely on the data the story viewer loads itself;
   * only the single-post endpoint and the public embed are still used.
   */
  async function fallback(ctx) {
    if (ctx.kind === 'post') return fetchPost(ctx.id);
    if (ctx.story && ctx.el) {
      const src = ctx.el.tagName === 'VIDEO' ? C.directVideoSrc(ctx.el) : C.bestImgSrc(ctx.el);
      const hit = src && Pluck.store.findByUrl(src);
      if (hit) return hit.post;
    }
    return null;
  }

  /** Build a post from what is visible, when no data is available at all. */
  function domPost(ctx) {
    const el = ctx.el;
    if (!el) return null;
    const url = el.tagName === 'VIDEO' ? C.directVideoSrc(el) : C.bestImgSrc(el);
    if (!url || url.startsWith('blob:')) return null;
    return U.makePost({
      site: 'instagram',
      id: ctx.id || U.assetKey(url).split('.')[0],
      author: ctx.author || (ctx.story && ctx.story.user) || '',
      items: [{ type: el.tagName === 'VIDEO' ? 'video' : 'image', url }],
      source: 'dom',
    });
  }

  /** Is this media element worth a button? (skip avatars, icons) */
  function accepts(el) {
    if (el.tagName === 'VIDEO') return true;
    const r = el.getBoundingClientRect();
    if (r.width < 150 || r.height < 150) return false;
    if (/s150x150|profile_pic|\/t51\.2885-19\//.test(el.src)) return false;
    return true;
  }

  Pluck.sites.instagram = {
    name: 'instagram',
    label: 'Instagram',
    matches: (h) => /(^|\.)instagram\.com$/.test(h),
    contextFor,
    pageContext,
    fallback,
    domPost,
    accepts,
    parse: (json, source) => Pluck.meta.extractPosts(json, 'instagram', source),
    parseReels: (json) => Pluck.meta.extractReels(json),
    // Fetch real file addresses for a post whose grid data had none.
    complete: (post) => fetchPost(post.id),
    storyId: () => {
      const s = storyFromUrl();
      return s ? s.storyId : null;
    },
    _test: { storyFromUrl, postIdFromUrl, POST_RE },
  };
})(globalThis);
