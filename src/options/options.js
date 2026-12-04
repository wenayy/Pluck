'use strict';

const U = globalThis.Pluck.util;
const $ = (s) => document.querySelector(s);
const DEFAULTS = { enabled: true, showButton: true, saveAs: false, template: U.DEFAULT_TEMPLATE, sites: {} };
const TOKENS = ['{site}', '{author}', '{id}', '{index}', '{type}', '{date}', '{caption}'];

const SAMPLE = { site: 'instagram', author: 'natgeo', id: 'DfAWxdIFmVB', index: 1, total: 3, type: 'video', takenAt: Date.now(), caption: 'Sunrise over the Himalaya', ext: 'mp4' };

let savedTimer = 0;
function flashSaved() {
  $('#saved').hidden = false;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($('#saved').hidden = true), 1200);
}

function preview() {
  $('#preview').textContent = `Downloads/${U.buildFilename($('#template').value, SAMPLE)}`;
}

async function loadSettings() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  for (const k of ['enabled', 'showButton', 'saveAs']) {
    const el = $(`#${k}`);
    el.checked = !!s[k];
    el.addEventListener('change', () => chrome.storage.sync.set({ [k]: el.checked }).then(flashSaved));
  }
  document.querySelectorAll('[data-site]').forEach((el) => {
    el.checked = (s.sites || {})[el.dataset.site] !== false;
    el.addEventListener('change', async () => {
      const cur = (await chrome.storage.sync.get({ sites: {} })).sites || {};
      cur[el.dataset.site] = el.checked;
      await chrome.storage.sync.set({ sites: cur });
      flashSaved();
    });
  });

  const tpl = $('#template');
  tpl.value = s.template || U.DEFAULT_TEMPLATE;
  let t = 0;
  tpl.addEventListener('input', () => {
    preview();
    clearTimeout(t);
    t = setTimeout(() => chrome.storage.sync.set({ template: tpl.value.trim() || U.DEFAULT_TEMPLATE }).then(flashSaved), 400);
  });
  $('#resetTemplate').addEventListener('click', () => {
    tpl.value = U.DEFAULT_TEMPLATE;
    tpl.dispatchEvent(new Event('input'));
  });
  for (const tok of TOKENS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = tok;
    b.addEventListener('click', () => {
      const pos = tpl.selectionStart ?? tpl.value.length;
      tpl.value = tpl.value.slice(0, pos) + tok + tpl.value.slice(tpl.selectionEnd ?? pos);
      tpl.focus();
      tpl.dispatchEvent(new Event('input'));
    });
    $('#chips').append(b);
  }
  preview();
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

async function loadHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  const list = $('#history');
  list.textContent = '';
  $('#historyEmpty').hidden = history.length > 0;
  for (const h of history.slice(0, 200)) {
    const li = document.createElement('li');
    let thumb;
    if (h.thumb) {
      thumb = document.createElement('img');
      thumb.src = h.thumb;
      thumb.alt = '';
      thumb.loading = 'lazy';
      thumb.referrerPolicy = 'no-referrer';
    } else {
      thumb = document.createElement('span');
      thumb.className = 'ph';
    }
    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = h.filename;
    const sub = document.createElement('div');
    sub.className = 'sub';
    const size = h.bytes ? ` · ${formatBytes(h.bytes)}` : '';
    sub.textContent = `${h.site}${h.author ? ' · @' + h.author : ''}${size} · ${new Date(h.at).toLocaleString()}`;
    meta.append(name, sub);
    const show = document.createElement('button');
    show.type = 'button';
    show.textContent = 'Show file';
    show.addEventListener('click', () => chrome.downloads.show(h.downloadId));
    li.append(thumb, meta, show);
    list.append(li);
  }
}

async function loadDeleteLog() {
  const { deleteLog = [] } = await chrome.storage.local.get('deleteLog');
  const by = {};
  for (const e of deleteLog) by[`${e.site} ${e.mode}`] = (by[`${e.site} ${e.mode}`] || 0) + 1;
  const parts = Object.entries(by).map(([k, n]) => `${n} ${k}`);
  $('#deleteSummary').textContent = deleteLog.length ? `Removed so far: ${parts.join(', ')}.` : 'Nothing deleted with Pluck.';
  $('#exportLog').onclick = () => {
    const blob = new Blob([JSON.stringify(deleteLog, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'pluck-delete-log.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
}

$('#clearHistory').addEventListener('click', async () => {
  await chrome.storage.local.set({ history: [] });
  loadHistory();
});
$('#chromeDl').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'chrome://settings/downloads' });
});
$('#shortcuts').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.history) loadHistory();
});

loadSettings();
// Forget files that were deleted from disk, then show the list.
chrome.runtime.sendMessage({ type: 'prune-history' }).catch(() => {}).finally(loadHistory);
loadDeleteLog();
