import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bus } from '../core/bus.js';
import { createEncounterExperience } from './encounter.js';
import { SwordIntent } from './sword-intent.js';
import { Player } from '../game/player.js';
import { Director } from '../game/director.js';
import { makeRng } from '../game/util.js';
import { FakeAnimator, fakeCharacter, fakeApp } from '../game/test/fakes.mjs';

function fixture(t, { touch = false } = {}) {
  const off = [], subscribe = bus.on;
  t.mock.method(bus, 'on', (type, handler) => { const stop = subscribe(type, handler); off.push(stop); return stop; });
  t.after(() => off.forEach(stop => stop()));
  const storage = new Map(), elements = [];
  function element() {
    const fields = new Map(), classes = new Set();
    return { hidden: true, dataset: {}, innerHTML: '',
      classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
      setAttribute() {},
      querySelector(selector) {
        if (!fields.has(selector)) {
          let text = '';
          fields.set(selector, { writes: 0, get textContent() { return text; }, set textContent(value) { text = value; this.writes++; } });
        }
        return fields.get(selector);
      },
    };
  }
  for (const [name, value] of Object.entries({
    document: { createElement: element },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else delete globalThis[name]; });
  }
  const { app, systems } = fakeApp(), intent = new SwordIntent();
  const game = { app, state: 'playing', paused: false, time: 10, chapter: { modal: false }, input: { touch: { enabled: touch } },
    AnimatorClass: FakeAnimator, heightAt: () => 0, rng: makeRng(7), layout: {}, enemies: [],
    coordinator: { reset() {} }, combat: { slowmo() {} }, log() {},
    camera: { sunHeading: 0, setMode() {}, snap() {} }, clampToArena: (x, z) => ({ x, z }),
    swordArts: { intent, earn: amount => intent.gain(amount) },
  };
  game.player = new Player(game, fakeCharacter());
  game.resetArena = () => { game.player.place(0, 0, 0); game.player.revive(); };
  game.director = new Director(game); game.director.gameState = 'playing'; game.quickStart = true;
  bus.on('player:death', () => { intent.reset(); game.director.onPlayerDeath(); });
  createEncounterExperience(app, game, { append: (...children) => elements.push(...children) });
  return { game, intent, storage, panel: elements[0], result: elements[1], update: () => systems.forEach(system => system.update(.25)) };
}

test('touch trial hints point to the available on-screen actions for every trial', t => {
  const { panel, update } = fixture(t, { touch: true });
  for (const [i, glyph] of ['格', '气', '闪', '斩'].entries()) {
    bus.emit('wave:start', { index: i + 1, title: '试剑' }); update();
    assert.ok(panel.querySelector('p').textContent.includes(`「${glyph}」`));
    assert.doesNotMatch(panel.querySelector('p').textContent, /按 (?:K|E|Space|J)/);
  }
});

test('unchanged trial frames leave text nodes alone while kills and completion update the feedback', t => {
  const { game, panel, update } = fixture(t);
  game.director.startWave(0); update();
  const fields = ['small', 'b', 'p', 'span'].map(selector => panel.querySelector(selector));
  const writes = fields.map(field => field.writes);
  for (let i = 0; i < 60; i++) update();
  assert.deepEqual(fields.map(field => field.writes), writes, 'stationary combat UI must not rewrite the same four text nodes');
  game.enemies.push({ active: true, alive: true }); update();
  assert.match(panel.querySelector('span').textContent, /余敌 3/);
  assert.deepEqual(fields.slice(0, 3).map(field => field.writes), writes.slice(0, 3));
  bus.emit('player:parry', { perfect: true }); update();
  assert.match(panel.querySelector('b').textContent, /已获奖励/);
  assert.match(panel.querySelector('p').textContent, /剑意 \+2/);
});

test('pause-menu retries preserve resources but cannot repeatedly grant the same trial bonus', t => {
  const { game, intent, panel, update } = fixture(t), P = game.player;
  game.director.startWave(0);
  bus.emit('player:parry', { perfect: true });
  assert.deepEqual([P.focus, intent.stars], [30, 2]);
  update(); assert.match(panel.querySelector('b').textContent, /已获奖励/);
  game.paused = true; game.state = 'paused'; game.director.gameState = 'paused';
  game.director.requestRestart();
  assert.deepEqual([P.focus, intent.stars], [30, 2], 'real Player.revive preserves resources on a manual retry');
  bus.emit('player:parry', { perfect: true });
  assert.deepEqual([P.focus, intent.stars], [30, 2], 'the trial must not add another bonus after a manual retry');
  update();
  assert.match(panel.querySelector('small').textContent, /奖励已领/);
  assert.doesNotMatch(panel.querySelector('b').textContent, /已获奖励/);
  assert.match(panel.querySelector('p').textContent, /重来不重复领取/);
});

test('normal defeat retries still offer the teaching bonus after death clears sword intent', t => {
  const { game, intent } = fixture(t), P = game.player;
  game.director.startWave(0);
  bus.emit('player:parry', { perfect: true });
  P.onHurt({ damage: P.maxHp, dirX: 0, dirZ: 1 });
  assert.equal(P.alive, false); assert.equal(intent.stars, 0);
  game.director.setGameState('defeat'); game.director.requestRestart();
  assert.equal(P.alive, true);
  bus.emit('player:parry', { perfect: true });
  assert.deepEqual([P.focus, intent.stars], [60, 2], 'a genuine defeat starts a fresh trial reward opportunity');
});

test('restarting a cleared encounter cannot farm its trial, and duplicate clear events do not rewrite records', t => {
  const { game, intent, storage, result } = fixture(t), P = game.player;
  game.director.startWave(0);
  bus.emit('player:parry', { perfect: true }); bus.emit('enemy:death');
  game.time = 20; bus.emit('wave:clear', { index: 1 });
  const saved = storage.get('wx.battle-records.v1');
  assert.equal(JSON.parse(saved)['niujia:1'].kills, 1);
  game.time = 30; bus.emit('wave:clear', { index: 1 });
  assert.equal(storage.get('wx.battle-records.v1'), saved);
  game.director.requestRestart(); bus.emit('player:parry', { perfect: true });
  assert.deepEqual([P.focus, intent.stars], [30, 2]);
  bus.emit('wave:clear', { index: 1 }); assert.match(result.innerHTML, /试招再成 · 本场奖励已领/);
  game.director.startWave(1); bus.emit('sword:art');
  assert.deepEqual([P.focus, intent.stars], [60, 4], 'the next encounter still grants its own trial bonus');
  game.director.setGameState('title'); game.director.setGameState('playing');
  game.director.startWave(0); bus.emit('player:parry', { perfect: true });
  assert.equal(P.focus, 90, 'a new run offers the first trial again');
});
