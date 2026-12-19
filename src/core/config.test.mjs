import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyQuality, getQuality, QUALITY } from './quality.js';
import { getLevel, levelIdFromEnv, LEVEL_ORDER } from '../levels/index.js';
import { Pipeline } from './pipeline.js';
import { G } from './globals.js';
import { fxUniforms } from '../fx/common.js';
import * as THREE from 'three';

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

test('VFX receive scene-buffer dimensions through quality, retina and adaptive resizing', () => {
  G.uCopyTexel ??= { value: G.uResolution.value.clone() };
  const sizes = {};
  const target = name => ({ setSize(...size) { sizes[name] = size; } });
  const pipeline = Object.assign(Object.create(Pipeline.prototype), {
    renderScale: QUALITY.low.scale, W: 1, H: 1, hw: 1, hh: 1, SW: 1, SH: 1, perf: {},
    ...Object.fromEntries(['rtScene', 'rtDepth', 'rtLDR', 'taa', 'rtCopy', 'vol', 'ao', 'bloomPass'].map(name => [name, target(name)])),
  });
  const uniforms = fxUniforms();
  for (const [ratio, scale, expected] of [[1, .62, [794, 446]], [1.25, .62, [992, 558]], [1.25, .5, [800, 450]], [1, 1, [1280, 720]]]) {
    pipeline.renderScale = scale;
    pipeline.setSize(1280, 720, ratio);
    assert.deepEqual(G.uResolution.value.toArray(), [Math.round(1280 * ratio), Math.round(720 * ratio)]);
    assert.deepEqual(G.uSceneResolution?.value.toArray(), expected, 'soft-depth UVs must follow the scene, not the upsampled output');
    assert.deepEqual(sizes.rtScene, expected);
    assert.deepEqual(sizes.rtDepth, expected);
    assert.deepEqual(uniforms.uSceneResolution.value.toArray(), expected, 'existing materials must observe adaptive resolution changes');
  }
});

test('precompilation skips permanently replaced bodies, keeps future LODs and restores materials', async () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const fallback = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  const futureLOD = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  const live = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  fallback.visible = futureLOD.visible = false; fallback.userData.skipPrecompile = true;
  scene.add(fallback, futureLOD, live);
  const material = fallback.material, hdr = {};
  let target = null, fail = false;
  const renderer = {
    getRenderTarget: () => target, setRenderTarget: value => { target = value; },
    compile(scene) {
      if (fail) throw new Error('compiler failure');
      const materials = new Set(); scene.traverse(o => { if (o.material) materials.add(o.material); });
      return materials;
    },
    compileAsync(scene, camera) { return Promise.resolve(this.compile(scene, camera)); },
  };
  Pipeline.prototype._wrapCompile.call({ renderer, rtScene: hdr });
  const mask = camera.layers.mask;
  assert.deepEqual(await renderer.compileAsync(scene, camera), new Set([futureLOD.material, live.material]));
  assert.equal(fallback.material, material); assert.equal(target, null); assert.equal(camera.layers.mask, mask);
  fail = true;
  assert.throws(() => renderer.compile(scene, camera), /compiler failure/);
  assert.equal(fallback.material, material); assert.equal(target, null); assert.equal(camera.layers.mask, mask);
});
