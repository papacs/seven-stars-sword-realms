import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import '../core/matrixFix.js';
import { createSkeleton } from './skeleton.js';
import { MIXAMO_MAP, posedWorldQuaternion, sampleSpineSegment, refreshRetargetSource, applyModelSkin } from './modelSkin.js';
import { characterData, createCharacter } from './character.js';
import { packedTransferables } from './humanoidAssembly.js';
import { Actor } from '../game/actor.js';
import { FakeAnimator } from '../game/test/fakes.mjs';

test('authored fighters only build their equipment, including all bow and shield attachments', async () => {
  for (const kind of ['hero', 'bandit', 'bandit_heavy', 'archer', 'spearman', 'shieldman', 'assassin', 'swordmaster']) {
    const data = await characterData(kind, 1, 1);
    assert.ok(data.packed.steel && !data.packed.skin, kind);
    assert.deepEqual(data.rig.chains.map(c => c.name), data.weapon.tassel ? ['tassel'] : []);
    const offhand = data.rig.extras.findIndex(e => e.name === 'offhand');
    if (kind === 'archer' || kind === 'shieldman') {
      assert.ok(offhand >= 0);
      assert.ok(Object.values(data.packed).some(g => g.skinIndex.includes(data.rig.nRig + offhand)), kind);
    }
    for (const g of Object.values(data.packed)) {
      assert.ok(g.skinIndex.every(i => i < data.rig.nRig + data.rig.extras.length), kind);
    }
  }
});

test('failed GLB restores the full body, then retry matches its visible meshes, blade and moving tassel', async t => {
  const ctx = { createImageData: (w, h) => ({ data: new Uint8ClampedArray(4 * w * h) }), putImageData() {} };
  const loc = { search: '?q=high&baked=0' };
  for (const [key, value] of Object.entries({ location: loc, document: { createElement: () => ({ getContext: () => ctx }) } })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
  }
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ textures: { rough_linen: {}, brown_leather: {} } }) }));
  const scene = new THREE.Group(), hips = new THREE.Bone();
  hips.name = 'Hips'; hips.position.y = .98; scene.add(hips);
  let loads = 0;
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => {
    if (++loads === 1) throw new Error('model unavailable');
    return { scene, animations: [] };
  });
  const options = { kind: 'hero', seed: 1, backingLod: 1 };
  const warn = t.mock.method(console, 'warn', () => {});
  const fallback = await createCharacter(options);
  warn.mock.restore();
  assert.match(warn.mock.calls[0].arguments[0], /model skin failed/);
  assert.ok(!fallback.skin && fallback.meshes.some(m => m.visible && m.name === 'char:skin'));
  loc.search = '?skin=0';
  const full = await characterData('hero', 1, 1);
  assert.ok(full.packed.skin);
  loc.search = '?q=high&baked=0';
  const light = await characterData('hero', 1, 1);
  const hero = await createCharacter(options);
  assert.ok(hero.skin && !hero.materials.skin);
  assert.equal(loads, 2);
  const bytes = d => packedTransferables(d.packed).reduce((sum, a) => sum + a.byteLength, 0);
  t.diagnostic(JSON.stringify({ fullBytes: bytes(full), equipmentBytes: bytes(light), fullParticles: fallback.cloth.n, equipmentParticles: hero.cloth.n }));
  assert.ok(bytes(light) < bytes(full) / 2 && hero.cloth.n > 0 && hero.cloth.n < fallback.cloth.n / 4);
  // Dress the fallback via the existing triangle filter, independently of the new build path.
  await applyModelSkin(fallback, '/assets/models/hero-tripo.glb');
  const visible = fallback.meshes.filter(m => m.visible);
  assert.deepEqual(hero.meshes.map(m => m.name), visible.map(m => m.name));
  hero.meshes.forEach(({ geometry }, i) => {
    const old = visible[i].geometry;
    assert.deepEqual(geometry.index.array, old.index.array);
    for (const [key, attr] of Object.entries(geometry.attributes)) {
      assert.deepEqual(attr.array, old.attributes[key].array.subarray(0, attr.array.length));
    }
  });
  for (let frame = 0; frame < 20; frame++) {
    for (const c of [hero, fallback]) {
      c.group.position.x = frame * .08;
      c.rig.bones['hand.R'].rotation.y = Math.sin(frame * .2);
      c.sword.setDrawn(frame < 8 || frame >= 13);
      c.update(1 / 60, frame / 60);
    }
    assert.deepEqual(hero.sword.tip.matrixWorld.elements, fallback.sword.tip.matrixWorld.elements);
    assert.deepEqual(hero.cloth.x, fallback.cloth.x.subarray(0, hero.cloth.x.length));
  }
  hero.dispose(); fallback.dispose();
});

