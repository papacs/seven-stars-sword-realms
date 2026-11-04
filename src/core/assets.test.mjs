import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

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
