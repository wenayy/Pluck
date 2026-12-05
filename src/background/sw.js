/*
 * Pluck background service worker.
 * - Saves files with chrome.downloads (no data leaves your browser).
 * - Fetches public X syndication data when the page had none.
 * - Keyboard shortcut, right-click menu and download history.
 */
// Chrome runs this as a service worker and loads the helpers here; Firefox
// lists them as background scripts in its manifest, so they are already loaded.
if (typeof importScripts === 'function') importScripts('../shared/util.js', '../shared/parsers/x.js', 'downloads.js');

const U = self.Pluck.util;

const DEFAULTS = {
  enabled: true,
  showButton: true,
  template: U.DEFAULT_TEMPLATE,
  saveAs: false,
  sites: {},
};
const D = self.Pluck.downloads;

async function getSettings() {
  return chrome.storage.sync.get(DEFAULTS);
}

// Listeners must be registered at the top level so Chrome can wake the worker for them.
chrome.downloads.onChanged.addListener(D.onChanged(getSettings));

async function xSyndication(id) {
  if (!/^\d{5,25}$/.test(String(id))) throw new Error('Bad tweet id');
  const token = self.Pluck.x.syndicationToken(id);
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${token}&lang=en`;
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Syndication ${res.status}`);
  return res.json();
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg !== 'object') return false;
  const tabId = sender.tab ? sender.tab.id : null;
  if (msg.type === 'download') {
    getSettings()
      .then((s) => D.downloadNow(s, msg.post, msg.items, tabId))
      .then(({ started, skipped }) => reply({ ok: true, count: started, skipped }))
      .catch((e) => reply({ ok: false, error: e.message || String(e) }));
    return true;
  }
  if (msg.type === 'download-batch') {
    const job = D.enqueueBatch(tabId, msg.entries || [], getSettings);
    reply({ ok: true, jobId: job.id, total: job.total });
    return false;
  }
  if (msg.type === 'cancel-batch') {
    D.cancelBatch(msg.jobId);
    reply({ ok: true });
    return false;
  }
  if (msg.type === 'sleep') {
    // Timer for pages in background tabs (see automation.js sleep()).
    setTimeout(() => reply({ ok: true }), Math.max(0, Math.min(Number(msg.ms) || 0, 240000)));
    return true;
  }
  if (msg.type === 'prune-history') {
    D.pruneHistory().then((removed) => reply({ ok: true, removed }));
    return true;
  }
  if (msg.type === 'x:syndication') {
    xSyndication(msg.id)
      .then((json) => reply({ ok: true, json }))
      .catch((e) => reply({ ok: false, error: e.message }));
    return true;
  }
  return false;
});

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch (_) {
    /* not a supported site */
  }
}

chrome.commands.onCommand.addListener((command) => {
  if (command === 'download-current') sendToActiveTab({ type: 'download-current' });
  if (command === 'download-all') sendToActiveTab({ type: 'download-current', all: true });
  if (command === 'open-panel') sendToActiveTab({ type: 'open-panel', mode: 'download' });
});

const SITE_PATTERNS = [
  'https://*.instagram.com/*',
  'https://*.threads.com/*',
  'https://*.threads.net/*',
  'https://x.com/*',
  'https://*.x.com/*',
  'https://twitter.com/*',
  'https://*.twitter.com/*',
  'https://*.linkedin.com/*',
];

chrome.runtime.onInstalled.addListener(async (details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'pluck-download',
      title: 'Download with Pluck',
      contexts: ['image', 'video', 'link', 'page'],
      documentUrlPatterns: SITE_PATTERNS,
    });
  });
  const current = await chrome.storage.sync.get(null);
  await chrome.storage.sync.set({ ...DEFAULTS, ...current });
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome/welcome.html') });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'pluck-download' || !tab || tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { type: 'download-context' }, { frameId: info.frameId || 0 }).catch(() => {});
});
