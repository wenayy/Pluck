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
  const U = Pluck.util;
  const store = Pluck.store;

  const IG_RESERVED = new Set(['explore', 'reels', 'direct', 'accounts', 'stories', 'p', 'reel', 'tv', 'about', 'legal', 'developer', 'emails', 'challenge', 'web', 'ar']);
  const X_RESERVED = new Set(['home', 'explore', 'i', 'notifications', 'messages', 'search', 'settings', 'compose', 'login', 'logout', 'tos', 'privacy', 'jobs', 'hashtag']);

  /** What can be bulk-downloaded on the current page? */
  function detect(site, path = location.pathname) {
    if (site === 'reddit') {
      const locationName = path.match(/^\/(r|user)\/([\w-]+)/);
      return { site, kind: 'feed', label: locationName ? locationName[0].slice(1) : 'Reddit feed' };
    }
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

  const SORTS = Object.fromEntries(U.mediaOrders().map(({ key, field, ascending }) => [
    key, (a, b) => U.comparePostMetric(a, b, field, ascending),
  ]));

  function localDay(value, nextDay = false) {
    if (!value) return null;
    const date = new Date(value + 'T00:00:00');
    if (nextDay) date.setDate(date.getDate() + 1);
    return date.getTime();
  }

  /** Apply the user's filters (and sort) to a list of posts; returns [{ post, indices }]. */
  function select(posts, f) {
    const out = [];
    const from = localDay(f.from);
    const until = localDay(f.to, true);
    for (const post of posts) {
      if ((from != null || until != null) && post.takenAt == null) continue;
      if (from != null && post.takenAt < from) continue;
      if (until != null && post.takenAt >= until) continue;
      if (f.noReplies && post.reply) continue;
      const indices = [];
      post.items.forEach((it, i) => {
        if (it.type === 'video' && f.videos === false) return;
        if (it.type === 'image' && f.photos === false) return;
        indices.push(i);
      });
      if (indices.length) out.push({ post, indices });
    }
    // Count only files that passed the media filter before applying Top N.
    if (f.sort === 'most-files' || f.sort === 'least-files') {
      const direction = f.sort === 'most-files' ? -1 : 1;
      out.sort((a, b) => direction * (a.indices.length - b.indices.length));
    } else if (Object.hasOwn(SORTS, f.sort)) {
      out.sort((a, b) => SORTS[f.sort](a.post, b.post));
    }
    return f.limit > 0 ? out.slice(0, f.limit) : out;
  }

  const lc = (s) => String(s || '').toLowerCase();

  /** Posts in the store that belong to the target. */
  function matching(target, f) {
    if (target.kind === 'feed') {
      const adapter = Pluck.sites?.[target.site];
      adapter?.refreshMedia?.();
      return adapter?.scanPage?.() || store.all().filter(post => post.site === target.site);
    }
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
        // A later page can still contain a better match for a ranked selection.
        isDone: () => !f.sort && f.limit && select(matching(target, f), f).length >= f.limit,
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
