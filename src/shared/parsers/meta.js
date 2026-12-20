/*
 * Parser for Instagram and Threads media objects.
 * Both apps use the same "v1" media shape (image_versions2, video_versions,
 * carousel_media) and Instagram also still serves the older GraphQL shape
 * (display_url, video_url, edge_sidecar_to_children) in embeds.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const U = Pluck.util || (typeof require === 'function' ? require('../util.js') : null);

  function bestImage(node) {
    const cands = node && node.image_versions2 && node.image_versions2.candidates;
    const best = U.pickLargest(cands);
    if (best) return best;
    if (node && node.display_url) {
      const res = U.pickLargest(
        (node.display_resources || []).map((r) => ({ url: r.src, width: r.config_width, height: r.config_height }))
      );
      return res || { url: node.display_url, width: node.dimensions && node.dimensions.width, height: node.dimensions && node.dimensions.height };
    }
    return null;
  }

  function bestVideo(node) {
    if (!node) return null;
    if (Array.isArray(node.video_versions) && node.video_versions.length) {
      return U.pickLargest(node.video_versions);
    }
    if (node.video_url) {
      return {
        url: node.video_url,
        width: node.dimensions && node.dimensions.width,
        height: node.dimensions && node.dimensions.height,
      };
    }
    return null;
  }

  /** One media node (single image, single video, or a carousel child). */
  function itemFromNode(node) {
    const isVideo =
      node.media_type === 2 ||
      node.is_video === true ||
      (Array.isArray(node.video_versions) && node.video_versions.length > 0) ||
      !!node.video_url;
    const img = bestImage(node);
    if (isVideo) {
      const v = bestVideo(node);
      if (v && v.url) {
        return { type: 'video', url: v.url, width: v.width, height: v.height, thumb: img && img.url };
      }
      // Grid data (e.g. the profile's Reels tab) describes the video but leaves
      // out its file address. Keep it as a video and fetch the address later,
      // so the cover image is never saved in its place.
      if (img && img.url) return { type: 'video', url: img.url, pending: true, width: img.width, height: img.height, thumb: img.url };
      return null;
    }
    if (img && img.url) return { type: 'image', url: img.url, width: img.width, height: img.height, thumb: img.url };
    return null;
  }

  function childrenOf(node) {
    if (Array.isArray(node.carousel_media) && node.carousel_media.length) return node.carousel_media;
    const edges = node.edge_sidecar_to_children && node.edge_sidecar_to_children.edges;
    if (Array.isArray(edges) && edges.length) return edges.map((e) => e && e.node).filter(Boolean);
    return null;
  }

  function captionOf(node) {
    if (node.caption && typeof node.caption === 'object' && node.caption.text) return node.caption.text;
    if (typeof node.caption === 'string') return node.caption;
    const e = node.edge_media_to_caption && node.edge_media_to_caption.edges;
    if (Array.isArray(e) && e[0] && e[0].node) return e[0].node.text || '';
    if (node.text_post_app_info && node.text_post_app_info.text_fragments) {
      return (node.text_post_app_info.text_fragments.fragments || []).map((f) => f.plaintext || '').join('');
    }
    return '';
  }

  function authorOf(node) {
    return (
      (node.user && node.user.username) ||
      (node.owner && node.owner.username) ||
      (node.caption && node.caption.user && node.caption.user.username) ||
      ''
    );
  }

  /** Does this object look like a top-level media/post node? */
  function looksLikeMedia(o) {
    if (!o || typeof o !== 'object') return false;
    const hasId = typeof o.code === 'string' || typeof o.shortcode === 'string' || o.pk != null;
    if (!hasId) return false;
    return (
      !!o.image_versions2 ||
      Array.isArray(o.video_versions) ||
      Array.isArray(o.carousel_media) ||
      typeof o.display_url === 'string' ||
      typeof o.video_url === 'string' ||
      !!o.edge_sidecar_to_children
    );
  }

  /** Convert one media node into a normalized post (or null). */
  function postFromNode(node, site, source) {
    const kids = childrenOf(node);
    const items = kids ? kids.map(itemFromNode).filter(Boolean) : [itemFromNode(node)].filter(Boolean);
    if (!items.length) return null;
    const code = node.code || node.shortcode || null;
    const pk = node.pk != null ? String(node.pk) : node.id != null ? String(node.id).split('_')[0] : null;
    const id = code || pk;
    if (!id) return null;
    const num = (...v) => {
      for (const x of v) {
        const value = U.metricValue(x);
        if (value != null && value >= 0) return value;
      }
      return null;
    };
    return U.makePost({
      site,
      id,
      views: num(node.play_count, node.ig_play_count, node.view_count, node.video_view_count, node.video_play_count),
      likes: num(node.like_count, node.edge_liked_by && node.edge_liked_by.count, node.edge_media_preview_like && node.edge_media_preview_like.count),
      comments: num(node.comment_count, node.edge_media_to_comment && node.edge_media_to_comment.count),
      aliases: [code, pk, node.id != null ? String(node.id) : null],
      author: authorOf(node),
      caption: captionOf(node),
      takenAt: node.taken_at ? Number(node.taken_at) * 1000 : node.taken_at_timestamp ? Number(node.taken_at_timestamp) * 1000 : null,
      items,
      source,
    });
  }

  /**
   * Find every post inside an arbitrary JSON payload.
   * Carousel children are not reported as separate posts.
   */
  function extractPosts(json, site, source) {
    const posts = [];
    const children = new WeakSet();
    U.walk(json, (o) => {
      if (children.has(o) || !looksLikeMedia(o)) return false;
      const p = postFromNode(o, site, source);
      if (p) {
        posts.push(p);
        // Carousel children already belong to this post. Keep walking the
        // rest of the object, because a quoted or reposted post can be
        // nested inside it (Threads does this).
        const kids = childrenOf(o);
        if (kids) kids.forEach((k) => k && typeof k === 'object' && children.add(k));
      }
      return false;
    });
    return posts;
  }

  /**
   * The public embed page (/p/CODE/embed/captioned/) carries the post in a
   * double-encoded "contextJSON" string. Works without signing in for public posts.
   */
  function parseEmbedHtml(html) {
    if (typeof html !== 'string') return [];
    const m = html.match(/"contextJSON"\s*:\s*("(?:[^"\\]|\\.)*")/);
    if (!m) return [];
    try {
      const ctx = JSON.parse(JSON.parse(m[1]));
      return extractPosts(ctx, 'instagram', 'embed');
    } catch (_) {
      return [];
    }
  }

  /**
   * Story collections ("reels"): a user's current stories or one highlight.
   * Returns [{ id, user, title, kind, postIds }] where postIds point at the
   * posts returned by extractPosts for the same payload.
   */
  function extractReels(json) {
    const reels = [];
    U.walk(json, (o) => {
      if (!Array.isArray(o.items) || !o.items.length || o.id == null) return false;
      if (!o.items.some(looksLikeMedia)) return false;
      const id = String(o.id);
      const isHighlight = id.startsWith('highlight:') || o.reel_type === 'highlight_reel';
      reels.push({
        id,
        kind: isHighlight ? 'highlight' : 'story',
        user: (o.user && o.user.username) || '',
        title: typeof o.title === 'string' ? o.title : '',
        postIds: o.items.map((it) => it.code || (it.pk != null ? String(it.pk) : null)).filter(Boolean),
      });
      return false;
    });
    return reels;
  }

  /** Text markers that tell us a response is worth parsing. */
  const MARKERS = ['video_versions', 'image_versions2', 'display_url', 'video_url', 'carousel_media'];

  Pluck.meta = { extractPosts, extractReels, parseEmbedHtml, postFromNode, looksLikeMedia, MARKERS };
  if (typeof module !== 'undefined' && module.exports) module.exports = Pluck.meta;
})(typeof globalThis !== 'undefined' ? globalThis : this);
