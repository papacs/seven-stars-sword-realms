// One replaceable snapshot for the most recently played map. Store compressed blobs
// separately so a read/write never needs a second contiguous 64 MiB bake buffer.
const STORE = 'snapshots', SLOT = 'last';
const MAX_BYTES = 40 * 1024 * 1024;
const STATS = ['green', 'dens', 'dry', 'rock', 'dirt'];

// Bump when terrain-field, noise, rock placement or bake algorithms/seeds change.
export function terrainSignature(layout, grid, size, half) {
  return JSON.stringify({ version: 1, layout, grid, size, half });
}

// A denied or blocked open, transaction abort or timeout is just a cache miss.
// Only a successful read (including an empty slot) authorizes an eventual write.
function access(record, timeout) {
  return new Promise(resolve => {
    let db, tx, done = false;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      db?.close();
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { tx?.abort(); } catch { /* transaction already complete */ }
      finish(null);
    }, timeout);
    try {
      const open = globalThis.indexedDB.open('seven-stars-terrain', 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = open.onblocked = () => finish(null);
      open.onsuccess = () => {
        db = open.result;
        if (done) { db.close(); return; }
        try {
          tx = db.transaction(STORE, record ? 'readwrite' : 'readonly');
          const store = tx.objectStore(STORE);
          const req = record ? store.put(record, SLOT) : store.get(SLOT);
          tx.onerror = tx.onabort = () => finish(null);
          tx.oncomplete = () => finish({ data: req.result });
        } catch { finish(null); }
      };
    } catch { finish(null); }
  });
}

// The gzip decoder checks the CRC. Cap output as it arrives, before accepting
// any layer, and stop decoding if the startup deadline expires.
async function unpack(blob, bytes, signal) {
  const output = new Uint8Array(bytes);
  const reader = blob.stream().pipeThrough(new DecompressionStream('gzip'), { signal }).getReader();
  let offset = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      output.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== bytes) throw new Error('Incomplete terrain layer');
    return output.buffer;
  } finally { reader.cancel().catch(() => {}); }
}

export function createTerrainCache(signature, axisLength, size, { openMs = 400, decodeMs = 2500 } = {}) {
  const layers = { H: axisLength ** 2 * 4, height: size ** 2 * 4, splat: size ** 2 * 4, ground: size ** 2 * 4, aux: size ** 2 * 4 };
  let writable = false;
  return {
    async read() {
      let timer;
      try {
        if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') return null;
        const result = await access(null, openMs);
        if (!result) return null;
        const row = result.data;
        writable = true;
        if (row?.signature !== signature || !STATS.every(k => Number.isFinite(row.stats?.[k]))) return null;
        let total = 0;
        for (const k in layers) {
          if (!(row[k] instanceof Blob) || (total += row[k].size) > MAX_BYTES) return null;
        }
        const controller = new AbortController();
        // If reading a valid snapshot takes too long, don't spend more time
        // compressing and writing the same data again on this visit.
        timer = setTimeout(() => { writable = false; controller.abort(); }, decodeMs);
        const out = { stats: row.stats };
        for (const k in layers) {
          const buffer = await unpack(row[k], layers[k], controller.signal);
          if (k === 'H' || k === 'height') {
            const values = new Float32Array(buffer);
            for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return null;
            out[k] = values;
          } else out[k] = new Uint8Array(buffer);
        }
        writable = false;
        return out;
      } catch { return null; }
      finally { clearTimeout(timer); }
    },

    async write(data) {
      if (!writable) return false;
      writable = false;
      try {
        const quota = await globalThis.navigator?.storage?.estimate?.();
        if (quota && quota.quota - quota.usage < MAX_BYTES * 2) return false;
        const row = { signature, stats: data.stats };
        let total = 0;
        for (const k in layers) {
          if (data[k]?.byteLength !== layers[k]) return false;
          const stream = new Blob([data[k]]).stream().pipeThrough(new CompressionStream('gzip'));
          row[k] = await new Response(stream).blob();
          if ((total += row[k].size) > MAX_BYTES) return false;
        }
        // One transaction preserves the previous snapshot if quota runs out.
        return !!await access(row, 5000);
      } catch { return false; }
    },
  };
}
