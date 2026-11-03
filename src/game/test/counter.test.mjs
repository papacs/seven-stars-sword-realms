import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Player, PLAYER } from '../player.js';
import { Enemy } from '../enemy.js';
import { Combat, FEEL } from '../combat.js';
import { Coordinator } from '../ai.js';
import { makeRng } from '../util.js';
import { bus } from '../../core/bus.js';
import { FakeAnimator, fakeCharacter, fakeApp } from './fakes.mjs';
import { SwordBuild } from '../../condor/sword-build.js';
import { gameMeta } from '../moves.js';

const V = (x = 0, y = 1.2, z = 1.4) => new THREE.Vector3(x, y, z);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
function fight(kind = 'bandit_heavy') {
  const { app } = fakeApp();
  const game = {
    app, AnimatorClass: FakeAnimator, enemies: [], time: 0, heightAt: () => 0,
    normalAt: (x, z, out = V()) => out.set(0, 1, 0), rng: makeRng(3),
    camera: { heading: 0, shake() {}, microZoom() {}, kickFov() {}, punchFov() {}, setMode() {} },
    coordinator: new Coordinator({ maxAttackers: 2 }),
    director: { isLastKill: () => false, onKill() {} }, log() {},
  };
  game.player = new Player(game, fakeCharacter());
  game.player.place(0, 0, 0);
  game.player.clock = 10;
  game.combat = new Combat(game);
  const enemy = new Enemy(game, fakeCharacter({ kind }), kind, 1);
  enemy.spawn(0, 1.4, Math.PI); game.enemies.push(enemy);
  return { game, P: game.player, e: enemy, C: game.combat };
}
function hit(C, P, e, strike = P.strike) { C.playerHits(P, e, V(), 'torso', strike); }

test('perfect parry and each precise dodge open one timed counter opportunity', () => {
  const { P, e, C } = fight();
  C.perfectParry(P, e, V(), V(0, 0, 1));
  close(P.counterRemaining, PLAYER.counterWindow);
  assert.equal(P.riposteTarget, e);
  assert.equal(P.counterSource, 'parry');
  const first = P.counterWindow;
  P.startDodge(); P.clipT = .1; P.iframes = true;
  C.awardEvade(P, e.id);
  assert.equal(P.counterSource, 'evade');
  assert.equal(P.counterWindow, first + 1);
  C.awardEvade(P, e.id);
  assert.equal(P.counterWindow, first + 1, 'a single dodge cannot re-open the same opportunity');
});

test('a confirmed counter enhances only one contact and grants twelve extra focus', () => {
  const { game, P, e, C } = fight();
  const events = [], off = bus.on('player:counter', p => events.push(p));
  try {
    P.openCounter('evade', e); P.startAttack('attack1');
    const strike = P.strike, hp = e.hp, posture = e.posture;
    hit(C, P, e);
    close(hp - e.hp, strike.damage * 1.35);
    close(e.posture - posture, strike.posture * 1.6);
    close(P.focus, 12 + FEEL.focus.light);
    assert.equal(P.counterRemaining, 0);
    const second = new Enemy(game, fakeCharacter(), 'bandit_heavy', 2);
    second.spawn(.2, 1.4, Math.PI); game.enemies.push(second);
    const secondHp = second.hp;
    hit(C, P, second, strike);
    close(secondHp - second.hp, strike.damage);
    assert.equal(events.length, 1);
    assert.equal(events[0].source, 'evade');
    assert.equal(events[0].execute, false);
  } finally { off(); }
});

test('missed swings and guarded hits preserve the counter; sword arts do not consume it', () => {
  const { P, e, C } = fight();
  P.openCounter('parry', e); P.startAttack('attack1');
  assert.ok(P.counterRemaining > 0, 'starting a missed swing must not spend the counter');
  e.startBlock(1);
  hit(C, P, e);
  assert.ok(P.counterRemaining > 0, 'a blocked strike is not a confirmed counter');
  e.state = 'approach';
  P.startSpecial();
  assert.equal(P.strike.riposte, false);
  hit(C, P, e);
  assert.ok(P.counterRemaining > 0);
});

test('counter timing is checked at impact and old strikes cannot use a new window', () => {
  const { P, e, C } = fight();
  P.openCounter('parry', e); P.startAttack('attack1');
  const strike = P.strike;
  P.clock += PLAYER.counterWindow;
  const hp = e.hp;
  hit(C, P, e, strike);
  close(hp - e.hp, strike.damage);
  P.openCounter('evade', e);
  const nextHp = e.hp;
  hit(C, P, e, strike);
  close(nextHp - e.hp, strike.damage);
  assert.ok(P.counterRemaining > 0, 'a stale strike cannot spend the new opportunity');
});

test('damage, guard break, being parried, death and revive clear counter opportunities', () => {
  const { P, e } = fight();
  for (const interrupt of [
    () => P.onHurt({ damage: 1, dirX: 0, dirZ: 1, heavy: false }),
    () => P.onGuardBreak(0, 1), () => P.onParried(), () => P.die(), () => P.revive(),
  ]) {
    P.alive = true; P.state = 'loco'; P.openCounter('parry', e);
    interrupt();
    assert.equal(P.counterRemaining, 0);
    assert.equal(P.riposteTarget, null);
  }
});

