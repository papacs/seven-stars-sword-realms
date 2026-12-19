import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { gzipSync } from 'node:zlib';

function withoutNativeGzip(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'DecompressionStream');
  Object.defineProperty(globalThis, 'DecompressionStream', { configurable: true, value: undefined });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'DecompressionStream', previous); else delete globalThis.DecompressionStream; });
}

const manifest = { textures: { weathered_planks: { diffuse: 'assets/planks.jpg' } }, models: { rock: { gltf: 'assets/rock.gltf' } } };
const response = () => ({ ok: true, json: async () => manifest });

test('concurrent asset users share one manifest request and its successful cache', async t => {
  let requests = 0;
  const finish = [];
  t.mock.method(globalThis, 'fetch', () => {
    requests++;
    return new Promise(resolve => { finish.push(() => resolve(response())); });
  });
  const { loadManifest } = await import('./assets.js?manifest-single-flight');
  const first = loadManifest(), second = loadManifest();
  finish.forEach(resolve => resolve());
  assert.deepEqual(await Promise.all([first, second]), [manifest, manifest]);
  assert.equal(requests, 1);
  assert.equal(await loadManifest(), manifest);
  assert.equal(requests, 1);
});

test('failed network and HTTP manifest requests can be retried without caching an error response', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    if (requests === 1) throw new Error('network interrupted');
    if (requests === 2) return { ok: false, status: 503, json: async () => ({ error: 'unavailable' }) };
    return response();
  });
  const { loadManifest } = await import('./assets.js?manifest-retry');
  await assert.rejects(loadManifest(), /network interrupted/);
  await assert.rejects(loadManifest(), /503/);
  assert.equal(await loadManifest(), manifest);
  assert.equal(await loadManifest(), manifest);
  assert.equal(requests, 3);
});

test('a failed shared PBR texture can recover for a later caller on the same page', async t => {
  t.mock.method(globalThis, 'fetch', async () => response());
  let requests = 0;
  const texture = new THREE.Texture();
  t.mock.method(THREE.TextureLoader.prototype, 'loadAsync', async () => {
    if (++requests === 1) throw new Error('texture interrupted');
    return texture;
  });
  const { loadPBR } = await import('./assets.js?texture-retry');
  const failed = await Promise.allSettled([loadPBR('weathered_planks'), loadPBR('weathered_planks')]);
  assert.ok(failed.every(result => result.status === 'rejected'));
  assert.equal(requests, 1, 'the initial callers must share their texture request');
  const recovered = await loadPBR('weathered_planks');
  assert.equal(recovered.map, texture);
  assert.equal(texture.colorSpace, THREE.SRGBColorSpace);
  assert.equal((await loadPBR('weathered_planks')).map, texture);
  assert.equal(requests, 2, 'successful retries remain cached');
});

test('failed model requests retry while successful users still receive separate clones', async t => {
  t.mock.method(globalThis, 'fetch', async () => response());
  let requests = 0;
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => {
    if (++requests === 1) throw new Error('model interrupted');
    return { scene };
  });
  const { loadModel } = await import('./assets.js?model-retry');
  const failed = await Promise.allSettled([loadModel('rock'), loadModel('rock')]);
  assert.ok(failed.every(result => result.status === 'rejected'));
  assert.equal(requests, 1);
  const [first, second] = await Promise.all([loadModel('rock'), loadModel('rock')]);
  assert.equal(requests, 2);
  assert.notEqual(first, scene); assert.notEqual(first, second);
  assert.equal(first.children[0].geometry, second.children[0].geometry);
});

test('character GLB warmup and consumers share a request, and failed warmup can retry', async t => {
  let requests = 0;
  const gltf = { scene: new THREE.Group(), animations: [] };
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => {
    if (++requests === 1) throw new Error('warmup interrupted');
    return gltf;
  });
  const { loadGLB } = await import('../character/modelSkin.js?warmup-retry');
  const failed = await Promise.allSettled([loadGLB('warmup.glb'), loadGLB('warmup.glb')]);
  assert.ok(failed.every(result => result.status === 'rejected'));
  assert.equal(requests, 1);
  assert.deepEqual(await Promise.all([loadGLB('warmup.glb'), loadGLB('warmup.glb')]), [gltf, gltf]);
  assert.equal(requests, 2);
});

