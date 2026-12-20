"""
End-to-end test: loads the real unpacked extension into Chrome and drives it
on stand-in pages for Instagram and X. Every network request is answered
locally (no real site is contacted), using the fixtures in tests/fixtures.

It checks the whole chain:
  page script loads JSON -> hook.js (page world) captures it -> content script
  parses it -> hover shows the button -> click -> background saves the file
  with chrome.downloads, at the best quality, with the right file name.

Run: python3 tests/e2e/run_e2e.py   (needs Chrome / Chrome for Testing)
"""
import json
import re
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

import ssl
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / 'tests' / 'fixtures'
OUT = ROOT / 'tests' / 'e2e' / 'out'
CHROME = os.environ.get('CHROME', shutil.which('google-chrome') or shutil.which('chromium') or '')

PNG = bytes.fromhex(
    '89504e470d0a1a0a0000000d4948445200000001000000010806000000'
    '1f15c4890000000d49444154789c6300010000050001a5f645400000000049454e44ae426082'
)
MP4 = b'\x00\x00\x00\x18ftypmp42' + b'\x00' * 64

IG_HTML = """<!doctype html><html><head><title>Instagram</title></head><body>
<main><article style="width:600px">
  <header><a href="/carousel_owner/" role="link">carousel_owner</a></header>
  <div style="position:relative">
    <img id="photo" alt="photo" width="500" height="500"
         src="https://scontent.cdninstagram.com/v/t51.2885-15/111_aaa_n.jpg?a=small" />
    <div style="position:absolute;inset:0"></div>
  </div>
  <a href="/p/DgCarousel1/">2h</a>
</article></main>
<script>
  // Like Instagram: the feed arrives later through an XHR to /graphql/query.
  const x = new XMLHttpRequest();
  x.open('POST', '/graphql/query');
  x.onload = () => document.body.dataset.loaded = '1';
  x.send('doc_id=1');
</script></body></html>"""

X_HTML = """<!doctype html><html><head><title>X</title></head><body>
<main><article style="width:600px">
  <a href="/space_photos">Space</a>
  <a href="/space_photos/status/1866203389234266379/photo/2">
    <img id="photo2" alt="Image" width="500" height="400"
         src="https://pbs.twimg.com/media/GeAbCdEfGh2?format=png&name=small" />
  </a>
  <a href="/space_photos/status/1866203389234266379/analytics">stats</a>
</article></main>
<script>
  // Like X: fetch from api.x.com right after start-up (a saved fetch reference).
  const f = window.fetch;
  setTimeout(() => f('https://api.x.com/graphql/abc123/TweetDetail?variables=%7B%7D').then(r => r.text()).then(() => document.body.dataset.loaded = '1'), 50);
</script></body></html>"""


LI_HTML = """<!doctype html><html><head><title>LinkedIn</title></head><body>
<main><div role="listitem" style="width:600px">
  <a href="/in/jane-doe/">Jane Doe</a>
  <div class="player"><video id="vid" style="width:500px;height:300px;background:#123"></video></div>
</div></main>
<script>
  // Like LinkedIn's 2026 feed: the <video> plays a blob and the MP4 addresses
  // live only in React state attached to the player's DOM node.
  document.querySelector('.player').__reactFiber$test = {
    memoizedProps: { playerParams: { playlist: [{ sources: [
      { src: 'data:application/vnd.videojs.vhs+json,{}' },
      { src: 'https://dms.licdn.com/playlist/vid/v2/D5605AQH1a2b3c4d5e/mp4-640p-30fp-crf28/a/0/1?e=1&t=a' },
      { src: 'https://dms.licdn.com/playlist/vid/v2/D5605AQH1a2b3c4d5e/mp4-720p-30fp-crf28/b/0/1?e=1&t=b' } ] }] } },
    return: null,
  };
  document.body.dataset.loaded = '1';
</script></body></html>"""


IG_MODAL_HTML = """<!doctype html><html><head><title>Instagram</title></head><body style="margin:0">
<main><div class="grid" style="display:grid;grid-template-columns:repeat(3,300px);gap:4px">
  <a href="/p/BehindAAAA1/"><img id="behind" width="300" height="300" src="https://scontent.cdninstagram.com/v/t51.2885-15/behind_one_n.jpg" /></a>
  <a href="/p/BehindAAAA2/"><img width="300" height="300" src="https://scontent.cdninstagram.com/v/t51.2885-15/behind_two_n.jpg" /></a>
  <a href="/p/BehindAAAA3/"><img id="behind3" width="300" height="300" src="https://scontent.cdninstagram.com/v/t51.2885-15/behind_three_n.jpg" /></a>
</div></main>
<div role="dialog" aria-modal="true" style="position:fixed;inset:0;background:rgba(0,0,0,.65);display:flex;align-items:center;justify-content:center">
  <div style="display:flex;width:880px;height:500px">
    <div style="width:500px;position:relative"><img id="open" width="500" height="500" src="https://scontent.cdninstagram.com/v/t51.2885-15/open_post_n.jpg" /><a href="/p/OpenPost11/">open</a></div>
    <div id="comments" style="width:380px;background:#25262b;color:#fff">No comments yet.</div>
  </div>
</div></body></html>"""


