// Builds dist/pluck-<version>.zip: exactly the files the browser needs
// (manifest, icons, src), ready for "Load unpacked" or the Chrome Web Store.
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const out = join(root, 'dist', 'pluck');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const entry of ['manifest.json', 'icons', 'src', 'LICENSE']) cpSync(join(root, entry), join(out, entry), { recursive: true });
const zip = join(root, 'dist', `pluck-${version}.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-qr', '-X', zip, '.'], { cwd: out });
console.log(`Built ${zip}`);
