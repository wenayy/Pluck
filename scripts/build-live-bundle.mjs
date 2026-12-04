// Builds one script that can be pasted into a live page (DevTools console)
// to try Pluck's content code without installing the extension.
// chrome.* APIs are replaced with a small in-page stand-in that records calls.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const files = manifest.content_scripts.find((c) => c.world !== 'MAIN').js;
const shim = `
(function(){
  if (window.chrome && window.chrome.runtime && window.chrome.runtime.id) return;
  const calls = (window.__pluckCalls = []);
  const listeners = [];
  window.chrome = window.chrome || {};
  window.chrome.runtime = {
    sendMessage: async (msg) => { calls.push(msg);
      if (msg.type === 'download') return { ok: true, count: msg.items.length };
      if (msg.type === 'x:syndication') {
        try { const tok = ((Number(msg.id)/1e15)*Math.PI).toString(36).replace(/(0+|\\.)/g,'');
          const r = await fetch('https://cdn.syndication.twimg.com/tweet-result?id='+msg.id+'&token='+tok);
          return { ok: r.ok, json: await r.json() }; } catch (e) { return { ok: false, error: String(e) }; } }
      return { ok: false }; },
    onMessage: { addListener: (fn) => listeners.push(fn) },
  };
  window.chrome.storage = { sync: { get: (d, cb) => cb(d) }, onChanged: { addListener() {} } };
  window.__pluckSend = (msg) => new Promise((res) => { for (const l of listeners) if (l(msg, {}, res) === true) return; });
})();`;
const parts = [shim];
for (const f of files) parts.push(`/* ${f} */\n` + readFileSync(join(root, f), 'utf8'));
const strip = (s) => transformSync(s, { minify: true, target: 'chrome111' }).code;
const hook = strip(readFileSync(join(root, 'src/page/hook.js'), 'utf8'));
writeFileSync(join(root, 'dist/live-bundle.js'), hook + '\n' + strip(parts.join('\n')));
console.log('dist/live-bundle.js', (hook.length + parts.join('').length) / 1024 | 0, 'KB before strip');
