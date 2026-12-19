import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storySlot, captureCheckpoint, validCheckpoint, rewardsAt } from './checkpoint.js';
import { CondorQuest } from './story.js';
import { Mystery } from './mystery.js';
import { SwordBuild } from './sword-build.js';
import { SwordIntent } from './sword-intent.js';

function run() {
  return {
    chapter: { quest: new CondorQuest(), mystery: new Mystery() },
    player: { hp: 120, focus: 40, pos: { x: 1, z: 4 }, yaw: 3.1 },
    swordBuild: new SwordBuild(42), swordArts: { intent: new SwordIntent() },
  };
}

test('both routes accept only earned rewards through the ending and free exploration', () => {
  for (const route of ['aid','pursue']) {
    const game = run(), { quest } = game.chapter;
    function check(earned) {
      const saved = captureCheckpoint(game);
      assert.equal(validCheckpoint(saved, 120), true, saved.stage);
      assert.equal(rewardsAt(saved.stage), earned);
    }
    check(0); quest.choose(route); check(0); quest.clear(1); check(1);
    quest.inspect(); check(1); quest.clear(2); check(2);
    quest.confront(); check(2); quest.clear(3); check(2); quest.finish(); check(2);
  }
});

test('replaying the seed and chosen cards reproduces a deferred draft and its claim ledger', () => {
  const game = run(), build = game.swordBuild, quest = game.chapter.quest;
  quest.choose('aid'); quest.clear(1);
  const offer = build.offer('niujia:1');
  const deferred = captureCheckpoint(game);
  build.choose(offer[1].id);
  assert.deepEqual(deferred.choices, []);
  quest.inspect(); quest.clear(2);
  const second = build.offer('niujia:2');
  const save = JSON.parse(JSON.stringify(captureCheckpoint(game)));
  assert.ok(validCheckpoint(save, 120));
  const copy = new SwordBuild();
  assert.ok(copy.replay('niujia', save.seed, save.choices));
  assert.deepEqual(copy.offer('niujia:1'), []);
  assert.deepEqual(copy.offer('niujia:2'), second);
  assert.deepEqual(copy.snapshot(), build.snapshot());
  copy.choose(second[0].id);
  assert.ok(validCheckpoint({ ...save, choices:copy.choices },120));
});

test('a mid-encounter pick and sword change keep the original resources and position', () => {
  const game = run(), { quest } = game.chapter, intent = game.swordArts.intent;
  quest.choose('pursue'); quest.clear(1); quest.inspect();
  const first = game.swordBuild.offer('niujia:1')[0];
  intent.seals.add('guard');
  const entry = captureCheckpoint(game);
  game.swordBuild.choose(first.id); intent.select('flow'); intent.gain(5); intent.seals.add('pierce');
  game.player.hp -= 50; game.player.focus += 30; game.player.pos.z += 5;
  const picked = captureCheckpoint(game, entry);
  assert.deepEqual(picked, { ...entry, path:'flow', choices:[first.id] });
  assert.deepEqual(picked.seals,['guard']);
  quest.clear(2);
  const after = captureCheckpoint(game, picked);
  assert.equal(after.hp,70); assert.equal(after.stars,5); assert.deepEqual(after.seals,['guard','pierce']);
});

test('broken, out-of-order or out-of-range checkpoints never become playable', () => {
  const game = run(), save = captureCheckpoint(game);
  const id = game.swordBuild.offer('niujia:1')[0].id;
  assert.ok(validCheckpoint(save, 120));
  for (const bad of [
    { stage:'constructor' }, { route:'aid' }, { stage:'ambush' }, { seed:-1 },
    { choices:[id] }, { stage:'evidence',route:'aid',choices:['fake'] },
    { stars:8 }, { stars:1.5 }, { seals:['guard','guard'] }, { seals:['flow','pierce','guard'] },
    { path:'unknown' }, { hp:0 }, { hp:121 }, { focus:null }, { x:75 }, { z:NaN }, { yaw:Infinity },
    { clues:['bell'] }, { clues:['stele','stele'] }, { clues:['unknown'] }, { clues:{} },
  ]) assert.equal(validCheckpoint({ ...save, ...bad }, 120), false, JSON.stringify(bad));
});

test('optional storage tolerates broken data and quota errors, and QA cannot replace normal progress', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const map = new Map();
  try {
    const storage = { getItem:k => map.get(k) ?? null, setItem:(k,v) => map.set(k,v) };
    Object.defineProperty(globalThis,'localStorage',{ configurable:true,value:storage });
    const slot = (query='') => storySlot(new URLSearchParams(query),120);
    const data = captureCheckpoint(run());
    assert.equal(slot().current,null);
    assert.ok(slot().save(data));
    assert.equal(slot('verify=1'),null); assert.equal(slot('demo'),null);
    assert.ok(slot('verify=1&checkpoint=1').save({ ...data,hp:80 }));
    assert.deepEqual(slot().current,data);
    storage.getItem = () => '{';
    assert.equal(slot().current,null);
    storage.setItem = storage.getItem = () => { throw Error('unavailable'); };
    const local = slot();
    assert.equal(local.current,null); assert.equal(local.save(data),false); assert.deepEqual(local.current,data);
  } finally {
    if (original) Object.defineProperty(globalThis,'localStorage',original);
    else delete globalThis.localStorage;
  }
});