function refreshWholeCharacter(ch, inverse) {
  ch.group.getWorldQuaternion(inverse).invert();
  ch.group.updateMatrixWorld(true);
}

function fixture() {
  const world = new THREE.Group(), group = new THREE.Group(); world.add(group);
  world.rotation.set(.2, -.3, .1); world.scale.set(1.2, .8, 1.6);
  group.position.set(2, -.5, 3); group.rotation.set(-.1, .4, .15);
  const live = createSkeleton(), model = createSkeleton(1.1);
  group.add(live.root, model.root); model.root.scale.set(.9, 1.2, 1.05);
  // Mixamo deliberately has an unmapped Spine1 between the mapped spine and chest.
  const bridge = new THREE.Bone(); bridge.name = 'Spine1'; bridge.position.set(.01, .07, -.02);
  model.bones.spine.add(bridge); bridge.add(model.bones.chest);
  const pairs = Object.keys(MIXAMO_MAP).map((name, i) => ({ name, live: live.bones[name], bone: model.bones[name],
    off: new THREE.Quaternion().setFromEuler(new THREE.Euler(.003 * i, -.004 * i, .002 * i)) }));
  const depth = bone => { let n = 0; for (; bone; bone = bone.parent) n++; return n; };
  pairs.sort((a, b) => depth(a.bone) - depth(b.bone));
  const rest = [];
  model.root.traverse(bone => rest.push({ bone, q: bone.quaternion.clone(), pos: bone.position.clone() }));
  return { world, group, live, model, bridge, pairs, rest };
}

function retarget(readQuaternion, refresh = refreshWholeCharacter) {
  const f = fixture(), q = new THREE.Quaternion(), parent = new THREE.Quaternion(), inverse = new THREE.Quaternion();
  const point = new THREE.Vector3(), allPoses = [];
  const original = THREE.Object3D.prototype.updateWorldMatrix;
  let updates = 0, sourceUpdates = 0;
  THREE.Object3D.prototype.updateWorldMatrix = function (...args) { updates++; return original.apply(this, args); };
  try {
    for (let frame = 0; frame < 8; frame++) {
      f.live.list.forEach((bone, i) => bone.rotation.set(.15 * Math.sin(frame + i), .1 * Math.cos(frame * .3 + i), -.05 * i));
      f.live.bones.hips.position.y = .98 + .08 * Math.sin(frame);
      f.group.rotation.y += .07;
      f.world.rotation.y += .04;  // refresh ancestors before the source subtree, as skin.update does
      refresh({ group: f.group, rig: { root: f.live.root } }, inverse);
      // Like baked layering, rest locals change after the initial world refresh.
      for (const { bone, q, pos } of f.rest) { bone.quaternion.copy(q); bone.position.copy(pos); }
      f.bridge.rotation.z = .08 * frame;
      for (const pair of f.pairs) {
        const before = updates;
        readQuaternion(pair.live, q).premultiply(inverse).multiply(pair.off);
        sourceUpdates += updates - before;
        pair.bone.parent.getWorldQuaternion(parent).premultiply(inverse);
        pair.bone.quaternion.copy(parent.invert().multiply(q));
        if (pair.name === 'hips') {
          pair.live.getWorldPosition(point); pair.bone.parent.worldToLocal(point); pair.bone.position.copy(point);
        }
        pair.bone.updateWorldMatrix(false, false);
      }
      f.model.root.updateMatrixWorld(true);
      allPoses.push(f.pairs.map(pair => Array.from(pair.bone.matrixWorld.elements)));
    }
  } finally { THREE.Object3D.prototype.updateWorldMatrix = original; }
  return { allPoses, sourceUpdates };
}

