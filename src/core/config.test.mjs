import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyQuality, getQuality, QUALITY } from './quality.js';
import { getLevel, levelIdFromEnv, LEVEL_ORDER } from '../levels/index.js';

test('URL and saved presets reject inherited object keys while retaining valid selections', () => {
  const location = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let saved = null;
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { search: '' } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => saved } });
  try {
    for (const id of ['constructor', '__proto__', 'toString', 'missing']) {
      globalThis.location.search = `?q=${id}&level=${id}`;
      saved = id;
      assert.equal(getQuality(), 'low');
      assert.equal(levelIdFromEnv(), LEVEL_ORDER[0]);
      assert.equal(getLevel(id).id, LEVEL_ORDER[0]);
      const app = { pipeline: { params: {}, setRenderScale(s) { this.scale = s; } } };
      applyQuality(app, id);
      assert.equal(app.quality.name, 'med');
      assert.equal(app.pipeline.scale, QUALITY.med.scale);
    }
    globalThis.location.search = '?q=high&level=bamboo';
    assert.equal(getQuality(), 'high');
    assert.equal(levelIdFromEnv(), 'bamboo');
    assert.equal(getLevel('bamboo').id, 'bamboo');
    globalThis.location.search = '?q=constructor'; saved = 'med';
    assert.equal(getQuality(), 'med');
  } finally {
    if (location) Object.defineProperty(globalThis, 'location', location); else delete globalThis.location;
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage); else delete globalThis.localStorage;
  }
});

test('switching quality keeps adaptive rendering within the new preset bounds', () => {
  const app = { perf: { scale: .72, acc: 1.5, n: 90 },
    pipeline: { params: {}, setRenderScale(s) { this.scale = s; } } };
  applyQuality(app, 'low');
  assert.equal(app.pipeline.scale, QUALITY.low.minScale);
  assert.equal(app.perf.acc, 0); assert.equal(app.perf.n, 0);
  applyQuality(app, 'med');
  assert.ok(app.pipeline.scale >= QUALITY.med.minScale && app.pipeline.scale <= QUALITY.med.scale);
  app.perf.scale = 2;
  applyQuality(app, 'high');
  assert.equal(app.pipeline.scale, QUALITY.high.scale);
});
