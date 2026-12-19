import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Input } from '../game/input.js';
import { Player } from '../game/player.js';
import { createApproach } from './approach.js';

function setup() {
  const game = {
    state: 'playing', director: { state: 'explore' }, chapter: {}, camera: { heading: 0 },
    input: new Input(null), heightAt: () => 0, collideStatic() {},
    AnimatorClass: class { setLocomotion() {} },
  };
  game.player = new Player(game, {});
  const guide = createApproach(game), target = new Vector3(9, 4, -12);
  guide.toggle(target);
  return { game, guide, target };
}

test('approach follows a turning camera, slows and stops within reach at different frame rates', () => {
  for (const fps of [20, 60, 120]) {
    const { game, guide, target } = setup(), { player, input, camera } = game;
    const dt = 1 / fps;
    for (let i = 0; i < 6 * fps; i++) {
      camera.heading += dt;
      input.update(dt); guide.update(dt);
      player.think(dt, input); player.integrate(dt);
    }
    const distance = Math.hypot(target.x - player.pos.x, target.z - player.pos.z);
    assert.ok(distance >= 2 && distance <= 2.3, `${fps} fps stopped at ${distance}`);
    assert.equal(guide.active, false);
    assert.equal(input.move.lengthSq(), 0);
  }
});

test('manual inputs take over immediately and releasing them never resumes the approach', () => {
  const { game, guide } = setup(), { input } = game;
  input.touch.setMove(.4, .3);
  input.update(.016); guide.update(.016);
  assert.equal(guide.active, false);
  assert.deepEqual(input.move.toArray(), [.4, .3]);
  input.touch.clear();
  input.update(.016); guide.update(.016);
  assert.equal(input.move.lengthSq(), 0);
});

test('approach stops on interrupted play, a second toggle or a blocked path', () => {
  for (const interrupt of [
    g => g.paused = true, g => g.chapter.modal = true, g => g.player.inCombat = true,
    g => g.state = 'title', g => g.director.state = 'fight', g => g.input.touch.hold('light', true),
  ]) {
    const { game, guide } = setup();
    interrupt(game); game.input.update(.016); guide.update(.016);
    assert.equal(guide.active, false);
    assert.equal(game.input.move.lengthSq(), 0);
  }
  const { game, guide, target } = setup();
  assert.equal(guide.toggle(target), false);
  assert.equal(guide.toggle(target), true);
  for (let i = 0; i < 90; i++) { game.input.update(1 / 60); guide.update(1 / 60); }
  assert.equal(guide.active, false);
  assert.equal(game.input.move.lengthSq(), 0);
});
