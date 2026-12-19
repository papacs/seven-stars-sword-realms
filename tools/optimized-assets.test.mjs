import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { FLOW_TEXTURES } from '../src/core/flow-textures.js';

const publicRoot = new URL('../public/', import.meta.url);
const read = path => readFileSync(new URL(path, publicRoot));
const hash = data => createHash('sha256').update(data).digest('hex');
const report = JSON.parse(readFileSync(new URL('./asset-optimization.json', import.meta.url)));
const manifest = JSON.parse(read('assets/ph/manifest.json'));
test('flow preset includes the complete 512px runtime set within a four MiB texture budget', () => {
  let total = 0;
  for (const [id, entry] of Object.entries(manifest.textures)) {
    for (const key of ['diffuse','normal','arm']) {
      if (!entry[key] || (key === 'arm' && ['brown_leather','rough_linen'].includes(id))) continue;
      const path = FLOW_TEXTURES[id][key], bytes = read(path);
      assert.equal(bytes.toString('ascii',8,12),'WEBP');
      assert.ok(path.includes(hash(bytes).slice(0,10)));
      const format = bytes.toString('ascii',12,16);
      assert.ok(format === 'VP8X' || format === 'VP8 ');
      const dimensions = format === 'VP8X'
        ? [1 + bytes.readUIntLE(24,3), 1 + bytes.readUIntLE(27,3)]
        : [bytes.readUInt16LE(26) & 16383, bytes.readUInt16LE(28) & 16383];
      assert.deepEqual(dimensions,[512,512]);
      total += bytes.length;
    }
  }
  assert.ok(total > 0 && total < 4 * 1024 * 1024);
});
function glb(data) {
  assert.equal(data.toString('ascii', 0, 4), 'glTF');
  assert.equal(data.readUInt32LE(4), 2);
  assert.equal(data.readUInt32LE(8), data.length);
  const size = data.readUInt32LE(12);
  assert.equal(data.toString('ascii', 16, 20), 'JSON');
  assert.equal(data.toString('ascii', 24 + size, 28 + size), 'BIN\0');
  return { json: JSON.parse(data.subarray(20, 20 + size)), binary: data.subarray(28 + size) };
}
function webpTexture(document, texture) {
  const index = texture.extensions?.EXT_texture_webp?.source;
  if (index === undefined) return;
  assert.ok(document.extensionsRequired.includes('EXT_texture_webp'));
  assert.equal(document.images[index].mimeType, 'image/webp');
}

test('delivery assets retain sources, declare WebP correctly and meet measured transfer and image budgets', () => {
  assert.ok(report.villageReferencedBytes.after < report.villageReferencedBytes.before * .75, 'village assets must save at least25% transfer while retaining opaque data maps');
  for (const entry of Object.values(manifest.textures)) assert.equal(entry.packed, undefined, 'AO must not be stored in the alpha of a Canvas2D-decoded data map');
  for (const id of ['grass_path_3', 'rocky_terrain_02', 'sparse_grass']) {
    assert.equal(manifest.textures[id].normal, manifest.textures[id].source.normal);
    assert.equal(manifest.textures[id].arm, manifest.textures[id].source.arm);
  }
  for (const record of report.records) {
    assert.equal(hash(read(record.output)), record.sha256);
    record.source.forEach((source, index) => assert.equal(hash(read(source)), record.sourceSha256[index], `source changed: ${source}`));
    assert.ok(record.bytes <= record.sourceBytes);
    if (record.output.endsWith('.webp')) {
      assert.equal(read(record.output).toString('ascii', 8, 12), 'WEBP');
      if (!record.color) assert.ok(record.quality.rmse <= 1, `linear data error: ${record.output}`);
      if (record.quality.normalDegrees) assert.ok(record.quality.normalDegrees.p95 < 2, `normal angular error: ${record.output}`);
    }
  }
  for (const entry of Object.values(manifest.models)) {
    const source = JSON.parse(read(entry.source.gltf)), optimized = JSON.parse(read(entry.gltf));
    for (const key of ['meshes', 'accessors', 'buffers', 'bufferViews', 'nodes', 'materials']) assert.deepEqual(optimized[key], source[key]);
    optimized.textures.forEach(texture => webpTexture(optimized, texture));
    const parent = new URL(entry.gltf, publicRoot);
    for (const image of optimized.images) assert.ok(readFileSync(new URL(image.uri, parent)).length > 0);
  }
});

test('character texture variants preserve all geometry, skins, animation tracks and non-image buffer bytes', () => {
  assert.equal(report.modelRecords.length, 7);
  for (const record of report.modelRecords) {
    const originalBytes = read(record.source), optimizedBytes = read(record.output);
    assert.equal(hash(originalBytes), record.sourceSha256);
    assert.equal(hash(optimizedBytes), record.sha256);
    assert.ok(optimizedBytes.length < originalBytes.length);
    const original = glb(originalBytes), optimized = glb(optimizedBytes);
    for (const key of ['meshes', 'accessors', 'skins', 'animations', 'nodes', 'scenes', 'scene', 'materials']) assert.deepEqual(optimized.json[key], original.json[key]);
    const imageViews = new Set(original.json.images.map(image => image.bufferView));
    assert.equal(optimized.json.bufferViews.length, original.json.bufferViews.length);
    original.json.bufferViews.forEach((view, index) => {
      if (imageViews.has(index)) return;
      const replacement = optimized.json.bufferViews[index];
      assert.equal(replacement.byteOffset % 4, 0);
      assert.deepEqual(optimized.binary.subarray(replacement.byteOffset, replacement.byteOffset + replacement.byteLength), original.binary.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength));
    });
    optimized.json.textures.forEach(texture => webpTexture(optimized.json, texture));
  }
});

test('gzip sidecars decode to exact model and mocap bytes with native-decoder fallback files present', () => {
  assert.equal(report.gzipRecords.length, 8);
  for (const record of report.gzipRecords) {
    const compressed = read(record.output), original = read(record.source);
    assert.equal(hash(compressed), record.sha256);
    assert.deepEqual(gunzipSync(compressed), original);
    assert.equal(compressed.length, record.bytes);
  }
});
