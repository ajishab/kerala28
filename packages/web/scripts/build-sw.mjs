// Post-build stamper: injects the hashed asset list + a deterministic build
// id into dist/sw.js. Usage: node scripts/build-sw.mjs [distDir=dist]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function collectAssets(distDir) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(`/${path.relative(distDir, p).split(path.sep).join('/')}`);
    }
  };
  walk(distDir);
  return out.filter((p) => p.startsWith('/assets/')).sort();
}

export function stampSw(swSource, assets) {
  const assetToken = /\[\s*["']__K28_ASSETS__["']\s*\]/;
  if (!assetToken.test(swSource) || !swSource.includes('__K28_BUILD__')) {
    throw new Error('sw.js stamp token(s) missing — was src/sw.ts built as the "sw" entry?');
  }
  // Self-containment guard: the registered worker script must be ONE file.
  // A static import here means Rollup hoisted a module shared with the main
  // entry (e.g. sw-pure) into its own chunk — src/sw.ts must keep zero
  // imports (see its header comment). Safe as a bare-word check: the built,
  // minified sw.js contains no other legitimate occurrence of "import".
  if (/\bimport\b/.test(swSource)) {
    throw new Error('dist/sw.js is not self-contained — it contains a static import; src/sw.ts must have zero imports');
  }
  const buildId = createHash('sha256').update(JSON.stringify(assets)).digest('hex').slice(0, 12);
  return swSource.replace(assetToken, JSON.stringify(assets)).split('__K28_BUILD__').join(buildId);
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const distDir = path.resolve(process.argv[2] ?? 'dist');
  const swPath = path.join(distDir, 'sw.js');
  const assets = collectAssets(distDir);
  writeFileSync(swPath, stampSw(readFileSync(swPath, 'utf8'), assets));
  console.log(`sw.js stamped with ${assets.length} assets`);
}
