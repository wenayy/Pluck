/*
 * Bulk download: find everything on a profile, story or highlight.
 *
 * Instead of calling private APIs (which break often and can get accounts
 * rate-limited), Pluck lets the site load its own pages: it scrolls the
 * profile, or steps through the story viewer, and keeps every post the site
 * loads. This is slower than an API, but it keeps working when the site changes.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const A = Pluck.auto;
  const store = Pluck.store;

  const IG_RESERVED = new Set(['explore', 'reels', 'direct', 'accounts', 'stories', 'p', 'reel', 'tv', 'about', 'legal', 'developer', 'emails', 'challenge', 'web', 'ar']);
  const X_RESERVED = new Set(['home', 'explore', 'i', 'notifications', 'messages', 'search', 'settings', 'compose', 'login', 'logout', 'tos', 'privacy', 'jobs', 'hashtag']);

  /** What can be bulk-downloaded on the current page? */
  function detect(site, path = location.pathname) {
    if (site === 'instagram') {
      let m = path.match(/^\/stories\/highlights\/(\d+)/);
      if (m) return { site, kind: 'highlight', id: `highlight:${m[1]}`, label: 'Highlights' };
      m = path.match(/^\/stories\/([\w.]+)/);
      if (m) return { site, kind: 'stories', user: m[1], label: `Stories of @${m[1]}` };
      m = path.match(/^\/([\w.]+)\/?(reels|tagged)?\/?$/);
      if (m && !IG_RESERVED.has(m[1])) return { site, kind: 'profile', user: m[1], tab: m[2] || 'posts', label: `@${m[1]} — ${m[2] === 'reels' ? 'reels' : m[2] === 'tagged' ? 'tagged posts' : 'posts & reels'}` };
    }
    if (site === 'x') {
      const m = path.match(/^\/([A-Za-z0-9_]{1,15})(?:\/(with_replies|media|highlights|articles))?\/?$/);
      if (m && !X_RESERVED.has(m[1].toLowerCase())) {
        const tab = m[2] || 'posts';
        const names = { posts: 'posts', with_replies: 'posts & replies', media: 'media', highlights: 'highlights', articles: 'articles' };
        return { site, kind: 'profile', user: m[1], tab, label: `@${m[1]} — ${names[tab]}` };
      }
    }
    if (site === 'threads') {
      const m = path.match(/^\/@([\w.]+)(?:\/(replies|media|reposts))?\/?$/);
      if (m) return { site, kind: 'profile', user: m[1], tab: m[2] || 'threads', label: `@${m[1]} — ${m[2] || 'threads'}` };
    }
    return { site, kind: 'none', label: '' };
  }

  const SORTS = {
    newest: (a, b) => (b.takenAt || 0) - (a.takenAt || 0),
    oldest: (a, b) => (a.takenAt || Infinity) - (b.takenAt || Infinity),
    'most-viewed': (a, b) => (b.views ?? -1) - (a.views ?? -1),
    'least-viewed': (a, b) => (a.views ?? Infinity) - (b.views ?? Infinity),
    'most-liked': (a, b) => (b.likes ?? -1) - (a.likes ?? -1),
    'least-liked': (a, b) => (a.likes ?? Infinity) - (b.likes ?? Infinity),
    'most-commented': (a, b) => (b.comments ?? -1) - (a.comments ?? -1),
  };

  /** Apply the user's filters (and sort) to a list of posts; returns [{ post, indices }]. */
  function select(posts, f) {
    const out = [];
    if (f.sort && SORTS[f.sort]) posts = posts.slice().sort(SORTS[f.sort]);
    const from = f.from ? Date.parse(f.from) : null;
    const to = f.to ? Date.parse(f.to) + 86399999 : null;
    for (const post of posts) {
      if (from && post.takenAt && post.takenAt < from) continue;
      if (to && post.takenAt && post.takenAt > to) continue;
      if ((from || to) && !post.takenAt) continue;
      if (f.noReplies && post.reply) continue;
      const indices = [];
      post.items.forEach((it, i) => {
        if (it.type === 'video' && f.videos === false) return;
        if (it.type === 'image' && f.photos === false) return;
        indices.push(i);
      });
      if (indices.length) out.push({ post, indices });
      if (f.limit && out.length >= f.limit) break;
    }
    return out;
  }

  const lc = (s) => String(s || '').toLowerCase();

  /** Posts in the store that belong to the target. */
  function matching(target, f) {
    if (target.kind === 'profile') {
      const u = lc(target.user);
      return store.all().filter((p) => p.site === target.site && (lc(p.author) === u || (f.reposts && lc(p.repostedBy) === u)));
    }
    if (target.kind === 'stories' || target.kind === 'highlight') {
      const reels =
        target.kind === 'stories'
          ? store.getReels('instagram', { user: target.user, kind: 'story' })
          : f.allHighlights
            ? store.getReels('instagram', { kind: 'highlight' }).filter((r) => !target.owner || lc(r.user) === lc(target.owner))
            : store.getReels('instagram', { id: target.id });
      const posts = [];
      const seen = new Set();
      for (const r of reels) {
        for (const id of r.postIds) {
          const p = store.get('instagram', id);
          if (p && !seen.has(p)) {
            seen.add(p);
            posts.push(p);
          }
        }
      }
      return posts;
    }
    return [];
  }

  /** Step through the story viewer so Instagram loads every story/highlight. */
  async function walkStories(target, signal, onStep) {
    const startUser = target.user;
    let lastPath = location.pathname;
    let same = 0;
    for (let steps = 0; steps < 600 && !signal.stopped; steps++) {
      await signal.waitIfPaused();
      const next =
        document.querySelector('svg[aria-label="Next"]') && document.querySelector('svg[aria-label="Next"]').closest('button, [role="button"]');
      if (next) A.realClick(next);
      else document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, bubbles: true }));
      await A.jitter(350, 600);
      const path = location.pathname;
      if (!path.startsWith('/stories/')) break; // viewer closed: end of the tray
      if (target.kind === 'stories' && startUser && !path.startsWith(`/stories/${startUser}/`)) break;
      same = path === lastPath ? same + 1 : 0;
      if (same >= 4) break;
      lastPath = path;
      onStep();
    }
  }

  /**
   * Collect posts for a target. Calls onProgress({ posts, files }) as it goes.
   * f: { photos, videos, from, to, limit, reposts, noReplies, scroll, allHighlights }
   */
  async function collect(target, f, signal, onProgress) {
    const report = () => {
      const sel = select(matching(target, f), f);
      onProgress({ posts: sel.length, files: sel.reduce((n, s) => n + s.indices.length, 0) });
      return sel;
    };
    report();
    if (target.kind === 'profile' && f.scroll !== false) {
      window.scrollTo({ top: 0 });
      await A.sleep(400);
      await A.autoScroll({
        signal,
        count: () => matching(target, f).length,
        isDone: () => f.limit && select(matching(target, f), f).length >= f.limit,
        onStep: report,
        idleRounds: 6,
      });
    } else if ((target.kind === 'stories' || target.kind === 'highlight') && f.walk) {
      await walkStories(target, signal, report);
    }
    return report();
  }

  Pluck.bulk = Pluck.bulk || {};
  Pluck.bulk.collect = { detect, collect, select, matching, SORTS };
})(globalThis);