test('character warmup loads only the requested cast and shares its parsed models and mocap', async t => {
  withoutNativeGzip(t);
  const urls = [];
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => {
    urls.push(url);
    return { scene: new THREE.Group(), animations: [] };
  });
  const { prefetchCharacterAssets } = await import('../character/character.js');
  const { loadGLB } = await import('../character/modelSkin.js');
  const results = await prefetchCharacterAssets(['hero', 'bandit', 'bandit', 'unknown']);
  assert.ok(results.every(result => result.status === 'fulfilled'));
  assert.deepEqual(urls.sort(), ['/assets/anims/mixamo.glb', '/assets/models/enemy-bandit-play.glb', '/assets/models/hero-tripo-play.glb']);
  await prefetchCharacterAssets(['hero', 'bandit']);
  await loadGLB('/assets/models/hero-tripo.glb');
  assert.equal(urls.length, 3, 'later actors must reuse the parsed warmup, with no duplicate requests');
});

test('high quality requests original scans and skins while low quality reuses delivery variants', async t => {
  withoutNativeGzip(t);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __app: { quality: { name: 'high' } } } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'window', previous); else delete globalThis.window; });
  const data = { textures: { ground: { diffuse: 'play.webp', packed: 'packed.webp', source: { diffuse: 'original.jpg', normal: 'normal.jpg', arm: 'arm.jpg', res: '2k' } } },
    models: { rock: { gltf: 'play.gltf', source: { gltf: 'original.gltf' } } } };
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => structuredClone(data) }));
  const high = await (await import('./assets.js?high-source-budget')).loadManifest();
  assert.equal(high.textures.ground.diffuse, 'original.jpg');
  assert.equal(high.textures.ground.packed, undefined);
  assert.equal(high.models.rock.gltf, 'original.gltf');
  const requests = [];
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => { requests.push(url); return { scene: new THREE.Group() }; });
  const { loadGLB } = await import('../character/modelSkin.js?quality-budget');
  await loadGLB('/assets/models/hero-tripo.glb');
  globalThis.window.__app.quality.name = 'low';
  const low = await (await import('./assets.js?low-delivery-budget')).loadManifest();
  assert.equal(low.textures.ground.diffuse, 'play.webp');
  assert.equal(low.textures.ground.packed, 'packed.webp');
  await loadGLB('/assets/models/hero-tripo.glb');
  await loadGLB('/assets/models/hero-tripo.glb');
  assert.deepEqual(requests, ['/assets/models/hero-tripo.glb', '/assets/models/hero-tripo-play.glb']);
});

test('native gzip model loading preserves exact bytes, resource base and already-decoded HTTP bodies', async t => {
  const original = Uint8Array.from({ length: 4096 }, (_, i) => i % 256);
  const parsed = [];
  t.mock.method(GLTFLoader.prototype, 'parseAsync', async (data, base) => {
    assert.deepEqual(new Uint8Array(data), original);
    parsed.push(base); return { scene: new THREE.Group() };
  });
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => ++requests === 1 ? new Response(gzipSync(original)) : new Response(original));
  const { loadGLTF } = await import('./assets.js');
  await loadGLTF('https://assets.test/models/hero-play.glb.gz');
  await loadGLTF('https://assets.test/models/hero-play.glb.gz');
  assert.deepEqual(parsed, ['https://assets.test/models/', 'https://assets.test/models/']);
  withoutNativeGzip(t);
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => { assert.equal(url, '/assets/anims/mixamo.glb'); return {}; });
  await loadGLTF('/assets/anims/mixamo.glb.gz');
  assert.equal(requests, 2, 'unsupported browsers use the uncompressed sidecar directly');
});

test('PBR arm:false skips only the unused ARM map while default callers retain all three maps', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ textures: { cloth: { diffuse: 'color.jpg', normal: 'normal.jpg', arm: 'arm.jpg' } } }) }));
  t.mock.method(THREE.TextureLoader.prototype, 'loadAsync', async url => { requests.push(url); return new THREE.Texture(); });
  const { loadPBR } = await import('./assets.js?optional-arm');
  const trimmed = await loadPBR('cloth', { arm: false });
  assert.deepEqual(requests.sort(), ['/color.jpg', '/normal.jpg']);
  assert.ok(trimmed.map && trimmed.normalMap); assert.equal(trimmed.armMap, null);
  const complete = await loadPBR('cloth');
  assert.deepEqual(requests.sort(), ['/arm.jpg', '/color.jpg', '/normal.jpg']);
  assert.equal(complete.map, trimmed.map); assert.equal(complete.normalMap, trimmed.normalMap); assert.ok(complete.armMap);
});
