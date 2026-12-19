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
  const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`Syndication ${res.status}`);
  return res.json();
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg !== 'object') return false;
  const tabId = sender.tab ? sender.tab.id : null;
  if (msg.type === 'connect-tab' && sender.url === chrome.runtime.getURL('src/popup/popup.html') && Number.isInteger(msg.tabId)) {
    connectTab(msg.tabId).then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  }
  if (msg.type === 'download') {
    getSettings()
      .then((s) => D.downloadNow(s, msg.post, msg.items, tabId, msg.requestId))
      .then(({ started, skipped }) => reply({ ok: true, count: started, skipped }))
      .catch((e) => reply({ ok: false, error: e.message || String(e) }));
    return true;
  }
  if (msg.type === 'download-batch') {
    D.enqueueBatch(tabId, msg.entries || [], getSettings)
      .then(job => reply({ ok: true, jobId: job.id, total: job.total }))
      .catch(err => reply({ ok: false, error: err.message }));
    return true;
  }
  if (msg.type === 'cancel-batch') {
    D.cancelBatch(msg.jobId).then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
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
    await connectTab(tab.id);
    await chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
  } catch (_) {
    /* not a supported site */
  }
}

chrome.commands.onCommand.addListener((command) => {
  if (command === 'download-current') sendToActiveTab({ type: 'download-current' });
  if (command === 'download-all') sendToActiveTab({ type: 'download-current', all: true });
  if (command === 'open-panel') sendToActiveTab({ type: 'open-panel', mode: 'download' });
});

// An extension update detaches old isolated worlds in already-open tabs.
// Reuse the manifest file order and target the exact document we inspected.
const scripts = chrome.runtime.getManifest().content_scripts;
const SITE_PATTERNS = scripts[0].matches;
const connecting = new Map();
function connectTab(tabId) {
  if (!connecting.has(tabId)) {
    connecting.set(tabId, attach(tabId).finally(() => connecting.delete(tabId)));
  }
  return connecting.get(tabId);
}

async function attach(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.discarded || !tab.url || !SITE_PATTERNS.some(pattern => {
    const host = new URL(tab.url);
    const domain = pattern.split('/')[2];
    return host.protocol === 'https:' && (host.hostname === domain ||
      (domain.startsWith('*.') && (host.hostname === domain.slice(2) || host.hostname.endsWith(domain.slice(1)))));
  })) throw new Error('Unsupported tab');
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId }, func: () => !!globalThis.__pluckContent,
  });
  if (!frame || frame.result) return;
  const target = { tabId, documentIds: [frame.documentId] };
  for (const script of scripts) {
    await chrome.scripting.executeScript({ target, files: script.js, world: script.world || 'ISOLATED' });
  }
}

async function reconnectOpenTabs() {
  const tabs = await chrome.tabs.query({ url: SITE_PATTERNS });
  await Promise.allSettled(tabs.filter(t => !t.discarded && t.status === 'complete').map(t => connectTab(t.id)));
}
chrome.runtime.onStartup.addListener(reconnectOpenTabs);
chrome.runtime.onInstalled.addListener(async (details) => {
  reconnectOpenTabs();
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
  connectTab(tab.id).then(() => chrome.tabs.sendMessage(tab.id, { type: 'download-context' }, { frameId: 0 })).catch(() => {});
});