test('cached source reads preserve retargeted poses with nonuniform scale and unmapped rest changes', () => {
  const original = retarget((bone, out) => bone.getWorldQuaternion(out)), cached = retarget(posedWorldQuaternion);
  original.allPoses.forEach((pose, frame) => pose.forEach((matrix, bone) => matrix.forEach((value, i) => {
    assert.ok(Math.abs(value - cached.allPoses[frame][bone][i]) < 1e-10, `frame ${frame}, bone ${bone}, element ${i}`);
  })));
});

test('posed source reads do not recompose their ancestors for every mapped bone', t => {
  const original = retarget((bone, out) => bone.getWorldQuaternion(out)), cached = retarget(posedWorldQuaternion);
  t.diagnostic(JSON.stringify({ originalSourceAncestorUpdates: original.sourceUpdates, cachedSourceAncestorUpdates: cached.sourceUpdates }));
  assert.ok(original.sourceUpdates > 1000);
  assert.equal(cached.sourceUpdates, 0);
});

test('refreshing only the source preserves retargeted matrices across changing ancestors and rest poses', () => {
  const whole = retarget(posedWorldQuaternion, refreshWholeCharacter), source = retarget(posedWorldQuaternion, refreshRetargetSource);
  whole.allPoses.forEach((pose, frame) => pose.forEach((matrix, bone) => matrix.forEach((value, i) => {
    assert.ok(Math.abs(value - source.allPoses[frame][bone][i]) < 1e-10, `frame ${frame}, bone ${bone}, element ${i}`);
  })));
});

test('preparing the retarget source does not traverse the model that will be posed afterwards', t => {
  const { world, group, live, model } = fixture(), sources = new Set(), targets = new Set();
  live.root.traverse(object => sources.add(object)); model.root.traverse(object => targets.add(object));
  world.rotation.z += .2; live.bones.chest.rotation.x = -.3;
  const original = THREE.Object3D.prototype.updateMatrixWorld;
  let sourceUpdates = 0, modelUpdates = 0;
  THREE.Object3D.prototype.updateMatrixWorld = function (...args) {
    if (sources.has(this)) sourceUpdates++;
    if (targets.has(this)) modelUpdates++;
    return original.apply(this, args);
  };
  try { refreshRetargetSource({ group, rig: { root: live.root } }, new THREE.Quaternion()); }
  finally { THREE.Object3D.prototype.updateMatrixWorld = original; }
  t.diagnostic(JSON.stringify({ sourceUpdates, sourceNodes: sources.size, redundantModelUpdates: modelUpdates }));
  assert.equal(sourceUpdates, sources.size, 'every animated source node must still be refreshed');
  assert.equal(modelUpdates, 0, 'the model is refreshed by its retarget/final pass, not before its old pose is reset');
});

