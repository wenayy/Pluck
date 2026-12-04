/*
 * Small, careful page-automation helpers used by the bulk tools.
 * Everything waits for the page to react instead of using fixed long sleeps,
 * and every wait has a timeout so a changed page fails fast instead of hanging.
 */
(function (root) {
  'use strict';

  const Pluck = (root.Pluck = root.Pluck || {});

  /**
   * Sleep that keeps its timing in background tabs.
   * Chrome slows timers in hidden tabs to once a second, and after a few
   * minutes to once a minute, which would make a long job crawl. While the
   * tab is hidden, the wait is timed by the extension's background worker
   * instead (its timers are not throttled), and the message wakes the tab.
   */
  const sleep = (ms) => {
    if (!document.hidden || ms < 50) return new Promise((r) => setTimeout(r, ms));
    return chrome.runtime
      .sendMessage({ type: 'sleep', ms: Math.min(ms, 240000) })
      .catch(() => new Promise((r) => setTimeout(r, ms)));
  };

  /** Random delay between min and max, so actions do not look machine-timed. */
  const jitter = (min, max) => sleep(min + Math.random() * Math.max(0, max - min));

  /**
   * Resolve with fn()'s first truthy value. Re-checks on every DOM change
   * (cheap: debounced to one check per animation frame) and on a slow timer.
   */
  function waitFor(fn, { timeout = 6000, root: scope = document.documentElement } = {}) {
    return new Promise((resolve) => {
      let done = false;
      let scheduled = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        obs.disconnect();
        timer.stop();
        clearTimeout(limit);
        resolve(v);
      };
      const check = () => {
        scheduled = false;
        let v = null;
        try {
          v = fn();
        } catch (_) {
          v = null;
        }
        if (v) finish(v);
      };
      const obs = new MutationObserver(() => {
        if (!scheduled) {
          scheduled = true;
          queueMicrotask(check); // not rAF: it never runs in a hidden tab
        }
      });
      obs.observe(scope, { childList: true, subtree: true, attributes: true });
      // Poll as well (some changes are attribute-only); this loop uses the
      // throttle-proof sleep so it keeps ticking in a background tab.
      let polling = true;
      const timer = { stop: () => (polling = false) };
      (async () => {
        while (polling && !done) {
          await sleep(250);
          check();
        }
      })();
      const started = Date.now();
      const limit = setTimeout(() => finish(null), timeout);
      (async () => {
        while (!done && Date.now() - started < timeout) await sleep(Math.min(1000, timeout));
        finish(null);
      })();
      check();
    });
  }

  /** Bring an element into view and click it (what X and Instagram react to). */
  function realClick(el) {
    if (!el) return false;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.click();
    return true;
  }

  /** Full pointer + mouse sequence, for widgets that ignore a plain click(). */
  function pointerClick(el) {
    if (!el) return false;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerover', opts));
    el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerId: 1, isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new PointerEvent('pointerup', { ...opts, pointerId: 1, isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.click();
    return true;
  }

  const textOf = (el) => (el && (el.innerText || el.textContent || '').trim()) || '';

  /** First button-like element inside scope whose visible text equals one of texts. */
  function buttonByText(scope, texts, selector = 'button, [role="button"], [role="menuitem"]') {
    const want = texts.map((t) => t.toLowerCase());
    for (const el of (scope || document).querySelectorAll(selector)) {
      if (want.includes(textOf(el).toLowerCase())) return el;
    }
    return null;
  }

  function pressEscape() {
    const ev = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true };
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', ev));
    document.dispatchEvent(new KeyboardEvent('keydown', ev));
  }

  /**
   * Scroll the page step by step until `isDone()` or nothing new appears for
   * `idleRounds` steps. `onStep` runs after each step (e.g. to update a counter).
   * `signal.stopped` lets the caller stop at any time.
   */
  async function autoScroll({ signal, onStep, isDone, count, idleRounds = 6, delay = [700, 1200] }) {
    let idle = 0;
    let last = count();
    while (!signal.stopped && idle < idleRounds) {
      if (isDone && isDone()) break;
      await signal.waitIfPaused();
      window.scrollBy({ top: Math.max(600, window.innerHeight * 0.9), behavior: 'instant' });
      await jitter(delay[0], delay[1]);
      const now = count();
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      // In a background tab the site may load slowly: don't give up there.
      idle = now > last || document.hidden ? 0 : idle + (atBottom ? 1 : 0.5);
      last = now;
      if (onStep) onStep(now);
    }
    return last;
  }

  /** Pause/stop control shared by long-running jobs. */
  function createSignal() {
    let resumeFn = null;
    const s = {
      stopped: false,
      paused: false,
      stop() {
        s.stopped = true;
        s.paused = false;
        if (resumeFn) resumeFn();
      },
      pause() {
        s.paused = true;
      },
      resume() {
        s.paused = false;
        if (resumeFn) resumeFn();
      },
      async waitIfPaused() {
        while (s.paused && !s.stopped) await new Promise((r) => (resumeFn = r));
        resumeFn = null;
      },
    };
    return s;
  }

  Pluck.auto = { sleep, jitter, waitFor, realClick, pointerClick, buttonByText, textOf, pressEscape, autoScroll, createSignal };
})(globalThis);
