// Compare the deployed HTML, asset routing manifest and every built JS/CSS chunk with the local build.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const base = process.env.RELEASE_URL ?? 'https://play1.heyluckyme.com/';
const dist = new URL('../dist/', import.meta.url);
const assets = readdirSync(new URL('assets/', dist), { recursive: true })
  .filter(name => /\.(js|css)$/.test(name)).map(name => `assets/${name.replaceAll('\\', '/')}`).sort();
assert.ok(assets.some(name => name.endsWith('.js')), 'No built JavaScript found in dist/assets');
const files = ['index.html', 'assets/ph/manifest.json', ...assets], hashes = new Array(files.length);
const stamp = Date.now();
let next = 0;

await Promise.all(Array.from({ length: Math.min(8, files.length) }, async () => {
  while (next < files.length) {
    const index = next++, file = files[index];
    const url = new URL(file === 'index.html' ? './' : file, base);
    url.searchParams.set('release-check', stamp);
    const response = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30000) });
    assert.equal(response.status, 200, `${file}: HTTP ${response.status}`);
    const remote = Buffer.from(await response.arrayBuffer());
    assert.ok(remote.equals(readFileSync(new URL(file, dist))), `${file}: deployed content differs from local build`);
    hashes[index] = `${file}\0${createHash('sha256').update(remote).digest('hex')}\n`;
  }
}));
const hash = createHash('sha256').update(hashes.join('')).digest('hex');
console.log(`Verified ${base}: ${files.length} files (index.html + asset manifest + ${assets.length} JS/CSS) match; manifest sha256=${hash}`);
