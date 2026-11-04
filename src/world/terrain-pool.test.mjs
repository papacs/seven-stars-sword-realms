import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPool } from './terrain-pool.js';

function workersFor(t, { failAt = -1, sendError = false } = {}) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const workers = [];
  globalThis.Worker = class {
    constructor() {
      if (workers.length === failAt) throw new Error('worker creation blocked');
      this.terminated = 0; workers.push(this);
    }
    postMessage(msg) { if (sendError) throw new Error('worker send failed'); this.message = msg; }
    terminate() { this.terminated++; }
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { hardwareConcurrency: 4 } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original); else delete globalThis.Worker;
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator); else delete globalThis.navigator;
  });
  return workers;
}

test('blocked worker creation releases the partial pool and selects the inline terrain fallback', t => {
  const workers = workersFor(t, { failAt: 1 });
  let pool;
  assert.doesNotThrow(() => { pool = createPool(2); });
  assert.equal(pool, null);
  assert.equal(workers[0].terminated, 1);
});

test('a worker failure rejects every running and queued band and closes the pool', async t => {
  const workers = workersFor(t), pool = createPool(2);
  t.after(() => pool.close());
  const states = Array(5).fill('pending');
  const jobs = states.map((_, i) => pool.run({ type: 'grid' }).then(() => { states[i] = 'resolved'; }, () => { states[i] = 'rejected'; }));
  workers[0].onerror({ message: 'worker script failed to load' });
  await Promise.resolve();
  assert.deepEqual(states, Array(5).fill('rejected'));
  assert.ok(workers.every(w => w.terminated === 1));
  await Promise.all(jobs);
  await assert.rejects(pool.run({ type: 'grid' }), /worker script failed to load/);
  pool.close();
  assert.ok(workers.every(w => w.terminated === 1), 'closing twice must be harmless');
});

test('normal replies keep queued bands flowing and closing settles unfinished work', async t => {
  const workers = workersFor(t), pool = createPool(2);
  const a = pool.run({ type: 'grid', j0: 0 });
  const b = pool.run({ type: 'grid', j0: 1 });
  const c = pool.run({ type: 'grid', j0: 2 });
  const active = workers.find(w => w.message.j0 === 0);
  active.onmessage({ data: { rows: [10] } });
  assert.deepEqual(await a, { rows: [10] });
  assert.equal(active.message.j0, 2);
  const results = [b, c].map(job => job.then(() => 'resolved', () => 'rejected'));
  pool.close();
  let states = [];
  results.forEach(job => job.then(state => states.push(state)));
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(states, ['rejected', 'rejected']);
  await assert.rejects(pool.run({ type: 'grid' }), /closed/);
});

test('a synchronous worker transport error releases every worker for inline fallback', async t => {
  const workers = workersFor(t, { sendError: true }), pool = createPool(2);
  await assert.rejects(pool.run({ type: 'grid' }), /worker send failed/);
  assert.ok(workers.every(w => w.terminated === 1));
  await assert.rejects(pool.run({ type: 'grid' }), /worker send failed/);
});
