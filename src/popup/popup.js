'use strict';

const $ = (sel) => document.querySelector(sel);
const SAVE_ICON = '<svg viewBox="0 0 24 24"><path d="M12 3a1 1 0 0 1 1 1v9.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.4l3.3 3.3V4a1 1 0 0 1 1-1zM5 19a1 1 0 0 1 1-1h12a1 1 0 1 1 0 2H6a1 1 0 0 1-1-1z"/></svg>';
const DONE_ICON = '<svg viewBox="0 0 24 24"><path d="M9.5 16.2 5.8 12.5a1 1 0 1 0-1.4 1.4l4.4 4.4a1 1 0 0 0 1.4 0l9.4-9.4a1 1 0 1 0-1.4-1.4z"/></svg>';
const SUPPORTED = /^https:\/\/([^/]+\.)?(instagram\.com|threads\.(com|net)|x\.com|twitter\.com|linkedin\.com|reddit\.com)\//;

function el(tag, props = {}, kids = []) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const k of kids) n.append(k);
  return n;
}

function summary(post) {
  const v = post.items.filter((i) => i.type === 'video').length;
  const p = post.items.length - v;
  return [v && `${v} video${v > 1 ? 's' : ''}`, p && `${p} photo${p > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
}

function setStatus(kind, text) {
  $('#status').className = `status ${kind}`;
  $('#statusText').textContent = text;
}

async function openTool(tabId, mode) {
  const result = await chrome.tabs.sendMessage(tabId, { type: 'open-panel', mode }).catch(() => null);
  if (!result?.ok) return setStatus('idle', 'Reopen Pluck to reconnect');
  window.close();
}

function renderSite(tabId, data) {
  $('#onSite').hidden = false;
  const chip = $('#siteChip');
  chip.textContent = data.label;
  chip.className = `chip ${data.site}`;

  const target = data.target || { kind: 'none' };
  $('#pageLabel').textContent = target.kind !== 'none' ? target.label : data.page ? 'Open post' : 'Feed';

  const posts = data.posts || [];
  $('#statPosts').textContent = Math.max(data.loaded || 0, posts.length);
  $('#statFiles').textContent = posts.reduce((n, p) => n + p.items.length, 0);
  $('#statVideos').textContent = posts.reduce((n, p) => n + p.items.filter((i) => i.type === 'video').length, 0);

  // Bulk download and bulk delete are two different tools with two different buttons.
  $('#dlHint').textContent = target.kind === 'none' ? 'Filter and rank media loaded in this tab' : `Everything from ${target.label}`;
  $('#toolDownload').onclick = () => openTool(tabId, 'download');
  if (data.canDelete) {
    $('#toolDelete').hidden = false;
    $('#delHint').textContent = data.site === 'x' ? 'Delete your posts, replies, reposts or likes' : 'Delete your posts, reels or stories';
    $('#toolDelete').onclick = () => openTool(tabId, 'delete');
  }

  const sort = $('#feedSort');
  sort.disabled = !posts.length;
  const media = $('#mediaFilter');
  const orders = Pluck.util.mediaOrders(data.site);
  sort.replaceChildren(el('option', { value: 'loaded', textContent: 'As loaded' }),
    ...orders.map(({ value, label }) => el('option', { value, textContent: label })));
  media.value = 'all';
  media.disabled = !posts.length;
  const updateList = () => renderMedia(tabId, data, posts, orders.find(o => o.value === sort.value), media.value);
  sort.onchange = media.onchange = updateList;
  updateList();
}

function renderMedia(tabId, data, posts, order, media, page = 0) {
  const pageId = data.page && data.page.id;
  const isCurrent = (p) => !!pageId && (p.id === pageId || p.aliases?.includes(pageId));
  const { comparePostMetric, compactNumber } = Pluck.util;
  const field = order?.field;
  const filtered = [];
  for (const post of posts) {
    const indices = post.items.flatMap((item, i) => media === 'all' || item.type === media ? [i] : []);
    if (indices.length) filtered.push({ ...post, indices, files: indices.length });
  }
  const sorted = filtered.sort(order ? (a, b) => comparePostMetric(a, b, field, order.ascending)
    : (a, b) => Number(isCurrent(b)) - Number(isCurrent(a)));
  const pageSize = 40;
  const start = page * pageSize;
  const shown = sorted.slice(start, start + pageSize);
  const paginated = sorted.length > pageSize;
  $('#pages').hidden = !paginated;
  $('#prev').disabled = page === 0;
  $('#next').disabled = start + shown.length >= sorted.length;
  $('#position').textContent = `${start + 1}–${start + shown.length} of ${sorted.length}`;
  const goTo = next => {
    renderMedia(tabId, data, posts, order, media, next);
    document.querySelector('.feed-filters').scrollIntoView({ block: 'start' });
  };
  $('#prev').onclick = () => goTo(page - 1);
  $('#next').onclick = () => goTo(page + 1);
  const metricLabel = { views: 'views', likes: data.site === 'reddit' ? 'points' : 'likes',
    comments: 'comments', takenAt: 'dates' }[field];
  const missing = metricLabel ? sorted.filter(post => post[field] == null).length : 0;
  const hints = [];
  if (missing && missing === sorted.length) hints.push(`No ${metricLabel} available. Showing loaded order.`);
  else if (missing) hints.push(`${missing} without ${metricLabel} listed last`);
  $('#feedHint').textContent = hints.join('. ');
  $('#feedHint').hidden = !hints.length;
  $('#noneHelp').hidden = !!posts.length;
  $('#noneTitle').textContent = posts.length ? 'No posts match this media filter.' : 'No photos or videos here yet.';
  const list = $('#list');
  list.textContent = '';
  $('#none').hidden = sorted.length > 0;
  const saveLabel = paginated ? `Save page (${shown.length})` : 'Save all';
  $('#saveAll').hidden = shown.length < 2;
  $('#saveAll').textContent = saveLabel;
  $('#saveAll').onclick = async () => {
    const button = $('#saveAll');
    button.disabled = true;
    let started = 0;
    const controls = [$('#feedSort'), $('#mediaFilter'), $('#prev'), $('#next')].filter(control => !control.disabled);
    for (const control of controls) control.disabled = true;
    const selection = shown;
    for (const p of selection) {
      button.textContent = `Starting ${started + 1} of ${selection.length}…`;
      const res = await chrome.tabs.sendMessage(tabId, { type: 'download-post', site: p.site, id: p.id, indices: p.indices }).catch(() => null);
      if (!res?.ok) break;
      started++;
    }
    button.textContent = `${started} of ${selection.length} started`;
    setTimeout(() => {
      for (const control of controls) control.disabled = false;
      button.disabled = false;
      button.textContent = saveLabel;
    }, 1500);
  };

  for (const post of shown) {
    const items = post.indices.map(index => post.items[index]);
    const first = items[0];
    const thumb = el('img', { className: 'thumb', alt: '', referrerPolicy: 'no-referrer', loading: 'lazy' });
    if (first.thumb || first.type === 'image') thumb.src = first.thumb || first.url;
    const title = el('span', { className: 'title', textContent: post.author ? `@${post.author}` : post.id });
    if (isCurrent(post)) title.append(el('span', { className: 'badge', textContent: 'open' }));
    const details = [
      summary({ items }),
      field === 'takenAt' && post.takenAt != null ? new Date(post.takenAt).toLocaleDateString()
        : metricLabel && post[field] != null ? `${compactNumber(post[field])} ${metricLabel}` : '',
      post.caption,
    ].filter(Boolean).join(' · ');
    const info = el('div', { className: 'info' }, [title, el('span', { className: 'sub', textContent: details })]);
    const label = items.length > 1 ? `Save ${items.length} files` : 'Save';
    const btn = el('button', { className: 'save', type: 'button', title: label });
    btn.setAttribute('aria-label', label);
    btn.innerHTML = SAVE_ICON;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const res = await chrome.tabs.sendMessage(tabId, { type: 'download-post', site: post.site, id: post.id, indices: post.indices }).catch(() => null);
      const ok = !!(res && res.ok);
      btn.classList.toggle('done', ok);
      btn.classList.toggle('failed', !ok);
      btn.title = ok ? 'Download requested' : res?.error || 'Could not start. Try again.';
      btn.setAttribute('aria-label', btn.title);
      if (!ok) setStatus('idle', 'Download failed. Try again.');
      btn.innerHTML = ok ? DONE_ICON : SAVE_ICON;
      btn.disabled = false;
    });
    list.append(el('li', { className: `row${isCurrent(post) ? ' current' : ''}` }, [thumb, info, btn]));
  }
}

async function renderRecent() {
  const { history = [] } = await chrome.storage.local.get('history');
  if (!history.length) return;
  $('#recentWrap').hidden = false;
  $('#totalSaved').textContent = `${history.length} saved`;
  const strip = $('#recent');
  for (const h of history.slice(0, 8)) {
    const node = h.thumb
      ? el('img', { src: h.thumb, alt: '', referrerPolicy: 'no-referrer', title: h.filename })
      : el('span', { className: 'ph', textContent: '▶', title: h.filename });
    node.addEventListener('click', () => chrome.downloads.show(h.downloadId));
    strip.append(node);
  }
}

/**
 * Firefox lets people switch off site access. Without it Pluck can't run, so
 * offer a one-click way to give it back.
 */
async function checkSiteAccess() {
  try {
    const origins = chrome.runtime.getManifest().host_permissions || [];
    if (!chrome.permissions || (await chrome.permissions.contains({ origins }))) return;
    $('#grant').hidden = false;
    $('#grantBtn').addEventListener('click', async () => {
      const ok = await chrome.permissions.request({ origins });
      if (ok) $('#grant').hidden = true;
    });
  } catch (_) {
    /* not supported: nothing to do */
  }
}

async function init() {
  checkSiteAccess();
  $('#version').textContent = chrome.runtime.getManifest().version;
  const s = await chrome.storage.sync.get({ enabled: true });
  const toggle = $('#enabled');
  toggle.checked = s.enabled !== false;
  toggle.addEventListener('change', () => {
    chrome.storage.sync.set({ enabled: toggle.checked });
    setStatus(toggle.checked ? '' : 'off', toggle.checked ? 'On' : 'Paused');
  });
  // Report a bug: opens the user's mail app with the subject and a short form filled in.
  // The address lives in support.js (window.PLUCK_SUPPORT_EMAIL).
  $('#reportBug').addEventListener('click', async (e) => {
    e.preventDefault();
    const to = window.PLUCK_SUPPORT_EMAIL || '';
    const v = chrome.runtime.getManifest().version;
    let site = 'unknown';
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && /^https?:/.test(tab.url || '')) site = new URL(tab.url).hostname;
    } catch (_) {
      /* no tab access */
    }
    const ua = navigator.userAgent;
    const browser = (ua.match(/(Edg|OPR|Brave|Chrome)\/[\d.]+/) || [ua])[0];
    const subject = `[Pluck v${v}] Bug report`;
    const body = [
      'Hi Vinay,',
      '',
      'What happened:',
      '',
      '',
      'What I expected:',
      '',
      '',
      'Steps to reproduce:',
      '1. ',
      '2. ',
      '3. ',
      '',
      'Link to the post or page (if any):',
      '',
      '',
      '----- please keep this part -----',
      `Pluck version: ${v}`,
      `Site: ${site}`,
      `Browser: ${browser}`,
      `OS: ${navigator.platform}`,
      '',
      '(A screenshot helps a lot: attach one if you can.)',
    ].join('\n');
    // With an address set, open Gmail compose in a new tab (mailto: does nothing without a desktop mail app); otherwise open a prefilled GitHub issue.
    const url = /@/.test(to)
      ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
      : `https://github.com/wenayy/Pluck/issues/new?title=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace('Hi Vinay,\n\n', ''))}`;
    chrome.tabs.create({ url });
    window.close();
  });

  $('#openOptions').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });
  renderRecent();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !SUPPORTED.test(tab.url || '')) {
    $('#offSite').hidden = false;
    setStatus(toggle.checked ? '' : 'off', toggle.checked ? 'Ready' : 'Paused');
    return;
  }
  async function connect() {
    $('#retry').disabled = true;
    setStatus('idle', 'Connecting…');
    const list = () => chrome.tabs.sendMessage(tab.id, { type: 'list' }, { frameId: 0 }).catch(() => null);
    let data = await list();
    if (!data?.ok) {
      await chrome.runtime.sendMessage({ type: 'connect-tab', tabId: tab.id }).catch(() => null);
      data = await list();
    }
    $('#offSite').hidden = $('#reconnect').hidden = !!data?.ok;
    $('#retry').disabled = false;
    if (!data?.ok) return setStatus('idle', 'Connection unavailable');
    setStatus(toggle.checked ? '' : 'off', toggle.checked ? `Active on ${data.label}` : 'Paused');
    renderSite(tab.id, data);
  }
  $('#retry').onclick = connect;
  await connect();
}

init();
