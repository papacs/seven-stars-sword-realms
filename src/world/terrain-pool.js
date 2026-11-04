// Tiny Web Worker pool for the terrain build (grid rows + world bakes run in parallel bands). Owner: world (W).
//   const pool = createPool()        // null when workers are unavailable
//   await pool.run(msg, transfer?)   // resolves with the worker's reply data
//   pool.size / pool.close()
import { LAYOUT } from './layout.js';

export function createPool(max = 6) {
  if (typeof Worker === 'undefined') return null;
  const n = Math.max(1, Math.min(max, ((globalThis.navigator?.hardwareConcurrency) || 4) - 2));
  if (n <= 1) return null;
  const workers = [], idle = [], queue = [];
  let failure = null;
  function stop(error = new Error('worker pool closed')) {
    if (failure) return;
    failure = error;
    for (const job of queue.splice(0)) job.reject(error);
    for (const w of workers) {
      w._job?.reject(error); w._job = null;
      w.onmessage = w.onerror = w.onmessageerror = null;
      w.terminate();
    }
    idle.length = 0;
  }
  try {
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
      w._job = null;
      w.onmessage = (e) => {
        const j = w._job;
        if (!j || failure) return;
        w._job = null; idle.push(w);
        if (e.data?.error) j.reject(new Error(e.data.error)); else j.resolve(e.data);
        pump();
      };
      w.onerror = (e) => stop(e.error || new Error(e.message || 'worker error'));
      w.onmessageerror = () => stop(new Error('worker message could not be read'));
      workers.push(w); idle.push(w);
    }
  } catch (error) {
    stop(error);
    return null; // The existing terrain builder runs inline when workers cannot be created.
  }
  function pump() {
    while (!failure && idle.length && queue.length) {
      const w = idle.pop(), j = queue.shift(); w._job = j;
      try { w.postMessage(j.msg, j.transfer || []); } catch (error) { stop(error); }
    }
  }
  return {
    size: n,
    run(msg, transfer) {
      if (failure) return Promise.reject(failure);
      msg.level = LAYOUT.levelId;   // the worker's layout.js cannot see the page's ?level=
      return new Promise((resolve, reject) => { queue.push({ msg, transfer, resolve, reject }); pump(); });
    },
    close() { stop(); },
  };
}