X_DEL_HTML = """<!doctype html><html lang="en"><head><title>X</title></head><body>
<nav><a href="/tester">Profile</a> <a href="/tester/with_replies">Replies</a> <a href="/i/history/likes">Likes</a></nav>
<main id="tl"></main>
<script>
  // A tiny single-page stand-in for X: timeline (posts, a reply, a repost) and a Likes page.
  const T = (n) => '18660000000000' + n;
  const timeline = [
    { u: 'tester', id: T('01001'), text: 'my first post' },
    { u: 'someone', id: T('01002'), text: 'not mine' },
    { u: 'tester', id: T('01003'), text: 'my second post' },
    { u: 'tester', id: T('01004'), text: 'keep this one' },
    { u: 'tester', id: T('01005'), text: 'my reply', reply: true },
    { u: 'friend', id: T('01006'), text: 'friend post I reposted', reposted: true },
  ];
  const likes = [
    { u: 'a', id: T('02001'), text: 'liked one', liked: true },
    { u: 'b', id: T('02002'), text: 'liked two', liked: true },
  ];
  const tl = document.getElementById('tl');
  function menu(items) {
    const m = document.createElement('div');
    m.setAttribute('role', 'menu');
    for (const [label, fn] of items) {
      const i = document.createElement('div');
      i.setAttribute('role', 'menuitem');
      i.textContent = label;
      i.onclick = () => { m.remove(); fn(); };
      m.appendChild(i);
    }
    document.body.appendChild(m);
  }
  function card(t, list) {
    const a = document.createElement('article');
    a.innerHTML = `<a href="/${t.u}">${t.u}</a> <a href="/${t.u}/status/${t.id}">now</a>` +
      (t.reply ? '<div>Replying to @someone</div>' : '') + `<div lang="en">${t.text}</div>` +
      `<button aria-label="More">...</button>` +
      `<button aria-label="5 reposts. ${t.reposted ? 'Reposted' : 'Repost'}">rp</button>` +
      `<button aria-label="3 Likes. ${t.liked ? 'Liked' : 'Like'}">lk</button>`;
    const [more, rp, lk] = a.querySelectorAll('button');
    more.onclick = () => menu([['Delete', () => {
      const d = document.createElement('div');
      d.setAttribute('role', 'dialog');
      d.innerHTML = '<button>Cancel</button><button>Delete</button>';
      document.body.appendChild(d);
      d.lastChild.onclick = () => {
        d.remove();
        // ?limit: the first delete is refused the way X does it.
        if (location.search.includes('limit') && !window.__limited) {
          window.__limited = true;
          const toast = document.createElement('div');
          toast.setAttribute('role', 'alert');
          toast.textContent = 'Something went wrong. Try deleting your post again in a minute.';
          document.body.appendChild(toast);
          setTimeout(() => toast.remove(), 1500);
          return;
        }
        list.splice(list.indexOf(t), 1); a.remove();
      };
    }]]);
    rp.onclick = () => t.reposted && menu([['Undo repost', () => { t.reposted = false; rp.setAttribute('aria-label', '5 reposts. Repost'); }]]);
    lk.onclick = () => { t.liked = !t.liked; lk.setAttribute('aria-label', `3 Likes. ${t.liked ? 'Liked' : 'Like'}`); };
    return a;
  }
  function render() {
    tl.textContent = '';
    const list = location.pathname.startsWith('/i/history/likes') ? likes : timeline;
    for (const t of list) tl.appendChild(card(t, list));
  }
  document.querySelectorAll('nav a').forEach((l) => l.onclick = (e) => { e.preventDefault(); history.pushState({}, '', l.getAttribute('href')); render(); });
  window.addEventListener('popstate', render);
  window.__state = { timeline, likes };
  render();
</script></body></html>"""


IG_REELS_HTML = """<!doctype html><html><head><title>Instagram</title></head><body>
<main><div style="display:grid;grid-template-columns:repeat(3,200px);gap:4px">
  <a href="/jett/reel/ReelLow0001/"><img width="200" height="350" src="https://scontent.cdninstagram.com/v/t51.2885-15/reel_low_cover_n.jpg" /></a>
  <a href="/jett/reel/ReelTop0002/"><img width="200" height="350" src="https://scontent.cdninstagram.com/v/t51.2885-15/reel_top_cover_n.jpg" /></a>
  <a href="/jett/reel/ReelMid0003/"><img width="200" height="350" src="https://scontent.cdninstagram.com/v/t51.2885-15/reel_mid_cover_n.jpg" /></a>
</div></main>
<script>
  const x = new XMLHttpRequest();
  x.open('POST', '/graphql/query');
  x.onload = () => document.body.dataset.loaded = '1';
  x.send('reels=1');
</script></body></html>"""


def embed_page(code):
    ctx = {'gql_data': {'shortcode_media': {'__typename': 'GraphVideo', 'id': '1', 'shortcode': code, 'is_video': True,
           'display_url': f'https://scontent.cdninstagram.com/v/t51.2885-15/{code}_cover_n.jpg',
           'video_url': f'https://scontent.cdninstagram.com/o1/v/t16/{code}_full.mp4', 'dimensions': {'width': 720, 'height': 1280},
           'owner': {'username': 'jett'}}}}
    return ('<script>window.x = {"contextJSON":' + json.dumps(json.dumps(ctx)) + '};</script>').encode()


IG_ME_HTML = """<!doctype html><html lang="en"><head><title>Instagram</title></head><body>
<main id="app"></main>
<script>
  // Your own Instagram profile: a pinned post first, then normal posts.
  // Opening a post shows a dialog that, like the real one, swallows clicks
  // outside it; its "More options" menu leads to Delete and a confirmation.
  const grid = [{ c: 'PinnedOne01', pinned: true, v: '884k' }, { c: 'PostAAAA01', v: '546' }, { c: 'PostBBBB01', v: '60' }, { c: 'PostCCCC01', v: '1.2M' }];
  window.__grid = grid;
  const app = document.getElementById('app');
  const go = (p) => { history.pushState({}, '', p); render(); };
  function trap(e) { if (!e.target.closest('[role=dialog]')) { e.stopImmediatePropagation(); e.preventDefault(); } }
  function render() {
    document.querySelectorAll('[role=dialog]').forEach((d) => d.remove());
    document.removeEventListener('click', trap, true);
    app.innerHTML = '<header><a href="/accounts/edit/">Edit profile</a></header><div id="g"></div>';
    for (const p of grid) {
      const a = document.createElement('a');
      a.href = `/p/${p.c}/`;
      a.innerHTML = `<img src="data:," width="100" height="100" alt="${p.c}">${p.pinned ? '<svg aria-label="Pinned post icon"></svg>' : ''}<svg aria-label="View count icon"></svg><span>${p.v}</span>`;
      a.onclick = (e) => { e.preventDefault(); go(`/p/${p.c}/`); };
      app.querySelector('#g').appendChild(a);
    }
    const m = location.pathname.match(/^\\/p\\/([\\w-]+)/);
    if (!m) return;
    document.addEventListener('click', trap, true);
    const d = document.createElement('div');
    d.setAttribute('role', 'dialog');
    d.innerHTML = '<article><button><svg aria-label="More options"></svg></button></article>';
    document.body.appendChild(d);
    d.querySelector('button').onclick = () => setTimeout(() => {
      const menu = document.createElement('div');
      menu.setAttribute('role', 'dialog');
      menu.innerHTML = '<button>Delete</button><button>Cancel</button>';
      document.body.appendChild(menu);
      menu.firstChild.onclick = () => setTimeout(() => {
        menu.remove();
        const c = document.createElement('div');
        c.setAttribute('role', 'dialog');
        c.innerHTML = '<p>Delete post?</p><button>Delete</button><button>Cancel</button>';
        document.body.appendChild(c);
        c.firstElementChild.nextElementSibling.onclick = () => setTimeout(() => {
          grid.splice(grid.findIndex((p) => p.c === m[1]), 1);
          go('/igme/');
        }, 300);
      }, 300);
    }, 300);
  }
  window.addEventListener('popstate', render);
  render();
</script></body></html>"""


