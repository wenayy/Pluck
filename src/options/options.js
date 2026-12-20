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

let historyAll = [];
const historyNames = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function compareHistory(a, b, key) {
  if (key === 'oldest' || key === 'newest') return U.comparePostMetric(a, b, 'at', key === 'oldest');
  if (key === 'largest' || key === 'smallest') {
    // Older history entries used 0 when the browser did not return a size.
    if (!a.bytes || !b.bytes) return Number(!a.bytes) - Number(!b.bytes);
    return U.comparePostMetric(a, b, 'bytes', key === 'smallest');
  }
  const left = key === 'filename' ? a.filename.split('/').pop() : a[key];
  const right = key === 'filename' ? b.filename.split('/').pop() : b[key];
  if (!left || !right) return Number(!left) - Number(!right);
  return historyNames.compare(left, right);
}

function renderHistory() {
  const q = ($('#hSearch').value || '').trim().toLowerCase();
  const items = q ? historyAll.filter((h) => `${h.filename} ${h.site} ${h.author}`.toLowerCase().includes(q)) : historyAll;
  const order = $('#hSort').value;
  const sorted = items.slice().sort((a, b) => compareHistory(a, b, order));
  const list = $('#history');
  list.textContent = '';
  $('#historyEmpty').hidden = items.length > 0;
  $('#historyEmpty').textContent = historyAll.length ? 'No downloads match your search.' : 'Nothing saved yet. Hover any photo or video on a supported site and click the download button.';
  for (const h of sorted) {
    const li = document.createElement('li');
    const pic = document.createElement('div');
    pic.className = 'pic';
    if (h.thumb) pic.style.backgroundImage = `url("${h.thumb.replace(/"/g, '%22')}")`;
    else pic.textContent = h.type === 'video' ? '▶' : '▣';
    const type = document.createElement('span');
    type.className = 'type';
    type.textContent = h.type === 'video' ? 'VIDEO' : 'PHOTO';
    pic.append(type);
    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = h.filename.split('/').pop();
    name.title = h.filename;
    const sub = document.createElement('div');
    sub.className = 'sub';
    const size = h.bytes ? ` · ${formatBytes(h.bytes)}` : '';
    sub.textContent = `${h.author ? '@' + h.author : h.site}${size} · ${new Date(h.at).toLocaleDateString()}`;
    const acts = document.createElement('div');
    acts.className = 'acts';
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Open';
    open.addEventListener('click', () => chrome.downloads.open(h.downloadId));
    const show = document.createElement('button');
    show.type = 'button';
    show.textContent = 'Show in folder';
    show.addEventListener('click', () => chrome.downloads.show(h.downloadId));
    acts.append(open, show);
    meta.append(name, sub, acts);
    li.append(pic, meta);
    list.append(li);
  }
}

async function loadHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  historyAll = history;
  const videos = history.filter((h) => h.type === 'video').length;
  $('#sFiles').textContent = history.length;
  $('#sVideos').textContent = videos;
  $('#sPhotos').textContent = history.length - videos;
  $('#sSize').textContent = formatBytes(history.reduce((n, h) => n + (h.bytes || 0), 0));
  renderHistory();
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

$('#ver').textContent = `version ${chrome.runtime.getManifest().version}`;
$('#hSort').addEventListener('change', renderHistory);
$('#hSearch').addEventListener('input', renderHistory);
// Highlight the section in view in the side menu.
const navLinks = [...document.querySelectorAll('.side nav a')];
const io = new IntersectionObserver(
  (entries) => {
    for (const e of entries) if (e.isIntersecting) navLinks.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${e.target.id}`));
  },
  { rootMargin: '-30% 0px -60% 0px' }
);
document.querySelectorAll('.card[id]').forEach((c) => io.observe(c));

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
