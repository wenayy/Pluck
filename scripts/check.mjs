// Quick static checks: every file the manifest names exists, and every
// script parses. Run with: npm run lint
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const m = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const named = [
  m.background.service_worker,
  m.action.default_popup,
  m.options_page,
  ...Object.values(m.icons),
  ...m.content_scripts.flatMap((c) => c.js),
];
let bad = 0;
for (const f of named) if (!existsSync(join(root, f))) (bad++, console.error(`missing: ${f}`));
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
for (const f of walk(join(root, 'src')).filter((f) => f.endsWith('.js'))) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    bad++;
    console.error(String(e.stderr));
  }
}
console.log(bad ? `${bad} problem(s)` : 'All checks passed');
process.exit(bad ? 1 : 0);
