/*
 * LinkedIn adapter: feed videos and images.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const C = Pluck.sites.common;
  const U = Pluck.util;
  const L = () => Pluck.linkedin;

  // Old feed: elements carry data-urn. New (2026) feed: each post is a role="listitem".
  const POST_SEL = '[data-urn*="urn:li:activity"], [data-id*="urn:li:activity"], [data-urn*="urn:li:ugcPost"], [data-urn*="urn:li:share"], .feed-shared-update-v2, [role="listitem"], article';

  function postContainer(el) {
    return el.closest(POST_SEL);
  }

  function urnOf(container) {
    if (!container) return null;
    const raw = container.getAttribute('data-urn') || container.getAttribute('data-id') || '';
    const m = raw.match(/urn:li:(?:activity|ugcPost|share):(\d+)/);
    if (m) return m[1];
    const inner = container.querySelector('[data-urn*="urn:li:activity"]');
    if (inner) return urnOf(inner);
    return null;
  }

  function authorOf(container) {
    if (!container) return '';
    const a = container.querySelector('a[href*="/in/"], a[href*="/company/"]');
    const m = a && a.getAttribute('href').match(/\/(?:in|company)\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function pageUrn() {
    const m = location.pathname.match(/urn:li:(?:activity|ugcPost|share):(\d+)|-activity-(\d+)/) || location.href.match(/urn%3Ali%3A(?:activity|ugcPost)%3A(\d+)/);
    return m ? m[1] || m[2] : null;
  }

  function contextFor(el) {
    const box = postContainer(el);
    const asset = L().assetIdFromUrl(el.poster || el.currentSrc || el.src || '');
    const id = urnOf(box) || pageUrn() || asset || 'post';
    return { site: 'linkedin', kind: 'post', id, asset, author: authorOf(box), el, box };
  }

  const isVideoCover = (el) => el && el.tagName === 'IMG' && /\/videocover/.test(el.currentSrc || el.src || '');

  function pageContext() {
    const id = pageUrn();
    return id ? { site: 'linkedin', kind: 'post', id } : null;
  }

  /** Find video data captured from LinkedIn's API through the shared asset id. */
  function fromStore(el) {
    if (!el || el.tagName !== 'VIDEO') return null;
    for (const u of [el.poster, el.currentSrc, el.src]) {
      const asset = L().assetIdFromUrl(u);
      if (!asset) continue;
      const p = Pluck.store.get('linkedin', asset);
      if (p) return p;
    }
    return null;
  }

  /**
   * The 2026 feed plays videos from a blob and keeps the MP4 addresses only
   * in the page's React state, so ask the page-world probe for them.
   */
  async function fallback(ctx) {
    const cached = fromStore(ctx.el);
    if (cached) return cached;
    if (!ctx.el || (ctx.el.tagName !== 'VIDEO' && !isVideoCover(ctx.el))) return null;
    const best = C.bestProbedVideo(await C.probe(ctx.el));
    if (!best) return null;
    const asset = L().assetIdFromUrl(best.url);
    return U.makePost({
      site: 'linkedin',
      id: ctx.id !== 'post' ? ctx.id : asset || 'video',
      aliases: [asset],
      author: ctx.author,
      items: [{ type: 'video', url: best.url, height: best.height, width: best.width }],
      source: 'page',
    });
  }

  function videoItem(video) {
    const fromAttr = L().parseDataSources(video.getAttribute('data-sources'));
    fromAttr.sort((a, b) => b.height - a.height);
    if (fromAttr[0]) return { type: 'video', url: fromAttr[0].url, height: fromAttr[0].height, thumb: video.poster };
    const direct = C.directVideoSrc(video);
    return direct ? { type: 'video', url: direct, thumb: video.poster } : null;
  }

  function domPost(ctx) {
    const items = [];
    const box = ctx.box;
    if (ctx.el && (ctx.el.tagName === 'VIDEO' || isVideoCover(ctx.el))) {
      const v = ctx.el.tagName === 'VIDEO' ? videoItem(ctx.el) : null;
      if (v) items.push(v);
    } else {
      const imgs = box ? [...box.querySelectorAll('img')].filter(isPostImage) : ctx.el ? [ctx.el] : [];
      const seen = new Set();
      for (const img of imgs) {
        const url = C.bestImgSrc(img);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        items.push({ type: 'image', url, thumb: img.src });
      }
    }
    if (!items.length) return null;
    // Keep the hovered image first, so "this item" is the one under the pointer.
    if (ctx.el && ctx.el.tagName === 'IMG') {
      const k = U.assetKey(C.bestImgSrc(ctx.el));
      items.sort((a, b) => (U.assetKey(b.url) === k) - (U.assetKey(a.url) === k));
    }
    return U.makePost({ site: 'linkedin', id: ctx.id, author: ctx.author, items, source: 'dom' });
  }

  function isPostImage(img) {
    const src = img.currentSrc || img.src || '';
    if (!/media\.licdn\.com\/dms\/image/.test(src)) return false;
    if (/profile-displayphoto|company-logo|profile-framedphoto|displaybackgroundimage|-banner/.test(src)) return false;
    const r = img.getBoundingClientRect();
    return r.width >= 120 && r.height >= 90;
  }

  function accepts(el) {
    if (el.tagName === 'VIDEO') return true;
    return isPostImage(el);
  }

  // Some feed photos and direct videos only appear in the rendered post.
  // Read explicit metadata only. Relative dates and abbreviated counts are ambiguous.
  function refreshMedia() {
    const seen = new Set();
    for (const el of document.querySelectorAll('video, img[src*="media.licdn.com/dms/image"]')) {
      if (!accepts(el) || isVideoCover(el)) continue;
      const ctx = contextFor(el);
      if (!ctx.box || ctx.id === 'post' || seen.has(ctx.id)) continue;
      const post = fromStore(el) || domPost(ctx);
      if (!post) continue;
      seen.add(ctx.id);
      const time = ctx.box.querySelector('time[datetime]')?.dateTime;
      post.takenAt ??= U.metricValue(Date.parse(time));
      post.likes ??= U.metricValue(ctx.box.getAttribute('data-reaction-count'));
      post.comments ??= U.metricValue(ctx.box.getAttribute('data-comment-count'));
      post.views ??= U.metricValue(ctx.box.getAttribute('data-view-count'));
      if (!post.author) post.author = ctx.author;
      if (post.source === 'dom') Pluck.store.add(post);
    }
  }

  Pluck.sites.linkedin = {
    refreshMedia,
    name: 'linkedin',
    label: 'LinkedIn',
    matches: (h) => /(^|\.)linkedin\.com$/.test(h),
    contextFor,
    pageContext,
    fallback,
    domPost,
    accepts,
    // LinkedIn DOM data is fresher than anything cached, so prefer it for images
    // (but a video's cover image stands for the video, which needs the probe).
    preferDom: (ctx) => !!ctx.el && ctx.el.tagName === 'IMG' && !isVideoCover(ctx.el),
    lookup: (ctx) => fromStore(ctx.el),
    parse: (json, source) => Pluck.linkedin.extractPosts(json, source),
  };
})(globalThis);
