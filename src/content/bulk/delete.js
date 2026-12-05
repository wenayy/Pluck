/*
 * Bulk delete for the signed-in user's OWN content.
 *
 * It works like a very patient person: it uses the site's own menus
 * ("More" -> "Delete" -> "Delete"), one item at a time, with human-like
 * pauses. Using the site's own buttons means the site applies all its normal
 * checks, and nothing here can touch another person's content: every item is
 * checked to be authored by you before anything is clicked.
 *
 * Safety rails: dry run by default, typed confirmation in the panel,
 * pause/stop at any time, a hard maximum, and a log of what was removed.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});
  const A = Pluck.auto;
  const store = Pluck.store;

  const SPEEDS = {
    // [min ms, max ms] between items, and a longer rest every N items.
    x: { safe: { gap: [1800, 3200], restEvery: 40, rest: 45000 }, normal: { gap: [900, 1700], restEvery: 80, rest: 30000 } },
    // Instagram: quick by default, with a short rest every so often. If
    // Instagram pushes back ("Try again later"), the run waits it out and
    // slows itself down, so the fast preset stays safe.
    instagram: { safe: { gap: [2500, 4500], restEvery: 25, rest: 60000 }, normal: { gap: [1000, 2200], restEvery: 40, rest: 40000 } },
  };

  // ------------------------------------------------------------------ X ---
  const X_STATUS = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})/;

  function xMe() {
    const link = [...document.querySelectorAll('nav a[href^="/"]')].find((a) => /^profile$/i.test(A.textOf(a)) || /profile/i.test(a.getAttribute('aria-label') || ''));
    const m = link && link.getAttribute('href').match(/^\/([A-Za-z0-9_]{1,15})$/);
    return m ? m[1] : null;
  }

  /** Top-level tweet articles (quoted tweets are nested articles and are skipped). */
  function xArticles() {
    return [...document.querySelectorAll('article')].filter((a) => !a.parentElement || !a.parentElement.closest('article'));
  }

  function xInfo(article) {
    const own = [...article.querySelectorAll('a[href]')].filter((l) => l.closest('article') === article);
    let author = null;
    let id = null;
    for (const l of own) {
      const h = l.getAttribute('href');
      if (!author) {
        const m = h.match(/^\/([A-Za-z0-9_]{1,15})$/);
        if (m) author = m[1];
      }
      if (!id) {
        const m = h.match(X_STATUS);
        if (m) id = m[2];
      }
      if (author && id) break;
    }
    const buttons = [...article.querySelectorAll('button, [role="button"]')].filter((b) => b.closest('article') === article);
    const label = (b) => b.getAttribute('aria-label') || '';
    return {
      author,
      id,
      more: buttons.find((b) => label(b) === 'More'),
      repost: buttons.find((b) => /reposts?\.\s*(Repost|Reposted)$/i.test(label(b))),
      like: buttons.find((b) => /likes?\.\s*(Like|Liked)$/i.test(label(b))),
      reposted: buttons.some((b) => /\.\s*Reposted$/i.test(label(b))),
      liked: buttons.some((b) => /\.\s*Liked$/i.test(label(b))),
      pinned: /^pinned\b/i.test(A.textOf(article).split('\n')[0] || ''),
    };
  }

  /** X shows "Something went wrong. Try deleting your post again in a minute." when you delete too fast. */
  const RATE_TEXT = /try (deleting|again).{0,40}(in a minute|later)|something went wrong|rate limit|too many requests/i;
  // Instagram's push-back comes as a dialog, e.g. "Try Again Later. We restrict
  // certain activity to protect our community."
  const IG_RATE_TEXT = /try again later|we restrict certain activity|limit how often/i;
  function siteSaysSlowDown() {
    for (const el of document.querySelectorAll('[role="alert"], [aria-live], [data-testid="toast"]')) {
      if (RATE_TEXT.test(A.textOf(el))) return true;
    }
    if (/instagram\.com$/.test(location.hostname)) {
      for (const el of document.querySelectorAll('[role="dialog"]')) if (IG_RATE_TEXT.test(A.textOf(el))) return true;
    }
    return false;
  }
  class SlowDown extends Error {}
  class Stopped extends Error {}
  let currentSignal = null; // the running job's signal, so every step can honour Stop
  const halt = (signal) => {
    const sg = signal || currentSignal;
    if (sg && sg.stopped) throw new Stopped('Stopped');
  };

  const X_ACTIONS = {
    /** Your own posts and replies: More -> Delete -> Delete. */
    posts: {
      eligible: (info, me) => info.author && me && info.author.toLowerCase() === me.toLowerCase() && !!info.more,
      async run(article, info) {
        halt();
        A.realClick(info.more);
        const item = await A.waitFor(() => A.buttonByText(document.querySelector('[role="menu"]'), ['Delete']), { timeout: 4000 });
        if (!item) throw new Error('Delete option not found in the menu');
        A.realClick(item);
        const confirm = await A.waitFor(() => {
          for (const d of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
            const b = A.buttonByText(d, ['Delete'], 'button, [role="button"]');
            if (b) return b;
          }
          return null;
        });
        if (!confirm) throw new Error('Confirmation did not appear');
        halt();
        A.realClick(confirm);
        const result = await A.waitFor(
          () => (siteSaysSlowDown() ? 'slow' : !article.isConnected || !document.querySelector(`a[href$="/status/${info.id}"]`) ? 'gone' : null),
          { timeout: 8000 }
        );
        if (result === 'slow') throw new SlowDown('X asked to slow down');
        if (!result) throw new Error('X did not confirm the delete');
      },
    },
    /** Your reposts: Repost -> Undo repost. */
    reposts: {
      eligible: (info) => info.reposted && !!info.repost,
      async run(article, info) {
        halt();
        A.realClick(info.repost);
        const item = await A.waitFor(() => A.buttonByText(document.querySelector('[role="menu"]'), ['Undo repost']), { timeout: 4000 });
        if (!item) throw new Error('"Undo repost" not found');
        A.realClick(item);
        const ok = await A.waitFor(() => !article.isConnected || !xInfo(article).reposted, { timeout: 6000 });
        if (!ok) throw new Error('X did not confirm');
      },
    },
    /** Your likes: click the filled heart. */
    likes: {
      eligible: (info) => info.liked && !!info.like,
      async run(article, info) {
        halt();
        A.realClick(info.like);
        const ok = await A.waitFor(() => !article.isConnected || !xInfo(article).liked, { timeout: 6000 });
        if (!ok) throw new Error('X did not confirm');
      },
    },
  };

  // ----------------------------------------------------------- Instagram ---
  function igMe() {
    // On your own profile Instagram shows "Edit profile" (a link to /accounts/edit/).
    const prof = location.pathname.match(/^\/([\w.]{2,30})\/?/);
    if (prof && document.querySelector('main a[href^="/accounts/edit"], header a[href^="/accounts/edit"]')) return prof[1];
    // Otherwise: the navigation's avatar link, whose image is "<you>'s profile picture".
    const main = document.querySelector('main');
    for (const a of document.querySelectorAll('a[href^="/"]')) {
      if (main && main.contains(a)) continue;
      const m = a.getAttribute('href').match(/^\/([\w.]{2,30})\/$/);
      const img = m && a.querySelector('img[alt]');
      if (img && img.alt.toLowerCase().startsWith(`${m[1].toLowerCase()}'s profile picture`)) return m[1];
    }
    return null;
  }

  function igGridLinks() {
    return [...document.querySelectorAll('main a[href*="/p/"], main a[href*="/reel/"]')];
  }

  /** A grid tile is pinned when Instagram draws its pin icon on it (inside or next to the link). */
  function igTilePinned(link) {
    const parent = link.parentElement;
    const scopes = [link];
    if (parent && parent.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]').length === 1) scopes.push(parent);
    return scopes.some((el) => [...el.querySelectorAll('[aria-label], svg title')].some((x) => /pinned/i.test(x.getAttribute('aria-label') || x.textContent || '')));
  }

  /** The view count Instagram prints on a Reels tile ("884k", "1.2M", "546"). */
  function igTileViews(link) {
    const icon = link.querySelector('svg[aria-label*="view count" i]');
    if (!icon) return null;
    // Read the number printed next to the eye icon (not likes/comments shown on hover).
    let el = icon;
    for (let i = 0; i < 4 && el && el !== link; i++) {
      el = el.parentElement;
      const m = el && A.textOf(el).replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([kmb])?/i);
      if (m) {
        const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
        return Math.round(parseFloat(m[1]) * mult);
      }
    }
    return null;
  }

  const IG_POST_RE = /\/(?:p|reel)\/([A-Za-z0-9_-]{5,})/;

  /** The post that is open right now (modal or post page), from the URL. */
  const igOpenCode = () => (location.pathname.match(IG_POST_RE) || [])[1] || null;

  async function igOpenMenuAndDelete(code, signal) {
    halt(signal);
    // Only ever delete the post we chose: if anything else is open, give up.
    if (igOpenCode() !== code) throw new Error('A different post was open, so nothing was deleted');
    // The open post is the newest layer, so take the last matching button on the page.
    const svg = await A.waitFor(() => [...document.querySelectorAll('[role="dialog"] svg[aria-label], article svg[aria-label]')].filter((s) => /^more options$/i.test(s.getAttribute('aria-label'))).pop(), { timeout: 6000 });
    if (!svg) throw new Error('"More options" not found');
    A.realClick(svg.closest('button, [role="button"]') || svg);
    const del = await A.waitFor(() => {
      const dialogs = [...document.querySelectorAll('[role="dialog"]')];
      return A.buttonByText(dialogs[dialogs.length - 1], ['Delete'], 'button');
    });
    if (!del) throw new Error('"Delete" not found (is this your post?)');
    halt(signal);
    A.realClick(del);
    const confirm = await A.waitFor(() => {
      const dialogs = [...document.querySelectorAll('[role="dialog"]')];
      const last = dialogs[dialogs.length - 1];
      const b = A.buttonByText(last, ['Delete'], 'button');
      return b && b !== del ? b : null;
    });
    if (!confirm) throw new Error('Confirmation did not appear');
    // Last check right before the point of no return.
    halt(signal);
    if (igOpenCode() !== code) throw new Error('A different post was open, so nothing was deleted');
    A.realClick(confirm);
  }

  const IG_ACTIONS = {
    posts: {
      async run(link, code, signal) {
        halt(signal);
        A.realClick(link);
        // No fixed pauses: each step waits only until Instagram shows the next button.
        const opened = await A.waitFor(() => igOpenCode() === code, { timeout: 6000 });
        if (!opened) {
          A.pressEscape();
          throw new Error('Could not open this post, so nothing was deleted');
        }
        await A.jitter(150, 350);
        await igOpenMenuAndDelete(code, signal);
        const result = await A.waitFor(
          () => (siteSaysSlowDown() ? 'slow' : !document.querySelector(`main a[href*="/${code}/"]`) || !location.pathname.includes(code) ? 'gone' : null),
          { timeout: 10000 }
        );
        if (result === 'slow') throw new SlowDown('Instagram asked to slow down');
        if (!result) throw new Error('Instagram did not confirm the delete');
        if (location.pathname.includes(code)) A.pressEscape();
      },
    },
    stories: {
      async run() {
        const svg = await A.waitFor(() => [...document.querySelectorAll('svg[aria-label]')].find((s) => /^(menu|more options|options)$/i.test(s.getAttribute('aria-label'))), { timeout: 5000 });
        if (!svg) throw new Error('Story menu not found');
        A.realClick(svg.closest('button, [role="button"]') || svg);
        const del = await A.waitFor(() => A.buttonByText(document, ['Delete'], 'button'));
        if (!del) throw new Error('"Delete" not found (is this your story?)');
        A.realClick(del);
        const confirm = await A.waitFor(() => {
          const b = [...document.querySelectorAll('[role="dialog"] button')].filter((x) => A.textOf(x) === 'Delete');
          return b.find((x) => x !== del) || null;
        });
        if (!confirm) throw new Error('Confirmation did not appear');
        A.realClick(confirm);
      },
    },
  };

  // -------------------------------------------------------------- runner ---
  function inDateRange(post, f) {
    if (!f.before && !f.after) return true;
    if (!post || !post.takenAt) return false; // unknown date: never delete when a date filter is set
    if (f.before && post.takenAt >= Date.parse(f.before)) return false;
    if (f.after && post.takenAt < Date.parse(f.after)) return false;
    return true;
  }

  function parseKeepList(text) {
    const ids = new Set();
    for (const m of String(text || '').matchAll(/(\d{6,25})|\/(?:p|reel)\/([A-Za-z0-9_-]{5,})/g)) ids.add(m[1] || m[2]);
    return ids;
  }

  /** Date and counts for an item, from whatever the site has sent so far. */
  function statsFor(site, id, post, t) {
    const m = site === 'x' && id ? store.getMeta('x', id) : null;
    const pick = (k) => (post && post[k] != null ? post[k] : m && m[k] != null ? m[k] : null);
    const views = pick('views') != null ? pick('views') : t && t.tileViews != null ? t.tileViews : null;
    return { takenAt: pick('takenAt'), likes: pick('likes'), views };
  }


  // ------------------------------------------- Instagram: direct engine ---
  // The same calls Instagram's own web app makes when you press Delete
  // (PolarisAPIMediaDelete: POST /api/v1/web/create/{media_id}/delete/).
  // No page to open, no scrolling: a check and a delete per post.
  class ApiUnavailable extends Error {}

  function igHeaders() {
    const csrf = (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';
    let claim = '0';
    try {
      claim = sessionStorage.getItem('www-claim-v2') || '0';
    } catch (_) {
      /* storage blocked */
    }
    return {
      'X-CSRFToken': csrf,
      'X-IG-App-ID': '936619743392459',
      'X-IG-WWW-Claim': claim,
      'X-Requested-With': 'XMLHttpRequest',
      'Content-Type': 'application/x-www-form-urlencoded',
    };
  }

  async function igApi(path, method) {
    const res = await Pluck.util.pageFetch(path, { method: method || 'GET', headers: igHeaders(), credentials: 'include', body: method === 'POST' ? '' : undefined });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (_) {
      /* not JSON */
    }
    return { status: res.status, json };
  }

  const IG_LIMIT_TEXT = /wait a few minutes|try again later|feedback_required|spam|rate limit|too many/i;

  /**
   * Delete one of your Instagram posts by its shortcode.
   * Returns 'deleted' | 'gone' | 'not-yours' | 'pinned'.
   */
  async function igApiDeleteOne(code, me, keepPinned) {
    const pk = Pluck.util.shortcodeToId(code);
    if (!pk) throw new Error('Unknown post id');
    // 1) Check first: it still exists, it is yours, it is not pinned.
    const info = await igApi(`/api/v1/media/${pk}/info/`);
    if (info.status === 429 || (info.json && IG_LIMIT_TEXT.test(JSON.stringify(info.json.message || info.json.feedback_title || '')))) throw new SlowDown('Instagram asked to slow down');
    if (info.status === 404 || (info.json && Array.isArray(info.json.items) && !info.json.items.length)) return 'gone';
    if (!info.json || !Array.isArray(info.json.items)) throw new ApiUnavailable(`Instagram answered ${info.status}`);
    const item = info.json.items[0];
    const owner = (item.user && item.user.username) || (item.owner && item.owner.username) || '';
    if (!owner || owner.toLowerCase() !== me.toLowerCase()) return 'not-yours';
    if (keepPinned && Array.isArray(item.timeline_pinned_user_ids) && item.timeline_pinned_user_ids.length) return 'pinned';
    // 2) Last chance to stop, then the delete itself.
    halt();
    const del = await igApi(`/api/v1/web/create/${pk}/delete/`, 'POST');
    const j = del.json || {};
    if (del.status === 429 || IG_LIMIT_TEXT.test(`${j.message || ''} ${j.feedback_title || ''} ${j.spam ? 'spam' : ''}`)) throw new SlowDown('Instagram asked to slow down');
    if (j.did_delete === true || (del.status === 200 && j.status === 'ok')) return 'deleted';
    if (!del.json) throw new ApiUnavailable(`Instagram answered ${del.status}`);
    throw new Error(j.message || 'Instagram did not confirm the delete');
  }


  /** Where each mode must run, so the right items are on screen. */
  function requiredPage(site, mode, me, viewOrder) {
    if (site === 'x') {
      if (mode === 'timeline') return { path: `/${me}/with_replies`, label: 'your Replies tab' };
      if (mode === 'posts') return { path: `/${me}/with_replies`, label: 'your Replies tab (it lists posts and replies)' };
      if (mode === 'reposts') return { path: `/${me}`, label: 'your profile' };
      if (mode === 'likes') return { path: '/i/history/likes', label: 'your Likes' };
    }
    if (site === 'instagram') {
      // Only the Reels tab prints a view count on every tile.
      if (mode === 'posts') return viewOrder ? { path: `/${me}/reels/`, label: 'your Reels tab' } : { path: `/${me}/`, label: 'your profile' };
      if (mode === 'stories') return { path: `/stories/${me}/`, label: 'your story' };
    }
    return null;
  }

  function onRequiredPage(req) {
    if (!req) return false;
    const p = location.pathname.replace(/\/+$/, '').toLowerCase();
    return p === req.path.replace(/\/+$/, '').toLowerCase() || (req.path.startsWith('/stories/') && p.startsWith(req.path.replace(/\/+$/, '').toLowerCase()));
  }

  /**
   * Move to another page of the site without reloading it (so the running
   * tool and its panel stay alive). Uses the site's own link when there is
   * one, otherwise the browser history API that single-page apps listen to.
   */
  async function goTo(path) {
    if (onRequiredPage({ path })) return true;
    const link = document.querySelector(`a[href="${path}"], a[href="${path}/"]`);
    if (link) link.click();
    else {
      history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    }
    const ok = await A.waitFor(() => onRequiredPage({ path }), { timeout: 6000 });
    if (!ok) return false;
    await A.waitFor(() => xArticles().length > 0, { timeout: 8000 });
    await A.sleep(600);
    return true;
  }

  function mark(el, color) {
    if (el && el.style) {
      el.style.outline = `2px solid ${color}`;
      el.style.outlineOffset = '-2px';
    }
  }

  /**
   * opts: { site, mode, dryRun, speed, max, before, after, keep, saveFirst }
   * events: onEvent({ type: 'item'|'skip'|'error'|'rest'|'done', ... })
   */
  async function run(opts, signal, onEvent) {
    currentSignal = signal;
    const site = opts.site;
    // The menus are found by their English labels ("Delete", "Undo repost").
    // In another language they would not be found, so refuse early and clearly.
    const lang = (document.documentElement.lang || 'en').toLowerCase();
    if (!lang.startsWith('en')) throw new Error('Switch the site language to English for bulk delete (Settings → Language).');
    const me = site === 'x' ? xMe() : igMe();
    if (!me) throw new Error('Could not find your username. Make sure you are signed in.');
    const req = requiredPage(site, opts.mode, me, !!opts.viewOrder);
    if (!onRequiredPage(req)) throw new Error(`Open ${req ? req.label : 'the right page'} first.`);
    const speed = (SPEEDS[site] || SPEEDS.x)[opts.speed === 'normal' ? 'normal' : 'safe'];
    const keep = parseKeepList(opts.keep);
    const max = Math.max(1, Math.min(Number(opts.max) || 100, 10000));
    const tried = new Set();
    let done = 0;
    let idle = 0;
    let since = 0;
    let errorsInRow = 0;
    let found = 0;
    let scrolls = 0;
    let slowDowns = 0;
    let hiddenNoted = false;
    // 65 s by default; tests can shorten it.
    const limitBase = await chrome.storage.local
      .get('pluckTestLimitMs')
      .then((r) => Number(r.pluckTestLimitMs) || 65000)
      .catch(() => 65000);
    let gapScale = 1;
    const log = [];

    const emit = (e) => {
      if (e.type === 'item') log.push({ at: Date.now(), site, mode: opts.mode, id: e.id, dryRun: !!opts.dryRun });
      onEvent(e);
    };

    const saveFirst = async (post) => {
      if (!opts.saveFirst || !post || !post.items.length) return;
      await chrome.runtime.sendMessage({
        type: 'download',
        post: { site: post.site, id: post.id, author: post.author, caption: post.caption, takenAt: post.takenAt, total: post.items.length, source: post.source },
        items: post.items.map((it, index) => ({ ...it, index })),
      });
    };

    let skipUi = false;
    // Instagram, with the exact list from the preview: use the direct engine.
    // Falls back to clicking through the site if Instagram refuses the calls.
    if (site === 'instagram' && opts.mode === 'posts' && !opts.dryRun && Array.isArray(opts.list) && opts.list.length) {
      const remaining = new Set(opts.only || opts.list.map((x) => x.id));
      let usable = true;
      for (let i = 0; i < opts.list.length && done < max && !signal.stopped; i++) {
        await signal.waitIfPaused();
        if (signal.stopped) break;
        const t = opts.list[i];
        emit({ type: 'working', id: t.id, thumb: t.thumb, text: t.text });
        try {
          await saveFirst(store.get('instagram', t.id));
          const r = await igApiDeleteOne(t.id, me, opts.keepPinned !== false);
          remaining.delete(t.id);
          tried.add(t.id);
          if (r === 'deleted') {
            done++;
            since++;
            emit({ type: 'item', id: t.id, kind: 'posts', done, thumb: t.thumb, text: t.text });
          } else {
            emit({ type: 'skip', id: t.id, reason: { gone: 'already gone', 'not-yours': 'not your post', pinned: 'pinned' }[r] });
            continue;
          }
        } catch (err) {
          if (err instanceof Stopped || signal.stopped) break;
          if (err instanceof ApiUnavailable && done === 0) {
            usable = false; // Instagram refused the direct calls: click through instead
            break;
          }
          if (err instanceof SlowDown) {
            slowDowns++;
            const wait = Math.min(600000, limitBase * 2 ** Math.min(slowDowns - 1, 3));
            gapScale = Math.min(4, gapScale * 1.5);
            i--; // retry the same post
            emit({ type: 'limit', ms: wait, site });
            for (let w = 0; w < wait && !signal.stopped; w += 1000) await A.sleep(1000);
            continue;
          }
          remaining.delete(t.id);
          tried.add(t.id);
          errorsInRow++;
          emit({ type: 'error', id: t.id, message: err.message || String(err), thumb: t.thumb, text: t.text, url: t.url });
          if (errorsInRow >= 3) {
            emit({ type: 'stopped', reason: 'Stopped after 3 failures in a row. Try again later.' });
            signal.stop();
            break;
          }
          await A.sleep(2000);
          continue;
        }
        errorsInRow = 0;
        slowDowns = Math.max(0, slowDowns - 0.25);
        if (since >= speed.restEvery) {
          since = 0;
          emit({ type: 'rest', ms: speed.rest });
          for (let w = 0; w < speed.rest && !signal.stopped; w += 500) await A.sleep(500);
        } else {
          await A.jitter(speed.gap[0] * gapScale, speed.gap[1] * gapScale);
        }
      }
      if (usable || signal.stopped) {
        skipUi = true;
      } else {
        emit({ type: 'fallback' });
        opts = { ...opts, only: remaining };
      }
    }

    /** The next item on screen that should be handled, or null. */
    // X timeline: posts, replies and reposts in one pass, as chosen.
    const kinds = new Set(opts.kinds || []);
    const isReply = (art, info) => {
      const m = info.id && store.getMeta('x', info.id);
      if (m) return m.reply;
      return /^replying to\b/im.test(A.textOf(art));
    };
    const timelineTarget = () => {
      for (const art of xArticles()) {
        const info = xInfo(art);
        const key = info.id || art;
        if (tried.has(key)) continue;
        let kind = null;
        let action = null;
        if (info.author && info.author.toLowerCase() === me.toLowerCase() && info.more) {
          kind = isReply(art, info) ? 'replies' : 'posts';
          action = X_ACTIONS.posts;
        } else if (info.reposted && info.repost) {
          kind = 'reposts';
          action = X_ACTIONS.reposts;
        }
        if (!kind || !kinds.has(kind)) continue;
        tried.add(key);
        if (kind === 'posts' && info.pinned && opts.keepPinned !== false) {
          emit({ type: 'skip', id: info.id, reason: 'pinned' });
          continue;
        }
        if (info.id && keep.has(info.id)) {
          emit({ type: 'skip', id: info.id, reason: 'in keep list' });
          continue;
        }
        const post = info.id ? store.get('x', info.id) : null;
        const when = post && post.takenAt ? post : info.id ? store.getMeta('x', info.id) : null;
        if (!inDateRange(when, opts)) {
          emit({ type: 'skip', id: info.id, reason: when && when.takenAt ? 'outside dates' : 'date unknown' });
          continue;
        }
        if (opts.only && !opts.only.has(info.id)) continue;
        const img = art.querySelector('img[src*="pbs.twimg.com/media"], img[src*="_video_thumb"], video[poster]');
        const textEl = [...art.querySelectorAll('[lang]')].find((n) => n.closest('article') === art);
        return {
          el: art,
          kind,
          id: info.id,
          post,
          thumb: img ? img.poster || img.src : '',
          text: textEl ? A.textOf(textEl).slice(0, 90) : '',
          url: info.id ? `https://x.com/${kind === 'reposts' ? info.author : me}/status/${info.id}` : '',
          run: () => action.run(art, info),
        };
      }
      return null;
    };

    const nextTarget = () => {
      if (site === 'x' && opts.mode === 'timeline') return timelineTarget();
      if (site === 'x') {
        const action = X_ACTIONS[opts.mode];
        for (const art of xArticles()) {
          const info = xInfo(art);
          const key = info.id || art;
          if (tried.has(key)) continue;
          if (!action.eligible(info, me)) continue;
          tried.add(key);
          if (info.pinned && opts.keepPinned !== false && opts.mode === 'posts') {
            emit({ type: 'skip', id: info.id, reason: 'pinned' });
            continue;
          }
          if (info.id && keep.has(info.id)) {
            emit({ type: 'skip', id: info.id, reason: 'in keep list' });
            continue;
          }
          const post = info.id ? store.get('x', info.id) : null;
          const when = post && post.takenAt ? post : info.id ? store.getMeta('x', info.id) : null;
          if (!inDateRange(when, opts)) {
            emit({ type: 'skip', id: info.id, reason: when && when.takenAt ? 'outside dates' : 'date unknown' });
            continue;
          }
          if (opts.only && !opts.only.has(info.id)) continue;
          const img = art.querySelector('img[src*="pbs.twimg.com/media"], img[src*="_video_thumb"], video[poster]');
          const textEl = [...art.querySelectorAll('[lang]')].find((n) => n.closest('article') === art);
          return {
            el: art,
            info,
            id: info.id,
            post,
            thumb: img ? img.poster || img.src : '',
            text: textEl ? A.textOf(textEl).slice(0, 90) : '',
            url: info.author && info.id ? `https://x.com/${info.author}/status/${info.id}` : '',
            run: () => action.run(art, info),
          };
        }
        return null;
      }
      if (site === 'instagram' && opts.mode === 'posts') {
        for (const link of igGridLinks()) {
          const m = link.getAttribute('href').match(IG_POST_RE);
          if (!m || tried.has(m[1])) continue;
          tried.add(m[1]);
          if (keep.has(m[1])) {
            emit({ type: 'skip', id: m[1], reason: 'in keep list' });
            continue;
          }
          if (opts.keepPinned !== false && igTilePinned(link)) {
            emit({ type: 'skip', id: m[1], reason: 'pinned' });
            continue;
          }
          const post = store.get('instagram', m[1]);
          if (post && post.author && post.author.toLowerCase() !== me.toLowerCase()) {
            emit({ type: 'skip', id: m[1], reason: 'not your post' });
            continue;
          }
          if (!inDateRange(post, opts)) {
            emit({ type: 'skip', id: m[1], reason: post && post.takenAt ? 'outside dates' : 'date unknown' });
            continue;
          }
          if (opts.only && !opts.only.has(m[1])) continue;
          const img = link.querySelector('img');
          const tileViews = igTileViews(link);
          return { el: link, id: m[1], post, tileViews, thumb: img ? img.currentSrc || img.src : '', text: (img && img.alt) || '', url: `https://www.instagram.com/p/${m[1]}/`, run: () => IG_ACTIONS.posts.run(link, m[1], signal) };
        }
        return null;
      }
      if (site === 'instagram' && opts.mode === 'stories') {
        const m = location.pathname.match(/^\/stories\/[\w.]+\/(\d+)/);
        const id = m ? m[1] : null;
        if (!id || tried.has(id)) return null;
        tried.add(id);
        if (opts.only && !opts.only.has(id)) return null;
        const post = store.get('instagram', id);
        if (!inDateRange(post, opts)) {
          emit({ type: 'skip', id, reason: 'outside dates' });
          return null;
        }
        return {
          el: null,
          id,
          post,
          run: async () => {
            const before = location.pathname;
            halt(signal);
            await IG_ACTIONS.stories.run();
            // Instagram moves to the next story (or closes the viewer) after a delete.
            const moved = await A.waitFor(() => (siteSaysSlowDown() ? 'slow' : location.pathname !== before ? 'moved' : null), { timeout: 8000 });
            if (moved === 'slow') throw new SlowDown('Instagram asked to slow down');
            if (!moved) throw new Error('Instagram did not confirm the delete');
          },
        };
      }
      return null;
    };

    // Start from the top. Long timelines unload rows that scrolled far away,
    // so a run that starts at the bottom would miss what the preview found.
    if (!skipUi) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      await A.sleep(700);
    }

    while (!skipUi && !signal.stopped && done < max) {
      await signal.waitIfPaused();
      if (signal.stopped) break;
      const t = nextTarget();
      if (!t) {
        if (site === 'instagram' && opts.mode === 'stories') break;
        // Keep scrolling until the end of the list: stop only after the page
        // stayed at the bottom with no new rows for a few tries.
        if (opts.only && found >= opts.only.size) break;
        const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8;
        // A background tab may load new rows slowly: never take that as "the end".
        if (document.hidden && atBottom) {
          if (!hiddenNoted) emit({ type: 'background' });
          hiddenNoted = true;
          await A.sleep(4000);
          continue;
        }
        hiddenNoted = false;
        idle = atBottom ? idle + 1 : 0;
        if (idle > 4 || ++scrolls > (opts.maxScrolls || 400)) break;
        window.scrollBy({ top: window.innerHeight * 0.85, behavior: 'instant' });
        await A.jitter(700, 1200);
        continue;
      }
      idle = 0;
      found++;
      if (t.el) t.el.scrollIntoView({ block: 'center' });
      if (opts.dryRun) {
        done++;
        emit({ type: 'item', id: t.id, kind: t.kind || opts.mode, dryRun: true, done, thumb: t.thumb, text: t.text, url: t.url, ...statsFor(site, t.id, t.post, t) });
        await A.sleep(60);
        continue;
      }
      if (signal.stopped) break;
      try {
        emit({ type: 'working', id: t.id, thumb: t.thumb, text: t.text });
        await saveFirst(t.post);
        await t.run();
        done++;
        since++;
        emit({ type: 'item', id: t.id, kind: t.kind || opts.mode, done, thumb: t.thumb, text: t.text });
      } catch (err) {
        A.pressEscape();
        if (err instanceof Stopped || signal.stopped) break;
        // The site's own speed limit: wait it out, then retry the same item.
        if (err instanceof SlowDown || siteSaysSlowDown()) {
          slowDowns++;
          const wait = Math.min(600000, limitBase * 2 ** Math.min(slowDowns - 1, 3)); // 65 s, 2, 4, then ~9 min
          gapScale = Math.min(4, gapScale * 1.5); // and go slower from now on
          tried.delete(t.id);
          found--;
          emit({ type: 'limit', ms: wait, site });
          for (let w = 0; w < wait && !signal.stopped; w += 1000) await A.sleep(1000);
          continue;
        }
        errorsInRow++;
        emit({ type: 'error', id: t.id, message: err.message || String(err), thumb: t.thumb, text: t.text, url: t.url });
        // Several failures in a row mean the site changed or is slowing us down: stop safely.
        if (errorsInRow >= 3) {
          emit({ type: 'stopped', reason: 'Stopped after 3 failures in a row. Try again later.' });
          break;
        }
        await A.sleep(3000);
        continue;
      }
      errorsInRow = 0;
      slowDowns = Math.max(0, slowDowns - 0.25); // recover slowly after successes
      if (since >= speed.restEvery) {
        since = 0;
        emit({ type: 'rest', ms: speed.rest });
        for (let w = 0; w < speed.rest && !signal.stopped; w += 500) await A.sleep(500);
      } else {
        await A.jitter(speed.gap[0] * gapScale, speed.gap[1] * gapScale);
      }
    }

    if (log.length && !opts.dryRun) {
      try {
        const { deleteLog = [] } = await chrome.storage.local.get('deleteLog');
        await chrome.storage.local.set({ deleteLog: log.concat(deleteLog).slice(0, 5000) });
      } catch (_) {
        /* log is best-effort */
      }
    }
    emit({ type: 'done', done, dryRun: !!opts.dryRun });
    return done;
  }

  Pluck.bulk = Pluck.bulk || {};
  Pluck.bulk.remove = { igTilePinned, igTileViews, run, goTo, requiredPage, onRequiredPage, xMe, igMe, parseKeepList, inDateRange, SPEEDS };
})(globalThis);
