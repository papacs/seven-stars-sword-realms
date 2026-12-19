import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createVFX } from './vfx.js';
import { createSwordLight } from './sword-light.js';
import { lamps } from '../core/lamps.js';
import { G } from '../core/globals.js';

test('sword light is one bounded batch across all three paths and fades on simulation time', () => {
  const scene = new THREE.Scene(), light = createSwordLight(scene);
  const mesh = scene.getObjectByName('fx.swordLight'), geo = mesh.geometry;
  const pos = new THREE.Vector3(1, 0, 2), dir = new THREE.Vector3(.6, .8, 0);
  assert.equal(geo.instanceCount, 0);
  for (const path of ['guard','flow','pierce']) {
    for (const [empowered, union, count] of [[false,false,3],[true,false,5],[true,true,7]]) {
      light.cast({ path, empowered, union, radius:5, color:'#42bfff' }, pos, .72);
      assert.equal(geo.instanceCount, count);
      for (const attr of Object.values(geo.attributes)) assert.ok(attr.array.every(Number.isFinite));
      light.update(0); assert.equal(geo.instanceCount, count);
      for (let i=0; i<48; i++) light.update(1/60);
      assert.equal(geo.instanceCount, 0);
    }
  }
  for (let i=0; i<40; i++) light.impact({ pos, dir, heavy:true }, '#80ffcc');
  assert.equal(scene.children.length,2); assert.equal(geo.instanceCount,12);
  assert.equal(mesh.material.forceSinglePass,true);
  light.update(.35); assert.ok(geo.instanceCount > 0 && geo.instanceCount < 12);
  light.clear(); assert.equal(geo.instanceCount,0);
});

test('spirit swords form once, fly along the rendered paths and stop on interruption', () => {
  const scene = new THREE.Scene(), light = createSwordLight(scene);
  const blades = scene.getObjectByName('fx.swordArray');
  const ribbon = scene.getObjectByName('fx.swordLight').geometry;
  const m = new THREE.Matrix4(), base = new THREE.Vector3(3,2,-1);
  assert.ok(blades.isInstancedMesh && !blades.visible && blades.material.forceSinglePass);
  for (const path of ['guard','flow','pierce']) {
    const plan = { path, empowered:true, union:true, radius:6, color:'#8ccfff' };
    light.prepare(plan);
    light.gather(base,.8,1);
    assert.equal(blades.count,7);
    assert.equal(ribbon.instanceCount,0);
    light.cast(plan,base,.8);
    light.update(.001);
    blades.getMatrixAt(0,m);
    const sword = new THREE.Vector3().setFromMatrixPosition(m).applyMatrix4(blades.matrix);
    assert.ok(sword.distanceTo(new THREE.Vector3().fromBufferAttribute(ribbon.attributes.aStart,0)) < .0001);
    const before = blades.instanceMatrix.array.slice();
    light.update(0);
    assert.deepEqual(blades.instanceMatrix.array,before);
    light.update(.2);
    assert.notDeepEqual(blades.instanceMatrix.array,before);
    assert.ok(blades.instanceMatrix.array.every(Number.isFinite));
    light.update(.6);
    assert.equal(blades.visible,false);
    light.prepare(plan); light.cancel(); assert.equal(blades.visible,false);
  }
});

function fixture() {
  globalThis.window ??= {};
  const calls = { cut: 0, slash: 0, clippings: 0 };
  const app = { scene: new THREE.Scene(), world: { heightAt: () => 0 }, add() {} };
  const vfx = createVFX(app, { interaction: {
    cut() { calls.cut++; }, slash() { calls.slash++; },
  } });
  vfx.clippings = () => calls.clippings++;
  const wave = vfx.qiWave(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1));
  return { calls, vfx, wave };
}

test('paused sword waves neither move nor keep emitting grass and particles', () => {
  const { calls, vfx, wave } = fixture();
  try {
    for (let i = 0; i < 120; i++) vfx.update(0, 1);
    assert.deepEqual(calls, { cut: 0, slash: 0, clippings: 0 });
    assert.equal(wave.age, 0); assert.equal(wave.pos.z, 0);
  } finally { wave.dispose(); }
});

test('sword-wave emission has the same budget at 30, 60 and 144 fps', () => {
  for (const fps of [30, 60, 144]) {
    const { calls, wave } = fixture();
    try {
      for (let i = 0; i < fps / 2; i++) wave.update(1 / fps);
      assert.equal(calls.clippings, 15, `${fps} fps particle bursts`);
      assert.equal(calls.slash, 10, `${fps} fps interaction strokes`);
      assert.ok(Math.abs(wave.pos.z - 12) < 1e-9);
    } finally { wave.dispose(); }
  }
});

test('a recycled sword wave resets its tint and age and never draws the idle keeper', () => {
  const { vfx, wave } = fixture();
  const scene = wave.mesh.parent, mat = wave.mat;
  assert.equal(scene.getObjectByName('fx.qi.keep').visible, false);
  wave.update(.2);
  wave.dispose();
  const next = vfx.qiWave(new THREE.Vector3(), new THREE.Vector3(1, 0, 0));
  assert.equal(next.mat,mat);
  assert.equal(mat.uniforms.uAge.value,0);
  assert.equal(mat.uniforms.uTimeQ.value,0);
  assert.equal(mat.uniforms.uTintMix.value,0);
  assert.equal(mat.forceSinglePass,true);
  next.dispose();
});

test('expiring concurrent waves releases every visual and dynamic light', () => {
  const { vfx, wave } = fixture();
  const second = vfx.qiWave(new THREE.Vector3(), new THREE.Vector3(1, 0, 0));
  vfx.update(1, 1);
  assert.equal(wave.dead, true); assert.equal(second.dead, true);
  assert.equal(wave.mesh.parent, null); assert.equal(second.mesh.parent, null);
  lamps.update(0);
  assert.equal(G.uLampN.value, 0);
});
