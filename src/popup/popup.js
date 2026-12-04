'use strict';

const $ = (sel) => document.querySelector(sel);

function el(tag, props = {}, kids = []) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const k of kids) n.append(k);
  return n;
}

function summary(post) {
  const v = post.items.filter((i) => i.type === 'video').length;
  const p = post.items.length - v;
  const parts = [];
  if (v) parts.push(`${v} video${v > 1 ? 's' : ''}`);
  if (p) parts.push(`${p} photo${p > 1 ? 's' : ''}`);
  return parts.join(' · ');
}

function render(tabId, data) {
  $('#site').textContent = data.label;
  $('#site').hidden = false;
  $('#found').hidden = false;
  $('#bulk').hidden = false;
  $('#openPanel').onclick = async () => {
    await chrome.tabs.sendMessage(tabId, { type: 'open-panel' }).catch(() => {});
    window.close();
  };
  const list = $('#list');
  list.textContent = '';
  let posts = data.posts || [];
  const pageId = data.page && data.page.id;
  if (pageId) {
    posts = posts.slice().sort((a, b) => (b.id === pageId || b.aliases.includes(pageId)) - (a.id === pageId || a.aliases.includes(pageId)));
  }
  $('#count').textContent = posts.length ? `${posts.length} post${posts.length > 1 ? 's' : ''}` : '';
  $('#none').hidden = posts.length > 0;

  for (const post of posts.slice(0, 40)) {
    const first = post.items[0];
    const thumb = el('img', { className: 'thumb', alt: '', referrerPolicy: 'no-referrer', loading: 'lazy' });
    if (first.thumb || first.type === 'image') thumb.src = first.thumb || first.url;
    const isCurrent = pageId && (post.id === pageId || post.aliases.includes(pageId));
    const title = el('span', { className: 'title', textContent: post.author ? `@${post.author}` : post.id });
    if (isCurrent) title.append(el('span', { className: 'badge', textContent: 'open now' }));
    const info = el('div', { className: 'info' }, [title, el('span', { className: 'sub', textContent: summary(post) + (post.caption ? ` — ${post.caption}` : '') })]);
    const btn = el('button', { className: 'btn primary', type: 'button', textContent: post.items.length > 1 ? `Save ${post.items.length}` : 'Save' });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Saving…';
      try {
        const res = await chrome.tabs.sendMessage(tabId, { type: 'download-post', site: post.site, id: post.id });
        btn.textContent = res && res.ok ? 'Saved' : 'Failed';
      } catch (_) {
        btn.textContent = 'Failed';
      }
    });
    list.append(el('li', { className: `row${isCurrent ? ' current' : ''}` }, [thumb, info, btn]));
  }
}

async function init() {
  const s = await chrome.storage.sync.get({ enabled: true });
  const toggle = $('#enabled');
  toggle.checked = s.enabled !== false;
  toggle.addEventListener('change', () => chrome.storage.sync.set({ enabled: toggle.checked }));
  $('#openOptions').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const data = await chrome.tabs.sendMessage(tab.id, { type: 'list' });
    if (data && data.ok) return render(tab.id, data);
  } catch (_) {
    /* not a supported page, or the page was open before Pluck was installed */
  }
  $('#unsupported').hidden = false;
  if (tab && /instagram\.com|threads\.(com|net)|x\.com|twitter\.com|linkedin\.com/.test(tab.url || '')) {
    $('#unsupported').innerHTML = '<p><strong>Reload this tab once.</strong></p><p class="muted">Pages opened before Pluck was installed need one refresh.</p>';
  }
}

init();
