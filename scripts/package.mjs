// Builds the store packages from one codebase:
//   dist/pluck-<version>.zip          Chrome Web Store (and "Load unpacked")
//   dist/pluck-<version>-edge.zip     Microsoft Edge Add-ons (same Chromium build)
//   dist/pluck-<version>-firefox.zip  Firefox Add-ons (AMO)
// Usage: node scripts/package.mjs [chrome|edge|firefox|all]   (default: all)
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const { version } = base;

/** Firefox reads MV3 almost like Chrome; these are the differences. */
function firefoxManifest(m) {
  const f = structuredClone(m);
  // Firefox caps the name at 45 characters.
  f.name = 'Pluck – Reels & Twitter Video Downloader';
  // Firefox runs the background as an event page: list the helper scripts
  // instead of importScripts() in a service worker.
  f.background = { scripts: ['src/shared/util.js', 'src/shared/parsers/x.js', 'src/background/downloads.js', 'src/background/sw.js'] };
  delete f.minimum_chrome_version;
  if (f.options_page) {
    f.options_ui = { page: f.options_page, open_in_tab: true };
    delete f.options_page;
  }
  f.browser_specific_settings = {
    gecko: {
      id: 'pluck@wenayy.github.io',
      // world: "MAIN" content scripts need Firefox 128.
      strict_min_version: '128.0',
      data_collection_permissions: { required: ['none'] },
    },
  };
  return f;
}

const TARGETS = {
  chrome: { suffix: '', manifest: (m) => m },
  edge: { suffix: '-edge', manifest: (m) => m },
  firefox: { suffix: '-firefox', manifest: firefoxManifest },
};

const wanted = process.argv[2] && process.argv[2] !== 'all' ? [process.argv[2]] : Object.keys(TARGETS);
for (const name of wanted) {
  const t = TARGETS[name];
  if (!t) throw new Error(`Unknown target ${name}`);
  const out = join(root, 'dist', `pluck${t.suffix}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const entry of ['icons', 'src', 'LICENSE']) cpSync(join(root, entry), join(out, entry), { recursive: true });
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(t.manifest(base), null, 2)}\n`);
  const zip = join(root, 'dist', `pluck-${version}${t.suffix}.zip`);
  rmSync(zip, { force: true });
  execFileSync('zip', ['-qr', '-X', zip, '.'], { cwd: out });
  console.log(`Built ${zip}`);
}