function posedActor(skinned, frozen) {
  const { world, group, live } = fixture(), base = new THREE.Object3D(), tip = new THREE.Object3D();
  base.position.z = .1; tip.position.z = 1;
  live.bones['weapon.R'].add(base, tip);
  class PoseAnimator extends FakeAnimator {
    constructor(rig) { super(); this.rig = rig; this.clock = 0; this.steps = 0; }
    update(dt) {
      this.steps++; this.clock += dt;
      this.rig.bones.chest.rotation.set(Math.sin(this.clock) * .2, -.1, .05);
      this.rig.bones['hand.R'].rotation.y = Math.cos(this.clock) * .15;
      return super.update();
    }
  }
  let secondaryUpdates = 0;
  const ch = { group, rig: { root: live.root, bones: live.bones }, sword: { base, tip },
    update() {
      if (skinned) refreshRetargetSource(ch, new THREE.Quaternion());
      group.updateMatrixWorld(true); secondaryUpdates++;
    } };
  if (skinned) ch.skin = {};
  const actor = new Actor({ heightAt: () => 0, AnimatorClass: PoseAnimator }, ch, { id: 'fixture', kind: 'hero', team: 0 });
  const original = group.updateMatrixWorld;
  let traversals = 0;
  group.updateMatrixWorld = function (...args) { traversals++; return original.apply(this, args); };
  const poses = [];
  for (let frame = 0; frame < 8; frame++) {
    world.rotation.y += .04; world.updateMatrixWorld(true); traversals--;
    actor.pos.set(frame * .1, 0, -.1 * frame); actor.yaw = frame * .03;
    actor.frozenPose = frozen && frame >= 3;
    actor.pose(1 / 60, frame / 60);
    poses.push([...live.bones['hand.R'].matrixWorld.elements, ...actor.base1.toArray(), ...actor.tip1.toArray()]);
  }
  return { poses, traversals, secondaryUpdates, animatorUpdates: actor.anim.steps };
}

test('skinned Actor.pose avoids its redundant whole-group refresh without changing blades, cloth ticks or frozen poses', t => {
  for (const frozen of [false, true]) {
    const legacy = posedActor(false, frozen), skinned = posedActor(true, frozen);
    legacy.poses.forEach((pose, frame) => pose.forEach((value, i) => {
      assert.ok(Math.abs(value - skinned.poses[frame][i]) < 1e-10, `frozen=${frozen}, frame=${frame}, element=${i}`);
    }));
    assert.equal(skinned.secondaryUpdates, legacy.secondaryUpdates);
    assert.equal(skinned.animatorUpdates, legacy.animatorUpdates);
    t.diagnostic(JSON.stringify({ frozen, legacyWholeGroupRefreshes: legacy.traversals, skinnedWholeGroupRefreshes: skinned.traversals }));
    assert.equal(legacy.traversals, 24, 'procedural/custom characters retain their existing refresh contract');
    assert.equal(skinned.traversals, 16, 'the skinned producer refreshes its own source before retargeting');
  }
});

test('one spine snapshot preserves all arm-search collision penalties while eliminating repeated ancestor updates', t => {
  const { world, live } = fixture(), origin = new THREE.Vector3(), axis = new THREE.Vector3(), delta = new THREE.Vector3();
  live.bones.hips.rotation.set(.3, -.2, .1); live.bones.chest.rotation.set(.25, .2, -.15); world.updateMatrixWorld(true);
  const penalty = elbow => {
    delta.subVectors(elbow, origin).addScaledVector(axis, -delta.dot(axis));
    return 4e4 * Math.max(0, .17 - delta.length()) ** 2;
  };
  const centre = live.bones.hips.getWorldPosition(new THREE.Vector3()).lerp(live.bones.neck.getWorldPosition(new THREE.Vector3()), .6);
  const candidates = Array.from({ length: 52 }, (_, i) => centre.clone().add(new THREE.Vector3(i * .012, Math.sin(i) * .03, 0)));
  const original = THREE.Object3D.prototype.updateWorldMatrix;
  let updates = 0, oldCount, cachedCount;
  THREE.Object3D.prototype.updateWorldMatrix = function (...args) { updates++; return original.apply(this, args); };
  try {
    const expected = candidates.map(elbow => { sampleSpineSegment(live.bones.hips, live.bones.neck, origin, axis); return penalty(elbow); });
    assert.ok(expected.some(value => value > 0) && expected.some(value => value === 0), 'exercise candidates inside and outside the torso');
    oldCount = updates; updates = 0;
    sampleSpineSegment(live.bones.hips, live.bones.neck, origin, axis);
    const actual = candidates.map(penalty); cachedCount = updates;
    assert.deepEqual(actual, expected);
  } finally { THREE.Object3D.prototype.updateWorldMatrix = original; }
  t.diagnostic(JSON.stringify({ repeatedSpineAncestorUpdates: oldCount, cachedSpineAncestorUpdates: cachedCount }));
  assert.ok(cachedCount * 20 < oldCount);
});
