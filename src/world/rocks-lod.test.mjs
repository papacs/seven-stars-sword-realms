import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { prepGeometry, simplify } from './rocks-lod.js';

// Captured from the original complete-clustering bisection, before the counting optimization.
const REFERENCE = {
  rock_09: { position: '4c3bf8d09a468ee46f75823b1422899fa87139071e7e20ccb6d2a82fb6dad8ea', normal: 'fefb9ada07577f8842d9ee3650a8bd7c50e7c8029a5b25b074ed89b179c10398', uv: 'cdce424d4a5456913485c78b30048b80a51b8fc56d6bcdbc3e5c49cb73955b1b', index: '6345f005d4c43523d42521ec125ef033fa2b87415f095e6546d1026f8e47bcf3' },
  boulder_01: { position: '49791873c9e4675ff36a7e7ae5e5342c718f345a20882169b310fb8e6db2f7c1', normal: '4759e3f1a9c6331518cb806ebb4d429aa2bc5337f14801d4898feb3a8c27a9f4', uv: '76afa2177f2489f5d18c970a6b3fdbe0fc1fc78267871a047ea199fc40082e31', index: '67bf591771762de818375010f97c95a2e1868b16f88f10a7a440b689da7c0fa6' },
};

// Real shipped scan inputs, prepared exactly like loadPrototype before clustering.
function scan(id) {
  const source = new URL(`../../public/assets/ph/models/${id}/${id}_1k.gltf`, import.meta.url);
  const document = JSON.parse(readFileSync(source));
  const primitive = document.meshes[0].primitives[0];
  const binary = readFileSync(new URL(document.buffers[0].uri, source));
  const attribute = (index, size) => {
    const accessor = document.accessors[index], view = document.bufferViews[accessor.bufferView];
    const Type = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[accessor.componentType];
    assert.equal(view.byteStride, undefined);
    return new THREE.BufferAttribute(new Type(binary.buffer, binary.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0), accessor.count * size), size);
  };
  const input = new THREE.BufferGeometry();
  for (const [name, semantic, size] of [['position', 'POSITION', 3], ['normal', 'NORMAL', 3], ['uv', 'TEXCOORD_0', 2]]) input.setAttribute(name, attribute(primitive.attributes[semantic], size));
  input.setIndex(attribute(primitive.indices, 1));
  const prepared = prepGeometry(input);
  prepared.applyMatrix4(new THREE.Matrix4());
  prepared.computeBoundingBox();
  const center = prepared.boundingBox.getCenter(new THREE.Vector3());
  prepared.translate(-center.x, -prepared.boundingBox.min.y, -center.z);
  prepared.computeBoundingBox();
  return prepared;
}

for (const [id, target] of [['rock_09', 420], ['boulder_01', 2400]]) {
  test(`${id} LOD ${target} preserves pre-optimization position, normal, UV and triangle bytes`, () => {
    const result = simplify(scan(id), target);
    const hashes = Object.fromEntries(['position', 'normal', 'uv', 'index'].map(name => {
      const array = (name === 'index' ? result.index : result.getAttribute(name)).array;
      return [name, createHash('sha256').update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)).digest('hex')];
    }));
    assert.deepEqual(hashes, REFERENCE[id]);
  });
}