def respond(url):
    """(status, content type, body) for a requested URL."""
    if 'instagram.com/api/v1/web/create/' in url or (re.search(r'instagram\.com/api/v1/media/\d+/info/', url) and ig_pk_known(url)):
        return ig_api(url)
    """(status, content type, body) for a requested URL."""
    if url.startswith('https://www.instagram.com/p/') and '/embed/' in url:
        return 200, 'text/html', embed_page(url.split('/p/')[1].split('/')[0])
    if url.startswith('https://www.instagram.com/igme') or (url.startswith('https://www.instagram.com/p/') and '/embed/' not in url and 'IGME' in REFERER.get('page', '')):
        return 200, 'text/html', IG_ME_HTML.encode()
    if url.startswith('https://www.instagram.com/jett/'):
        return 200, 'text/html', IG_REELS_HTML.encode()
    if url.startswith('https://www.instagram.com/graphql/query') and 'jett' in REFERER.get('page', ''):
        return 200, 'application/json', (FIX / 'ig-reels-grid.json').read_bytes()
    if url.startswith('https://www.instagram.com/graphql/query'):
        return 200, 'application/json', (FIX / 'ig-feed-timeline.json').read_bytes()
    if url.startswith('https://api.x.com/graphql/'):
        return 200, 'application/json', (FIX / 'x-tweet-detail.json').read_bytes()
    if url.startswith('https://www.instagram.com/modal-test'):
        return 200, 'text/html', IG_MODAL_HTML.encode()
    if url.startswith('https://www.instagram.com/'):
        return 200, 'text/html', IG_HTML.encode()
    if url.startswith('https://x.com/tester') or url.startswith('https://x.com/i/history/likes'):
        return 200, 'text/html', X_DEL_HTML.encode()
    if url.startswith('https://x.com/'):
        return 200, 'text/html', X_HTML.encode()
    if url.startswith('https://www.linkedin.com/'):
        return 200, 'text/html', LI_HTML.encode()
    if '.mp4' in url or '/mp4-' in url:
        return 200, 'video/mp4', MP4
    if any(h in url for h in ('cdninstagram.com', 'fbcdn.net', 'pbs.twimg.com')):
        # Chrome fixes a file's extension to match the served type, so serve the real one.
        jpeg = '.jpg' in url or 'format=jpg' in url
        return 200, 'image/jpeg' if jpeg else 'image/png', PNG
    return 204, 'text/plain', b''


REFERER = {}

# Stand-in for Instagram's own API (info + delete) for the igme profile.
IG_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
def ig_pk(code):
    n = 0
    for ch in code[:11]:
        n = n * 64 + IG_ALPHA.index(ch)
    return str(n)
IG_API = {}
def ig_reset(noapi=False, slow=0.0):
    IG_API.clear()
    IG_API.update(noapi=noapi, slow=slow, posts={c: {'pinned': c.startswith('Pinned')} for c in ['PinnedOne01', 'PostAAAA01', 'PostBBBB01', 'PostCCCC01']})
ig_reset()
def ig_pk_known(url):
    m = re.search(r'/api/v1/media/(\d+)/info/', url)
    return bool(m) and (m.group(1) in {ig_pk(c) for c in ['PinnedOne01', 'PostAAAA01', 'PostBBBB01', 'PostCCCC01']})

def ig_api(url):
    if IG_API['noapi']:
        return 200, 'text/html', b'<!doctype html><html></html>'
    by_pk = {ig_pk(c): c for c in IG_API['posts']}
    m = re.search(r'/api/v1/media/(\d+)/info/', url)
    if m:
        c = by_pk.get(m.group(1))
        if not c:
            return 404, 'application/json', b'{"items":[],"status":"fail"}'
        item = {'code': c, 'user': {'username': 'igme'}, 'timeline_pinned_user_ids': [1] if IG_API['posts'][c]['pinned'] else []}
        return 200, 'application/json', json.dumps({'items': [item], 'status': 'ok'}).encode()
    m = re.search(r'/api/v1/web/create/(\d+)/delete/', url)
    if m:
        time.sleep(IG_API['slow'])
        c = by_pk.get(m.group(1))
        if c:
            del IG_API['posts'][c]
        return 200, 'application/json', b'{"did_delete":true,"status":"ok"}'
    return None


class Handler(BaseHTTPRequestHandler):
    """Stands in for every site: Chrome resolves all host names to this server."""

    def _serve(self):
        length = int(self.headers.get('content-length') or 0)
        if length:
            self.rfile.read(length)
        url = f"https://{self.headers.get('host', '').split(':')[0]}{self.path}"
        REFERER['page'] = self.headers.get('referer', '')
        if 'slow_' in url:
            # A file that trickles in over ~10 s, so a test can cancel it mid-download.
            self.send_response(200)
            self.send_header('content-type', 'image/jpeg')
            self.send_header('content-length', str(100 * 1024))
            self.end_headers()
            try:
                for _ in range(100):
                    self.wfile.write(b'\0' * 1024)
                    self.wfile.flush()
                    time.sleep(0.1)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        status, ctype, body = respond(url)
        self.send_response(status)
        self.send_header('content-type', ctype)
        self.send_header('content-length', str(len(body)))
        self.send_header('access-control-allow-origin', '*')
        self.end_headers()
        if body:
            self.wfile.write(body)

    do_GET = do_POST = _serve

    def log_message(self, *args):
        pass


