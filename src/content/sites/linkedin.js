/*
 * LinkedIn adapter: feed videos and images.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const C = Pluck.sites.common;
  const U = Pluck.util;
  const L = () => Pluck.linkedin;

  const POST_SEL = '[data-urn*="urn:li:activity"], [data-id*="urn:li:activity"], [data-urn*="urn:li:ugcPost"], [data-urn*="urn:li:share"], .feed-shared-update-v2, article';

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
    const id = urnOf(box) || pageUrn() || U.assetKey(el.poster || el.src || '').split('.')[0];
    if (!id) return null;
    return { site: 'linkedin', kind: 'post', id, author: authorOf(box), el, box };
  }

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

  async function fallback(ctx) {
    return fromStore(ctx.el);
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
    if (ctx.el && ctx.el.tagName === 'VIDEO') {
      const v = videoItem(ctx.el);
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
    if (/profile-displayphoto|company-logo|profile-framedphoto|-banner/.test(src)) return false;
    const r = img.getBoundingClientRect();
    return r.width >= 120 && r.height >= 90;
  }

  function accepts(el) {
    if (el.tagName === 'VIDEO') return true;
    return isPostImage(el);
  }

  Pluck.sites.linkedin = {
    name: 'linkedin',
    label: 'LinkedIn',
    matches: (h) => /(^|\.)linkedin\.com$/.test(h),
    contextFor,
    pageContext,
    fallback,
    domPost,
    accepts,
    // LinkedIn DOM data is fresher than anything cached, so prefer it for images.
    preferDom: (ctx) => !!ctx.el && ctx.el.tagName === 'IMG',
    lookup: (ctx) => fromStore(ctx.el),
    parse: (json, source) => Pluck.linkedin.extractPosts(json, source),
  };
})(globalThis);
