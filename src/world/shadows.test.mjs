import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createShadows } from './shadows.js';
import { applyQuality } from '../core/quality.js';

test('shadow budgets follow the active game quality without a separate URL parameter', () => {
  for (const [name, far, near] of [['low', 2048, 1024], ['med', 2048, 1024], ['high', 4096, 2048]]) {
    const shadows = createShadows({ scene: new THREE.Scene(), renderer: {}, quality: { name } });
    assert.equal(shadows.sunFar.shadow.mapSize.x, far);
    assert.equal(shadows.sunNear.shadow.mapSize.x, near);
  }
});

test('changing quality resizes existing shadow targets and invalidates the static map once', () => {
  const shadows = createShadows({ scene: new THREE.Scene(), renderer: {}, quality: { name: 'high' } });
  for (const light of [shadows.sunFar, shadows.sunNear]) light.shadow.map = new THREE.WebGLRenderTarget(16, 16);
  shadows.stats.farDirty = false;
  const app = { shadows };
  applyQuality(app, 'low');
  assert.equal(shadows.sunFar.shadow.map.width, 2048);
  assert.equal(shadows.sunNear.shadow.map.width, 1024);
  assert.equal(shadows.stats.farDirty, true);
  shadows.stats.farDirty = false;
  applyQuality(app, 'med');
  assert.equal(shadows.stats.farDirty, false, 'equal shadow budgets must not redraw the static world');
  applyQuality(app, 'high');
  assert.equal(shadows.sunFar.shadow.map.width, 4096);
  assert.equal(shadows.sunNear.shadow.map.width, 2048);
  for (const light of [shadows.sunFar, shadows.sunNear]) light.shadow.map.dispose();
});