def start_server(tmp):
    cert, key = os.path.join(tmp, 'c.pem'), os.path.join(tmp, 'k.pem')
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=pluck-test', '-keyout', key, '-out', cert, '-days', '1'], check=True, capture_output=True)
    srv = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(cert, key)
    srv.socket = tls.wrap_socket(srv.socket, server_side=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def wait(pred, timeout=8.0, step=0.1):
    end = time.time() + timeout
    while time.time() < end:
        v = pred()
        if v:
            return v
        time.sleep(step)
    return None


def downloads(sw):
    return sw.evaluate("() => new Promise(r => chrome.downloads.search({}, r))")


def button_box(page):
    return page.evaluate("""() => {
      const host = document.querySelector('pluck-ui');
      if (!host || !host.shadowRoot) return null;
      const g = host.shadowRoot.querySelector('.group.show .main');
      if (!g) return null;
      const r = g.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }""")


def main():
    if not CHROME:
        print('SKIP: no Chrome found')
        return 0
    OUT.mkdir(parents=True, exist_ok=True)
    results = []
    profile = tempfile.mkdtemp(prefix='pluck-e2e-')
    dl_dir = Path(profile) / 'test-downloads'
    dl_dir.mkdir()
    preferences = Path(profile) / 'Default' / 'Preferences'
    preferences.parent.mkdir()
    preferences.write_text(json.dumps({'download': {'default_directory': str(dl_dir), 'prompt_for_download': False}}))
    extension = Path(os.environ.get('PLUCK_TEST_ROOT', ROOT)).resolve()

    def check(name, ok, detail=''):
        results.append((name, bool(ok), detail))
        print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail and not ok else ''))

    srv = start_server(profile)
    port = srv.server_address[1]
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            profile,
            executable_path=CHROME,
            headless=False,
            accept_downloads=False,
            viewport={'width': 1200, 'height': 900},
            args=[
                '--headless=new',
                f'--disable-extensions-except={extension}',
                f'--load-extension={extension}',
                f'--host-resolver-rules=MAP * 127.0.0.1:{port}, EXCLUDE localhost',
                '--ignore-certificate-errors',
                '--no-proxy-server',
                '--no-first-run',
                '--no-default-browser-check',
            ],
        )
        # Let Chrome's own download manager save files with the extension's names.
        boot = ctx.pages[0] if ctx.pages else ctx.new_page()
        ctx.new_cdp_session(boot).send('Browser.setDownloadBehavior', {'behavior': 'default'})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=10000)
        ext_id = sw.url.split('/')[2]
        check('service worker started', ext_id)
        # Do not open the settings tab on install during the test.
        for pg in ctx.pages:
            if pg.url.startswith('chrome-extension://'):
                pg.close()
        sw.evaluate("() => chrome.storage.sync.set({ template: 'Pluck/{site}/{author}_{id}_{index}' })")

        # ---------------------------------------------------------- Instagram
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('https://www.instagram.com/', wait_until='domcontentloaded')
        wait(lambda: page.evaluate("document.body.dataset.loaded === '1'"))
        time.sleep(0.6)  # idle-time parsing
        box = page.locator('#photo').bounding_box()
        page.mouse.move(box['x'] + 200, box['y'] + 200)
        page.mouse.move(box['x'] + 210, box['y'] + 210)
        btn = wait(lambda: button_box(page))
        check('instagram: button appears over a photo hidden under an overlay', btn)
        label = page.evaluate("document.querySelector('pluck-ui').shadowRoot.querySelector('.count').textContent")
        check('instagram: button shows the carousel size', label == '2', label)
        page.screenshot(path=str(OUT / 'instagram-hover.png'))
        if btn:
            page.mouse.move(btn['x'], btn['y'])
            page.mouse.click(btn['x'], btn['y'])
            items = wait(lambda: (lambda d: d if d and all(x['filename'] for x in d) else None)(downloads(sw)))
            got = [(d['url'], d['filename']) for d in (items or [])]
            check('instagram: clicked photo saved (exactly that carousel item)', len(got) == 1 and '111_aaa_n.jpg' in got[0][0], str(got))
            check('instagram: largest size chosen', got and 'a=1' in got[0][0], str(got))
            check('instagram: file name from template', got and got[0][1].replace('\\', '/').endswith('Pluck/instagram/carousel_owner_DgCarousel1_1.jpg'), str(got))
            # The ▾ menu -> "All 2 items" downloads the video at its best rendition.
            more = page.evaluate("""() => { const b = document.querySelector('pluck-ui').shadowRoot.querySelector('.more').getBoundingClientRect(); return {x: b.left + b.width/2, y: b.top + b.height/2}; }""")
            page.mouse.click(more['x'], more['y'])
            time.sleep(0.4)
            page.screenshot(path=str(OUT / 'instagram-menu.png'))
            clicked = page.evaluate("""() => { const m = document.querySelector('pluck-ui').shadowRoot.querySelectorAll('.menu.show button');
                const b = [...m].find(x => x.textContent.startsWith('All 2 items')); if (b) { b.click(); return true; } return false; }""")
            check('instagram: menu offers "All 2 items"', clicked)
            got2 = wait(lambda: (lambda d: d if len(d) >= 3 else None)(downloads(sw)))
            urls = [d['url'] for d in (got2 or [])]
            check('instagram: carousel video saved at highest quality', any(u.endswith('CCC_high.mp4') for u in urls), str(urls))
        saved = wait(lambda: [d for d in downloads(sw) if d['state'] == 'complete' and 'CCC_high.mp4' in d['url']])
        check('instagram: saved video matches the served file', saved and Path(saved[0]['filename']).is_relative_to(dl_dir) and Path(saved[0]['filename']).read_bytes() == MP4)
        check('instagram: no page errors', not errors, '; '.join(errors))

        # Open post over the grid: media behind the window must not get a button.
        page.goto('https://www.instagram.com/modal-test/', wait_until='domcontentloaded')
        time.sleep(0.4)
        def hover_at(px, py):
            page.mouse.move(px - 15, py - 15)
            page.mouse.move(px, py)
            time.sleep(0.35)
            return button_box(page)
        c = page.locator('#comments').bounding_box()
        check('instagram: no button over the comments panel (reel behind it)', not hover_at(c['x'] + 200, c['y'] + 250))
        o = page.locator('#open').bounding_box()
        check('instagram: button on the open post', hover_at(o['x'] + 250, o['y'] + 250))
        check('instagram: button goes away when moving to the comments', not hover_at(c['x'] + 150, c['y'] + 300))
        b = page.locator('#behind3').bounding_box()
        check('instagram: no button on grid media behind the dim backdrop', not hover_at(b['x'] + 280, b['y'] + 20))
        page.screenshot(path=str(OUT / 'instagram-modal.png'))

        # -------------------------------------------------------------------- X
        page2 = ctx.new_page()
        errors2 = []
        page2.on('pageerror', lambda e: errors2.append(str(e)))
        page2.goto('https://x.com/space_photos/status/1866203389234266379', wait_until='domcontentloaded')
        wait(lambda: page2.evaluate("document.body.dataset.loaded === '1'"))
        time.sleep(0.6)
        wait(lambda: all(d['filename'] for d in downloads(sw)))
        before = len(downloads(sw))
        box = page2.locator('#photo2').bounding_box()
        page2.mouse.move(box['x'] + 100, box['y'] + 100)
        page2.mouse.move(box['x'] + 110, box['y'] + 110)
        btn = wait(lambda: button_box(page2))
        check('x: button appears (new X markup, no data-testid)', btn)
        if btn:
            page2.mouse.move(btn['x'], btn['y'])
            page2.mouse.click(btn['x'], btn['y'])
            got = wait(lambda: [d for d in downloads(sw) if 'twimg.com' in d['url'] and d['filename']] or None)
            newest = sorted(got or [], key=lambda d: d['id'])[-1:]
            ok = newest and newest[0]['url'] == 'https://pbs.twimg.com/media/GeAbCdEfGh2?format=png&name=orig'
            check('x: second photo saved at original size as PNG', ok, str([d['url'] for d in newest]))
            check('x: file name', newest and newest[0]['filename'].replace('\\', '/').endswith('Pluck/x/space_photos_1866203389234266379_2.png'), str([d['filename'] for d in newest]))
        page2.screenshot(path=str(OUT / 'x-hover.png'))
        check('x: no page errors', not errors2, '; '.join(errors2))

        # Keyboard command path: content script answers "download-current".
        res = sw.evaluate("""async () => { const [t] = await chrome.tabs.query({ url: 'https://x.com/*' });
            return await chrome.tabs.sendMessage(t.id, { type: 'list' }); }""")
        check('popup data: content script lists captured posts', res and res.get('ok') and len(res.get('posts', [])) >= 2, str(res and len(res.get('posts', []))))

        # Bulk panel opens and finds the profile's media.
        page2.goto('https://x.com/space_photos', wait_until='domcontentloaded')
        wait(lambda: page2.evaluate("document.body.dataset.loaded === '1'"))
        time.sleep(0.6)
        sw.evaluate("""async () => { const [t] = await chrome.tabs.query({ url: 'https://x.com/*' }); await chrome.tabs.sendMessage(t.id, { type: 'open-panel' }); }""")
        panel = wait(lambda: page2.evaluate("""() => { const h = document.querySelector('pluck-panel'); if (!h) return null;
            const s = h.shadowRoot; return { target: s.querySelector('#dl-target')?.textContent, count: s.querySelector('#dl-count')?.textContent }; }"""))
        check('bulk panel: detects the profile', panel and panel['target'] == '@space_photos — posts', str(panel))
        check('bulk panel: counts files already loaded', panel and panel['count'] == '2', str(panel))
        page2.screenshot(path=str(OUT / 'bulk-panel.png'))
        # Download all through the queue.
        before = len(downloads(sw))
        page2.evaluate("() => document.querySelector('pluck-panel').shadowRoot.querySelector('#dl-go').click()")
        done = wait(lambda: page2.evaluate("() => document.querySelector('pluck-panel').shadowRoot.querySelector('#dl-go').textContent.startsWith('✓ Saved 2')"), timeout=10)
        dbg = page2.evaluate("() => document.querySelector('pluck-panel').shadowRoot.querySelector('#dl-sub').textContent + ' | ' + document.querySelector('pluck-panel').shadowRoot.querySelector('#dl-count').textContent")
        states = [(d['state'], d.get('error')) for d in downloads(sw)]
        hist = sw.evaluate("() => chrome.storage.local.get('history').then(h => (h.history||[]).map(e => e.filename))")
        check('bulk download: queue saves all files and reports progress', done and len(downloads(sw)) - before == 2, f'{dbg} {states} hist={hist}')

        # ------------------------------------------------------------- LinkedIn
        page3 = ctx.new_page()
        errors3 = []
        page3.on('pageerror', lambda e: errors3.append(str(e)))
        page3.goto('https://www.linkedin.com/feed/', wait_until='domcontentloaded')
        wait(lambda: page3.evaluate("document.body.dataset.loaded === '1'"))
        before = len(downloads(sw))
        box = page3.locator('#vid').bounding_box()
        page3.mouse.move(box['x'] + 100, box['y'] + 100)
        page3.mouse.move(box['x'] + 120, box['y'] + 110)
        btn = wait(lambda: button_box(page3))
        check('linkedin: button appears on a blob video', btn)
        U = "document.querySelector('pluck-ui').shadowRoot"
        shown = page3.evaluate(f"() => {U}.querySelector('.speed').classList.contains('show')")
        page3.evaluate(f"() => {{ {U}.querySelector('.faster').click(); {U}.querySelector('.faster').click(); }}")
        rate = page3.evaluate("document.querySelector('#vid').playbackRate")
        label = page3.evaluate(f"() => {U}.querySelector('.rate').textContent")
        check('speed: − 1× + shows on videos and + speeds up', shown and rate == 1.5 and label == '1.5×', f'{shown} {rate} {label}')
        h = page3.evaluate(f"() => {U}.querySelector('.group').getBoundingClientRect().height")
        check('download button is compact (26px)', h == 26, str(h))
        page3.screenshot(path=str(OUT / 'speed.png'), clip={'x': box['x'] + 250, 'y': box['y'], 'width': 260, 'height': 70})
        page3.evaluate(f"() => {U}.querySelector('.rate').click()")
        check('speed: tapping the number resets to 1×', page3.evaluate("document.querySelector('#vid').playbackRate") == 1)
        if btn:
            page3.mouse.move(btn['x'], btn['y'])
            page3.mouse.click(btn['x'], btn['y'])
            got = wait(lambda: (lambda d: d if len(d) > before and all(x['filename'] for x in d) else None)(downloads(sw)))
            newest = sorted(got or [], key=lambda d: d['id'])[-1:]
            check('linkedin: 720p MP4 found in page state and saved', newest and 'mp4-720p' in newest[0]['url'], str([d['url'] for d in newest]))
            check('linkedin: file name uses author and asset id', newest and newest[0]['filename'].replace('\\', '/').endswith('Pluck/linkedin/jane-doe_D5605AQH1a2b3c4d5e_1.mp4'), str([d['filename'] for d in newest]))
        check('linkedin: no page errors', not errors3, '; '.join(errors3))

        # ------------------------------------------- Instagram Reels tab (bug fix)
        page5 = ctx.new_page()
        page5.goto('https://www.instagram.com/jett/reels/', wait_until='domcontentloaded')
        wait(lambda: page5.evaluate("document.body.dataset.loaded === '1'"))
        time.sleep(0.6)
        sw.evaluate("""async () => { const [t] = await chrome.tabs.query({ url: 'https://www.instagram.com/jett/*' }); await chrome.tabs.sendMessage(t.id, { type: 'open-panel', mode: 'download' }); }""")
        Q = "document.querySelector('pluck-panel').shadowRoot"
        wait(lambda: page5.evaluate(f"() => !!{Q}.querySelector('#f-sort')"))
        # Everything (photos + videos): grid reels must count as videos, not photos.
        page5.evaluate(f"""() => {{ const s = {Q}; const r = s.querySelector('input[value="photos"]'); r.checked = true; r.dispatchEvent(new Event('change')); }}""")
        time.sleep(0.3)
        photos_only = page5.evaluate(f"() => {Q}.querySelector('#dl-count').textContent")
        check('reels tab: grid reels are videos, not photos', photos_only == '0', photos_only)
        page5.evaluate(f"""() => {{ const s = {Q}; const r = s.querySelector('input[value="all"]'); r.checked = true; r.dispatchEvent(new Event('change'));
            const so = s.querySelector('#f-sort'); so.value = 'most-viewed'; so.dispatchEvent(new Event('input'));
            const l = s.querySelector('#f-limit'); l.value = '2'; l.dispatchEvent(new Event('input')); }}""")
        time.sleep(0.4)
        tags = page5.evaluate(f"() => [...{Q}.querySelectorAll('#dl-thumbs .tag')].map(t => t.textContent)")
        check('sort: most viewed first, top 2', tags == ['▶ 5M', '▶ 710K'], str(tags))
        page5.screenshot(path=str(OUT / 'bulk-sorted.png'))
        page5.evaluate(f"() => {Q}.querySelector('#dl-go').click()")
        wait(lambda: page5.evaluate(f"() => {Q}.querySelector('#dl-go').textContent.startsWith('✓ Saved')"), timeout=20)
        urls = [d['url'] for d in downloads(sw) if 'ReelTop0002' in d['url'] or 'ReelMid0003' in d['url'] or 'reel_' in d['url']]
        check('reels tab: real MP4s downloaded (not covers), in view order', sorted(u.split('/')[-1] for u in urls) == ['ReelMid0003_full.mp4', 'ReelTop0002_full.mp4'], str(urls))

        # ----------------------------------------------------- delete flow (fake X)
        page4 = ctx.new_page()
        page4.goto('https://x.com/tester/with_replies', wait_until='domcontentloaded')
        time.sleep(0.5)
        sw.evaluate("""async () => { const [t] = await chrome.tabs.query({ url: 'https://x.com/tester*' }); await chrome.tabs.sendMessage(t.id, { type: 'open-panel', mode: 'delete' }); }""")
        P = "document.querySelector('pluck-panel').shadowRoot"
        wait(lambda: page4.evaluate(f"() => !!{P}.querySelector('#d-find')"))
        kinds = page4.evaluate(f"() => [...{P}.querySelectorAll('input[name=kind]')].map(i => i.type + ':' + i.value)")
        check('delete: posts, replies, reposts, likes are separate tick boxes', kinds == ['checkbox:posts', 'checkbox:replies', 'checkbox:reposts', 'checkbox:likes'], str(kinds))
        # Choose posts + replies + likes (not reposts), protect one post.
        page4.evaluate(f"""() => {{ const s = {P};
            for (const v of ['replies', 'likes']) {{ const c = s.querySelector(`input[name=kind][value=${{v}}]`); c.checked = true; c.dispatchEvent(new Event('change')); }}
            s.querySelector('.filters').open = true;
            const k = s.querySelector('#d-keep'); k.value = 'https://x.com/tester/status/1866000000000001004'; k.dispatchEvent(new Event('input')); }}""")
        sent = page4.evaluate(f"() => {P}.querySelector('#sentence').textContent")
        check('delete: sentence lists the chosen types', sent == 'Delete all your posts, replies and likes. Keeps 1 you protected and your pinned post.', sent)
        page4.evaluate(f"""() => {{ const s = {P}; const w = s.querySelector('#d-when'); w.value = '180'; w.dispatchEvent(new Event('change'));
            const o = s.querySelector('#d-order'); o.value = 'least-liked'; o.dispatchEvent(new Event('change'));
            const t = s.querySelector('#d-top'); t.value = '20'; t.dispatchEvent(new Event('input')); }}""")
        sent3 = page4.evaluate(f"() => {P}.querySelector('#sentence').textContent")
        check('delete: dropdown filters read as one sentence', sent3.startswith('Delete your 20 least-liked posts, replies and likes older than 6 months (before '), sent3)
        page4.screenshot(path=str(OUT / 'delete-0-filters.png'))
        page4.evaluate(f"""() => {{ const s = {P}; const w = s.querySelector('#d-when'); w.value = 'all'; w.dispatchEvent(new Event('change'));
            const o = s.querySelector('#d-order'); o.value = 'oldest'; o.dispatchEvent(new Event('change'));
            const t = s.querySelector('#d-top'); t.value = ''; t.dispatchEvent(new Event('input')); }}""")
        btn = page4.evaluate(f"() => {P}.querySelector('#d-find').textContent")
        check('delete: first button clearly says it only previews', btn == 'Preview what will be deleted', btn)
        page4.screenshot(path=str(OUT / 'delete-1-choose.png'))
        page4.evaluate(f"() => {P}.querySelector('#d-find').click()")
        prev = wait(lambda: page4.evaluate(f"() => !{P}.querySelector('#s-preview').hidden && {P}.querySelector('#p-label').textContent"), timeout=40)
        count = page4.evaluate(f"() => {P}.querySelector('#p-count').textContent")
        check('delete preview: right items across two pages', count == '5' and prev.endswith('2 posts · 1 reply · 2 likes'), f'{count} {prev}')
        st = page4.evaluate("() => ({ t: window.__state.timeline.length, l: window.__state.likes.filter(x => x.liked).length })")
        check('delete preview: nothing deleted yet', st == {'t': 6, 'l': 2}, str(st))
        check('delete preview: no raw log shown', page4.evaluate(f"() => !{P}.querySelector('.log, #d-log')"))
        locked = page4.evaluate(f"() => {P}.querySelector('#p-go').disabled")
        page4.evaluate(f"() => {P}.querySelector('#d-fill').click()")
        check('delete button locked until DELETE is typed or pasted', locked and not page4.evaluate(f"() => {P}.querySelector('#p-go').disabled"))
        page4.screenshot(path=str(OUT / 'delete-2-preview.png'))
        page4.evaluate(f"() => {P}.querySelector('#p-go').click()")
        time.sleep(1.2)
        page4.screenshot(path=str(OUT / 'delete-3-running.png'))
        title = wait(lambda: page4.evaluate(f"() => !{P}.querySelector('#s-done').hidden && {P}.querySelector('#d-title').textContent"), timeout=60)
        st = page4.evaluate("() => ({ t: window.__state.timeline.map(x => x.text + (x.reposted ? ' (reposted)' : '')), l: window.__state.likes.filter(x => x.liked).length })")
        check('delete: exactly the chosen items removed, repost untouched', title == '5 deleted' and st == {'t': ['not mine', 'keep this one', 'friend post I reposted (reposted)'], 'l': 0}, f'{title} {st}')
        page4.screenshot(path=str(OUT / 'delete-4-done.png'))

        # Skip the preview: delete right away (fresh page, only "Posts" ticked).
        page4.goto('https://x.com/tester/with_replies', wait_until='domcontentloaded')
        time.sleep(0.5)
        sw.evaluate("""async () => { const [t] = await chrome.tabs.query({ url: 'https://x.com/tester*' }); await chrome.tabs.sendMessage(t.id, { type: 'open-panel', mode: 'delete' }); }""")
        wait(lambda: page4.evaluate(f"() => !!{P}.querySelector('#q-go')"))
        locked = page4.evaluate(f"() => {P}.querySelector('#q-go').disabled")
        page4.evaluate(f"() => {{ const s = {P}; s.querySelector('.quick').open = true; s.querySelector('#q-fill').click(); }}")
        page4.screenshot(path=str(OUT / 'delete-quick.png'))
        page4.evaluate(f"() => {P}.querySelector('#q-go').click()")
        title = wait(lambda: page4.evaluate(f"() => !{P}.querySelector('#s-done').hidden && {P}.querySelector('#d-title').textContent"), timeout=60)
        left = page4.evaluate("() => window.__state.timeline.map(x => x.text)")
        check('delete without preview: locked until DELETE, then removes only my posts', locked and title == '3 deleted' and left == ['not mine', 'my reply', 'friend post I reposted'], f'{locked} {title} {left}')

        # X rate limit: wait, then retry the same post.
        sw.evaluate("() => chrome.storage.local.set({ pluckTestLimitMs: 2500 })")
        page4.goto('https://x.com/tester/with_replies?limit=1', wait_until='domcontentloaded')
        time.sleep(0.5)
        sw.evaluate("""async () => { const [t] = await chrome.tabs.query({ url: 'https://x.com/tester*' }); await chrome.tabs.sendMessage(t.id, { type: 'open-panel', mode: 'delete' }); }""")
        wait(lambda: page4.evaluate(f"() => !!{P}.querySelector('#q-go')"))
        page4.evaluate(f"""() => {{ const s = {P}; window.__titles = [];
            new MutationObserver(() => window.__titles.push(s.querySelector('#r-title').textContent)).observe(s.querySelector('#r-title'), {{ childList: true, characterData: true, subtree: true }});
            s.querySelector('.quick').open = true; s.querySelector('#q-fill').click(); s.querySelector('#q-go').click(); }}""")
        title = wait(lambda: page4.evaluate(f"() => !{P}.querySelector('#s-done').hidden && {P}.querySelector('#d-title').textContent"), timeout=60)
        left = page4.evaluate("() => window.__state.timeline.filter(x => x.u === 'tester' && !x.reply).length")
        titles = page4.evaluate("() => window.__titles")
        saw = any('X asked to slow down' in t for t in titles)
        if not saw: print('TITLES', titles, page4.evaluate("() => window.__limited"))
        check('rate limit: waits when X says slow down, then finishes all', saw and title == '3 deleted' and left == 0, f'{saw} {title} {left}')
        sw.evaluate("() => chrome.storage.local.remove('pluckTestLimitMs')")

        # ------------------------------------- Instagram delete: safety + Stop
        page7 = ctx.new_page()
        page7.goto('https://www.instagram.com/igme/', wait_until='domcontentloaded')
        time.sleep(0.5)
        open_del = """async () => { const [t] = await chrome.tabs.query({ url: 'https://www.instagram.com/igme*' }); await chrome.tabs.sendMessage(t.id, { type: 'open-panel', mode: 'delete' }); }"""
        sw.evaluate(open_del)
        wait(lambda: page7.evaluate(f"() => !!{P}.querySelector('#d-order')"))
        page7.evaluate(f"""() => {{ const s = {P};
            const o = s.querySelector('#d-order'); o.value = 'least-viewed'; o.dispatchEvent(new Event('change'));
            const t = s.querySelector('#d-top'); t.value = '2'; t.dispatchEvent(new Event('input'));
            s.querySelector('#d-find').click(); }}""")
        wait(lambda: page7.evaluate(f"() => !{P}.querySelector('#s-preview').hidden"), timeout=30)
        picked = page7.evaluate(f"() => [...{P}.querySelectorAll('#s-preview .tile')].map(t => t.href || t.getAttribute('href') || t.title || t.textContent)")
        n = page7.evaluate(f"() => {P}.querySelector('#p-count').textContent")
        joined = ' '.join(map(str, picked))
        check('instagram delete: least viewed top 2 = the two lowest view counts, pinned left out', n == '2' and 'PostBBBB01' in joined and 'PostAAAA01' in joined and 'PinnedOne01' not in joined, f'{n} {picked}')

        # Direct engine: "Delete now, no preview" respects Order and Top exactly.
        ig_reset()
        page7.goto('https://www.instagram.com/igme/', wait_until='domcontentloaded')
        time.sleep(0.5)
        sw.evaluate(open_del)
        wait(lambda: page7.evaluate(f"() => !!{P}.querySelector('#q-go')"))
        page7.evaluate(f"""() => {{ const s = {P};
            const o = s.querySelector('#d-order'); o.value = 'least-viewed'; o.dispatchEvent(new Event('change'));
            const t = s.querySelector('#d-top'); t.value = '2'; t.dispatchEvent(new Event('input'));
            s.querySelector('.quick').open = true; s.querySelector('#q-fill').click(); s.querySelector('#q-go').click(); }}""")
        t0 = time.time()
        title = wait(lambda: page7.evaluate(f"() => !{P}.querySelector('#s-done').hidden && {P}.querySelector('#d-title').textContent"), timeout=90)
        left = sorted(IG_API['posts'])
        check('instagram direct engine: deletes exactly the 2 least viewed, without opening posts', title == '2 deleted' and left == ['PinnedOne01', 'PostCCCC01'] and not page7.evaluate("() => location.pathname.startsWith('/p/')"), f'{title} {left}')
        print(f'   (direct engine: 2 posts in {time.time() - t0:.1f}s including the scan)')

        # Direct engine: Stop mid-run; pinned never deleted.
        ig_reset(slow=1.5)
        page7.goto('https://www.instagram.com/igme/', wait_until='domcontentloaded')
        time.sleep(0.5)
        sw.evaluate(open_del)
        wait(lambda: page7.evaluate(f"() => !!{P}.querySelector('#q-go')"))
        page7.evaluate(f"() => {{ const s = {P}; s.querySelector('.quick').open = true; s.querySelector('#q-fill').click(); s.querySelector('#q-go').click(); }}")
        wait(lambda: len(IG_API['posts']) <= 3, timeout=40)
        box = page7.evaluate(f"() => {{ const r = {P}.querySelector('#r-stop').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }}")
        page7.mouse.click(box[0], box[1])
        title = wait(lambda: page7.evaluate(f"() => !{P}.querySelector('#s-done').hidden && {P}.querySelector('#d-title').textContent"), timeout=20)
        time.sleep(3)
        left = sorted(IG_API['posts'])
        check('instagram direct engine: Stop halts the run; nothing more is deleted', len(left) >= 2, f'{title} {left}')
        check('instagram direct engine: pinned post is never deleted', 'PinnedOne01' in left, str(left))

        # If Instagram refuses the direct calls, fall back to clicking, and Stop
        # still works while a post dialog is open.
        ig_reset(noapi=True)
        page7.goto('https://www.instagram.com/igme/', wait_until='domcontentloaded')
        time.sleep(0.5)
        sw.evaluate(open_del)
        wait(lambda: page7.evaluate(f"() => !!{P}.querySelector('#q-go')"))
        page7.evaluate(f"() => {{ const s = {P}; s.querySelector('.quick').open = true; s.querySelector('#q-fill').click(); s.querySelector('#q-go').click(); }}")
        wait(lambda: page7.evaluate("() => location.pathname.startsWith('/p/') && !!document.querySelector('[role=dialog]')"), timeout=30)
        box = page7.evaluate(f"() => {{ const r = {P}.querySelector('#r-stop').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }}")
        page7.mouse.click(box[0], box[1])
        title = wait(lambda: page7.evaluate(f"() => !{P}.querySelector('#s-done').hidden && {P}.querySelector('#d-title').textContent"), timeout=20)
        time.sleep(3)
        left = page7.evaluate("() => window.__grid.map(p => p.c)")
        check('instagram fallback: clicks through when the API refuses; Stop works with a post open', len(left) >= 3 and 'PinnedOne01' in left, f'{title} {left}')
        ig_reset()

        # ---------------------------------------------------- download tracking
        hist_len = lambda: sw.evaluate("() => chrome.storage.local.get('history').then(h => (h.history || []).length)")
        wait(lambda: all(d['state'] != 'in_progress' for d in downloads(sw)), timeout=10)
        n0 = hist_len()
        res = sw.evaluate("""async () => {
            const s = await chrome.storage.sync.get({ template: 'Pluck/{site}/{author}_{id}_{index}', saveAs: false });
            const post = { site: 'x', id: '999', author: 'tester', total: 1 };
            const item = { url: 'https://pbs.twimg.com/media/slow_one?format=jpg&name=orig', type: 'image', index: 0 };
            const a = await Pluck.downloads.downloadNow(s, post, [item], null);
            const b = await Pluck.downloads.downloadNow(s, post, [item], null);  // double click
            // Cancel once Chrome has really started it (a cancel during start-up is ignored).
            let d;
            for (let i = 0; i < 50; i++) {
              [d] = await chrome.downloads.search({ url: item.url });
              if (d && d.state === 'in_progress' && d.bytesReceived > 0) break;
              await new Promise((r) => setTimeout(r, 50));
            }
            let err = null;
            try { await chrome.downloads.cancel(d.id); } catch (e) { err = String(e); }  // like Cancel in the Save dialog
            await new Promise((r) => setTimeout(r, 300));
            const [after] = await chrome.downloads.search({ id: d.id });
            return { a, b, err, before: d.state, after: after && after.state, bytes: d.bytesReceived, total: d.totalBytes };
        }""")
        check('double click: the same file is not started twice', res['a']['started'] == 1 and res['b']['skipped'] == 1, str(res))
        time.sleep(1.5)
        names = sw.evaluate("() => chrome.storage.local.get('history').then(h => (h.history || []).map(e => e.filename))")
        check('cancelled download is NOT added to history', not any('tester_999' in n for n in names), str(names[:3]) + ' ' + str(res))
        res2 = sw.evaluate("""async () => {
            const s = await chrome.storage.sync.get({ template: 'Pluck/{site}/{author}_{id}_{index}', saveAs: false });
            return Pluck.downloads.downloadNow(s, { site: 'x', id: '1000', author: 'tester', total: 1 },
              [{ url: 'https://pbs.twimg.com/media/QuickOne?format=jpg&name=orig', type: 'image', index: 0 }], null);
        }""")
        added = wait(lambda: sw.evaluate("() => chrome.storage.local.get('history').then(h => (h.history || []).some(e => e.filename.includes('tester_1000')))"))
        top = sw.evaluate("() => chrome.storage.local.get('history').then(h => h.history.find(e => e.filename.includes('tester_1000')))")
        check('finished download IS added to history with its real name and size', added and top['filename'] == 'Pluck/x/tester_1000_1.jpg' and top['bytes'] > 0, str(top))

        # Settings page renders history.
        opt = ctx.new_page()
        opt_err = []
        opt.on('pageerror', lambda e: opt_err.append(str(e)))
        opt.on('console', lambda m: m.type == 'error' and opt_err.append(m.text))
        opt.goto(f'chrome-extension://{ext_id}/src/options/options.html')
        n = wait(lambda: opt.evaluate("document.querySelectorAll('#history li').length"))
        check('settings: download history listed', n and n >= 4, f'{n} {opt_err}')
        preview = opt.evaluate("document.querySelector('#preview').textContent")
        check('settings: file name preview', preview.startswith('Downloads/Pluck/instagram/natgeo_DfAWxdIFmVB_2'), preview)
        opt.set_viewport_size({'width': 1280, 'height': 900})
        opt.screenshot(path=str(OUT / 'settings.png'), full_page=True)
        stats = opt.evaluate("document.querySelector('#sFiles').textContent")
        check('settings: totals shown', int(stats) >= 4, stats)

        wel = ctx.new_page()
        wel_err = []
        wel.on('pageerror', lambda e: wel_err.append(str(e)))
        wel.set_viewport_size({'width': 1280, 'height': 900})
        wel.goto(f'chrome-extension://{ext_id}/src/welcome/welcome.html')
        time.sleep(1.6)
        wel.screenshot(path=str(OUT / 'welcome.png'), full_page=True)
        check('welcome page renders without errors', not wel_err and wel.evaluate("document.querySelectorAll('.step').length") == 3, str(wel_err))

        # Delete panel is a separate tool from bulk download.
        sw.evaluate("""async () => { const [t] = await chrome.tabs.query({ url: 'https://x.com/*' }); await chrome.tabs.sendMessage(t.id, { type: 'open-panel', mode: 'delete' }); }""")
        time.sleep(0.4)
        title = page2.evaluate("() => document.querySelector('pluck-panel').shadowRoot.querySelector('#title').textContent")
        only = page2.evaluate("() => { const s = document.querySelector('pluck-panel').shadowRoot; return s.querySelector('#dl').hidden && !s.querySelector('#del').hidden; }")
        check('delete tool opens on its own, separate from bulk download', title == 'Clean up my account' and only, title)
        page2.screenshot(path=str(OUT / 'delete-panel.png'))

        pop = ctx.new_page()
        pop.set_viewport_size({'width': 372, 'height': 620})
        pop.goto(f'chrome-extension://{ext_id}/src/popup/popup.html')
        time.sleep(0.5)
        pop.screenshot(path=str(OUT / 'popup-offsite.png'))
        # Render the on-site view with the real data the X tab reports.
        data = sw.evaluate("""async () => { const [t] = await chrome.tabs.query({ url: 'https://x.com/*' }); return { id: t.id, data: await chrome.tabs.sendMessage(t.id, { type: 'list' }) }; }""")
        pop.evaluate("(d) => { document.querySelector('#offSite').hidden = true; setStatus('', 'Active on X'); renderSite(d.id, d.data); }", data)
        time.sleep(0.4)
        buttons = pop.evaluate("() => [...document.querySelectorAll('.tool:not([hidden]) strong')].map(e => e.textContent)")
        check('popup: two separate tool buttons', buttons == ['Bulk download', 'Clean up my account'], str(buttons))
        pop.screenshot(path=str(OUT / 'popup.png'))
        ctx.close()

    shutil.rmtree(profile, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
    (OUT / 'results.json').write_text(json.dumps(results, indent=1))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
