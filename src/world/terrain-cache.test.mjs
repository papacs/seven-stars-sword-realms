import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainCache, terrainSignature } from './terrain-cache.js';

const grid = { spacing: .75 };
const signature = (levelId = 'niujia') => terrainSignature({ levelId }, grid, 8, 4);
const cache = (sig = signature(), opts) => createTerrainCache(sig, 3, 8, opts);
const sample = () => ({
  H: Float32Array.from({ length: 9 }, (_, i) => i / 7 - .5),
  height: Float32Array.from({ length: 64 }, (_, i) => Math.sin(i)),
  splat: Uint8Array.from({ length: 256 }, (_, i) => i),
  ground: new Uint8Array(256).fill(82), aux: new Uint8Array(256).fill(201),
  stats: { green: .5, dens: .3, dry: .6, rock: 0, dirt: .8 },
});

function replace(t, key, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else delete globalThis[key]; });
}

// Real Blob/CompressionStream, minimal asynchronous IndexedDB transaction surface.
function memoryDB(t) {
  const db = {
    rows: new Map(), writes: 0, closes: 0,
    open() {
      if (this.denied) throw new Error('storage denied');
      const req = { result: this };
      if (this.hang) this.pending = req;
      else queueMicrotask(() => req.onsuccess());
      return req;
    },
    close() { this.closes++; },
    transaction() {
      const tx = { objectStore: () => ({
        get: key => {
          queueMicrotask(() => tx.oncomplete());
          return { result: this.rows.get(key) };
        },
        put: (data, key) => {
          queueMicrotask(() => {
            if (this.full) { tx.onabort(); return; }
            this.writes++; this.rows.set(key, data); tx.oncomplete();
          });
          return { result: key };
        },
      }) };
      return tx;
    },
  };
  replace(t, 'indexedDB', db);
  return db;
}

test('first visit stores one lossless snapshot and warm visits never rewrite it', async t => {
  const db = memoryDB(t), cold = cache(), data = sample();
  assert.equal(await cold.read(), null);
  assert.equal(await cold.write(data), true);
  const warm = cache(), restored = await warm.read();
  assert.deepEqual(restored, data);
  assert.notEqual(restored.H.buffer, data.H.buffer);
  assert.equal(await warm.write(data), false);
  assert.equal(db.writes, 1);
  assert.equal(db.closes, 3);
});

test('layout, generation version, grid and bake changes miss and switching map replaces the previous slot', async t => {
  const db = memoryDB(t), cold = cache();
  await cold.read(); await cold.write(sample());
  const layout = { levelId: 'niujia' };
  for (const sig of [
    JSON.stringify({ ...JSON.parse(signature()), version: 0 }),
    terrainSignature({ ...layout, roadWidth: 4 }, grid, 8, 4),
    terrainSignature(layout, { spacing: 1 }, 8, 4),
    terrainSignature(layout, grid, 16, 4),
    terrainSignature(layout, grid, 8, 5),
  ]) assert.equal(await cache(sig).read(), null);
  const town = cache(signature('town'));
  assert.equal(await town.read(), null);
  assert.equal(await town.write(sample()), true);
  assert.equal(db.rows.size, 1);
  assert.equal(await cache().read(), null);
});

test('corrupt gzip, invalid length, missing layer or bad statistics never yield a partial map', async t => {
  const db = memoryDB(t), cold = cache();
  await cold.read(); await cold.write(sample());
  const [[key, row]] = db.rows;
  for (const broken of [{ splat: new Blob(['broken']) }, { height: row.H }, { ground: null }, { stats: {} }]) {
    db.rows.set(key, { ...row, ...broken });
    assert.equal(await cache().read(), null);
  }
});

test('denied or timed out storage falls back without writing, late opens close cleanly', async t => {
  const db = memoryDB(t);
  db.denied = true;
  const denied = cache();
  assert.equal(await denied.read(), null);
  assert.equal(await denied.write(sample()), false);
  db.denied = false; db.hang = true;
  const delayed = cache(signature(), { openMs: 5 });
  assert.equal(await delayed.read(), null);
  db.pending.onsuccess();
  assert.equal(db.closes, 1);
  assert.equal(await delayed.write(sample()), false);
});

test('slow decompression is cancelled and skips a redundant write', async t => {
  const db = memoryDB(t), cold = cache();
  await cold.read(); await cold.write(sample());
  const [row] = db.rows.values();
  row.H = new class extends Blob { stream() { return new ReadableStream(); } }();
  const delayed = cache(signature(), { decodeMs: 5 });
  assert.equal(await delayed.read(), null);
  assert.equal(await delayed.write(sample()), false);
  assert.equal(db.writes, 1);
});

test('storage pressure and failed writes leave the last valid map intact', async t => {
  const db = memoryDB(t), cold = cache();
  await cold.read(); await cold.write(sample());
  const town = cache(signature('town'));
  await town.read();
  db.full = true;
  assert.equal(await town.write(sample()), false);
  db.full = false;
  replace(t, 'navigator', { storage: { estimate: async () => ({ quota: 100, usage: 99 }) } });
  await town.read();
  assert.equal(await town.write(sample()), false);
  assert.deepEqual(await cache().read(), sample());
  assert.equal(db.writes, 1);
});
