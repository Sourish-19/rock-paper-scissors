// Prepares the web export (dist/) for Cloudflare Pages, which never uploads anything inside a `node_modules`
// folder. Expo puts assets that come from packages (the Press Start 2P font, expo-router's icons) under
// dist/assets/node_modules/..., so they would 404 (the font falls back to a default). This moves that folder to
// dist/assets/vendor/ and rewrites every reference to it in the exported HTML, JS and CSS.
// Usage: npx expo export --platform web && node scripts/prepare-web-dist.mjs
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve('dist');
const from = path.join(dist, 'assets', 'node_modules');
const to = path.join(dist, 'assets', 'vendor');
if (!fs.existsSync(from)) { console.log('Nothing to move (no dist/assets/node_modules).'); process.exit(0); }
fs.rmSync(to, { recursive: true, force: true });
fs.renameSync(from, to);

let rewritten = 0;
const walk = dir => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.(html|js|css|json|map)$/.test(entry.name)) {
      const text = fs.readFileSync(file, 'utf8');
      if (!text.includes('assets/node_modules/')) continue;
      fs.writeFileSync(file, text.split('assets/node_modules/').join('assets/vendor/'));
      rewritten++;
    }
  }
};
walk(dist);
const left = [];
const scan = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { if (e.name === 'node_modules') left.push(f); scan(f); } } };
scan(dist);
console.log(`Moved package assets to assets/vendor/ and rewrote ${rewritten} file(s).${left.length ? ' Still under node_modules: ' + left.join(', ') : ''}`);
