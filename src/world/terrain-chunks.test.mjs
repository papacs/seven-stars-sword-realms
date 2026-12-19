import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { chunkTerrain } from './terrain-chunks.js';

function terrain() {
  const xs = [-10, -3, 2, 9], positions = [], normals = [];
  for (let z = 0; z < 4; z++) for (let x = 0; x < 4; x++) {
    positions.push(xs[x], (x - z) * .3, xs[z]); normals.push(0, 1, 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(new THREE.Uint32BufferAttribute([
    0, 4, 5, 0, 5, 1, 1, 5, 2, 2, 5, 6, 2, 6, 7, 2, 7, 3,
    4, 8, 5, 5, 8, 9, 5, 9, 10, 5, 10, 6, 6, 10, 7, 7, 10, 11,
    8, 12, 13, 8, 13, 9, 9, 13, 10, 10, 13, 14, 10, 14, 15, 10, 15, 11,
  ], 1));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.name = 'terrain'; mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false; mesh.updateMatrix();
  return mesh;
}

test('chunks cover every original cell once, preserve checkerboard triangles and share GPU buffers', () => {
  const mesh = terrain(), geometry = mesh.geometry, original = geometry.index.array.slice();
  const chunks = chunkTerrain(mesh, 4, 2);
  assert.equal(mesh.geometry, geometry); assert.equal(mesh.name, 'terrain');
  assert.deepEqual(geometry.drawRange, { start: 0, count: 0 });
  assert.equal(mesh.castShadow, false, 'the empty parent must not be a shadow caster');
  assert.deepEqual(chunks.map(chunk => chunk.geometry.drawRange), [
    { start: 0, count: 24 }, { start: 24, count: 12 }, { start: 36, count: 12 }, { start: 48, count: 6 },
  ]);
  const expected = [
    [...original.slice(0, 12), ...original.slice(18, 30)],
    [...original.slice(12, 18), ...original.slice(30, 36)],
    [...original.slice(36, 48)], [...original.slice(48, 54)],
  ];
  chunks.forEach((chunk, i) => {
    const g = chunk.geometry, { start, count } = g.drawRange;
    assert.deepEqual([...g.index.array.slice(start, start + count)], expected[i]);
    assert.equal(g.getAttribute('position'), geometry.getAttribute('position'));
    assert.equal(g.getAttribute('normal'), geometry.getAttribute('normal'));
    assert.equal(g.index, geometry.index);
    assert.equal(chunk.material, mesh.material); assert.equal(chunk.parent, mesh);
    assert.equal(chunk.layers.mask, mesh.layers.mask);
    assert.equal(chunk.castShadow, true); assert.equal(chunk.receiveShadow, true);
    assert.equal(chunk.frustumCulled, true); assert.equal(chunk.matrixAutoUpdate, false);
  });
  assert.equal(chunks.reduce((sum, chunk) => sum + chunk.geometry.drawRange.count, 0), original.length);
});

test('explicit chunk bounds contain every referenced vertex and native frustum culling rejects the other quarters', () => {
  const mesh = terrain(), chunks = chunkTerrain(mesh, 4, 2), point = new THREE.Vector3();
  for (const chunk of chunks) {
    const g = chunk.geometry, { start, count } = g.drawRange;
    for (let i = start; i < start + count; i++) {
      point.fromBufferAttribute(g.getAttribute('position'), g.index.getX(i));
      assert.equal(g.boundingBox.containsPoint(point), true);
      assert.equal(g.boundingSphere.containsPoint(point), true);
    }
  }
  const camera = new THREE.OrthographicCamera(-.5, .5, .5, -.5, .1, 200);
  camera.up.set(0, 0, -1); camera.position.set(-9, 100, -9); camera.lookAt(-9, 0, -9);
  camera.updateMatrixWorld(); mesh.updateMatrixWorld(true);
  const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(matrix);
  assert.equal(chunks.filter(chunk => frustum.intersectsObject(chunk)).length, 1);
});
