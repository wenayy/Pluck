/*
 * In-page memory of every post Pluck has seen on this tab.
 * Posts are indexed by id, by their aliases, and by the file name of every
 * media item, so an <img> or <video> on screen can be matched back to its post.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const U = Pluck.util;

  const MAX_POSTS = 3000;
  const byId = new Map(); // "site:id" -> post
  const byAsset = new Map(); // asset file name -> { post, index }
  const order = new Map(); // insertion order for trimming
  const listeners = new Set();

  const SOURCE_RANK = { page: 3, ssr: 3, api: 2, embed: 1, syndication: 1, dom: 0 };

  function keyOf(site, id) {
    return `${site}:${id}`;
  }

  function indexAssets(post) {
    post.items.forEach((it, index) => {
      for (const k of [it.key, it.urlKey, U.assetKey(it.thumb)]) {
        if (k && k.length > 6) byAsset.set(k, { post, index });
      }
    });
  }

  function unindex(post) {
    for (const id of [post.id, ...(post.aliases || [])]) {
      const key = keyOf(post.site, id);
      if (byId.get(key) === post) byId.delete(key);
    }
    for (const item of post.items) {
      for (const key of [item.key, item.urlKey, U.assetKey(item.thumb)]) {
        if (byAsset.get(key)?.post === post) byAsset.delete(key);
      }
    }
  }

  function better(oldP, newP) {
    if (!oldP) return true;
    // Real file addresses always beat "address not loaded yet".
    const oldPending = U.hasPending(oldP);
    const newPending = U.hasPending(newP);
    if (oldPending !== newPending) return oldPending;
    if (newP.items.length !== oldP.items.length) return newP.items.length > oldP.items.length;
    return (SOURCE_RANK[newP.source] || 0) >= (SOURCE_RANK[oldP.source] || 0);
  }

  function add(post) {
    if (!post || !post.id || !post.items || !post.items.length) return null;
    const k = keyOf(post.site, post.id);
    const old = byId.get(k);
    if (!better(old, post)) {
      if (post.repostedBy && !old.repostedBy) old.repostedBy = post.repostedBy;
      for (const k of ['views', 'likes', 'comments']) if (old[k] == null && post[k] != null) old[k] = post[k];
      return old;
    }
    // Keep fields we learned earlier (e.g. author from the DOM).
    if (old) {
      post.author = post.author || old.author;
      post.caption = post.caption || old.caption;
      post.takenAt = post.takenAt || old.takenAt;
      post.repostedBy = post.repostedBy || old.repostedBy;
      for (const k of ['views', 'likes', 'comments']) if (post[k] == null) post[k] = old[k];
    }
    if (order.has(k)) unindex(order.get(k));
    post.seenAt = Date.now();
    byId.set(k, post);
    for (const a of post.aliases || []) if (a && a !== post.id) byId.set(keyOf(post.site, a), post);
    indexAssets(post);
    order.delete(k);
    order.set(k, post);
    if (order.size > MAX_POSTS) {
      const [key, oldest] = order.entries().next().value;
      unindex(oldest);
      order.delete(key);
    }
    listeners.forEach((fn) => {
      try {
        fn(post);
      } catch (_) {
        /* ignore */
      }
    });
    return post;
  }

  function get(site, id) {
    if (!id) return null;
    return byId.get(keyOf(site, id)) || null;
  }

  /** Find the post (and item index) that owns a media URL. */
  function findByUrl(url) {
    const k = U.assetKey(url);
    if (!k || k.length <= 6) return null;
    return byAsset.get(k) || null;
  }

  function all() {
    const seen = new Set();
    const out = [];
    for (const p of byId.values()) {
      if (seen.has(p)) continue;
      seen.add(p);
      out.push(p);
    }
    return out.sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0));
  }

  // Story collections: "site:reelId" -> { id, kind, user, title, postIds }
  const reels = new Map();
  function addReel(site, reel) {
    if (!reel || !reel.id) return;
    const k = keyOf(site, reel.id);
    const old = reels.get(k);
    if (old && old.postIds.length > reel.postIds.length) return;
    reels.set(k, { ...reel, site, seenAt: Date.now() });
  }
  function getReels(site, filter = {}) {
    const out = [];
    for (const r of reels.values()) {
      if (r.site !== site) continue;
      if (filter.user && r.user.toLowerCase() !== filter.user.toLowerCase()) continue;
      if (filter.kind && r.kind !== filter.kind) continue;
      if (filter.id && r.id !== filter.id) continue;
      out.push(r);
    }
    return out;
  }

  // Light facts about items without media (X tweets): id -> { reply, takenAt, author }.
  const meta = new Map();
  function setMeta(site, m) {
    if (!m || !m.id) return;
    if (meta.size > 20000) meta.clear();
    meta.set(keyOf(site, m.id), m);
  }
  const getMeta = (site, id) => meta.get(keyOf(site, id)) || null;
  /** How many items (with or without media) are loaded, optionally for one author. */
  function countLoaded(site, author) {
    const a = (author || '').toLowerCase();
    const ids = new Set();
    for (const m of meta.values()) if (m.id && (!a || (m.author || '').toLowerCase() === a)) ids.add(m.id);
    for (const p of byId.values()) if (p.site === site && (!a || (p.author || '').toLowerCase() === a)) ids.add(p.id);
    return ids.size;
  }

  function onAdd(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  Pluck.store = { add, get, findByUrl, all, onAdd, addReel, getReels, setMeta, getMeta, countLoaded, size: () => byId.size };
})(globalThis);