test('arrow parries and precise arrow dodges share the same counter rules', () => {
  const { P, e, C } = fight('archer');
  P.state = 'block'; P.blocking = true; P.blockPressT = P.clock;
  const arrow = { pos: V(0, 1, 0), vel: V(0, 0, -10), owner: e };
  C._arrowHits(arrow, P);
  assert.equal(P.counterSource, 'parry');
  assert.equal(P.riposteTarget, e);
  P.startDodge(); P.clipT = .1; P.iframes = true;
  C._arrowHits(arrow, P);
  assert.equal(P.counterSource, 'evade');
  assert.equal(P.riposteTarget, e);
});

test('counter targeting favors the attacker while respecting an explicit lock', () => {
  const { game, P, e } = fight();
  e.pos.set(0, 0, -2);
  P.openCounter('evade', e);
  assert.equal(P.pickTarget(), e, 'a dodge past the attacker still permits a return strike');
  const locked = new Enemy(game, fakeCharacter(), 'bandit', 2);
  locked.spawn(0, 2, Math.PI); game.enemies.push(locked); P.lockOn(locked);
  assert.equal(P.pickTarget(), locked);
  P.lockOn(null); e.hidden = true;
  assert.equal(P.pickTarget(), locked, 'hidden attackers cannot attract the return strike');
});

test('a counter execution confirms once at the stab and enhances boss damage', () => {
  const { P, e, C } = fight('swordmaster');
  const events = [], off = bus.on('player:counter', p => events.push(p));
  try {
    P.openCounter('parry', e); e.state = 'stagger'; P.startExecute(e);
    const hp = e.hp;
    C.executeStab(P, e);
    close(hp - e.hp, e.maxHp * .33 * 1.35);
    close(P.focus, 32);
    assert.equal(P.counterRemaining, 0);
    assert.equal(events.length, 1);
    assert.equal(events[0].execute, true);
  } finally { off(); }
});

test('an execution whose target died before the stab grants no second kill or focus', () => {
  const { game, P, e, C } = fight();
  let kills = 0, hits = 0, executions = 0;
  game.director.onKill = () => { kills++; };
  const offHit = bus.on('enemy:hit', () => { hits++; });
  const offExecute = bus.on('player:execute', () => { executions++; });
  try {
    P.openCounter('parry', e); P.startExecute(e);
    e.die(); // A travelling sword wave can finish the pinned target before the stab event.
    const remaining = P.counterRemaining;
    C.executeStab(P, e);
    assert.equal(P.focus, 0);
    assert.equal(P.counterRemaining, remaining);
    assert.equal(kills, 0);
    assert.equal(hits, 0);
    assert.equal(executions, 0);
    assert.equal(e.state, 'dead');
  } finally { offHit(); offExecute(); }
});

test('连山 enhances all later light cuts at contact without changing the opening cuts', () => {
  for (const clip of ['attack1', 'attack2', 'attack3', 'attack4', 'airFlurry', 'flipCleave']) {
    const { game, P, e, C } = fight();
    game.swordBuild = new SwordBuild(1); game.swordBuild.levels.set('chain', 2);
    const later = ['attack3', 'attack4', 'airFlurry', 'flipCleave'].includes(clip);
    P.startAttack(clip); const hp = e.hp;
    hit(C, P, e);
    close(hp - e.hp, gameMeta(clip).damage * (later ? 1.4 : 1));
  }
});

test('破军 enhances charged heavy posture against guards and leaves light posture unchanged', () => {
  const { game, P, e, C } = fight();
  game.swordBuild = new SwordBuild(1); game.swordBuild.levels.set('break', 2);
  e.maxPosture = 1000; e.startBlock(1);
  P.startHeavy(1); hit(C, P, e);
  close(e.posture, gameMeta('heavy').posture * 1.45 * 1.6 * 1.7);
  e.posture = 0; e.startBlock(1);
  P.startAttack('attack1'); hit(C, P, e);
  close(e.posture, gameMeta('attack1').posture * 1.1);
});

test('回锋 levels extend the real deadline and survive a wave revive without losing the build', () => {
  const { game, P, e } = fight();
  game.swordBuild = new SwordBuild(1);
  for (const level of [1, 2]) {
    game.swordBuild.levels.set('counter', level);
    P.openCounter('parry', e);
    close(P.counterDuration, PLAYER.counterWindow + .3 * level);
    close(P.counterRemaining, P.counterDuration);
    P.clock += PLAYER.counterWindow + .1;
    assert.ok(P.counterRemaining > 0);
  }
  P.revive();
  assert.equal(game.swordBuild.level('counter'), 2);
  close(P.counterDuration, 2.2);
  assert.equal(P.counterRemaining, 0);
});

test('定息 reduces normal melee and arrow blocks, while unblockable damage still gets through', () => {
  const { game, P, e, C } = fight('archer');
  game.swordBuild = new SwordBuild(1); game.swordBuild.levels.set('guard', 2);
  const guard = () => { P.state = 'block'; P.blocking = true; P.blockPressT = -9; P.posture = 0; };
  guard(); C.enemyHits(e, P, V(), 'torso', { damage: 10, posture: 20, kind: 'enemy' });
  close(P.posture, 20 * .8 * .6);
  guard(); C._arrowHits({ pos: V(0, 1, 0), vel: V(0, 0, -10), owner: e }, P);
  close(P.posture, 10 * .6);
  guard(); const hp = P.hp;
  C.enemyHits(e, P, V(), 'torso', { damage: 30, posture: 45, kind: 'heavy', unblockable: true });
  close(hp - P.hp, 30);
});
