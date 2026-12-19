import * as THREE from 'three';

// Keep the existing grid triangles and shared vertex buffers; cull only independent index ranges.
export function chunkTerrain(mesh, n, cells = 64) {
  const source = mesh.geometry, indices = source.index.array, position = source.getAttribute('position');
  const ordered = new indices.constructor(indices.length), sharedIndex = new THREE.BufferAttribute(ordered, 1);
  const chunks = [], point = new THREE.Vector3();
  let offset = 0;
  for (let z = 0; z < n - 1; z += cells) for (let x = 0; x < n - 1; x += cells) {
    const x1 = Math.min(x + cells, n - 1), z1 = Math.min(z + cells, n - 1), start = offset;
    for (let row = z; row < z1; row++) {
      const from = (row * (n - 1) + x) * 6, count = (x1 - x) * 6;
      ordered.set(indices.subarray(from, from + count), offset); offset += count;
    }
    const geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
    geometry.setIndex(sharedIndex); geometry.setDrawRange(start, offset - start);
    const bounds = new THREE.Box3();
    for (let row = z; row <= z1; row++) for (let col = x; col <= x1; col++) {
      bounds.expandByPoint(point.fromBufferAttribute(position, row * n + col));
    }
    // Shared attributes span the whole world, so automatic geometry bounds would defeat chunk culling.
    geometry.boundingBox = bounds.expandByScalar(.01);
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    const chunk = new THREE.Mesh(geometry, mesh.material);
    chunk.name = `terrain-chunk-${x}-${z}`;
    chunk.layers.mask = mesh.layers.mask;
    chunk.castShadow = mesh.castShadow; chunk.receiveShadow = mesh.receiveShadow;
    chunk.renderOrder = mesh.renderOrder; chunk.frustumCulled = true;
    chunk.matrixAutoUpdate = false; chunk.updateMatrix();
    mesh.add(chunk); chunks.push(chunk);
  }
  // Retain the public parent mesh/geometry, without drawing or shadowing the terrain twice.
  source.setIndex(sharedIndex); source.setDrawRange(0, 0); mesh.castShadow = false;
  return chunks;
}
