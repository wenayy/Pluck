/*
 * Parser for X (Twitter) tweets.
 * Handles GraphQL timeline/detail responses (tweet.legacy.extended_entities)
 * and the public syndication endpoint (mediaDetails).
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const U = Pluck.util || (typeof require === 'function' ? require('../util.js') : null);

  /** Photo URL at original size: https://pbs.twimg.com/media/ID?format=jpg&name=orig */
  function originalPhotoUrl(url) {
    if (!url) return url;
    try {
      const u = new URL(url);
      if (!/pbs\.twimg\.com$/.test(u.hostname)) return url;
      let fmt = u.searchParams.get('format');
      const m = u.pathname.match(/^(.*)\.([a-z0-9]+)$/i);
      let path = u.pathname;
      if (m) {
        path = m[1];
        fmt = fmt || m[2];
      }
      return `https://pbs.twimg.com${path}?format=${(fmt || 'jpg').toLowerCase()}&name=orig`;
    } catch (_) {
      return url;
    }
  }

  function bestVariant(videoInfo) {
    const variants = ((videoInfo && videoInfo.variants) || []).filter(
      (v) => v && v.url && (v.content_type === 'video/mp4' || /\.mp4(\?|$)/.test(v.url))
    );
    if (!variants.length) return null;
    variants.sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
    return variants[0];
  }

  function itemFromMedia(m) {
    if (!m || !m.type) return null;
    const size = (m.original_info && { w: m.original_info.width, h: m.original_info.height }) || {};
    if (m.type === 'photo') {
      const url = originalPhotoUrl(m.media_url_https || m.media_url);
      return url ? { type: 'image', url, width: size.w, height: size.h, thumb: m.media_url_https } : null;
    }
    if (m.type === 'video' || m.type === 'animated_gif') {
      const v = bestVariant(m.video_info);
      if (!v) return null;
      return {
        type: 'video',
        url: v.url.replace(/\?tag=\d+$/, ''),
        width: size.w,
        height: size.h,
        thumb: m.media_url_https,
        gif: m.type === 'animated_gif',
      };
    }
    return null;
  }

  function screenNameOf(result) {
    const u = result && result.core && result.core.user_results && result.core.user_results.result;
    if (!u) return '';
    return (u.core && u.core.screen_name) || (u.legacy && u.legacy.screen_name) || '';
  }

  /**
   * One shape for a tweet, whichever way X sends it. The classic payload keeps
   * everything under `legacy`; the newer one moves the text and date into
   * `details`, the counters into `counts`, the media into `media_entities2`
   * and marks replies with `reply_to_results`. Both are read here.
   */
  function tweetView(t) {
    const legacy = t.legacy || {};
    const details = t.details || {};
    const counts = t.counts || {};
    const num = (a, b) => (a != null ? a : b != null ? b : null);
    const date = legacy.created_at ? Date.parse(legacy.created_at) : details.created_at_ms ? Number(details.created_at_ms) : null;
    const media =
      (legacy.extended_entities && legacy.extended_entities.media) ||
      (Array.isArray(t.media_entities2) && t.media_entities2.length ? t.media_entities2 : null) ||
      (legacy.entities && legacy.entities.media) ||
      [];
    return {
      id: t.rest_id || legacy.id_str || null,
      text: legacy.full_text != null ? legacy.full_text : details.full_text != null ? details.full_text : '',
      hasText: 'full_text' in legacy || 'full_text' in details,
      date: Number.isFinite(date) ? date : null,
      reply: !!(legacy.in_reply_to_status_id_str || t.reply_to_results || t.reply_to_user_results),
      likes: num(legacy.favorite_count, counts.favorite_count),
      comments: num(legacy.reply_count, counts.reply_count),
      views: t.views && t.views.count != null ? Number(t.views.count) : null,
      repost: (legacy.retweeted_status_result || t.retweeted_status_result || {}).result || null,
      media,
    };
  }

  /** Normalize a GraphQL Tweet result. */
  function postFromGraphql(result, source) {
    if (!result) return null;
    if (result.__typename === 'TweetWithVisibilityResults' && result.tweet) result = result.tweet;
    if (!result.legacy && !result.details) return null;
    const v = tweetView(result);
    // A repost: the media belongs to the original tweet; remember who reposted it.
    if (v.repost) {
      const p = postFromGraphql(v.repost, source);
      if (p) p.repostedBy = screenNameOf(result);
      return p;
    }
    const items = v.media.map(itemFromMedia).filter(Boolean);
    if (!items.length || !v.id) return null;
    return U.makePost({
      site: 'x',
      id: v.id,
      author: screenNameOf(result),
      reply: v.reply,
      views: v.views,
      likes: v.likes,
      comments: v.comments,
      caption: v.text,
      takenAt: v.date,
      items,
      source,
    });
  }

  /** Normalize a syndication tweet (cdn.syndication.twimg.com/tweet-result). */
  function postFromSyndication(t, source) {
    if (!t || !t.id_str) return null;
    const media = t.mediaDetails || [];
    const items = media.map(itemFromMedia).filter(Boolean);
    if (!items.length) return null;
    return U.makePost({
      site: 'x',
      id: t.id_str,
      author: (t.user && t.user.screen_name) || '',
      caption: t.text || '',
      takenAt: t.created_at ? Date.parse(t.created_at) : null,
      items,
      source,
    });
  }

  function extractPosts(json, source) {
    const posts = [];
    U.walk(json, (o) => {
      if ((o.legacy || o.details) && (o.rest_id || (o.legacy && o.legacy.id_str)) && (o.__typename === 'Tweet' || o.media_entities2 || (o.legacy && (o.legacy.extended_entities || o.legacy.entities)))) {
        const p = postFromGraphql(o, source);
        if (p) posts.push(p);
      } else if (o.__typename === 'TweetWithVisibilityResults' && o.tweet) {
        const p = postFromGraphql(o, source);
        if (p) posts.push(p);
      } else if (o.id_str && Array.isArray(o.mediaDetails)) {
        const p = postFromSyndication(o, source);
        if (p) posts.push(p);
      }
      return false;
    });
    return posts;
  }

  /**
   * Light facts about every tweet in a payload (with or without media):
   * whether it is a reply, when it was posted, who wrote it.
   * The delete tool needs these to tell posts from replies and to apply dates.
   */
  function extractTweetMeta(json) {
    const out = [];
    U.walk(json, (o) => {
      const t = o.__typename === 'TweetWithVisibilityResults' && o.tweet ? o.tweet : o;
      if (!t.legacy && !t.details) return false;
      const v = tweetView(t);
      if (!v.id || !v.hasText) return false;
      out.push({ id: String(v.id), reply: v.reply, takenAt: v.date, author: screenNameOf(t), likes: v.likes, views: v.views });
      return false;
    });
    return out;
  }

  /** Token the syndication endpoint expects (same formula as the official embed widget). */
  function syndicationToken(id) {
    return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  }

  const MARKERS = ['extended_entities', 'mediaDetails', 'video_info', 'media_url_https'];

  Pluck.x = { extractPosts, extractTweetMeta, originalPhotoUrl, bestVariant, syndicationToken, postFromSyndication, MARKERS };
  if (typeof module !== 'undefined' && module.exports) module.exports = Pluck.x;
})(typeof globalThis !== 'undefined' ? globalThis : this);
