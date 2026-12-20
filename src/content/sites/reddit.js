/* Reddit media from rendered posts and the site's public post JSON. */
(function (root) {
  'use strict';

  const Pluck = root.Pluck;
  const C = Pluck.sites.common;
  const U = Pluck.util;
  const POST = /\/comments\/([a-z0-9]+)(?:\/|$)/i;
  const CARD = 'shreddit-post, .thing.link';

  function mediaUrl(value, type) {
    if (typeof value !== 'string') return null;
    try {
      const parsed = new URL(value.replace(/&amp;/g, '&'));
      const pattern = type === 'video' ? /^v\.redd\.it$/ : /^(i|preview)\.redd\.it$/;
      if (parsed.protocol !== 'https:' || !pattern.test(parsed.hostname)) return null;
      if (type === 'video' && !/\.mp4$/i.test(parsed.pathname)) return null;
      return parsed.href;
    } catch (_) {
      return null;
    }
  }

  function item(value, type, thumb) {
    const url = mediaUrl(value, type);
    return url && { type, url, thumb: mediaUrl(thumb, 'image') || undefined };
  }

  function fromData(post) {
    const id = /^t3_([a-z0-9]+)$/i.exec(post.name || '')?.[1];
    if (!id) return null;
    const video = post.secure_media?.reddit_video || post.media?.reddit_video;
    const image = post.preview?.images?.[0]?.source?.url;
    const gallery = (post.gallery_data?.items || []).map(({ media_id }) => {
      const data = post.media_metadata?.[media_id]?.s;
      return item(data?.u || data?.gif, 'image');
    }).filter(Boolean);
    const items = gallery.length ? gallery : [
      video ? item(video.fallback_url, 'video', image)
        : item(post.url_overridden_by_dest || post.url, 'image', image),
    ].filter(Boolean);
    if (!items.length) return null;
    return U.makePost({
      site: 'reddit', id, source: 'api', items, author: post.author, caption: post.title,
      takenAt: Number.isFinite(post.created_utc) ? post.created_utc * 1000 : null,
      likes: Number.isFinite(post.score) ? post.score : null,
      comments: Number.isFinite(post.num_comments) ? post.num_comments : null,
    });
  }

  function contextForCard(card, el) {
    const permalink = card?.getAttribute('permalink') || card?.querySelector('a[href*="/comments/"]')?.getAttribute('href');
    const id = /^(?:thing_)?t3_([a-z0-9]+)$/i.exec(card?.getAttribute('post-id') || card?.id || '')?.[1]
      || (permalink || location.pathname).match(POST)?.[1];
    return id ? { site: 'reddit', kind: 'post', id, el, card } : null;
  }

  function contextFor(el) {
    const card = el.closest(CARD) || el.getRootNode().host?.closest(CARD);
    return contextForCard(card, el);
  }

  function pageContext() {
    return location.pathname.match(POST) ? contextForCard(null) : null;
  }

  function elementItem(el) {
    return el.tagName === 'VIDEO'
      ? item(C.directVideoSrc(el), 'video', el.poster)
      : item(C.bestImgSrc(el), 'image');
  }

  function numberAttr(card, name) {
    const value = card?.getAttribute(name);
    return value?.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
  }

  function domPost(ctx) {
    const card = ctx.card;
    const media = card ? [...card.querySelectorAll('img,video')].filter(el => el.closest(CARD) === card) : [];
    for (const player of card?.querySelectorAll('shreddit-player') || []) {
      if (player.closest(CARD) === card) media.push(...(player.shadowRoot?.querySelectorAll('video') || []));
    }
    if (ctx.el && !media.includes(ctx.el)) media.unshift(ctx.el);
    const visibleItems = media.map(elementItem).filter(Boolean);
    const video = visibleItems.filter(it => it.type === 'video');
    // A player's preview image is not a separate downloadable photo.
    const candidates = media.some(el => el.tagName === 'VIDEO') ? video : visibleItems;
    const items = [...new Map(candidates.map(it => [it.url, it])).values()];
    if (!items.length) return null;
    const date = Date.parse(card?.getAttribute('created-timestamp') || '');
    return U.makePost({
      site: 'reddit', id: ctx.id, source: 'dom', items,
      author: card?.getAttribute('author'), caption: card?.getAttribute('post-title'),
      takenAt: Number.isFinite(date) ? date : null,
      likes: numberAttr(card, 'score'), comments: numberAttr(card, 'comment-count'),
    });
  }

  function scanPage() {
    const posts = new Map();
    for (const card of document.querySelectorAll(CARD)) {
      const ctx = contextForCard(card);
      if (!ctx) continue;
      // A native player may still have a blob URL after a successful lookup.
      // Reuse its resolved video while this post is present in the feed.
      const rendered = domPost(ctx);
      const post = rendered ? Pluck.store.add(rendered) : Pluck.store.get('reddit', ctx.id);
      if (post && (!posts.has(post.id) || post.items.length > posts.get(post.id).items.length)) posts.set(post.id, post);
    }
    return [...posts.values()];
  }

  async function fallback(ctx) {
    const visible = domPost(ctx);
    if (visible && ctx.el && elementItem(ctx.el)) return visible;
    if (!/^[a-z0-9]+$/i.test(ctx.id)) return visible;
    try {
      const response = await U.pageFetch(`/comments/${ctx.id}.json?raw_json=1`, { credentials: 'same-origin' });
      if (!response.ok) return visible;
      const [listing] = await response.json();
      const data = listing?.data?.children?.find(({ kind, data }) => kind === 't3' && data?.name === `t3_${ctx.id}`)?.data;
      return (data && fromData(data)) || visible;
    } catch (_) {
      return visible;
    }
  }

  Pluck.sites.reddit = {
    name: 'reddit', label: 'Reddit', matches: host => /(^|\.)reddit\.com$/.test(host),
    contextFor, pageContext, fallback, domPost, scanPage,
    accepts: el => el.tagName === 'VIDEO' ? !!contextFor(el) : !!elementItem(el),
    keyFor: el => elementItem(el)?.url,
    parse: () => [],
    _test: { fromData },
  };
})(globalThis);
