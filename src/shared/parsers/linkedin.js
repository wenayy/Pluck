/*
 * Parser for LinkedIn video data.
 * LinkedIn's API ("voyager") returns VideoPlayMetadata objects that carry
 * progressive MP4 streams. The same media asset id appears in the stream URL
 * and in the poster image URL, so the page's <video> element can be matched
 * to its data through that id.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const U = Pluck.util || (typeof require === 'function' ? require('../util.js') : null);

  /**
   * Asset id inside LinkedIn media URLs, e.g.
   *   https://dms.licdn.com/playlist/vid/v2/D5605AQH1a2b3c/mp4-720p-30fp-crf28/...
   *   https://media.licdn.com/dms/image/v2/D5605AQH1a2b3c/videocover-high/...
   */
  function assetIdFromUrl(url) {
    if (!url || typeof url !== 'string') return null;
    const m =
      url.match(/\/(?:vid|image|document)\/(?:v\d+\/)?([A-Za-z0-9_-]{10,})\//) ||
      url.match(/\/playlist\/vid\/(?:v\d+\/)?([A-Za-z0-9_-]{10,})\//);
    return m ? m[1] : null;
  }

  function streamsFrom(meta) {
    const out = [];
    for (const s of meta.progressiveStreams || []) {
      const loc = (s.streamingLocations || [])[0];
      if (!loc || !loc.url) continue;
      out.push({ url: loc.url, width: s.width, height: s.height, bitrate: s.bitRate, mediaType: s.mediaType });
    }
    return out;
  }

  function thumbFrom(meta) {
    const t = meta.thumbnail;
    if (!t) return null;
    const root = t.rootUrl || '';
    const art = U.pickLargest((t.artifacts || []).map((a) => ({ url: root + (a.fileIdentifyingUrlPathSegment || ''), width: a.width, height: a.height })));
    return art ? art.url : null;
  }

  /** Turn every VideoPlayMetadata-like object into a post keyed by asset id. */
  function extractPosts(json, source) {
    const posts = [];
    U.walk(json, (o) => {
      if (!Array.isArray(o.progressiveStreams) || !o.progressiveStreams.length) return false;
      const streams = streamsFrom(o).filter((s) => !s.mediaType || /mp4/.test(s.mediaType));
      const best = U.pickLargest(streams);
      if (!best) return true;
      const thumb = thumbFrom(o);
      const asset = assetIdFromUrl(best.url) || assetIdFromUrl(thumb) || o.media || o.entityUrn;
      if (!asset) return true;
      posts.push(
        U.makePost({
          site: 'linkedin',
          id: asset,
          aliases: [assetIdFromUrl(thumb), o.media, o.entityUrn, o.trackingId],
          author: '',
          caption: o.title && typeof o.title === 'object' ? o.title.text || '' : '',
          items: [{ type: 'video', url: best.url, width: best.width, height: best.height, thumb }],
          source,
        })
      );
      return true;
    });
    return posts;
  }

  /**
   * LinkedIn sometimes puts the streams straight on the <video> element as a
   * JSON attribute: data-sources='[{"src":"https://dms.licdn.com/...","type":"video/mp4"}]'.
   */
  function parseDataSources(attr) {
    if (!attr) return [];
    try {
      const list = JSON.parse(attr);
      return (Array.isArray(list) ? list : [])
        .filter((s) => s && s.src && /^https:/.test(s.src))
        .map((s) => {
          const q = String(s.src).match(/mp4-(\d{3,4})p/);
          return { url: s.src, height: q ? Number(q[1]) : 0, width: 0, type: s.type };
        });
    } catch (_) {
      return [];
    }
  }

  const MARKERS = ['progressiveStreams'];

  Pluck.linkedin = { extractPosts, assetIdFromUrl, parseDataSources, MARKERS };
  if (typeof module !== 'undefined' && module.exports) module.exports = Pluck.linkedin;
})(typeof globalThis !== 'undefined' ? globalThis : this);
