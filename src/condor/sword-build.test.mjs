import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SwordBuild, SWORD_INSCRIPTIONS } from './sword-build.js';

test('a seeded offer has three distinct available inscriptions and stays fixed until chosen', () => {
  const a = new SwordBuild(42), b = new SwordBuild(42);
  const offer = a.offer('niujia:1');
  assert.equal(offer.length, 3);
  assert.equal(new Set(offer.map(card => card.id)).size, 3);
  assert.ok(offer.every(card => card.level === 1 && card.effects.length === 2));
  assert.deepEqual(offer, b.offer('niujia:1'));
  assert.deepEqual(a.offer('niujia:1'), offer);
  assert.deepEqual(a.offer('niujia:2'), offer, 'a second clear cannot replace an unresolved offer');
  const state = a.snapshot();
  assert.equal(a.choose('unknown'), false);
  assert.deepEqual(a.snapshot(), state);
});

test('one selection claims that wave once, including after a failed-wave retry', () => {
  const build = new SwordBuild(7), offer = build.offer('steppe:1'), chosen = offer[0].id;
  assert.equal(build.choose(chosen), true);
  assert.equal(build.level(chosen), 1);
  assert.equal(build.choose(chosen), false);
  assert.deepEqual(build.offer('steppe:1'), []);
  assert.equal(build.level(chosen), 1);
  assert.ok(build.offer('steppe:2').length > 0);
  assert.deepEqual(build.offer('steppe:1'), []);
  assert.equal(build.snapshot().pending.wave, 'steppe:2');
});

test('inscriptions cap at II and exhausted pools return no unusable cards', () => {
  const build = new SwordBuild(17);
  for (let wave = 1; wave <= 12; wave++) {
    const offer = build.offer(`town:${wave}`);
    assert.ok(offer.length > 0 && offer.length <= 3);
    assert.ok(offer.every(card => card.level <= 2));
    assert.equal(build.choose(offer[0].id), true);
  }
  assert.ok(SWORD_INSCRIPTIONS.every(card => build.level(card.id) === 2));
  assert.deepEqual(build.offer('town:13'), []);
  assert.equal(build.choose(SWORD_INSCRIPTIONS[0].id), false);
  assert.equal(build.snapshot().claimed.length, 13);
});

test('snapshots are detached and a reset clears the ledger and reproduces its seed', () => {
  const build = new SwordBuild(99), initial = build.offer('bamboo:1');
  const snapshot = build.snapshot();
  snapshot.pending.ids.length = 0; snapshot.levels.guard = 2; snapshot.claimed.push('bamboo:1');
  assert.deepEqual(build.offer('bamboo:1'), initial);
  assert.equal(build.level('guard'), 0);
  build.choose(initial[0].id);
  build.reset();
  assert.deepEqual(build.snapshot(), { levels: {}, claimed: [], pending: null });
  assert.deepEqual(build.offer('bamboo:1'), initial);
});
