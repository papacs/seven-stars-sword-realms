import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bakeGroundSets, GROUND_LAYERS } from './texbake.js';

test('ground baking uses separate opaque normal and ARM maps and ignores unsafe legacy alpha packing', async t => {
  const originalLayers = GROUND_LAYERS.splice(0, GROUND_LAYERS.length, { name: 'lush', id: 'ground', tile: 2.4, target: [.085, .08, .04] });
  t.after(() => { GROUND_LAYERS.splice(0, GROUND_LAYERS.length, ...originalLayers); });
  const manifest = { textures: { ground: { diffuse: 'color', normal: 'normal', arm: 'arm', packed: 'unsafe-packed' } } };
  const color = [64, 90, 100, 255, 180, 130, 20, 255, 30, 50, 60, 255, 220, 240, 80, 255];
  const normal = [45, 120, 240, 255, 180, 80, 230, 255, 100, 150, 245, 255, 210, 100, 215, 255];
  const arm = [120, 200, 12, 255, 250, 180, 23, 255, 170, 220, 34, 255, 80, 150, 45, 255];
  const pixels = { color, normal, arm };
  const requested = [], bitmapOptions = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requested.push(url);
    return { ok: true, json: async () => manifest, blob: async () => String(url).replace(/^\//, '') };
  });
  for (const [name, value] of Object.entries({
    createImageBitmap: async (source, options) => { bitmapOptions.push(options); return { source, close() {} }; },
    OffscreenCanvas: class {
      getContext() {
        let bitmap;
        return { drawImage(image) { bitmap = image; }, getImageData: () => ({ data: Uint8Array.from(pixels[bitmap.source]) }) };
      }
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else delete globalThis[name]; });
  }
  const baked = await bakeGroundSets({ size: 2 });
  assert.deepEqual(requested.sort(), ['/arm', '/assets/ph/manifest.json', '/color', '/normal']);
  assert.deepEqual([...baked.normal.image.data], [45,120,200,120, 180,80,180,250, 100,150,220,170, 210,100,150,80]);
  assert.deepEqual([...baked.albedo.image.data], [64,90,100,27, 180,130,20,255, 30,50,60,3, 220,240,80,243]);
  assert.equal(baked.albedo.colorSpace, 'srgb');
  assert.equal(baked.normal.anisotropy, 16);
  assert.ok(bitmapOptions.every(options => options.imageOrientation === 'flipY' && options.colorSpaceConversion === 'none'));
});
