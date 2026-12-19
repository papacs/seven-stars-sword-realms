// Headless gameplay tests (no browser, no GPU): segment/capsule math, the move table, the player state machine,
// enemy AI + the attack coordinator, and combat resolution (hit, block, perfect parry, i-frames, unblockables,
// posture breaks, kills), and the touch input source. Owner: gameplay (P).
//
//   node src/game/test/run.mjs            → exit code 0 when every test passes
//
// The real Character/Animator are replaced by light stand-ins (Actor accepts game.AnimatorClass), so these tests
// exercise only gameplay logic and keep passing while the art areas are being rebuilt.
import * as THREE from 'three';
import { closestSegSeg, pointSegDist2, sweepBladeVsCapsules, wrapAngle, toLocal, toWorld, yawOf, makeRng } from '../util.js';
import { gameMeta, validateMoves, FALLBACK } from '../moves.js';
import { Animator } from '../../character/animator.js';
import { CLIP_NAMES } from '../../character/clips/index.js';
import { Player, PLAYER } from '../player.js';
import { Enemy } from '../enemy.js';
import { Coordinator, think } from '../ai.js';
import { Combat, FEEL } from '../combat.js';
import { Input } from '../input.js';
import { Game } from '../game.js';
import { Director } from '../director.js';
import { bus } from '../../core/bus.js';
import { G } from '../../core/globals.js';

// ------------------------------------------------------------------------------------------------ tiny harness
let passed = 0, failed = 0;
const results = [];
function test(name, fn) {
  try { fn(); passed++; results.push(`  ok   ${name}`); }
  catch (e) { failed++; results.push(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(c, msg = 'assertion failed') { if (!c) throw new Error(msg); }
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ------------------------------------------------------------------------------------------------ geometry
test('segseg: crossing segments meet at distance 0', () => {
  const d2 = closestSegSeg(V(-1, 0, 0), V(1, 0, 0), V(0, -1, 0), V(0, 1, 0));
  assert(near(d2, 0), `d2=${d2}`);
});
test('segseg: skew segments (distance 1 along z)', () => {
  const c1 = V(), c2 = V();
  const d2 = closestSegSeg(V(-1, 0, 0), V(1, 0, 0), V(0, -1, 1), V(0, 1, 1), c1, c2);
  assert(near(d2, 1), `d2=${d2}`);
  assert(c1.distanceTo(V(0, 0, 0)) < 1e-6 && c2.distanceTo(V(0, 0, 1)) < 1e-6, 'closest points');
});
test('segseg: parallel overlapping segments', () => {
  const d2 = closestSegSeg(V(0, 0, 0), V(2, 0, 0), V(1, 0.5, 0), V(3, 0.5, 0));
  assert(near(d2, 0.25), `d2=${d2}`);
});
test('segseg: endpoint-to-endpoint (clamped both)', () => {
  const d2 = closestSegSeg(V(0, 0, 0), V(1, 0, 0), V(2, 1, 0), V(3, 1, 0));
  assert(near(d2, 2), `d2=${d2}`);
});
test('segseg: degenerate (points)', () => {
  assert(near(closestSegSeg(V(0, 0, 0), V(0, 0, 0), V(0, 3, 4), V(0, 3, 4)), 25));
  assert(near(closestSegSeg(V(0, 0, 0), V(0, 0, 0), V(-1, 1, 0), V(1, 1, 0)), 1));
});
test('segseg agrees with brute force on 300 random pairs', () => {
  const rng = makeRng(7);
  const r = () => V(rng.range(-2, 2), rng.range(-2, 2), rng.range(-2, 2));
  const a = V(), b = V();
  for (let n = 0; n < 300; n++) {
    const p1 = r(), q1 = r(), p2 = r(), q2 = r();
    const d2 = closestSegSeg(p1, q1, p2, q2);
    let best = Infinity;
    for (let i = 0; i <= 60; i++) for (let j = 0; j <= 60; j++) {
      a.lerpVectors(p1, q1, i / 60); b.lerpVectors(p2, q2, j / 60);
      best = Math.min(best, a.distanceToSquared(b));
    }
    assert(d2 <= best + 1e-9 && best - d2 < 0.02, `pair ${n}: ${d2} vs brute ${best}`);
  }
});
test('pointSeg distance', () => {
  assert(near(pointSegDist2(V(0, 1, 0), V(-1, 0, 0), V(1, 0, 0)), 1));
  assert(near(pointSegDist2(V(3, 0, 0), V(-1, 0, 0), V(1, 0, 0)), 4));
});
test('swept blade: a fast swing that tunnels between frames still hits', () => {
  // body capsule at the origin; the blade is on the left last frame and on the right this frame
  const caps = [{ a: V(0, 0.9, 0), b: V(0, 1.5, 0), r: 0.2, part: 'torso' }];
  const out = { point: V() };
  const hit = sweepBladeVsCapsules(V(-1.2, 1.2, 1.0), V(-1.0, 1.2, -0.2), V(1.2, 1.2, 1.0), V(1.0, 1.2, -0.2), caps, 0.05, out);
  assert(hit, 'no contact');
  assert(hit.part === 'torso' && hit.s > 0 && hit.s < 1, `s=${hit?.s}`);
  assert(Math.abs(out.point.x) < 0.35, `contact x=${out.point.x}`);
});
test('swept blade: a swing that passes above the head misses', () => {
  const caps = [{ a: V(0, 0.9, 0), b: V(0, 1.6, 0), r: 0.2, part: 'torso' }];
  const hit = sweepBladeVsCapsules(V(-1.2, 2.2, 1.0), V(-1.0, 2.2, -0.2), V(1.2, 2.2, 1.0), V(1.0, 2.2, -0.2), caps, 0.05, { point: V() });
  assert(!hit, 'unexpected contact');
});
test('swept blade: earliest contact wins among several capsules', () => {
  const caps = [
    { a: V(0.8, 0.9, 0.4), b: V(0.8, 1.5, 0.4), r: 0.15, part: 'arm' },
    { a: V(-0.8, 0.9, 0.4), b: V(-0.8, 1.5, 0.4), r: 0.15, part: 'head' },
  ];
  const hit = sweepBladeVsCapsules(V(-1.5, 1.2, 0), V(-1.5, 1.2, 1.2), V(1.5, 1.2, 0), V(1.5, 1.2, 1.2), caps, 0.05, { point: V() });
  assert(hit && hit.index === 1, `index=${hit?.index}`);
});
test('angles and local/world frames', () => {
  assert(near(wrapAngle(3 * Math.PI), Math.PI) || near(wrapAngle(3 * Math.PI), -Math.PI));
  assert(near(yawOf(0, 1), 0) && near(Math.abs(yawOf(0, -1)), Math.PI));
  const l = toLocal(1, 0, 0.7, new THREE.Vector2());
  const w = toWorld(l.x, l.y, 0.7, new THREE.Vector2());
  assert(near(w.x, 1) && near(w.y, 0), 'round trip');
  // yaw π/2 faces +X: world +X is local forward
  const f = toLocal(1, 0, Math.PI / 2, new THREE.Vector2());
  assert(near(f.y, 1, 1e-9), `forward=${f.y}`);
});

// ------------------------------------------------------------------------------------------------ move table
test('move table is consistent', () => {
  const bad = validateMoves();
  assert(!bad.length, bad.join('; '));
});
test('gameMeta always yields hit windows for attacks', () => {
  for (const n of ['attack1', 'attack2', 'attack3', 'attack4', 'thrust', 'heavy', 'special', 'enemyAttack1', 'enemyAttack2', 'enemyThrust', 'enemyHeavy']) {
    const m = gameMeta(n);
    assert(m && m.hit.length && m.hit[0][1] > m.hit[0][0], `${n}: ${JSON.stringify(m?.hit)}`);
  }
  assert(gameMeta('enemyHeavy').unblockable, 'enemyHeavy must be unblockable');
  for (const d of ['dodgeF', 'dodgeB', 'dodgeL', 'dodgeR']) assert(gameMeta(d).iframes, `${d} i-frames`);
  for (const n of CLIP_NAMES) assert(gameMeta(n), `no gameplay meta for contract clip ${n}`);
  for (const n of Object.keys(FALLBACK)) assert(CLIP_NAMES.includes(n), `fallback for a non-contract clip ${n}`);
});

// ------------------------------------------------------------------------------------------------ fake world
class FakeAnimator {
  constructor() { this.current = null; this.armed = false; this.events = []; }
  play(name) { this.current = name; }
  stop() { this.current = null; }
  setLocomotion() {}
  setArmed(v) { this.armed = v; }
  update() { return { rootMotion: V(), rootYaw: 0, events: [] }; }
}
// Run the real clip's root path without constructing a full rig or loading the character skin.
function useAuthoredMotion(P) {
  P.anim.sampleRoot = Animator.prototype.sampleRoot;
  P.anim.update = () => {
    const a = V(), b = V();
    P.anim.sampleRoot(P.clip, P.clipPrevT, a);
    P.anim.sampleRoot(P.clip, P.clipT, b);
    return { rootMotion: b.sub(a), rootYaw: 0, events: [] };
  };
}
function fakeCharacter() {
  const group = new THREE.Group();
  const hand = new THREE.Object3D(); hand.position.set(-0.25, 1.2, 0.35); group.add(hand);
  const base = new THREE.Object3D(); base.position.set(0, 0, 0.1); hand.add(base);
  const tip = new THREE.Object3D(); tip.position.set(0, 0, 0.95); hand.add(tip);
  const caps = [['torso', 0.9, 1.5, 0.22], ['head', 1.55, 1.75, 0.12], ['leg', 0.1, 0.85, 0.12]];
  return {
    group, rig: { bones: {} }, sword: { base, tip, setDrawn() {} }, update() {}, flash() {}, setVisible(v) { group.visible = v; },
    hurtCapsules(out = []) {
      out.length = 0;
      group.updateMatrixWorld(true);
      for (const [part, y0, y1, r] of caps) out.push({ a: V(0, y0, 0).applyMatrix4(group.matrixWorld), b: V(0, y1, 0).applyMatrix4(group.matrixWorld), r, part });
      return out;
    },
  };
}
function makeInput() {
  const b = {};
  for (const a of ['light', 'heavy', 'block', 'dodge', 'sprint', 'lock', 'special', 'draw', 'pause', 'start', 'restart']) b[a] = { down: false, pressed: false, released: false, held: 0 };
  return {
    b, move: new THREE.Vector2(), look: new THREE.Vector2(),
    press(a) { b[a].pressed = true; b[a].down = true; b[a].held = 0; },
    release(a) { b[a].down = false; b[a].released = true; b[a].held = 0; },
    endFrame(dt) { for (const k in b) { b[k].pressed = false; b[k].released = false; if (b[k].down) b[k].held += dt; } },
  };
}
function makeGame() {
  const game = {
    AnimatorClass: FakeAnimator,
    heightAt: () => 0, normalAt: (x, z, o = V()) => o.set(0, 1, 0),
    enemies: [], frame: 0, time: 0, rng: makeRng(3), events: [],
    app: { time: { hitstop(s) { game.hitstops.push(s); }, setScale() {}, scale: 1 }, pipeline: null, world: { colliders: [] } },
    hitstops: [],
    camera: { heading: 0, shake() {}, kickFov() {}, punchFov() {}, microZoom() {}, screenUV(p, o) { return o; }, setMode() {} },
    vfx: null, interaction: null, letterboxT: 0,
    director: { isLastKill: () => false, onKill() {} },
    log(...a) { game.events.push(a.join(' ')); },
    collideStatic() {},
  };
  game.coordinator = new Coordinator({ maxAttackers: 2 });
  game.combat = new Combat(game);
  game.player = new Player(game, fakeCharacter());
  game.player.place(0, 0, 0);          // facing +Z
  return game;
}
function addEnemy(game, kind = 'bandit', x = 0, z = 2.2) {
  const e = new Enemy(game, fakeCharacter(), kind, game.enemies.length + 1);
  game.enemies.push(e);
  e.spawn(x, z, Math.PI); // facing the player (−Z)
  return e;
}
const DT = 1 / 60;
/** Advance the whole fight one frame: think → integrate → pose → combat. */
function step(game, input, n = 1) {
  for (let i = 0; i < n; i++) {
    game.frame++; game.time += DT;
    game.player.think(DT, input);
    const ctx = { player: game.player, rng: game.rng, now: game.time, coordinator: game.coordinator };
    for (const e of game.enemies) if (e.active) think(e, DT, ctx);
    game.player.integrate(DT);
    for (const e of game.enemies) if (e.active) e.integrate(DT);
    game.player.pose(DT, game.time);
    for (const e of game.enemies) if (e.active) e.pose(DT, game.time);
    game.combat.update(DT, DT);
    input.endFrame(DT);
  }
}
const runUntil = (game, input, pred, max = 240) => { for (let i = 0; i < max; i++) { if (pred()) return true; step(game, input); } return pred(); };

test('a perfect dodge awards intent consistently for arrows and melee, once per dodge', () => {
  const g = makeGame(), P = g.player, e = addEnemy(g, 'archer');
  const awards = [], off = bus.on('player:evade', p => { if (p.perfect) awards.push(p); });
  try {
    P.startDodge(); P.clipT = .1;
    const arrow = { pos: V(0, 1, 0), vel: V(0, 0, -10), owner: e };
    g.combat._arrowHits(arrow, P);
    assert(awards.length === 1, 'a precisely dodged arrow must award intent');
    g.combat.enemyHits(e, P, V(0, 1, 0), 'torso', { damage: 10 });
    assert(awards.length === 1, 'one dodge cannot farm multiple rewards');
    P.startDodge(); P.clipT = .1;
    g.combat.enemyHits(e, P, V(0, 1, 0), 'torso', { damage: 10 });
    assert(awards.length === 2, 'the next dodge can earn its own reward');
    P.state = 'execute'; P.invulnerable = true; P.clipT = .1; P.perfectEvade = false;
    g.combat.enemyHits(e, P, V(0, 1, 0), 'torso', { damage: 10 });
    assert(awards.length === 2, 'cinematic invulnerability is not a timed dodge');
  } finally { off(); }
});

// ------------------------------------------------------------------------------------------------ player FSM
test('the first desktop strike acquires the mouse without swallowing the attack', () => {
  const g = Object.create(Game.prototype), inp = makeInput();
  Object.assign(g, { state: 'playing', paused: false, params: new URLSearchParams() });
  let requests = 0;
  Object.assign(inp, { locked: false, touch: { enabled: false }, requestLock() { requests++; } });
  inp.press('light');
  assert(g._meta(inp) === false, 'pointer acquisition must not consume the first strike');
  assert(requests === 1, 'desktop camera should still acquire pointer lock');
});

test('light press starts attack1; a buffered press inside the combo window chains attack2', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  inp.press('light'); step(g, inp); inp.release('light'); step(g, inp);
  assert(P.state === 'attack' && P.clip === 'attack1', `state=${P.state} clip=${P.clip}`);
  const m = gameMeta('attack1');
  runUntil(g, inp, () => P.clipT >= m.combo[0] - 0.1); // press a little BEFORE the window: the buffer keeps it
  inp.press('light'); step(g, inp); inp.release('light');
  runUntil(g, inp, () => P.clip !== 'attack1', 60);
  assert(P.clip === 'attack2', `clip=${P.clip}`);
});

test('pause, a modal and blur discard the queued next sword without cancelling the active swing or counter', () => {
  for (const mode of ['pause', 'modal', 'blur']) {
    const g = makeGame(), P = g.player, inp = new Input(null), m = gameMeta('attack1');
    P.startAttack('attack1'); P.clipT = m.combo[0] - .1;
    inp._edge('light', true); inp.update(DT); P.think(DT, inp);
    inp._edge('light', false); inp.update(DT);
    assert(P.clip === 'attack1' && P.want('light'), `${mode}: a real next press must reach the controller buffer`);
    P.openCounter('parry');
    const active = P.strike, clock = P.clock, remaining = P.counterRemaining;
    const shell = Object.assign(new Game(g.app, {}), {
      player: P, input: inp, combat: g.combat, director: { setGameState() {} },
      state: 'playing', paused: false, time: g.time, chapter: { modal: false }, _lastFrame: -1,
    });
    const suspend = () => {
      if (mode === 'pause') { shell.setPaused(true); shell.setPaused(false); }
      else if (mode === 'modal') { shell.chapter.modal = true; shell._lastFrame = G.uFrame.value - 1; shell._tick(DT, DT); shell.chapter.modal = false; P.controlEnabled = true; }
      else shell._onBlur();
    };
    suspend();
    assert(P.clock === clock && near(P.counterRemaining, remaining), `${mode}: the counter opportunity must survive suspension`);
    assert(P.strike === active && P.clip === 'attack1', `${mode}: the active swing must survive suspension`);
    assert(!P.want('light') && !P.lightArmed, `${mode}: a queued next attack must be discarded`);
    P.clipT = m.combo[0]; P.think(DT, inp);
    assert(P.clip === 'attack1', `${mode}: resuming must not replay the old combo press`);
    P.startCharge(); const beforeChargePause = P.counterRemaining;
    suspend();
    assert(P.state === 'loco' && near(P.counterRemaining, beforeChargePause), `${mode}: an unreleased charge may cancel without losing the counter`);
    P.think(DT, inp);
    assert(P.state === 'loco', `${mode}: resuming must not automatically release a heavy`);
  }
});

test('light attacks on the press frame; release never queues a second swing', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  inp.press('light'); step(g, inp);
  assert(P.state === 'attack' && P.clip === 'attack1', 'the first frame must respond without waiting for release');
  inp.release('light'); step(g, inp);
  runUntil(g, inp, () => P.state === 'loco');
  assert(P.swingId === 1, `unexpected extra swing ${P.swingId}`);
});

test('a buffered dodge takes priority over a combo and cancels pending charge', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  P.startAttack('attack1'); P.clipT = gameMeta('attack1').cancel;
  inp.press('light'); inp.press('dodge'); step(g, inp);
  assert(P.state === 'dodge', `queued attack overrode dodge: ${P.state}`);
  step(g, inp, 18);
  assert(!P.want('heavy'), 'holding the cancelled attack must not arm a phantom heavy');
  inp.release('light'); inp.release('dodge');
  runUntil(g, inp, () => P.state === 'loco');
  step(g, inp, 10);
  assert(P.state === 'loco', 'dodge must not replay the cancelled light input');
});
test('a dodge buffered before the chain opens survives the gap until the legal cancel frame', () => {
  for (const clip of ['attack1', 'attack2', 'attack3', 'thrust', 'airFlurry']) {
    const g = makeGame(), inp = makeInput(), P = g.player;
    P.startAttack(clip);
    const { combo, cancel } = P.clipMeta;
    P.clipT = combo[0] - .16;
    inp.press('light'); inp.press('dodge'); step(g, inp);
    inp.release('light'); inp.release('dodge');
    runUntil(g, inp, () => P.clip !== clip || P.clipT >= cancel, 20);
    assert(P.clip === clip && P.clipT >= cancel, `${clip} chained or cancelled before recovery (${P.clip})`);
    step(g, inp);
    assert(P.state === 'dodge' && !P.want('light'), `${clip} lost its buffered dodge`);
  }
});
test('dodge and parry recovery keep defensive input ahead of queued attacks', () => {
  for (const recovery of ['dodge', 'parry']) {
    const g = makeGame(), inp = makeInput(), P = g.player;
    if (recovery === 'dodge') { P.startDodge(); P.clipT = P.clipMeta.cancel; }
    else { P.onParry(); P.clipT = .12; }
    inp.press('light'); inp.press('heavy'); inp.press('dodge'); step(g, inp);
    assert(P.state === 'dodge', `${recovery}: an attack swallowed the defensive press (${P.state})`);
    assert(!P.want('light') && !P.want('heavy'), `${recovery}: cancelled attacks must not replay`);
  }
});
test('a dodge takes priority over every action queued behind drawing the sword', () => {
  for (const action of ['light', 'heavy', 'charge', 'special', 'block']) {
    const g = makeGame(), inp = makeInput(), P = g.player;
    P.setDrawn(false); P.focus = PLAYER.focusMax; P.startDraw(action);
    P.clipT = P.clipMeta.duration * .62;
    inp.press('dodge'); step(g, inp);
    assert(P.state === 'dodge', `${action}: drawing started ${P.state} instead of the current dodge`);
    assert(P.drawn && P.after === null, `${action}: draw cancellation must arm the sword and discard the queued action`);
    assert(P.focus === PLAYER.focusMax && !P.strike, `${action}: the cancelled action must not spend focus or create a strike`);
  }
});
test('releasing guard and dodging responds in the same frame, including the end of block recoil', () => {
  for (const recoil of [false, true]) {
    const g = makeGame(), inp = makeInput(), P = g.player;
    P.startBlock();
    if (recoil) { P.onBlocked(); P.clipT = P.clipMeta.duration; }
    inp.press('dodge'); step(g, inp);
    assert(P.state === 'dodge' && !P.blocking, `recoil=${recoil}: guard release swallowed a frame (${P.state})`);
    assert(!P.want('dodge'), 'the immediate dodge must consume its press');
  }
});
test('a held heavy after dodge enters charge while a tap still strikes immediately', () => {
  for (const held of [false, true]) {
    const g = makeGame(), inp = makeInput(), P = g.player;
    P.startDodge(); P.clipT = P.clipMeta.cancel - .05;
    inp.press('heavy'); step(g, inp);
    if (!held) inp.release('heavy');
    runUntil(g, inp, () => P.state !== 'dodge', 12);
    assert(held ? P.state === 'charge' : P.clip === 'heavy', `held=${held} state=${P.state} clip=${P.clip}`);
  }
});
for (const [action, held, after, state, clip] of [
  ['light', false, 'light', 'attack', 'attack1'],
  ['heavy', false, 'heavy', 'attack', 'heavy'],
  ['heavy', true, 'charge', 'charge', 'heavyCharge'],
  ['block', true, 'block', 'block', 'block'],
  ['special', false, 'special', 'special', 'special'],
]) test(`a sheathed dodge draws before ${action}${held ? ' hold' : ' tap'}`, () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  P.setDrawn(false); P.focus = PLAYER.focusMax; P.startDodge(); P.clipT = P.clipMeta.cancel;
  inp.press(action); if (!held) inp.release(action);
  step(g, inp);
  assert(P.state === 'draw' && !P.drawn && P.after === after, `${action}: a sheathed follow-up must draw first (${P.state})`);
  assert(!P.strike && !P.blocking && P.focus === PLAYER.focusMax, 'drawing cannot commit an invisible strike, guard or focus spend');
  runUntil(g, inp, () => P.state !== 'draw', 120);
  assert(P.drawn && P.state === state && P.clip === clip, `${action}: wrong drawn follow-up ${P.state}/${P.clip}`);
  assert(P.focus === (action === 'special' ? 0 : PLAYER.focusMax), 'focus is spent only when the drawn sword art starts');
});
test('a fresh dodge wins over sheathed follow-ups and cancels an uncommitted drawn request', () => {
  for (const action of ['light', 'heavy', 'block', 'special']) {
    const g = makeGame(), inp = makeInput(), P = g.player;
    P.setDrawn(false); P.focus = PLAYER.focusMax; P.startDodge(); P.clipT = P.clipMeta.cancel;
    inp.press(action); inp.press('dodge'); step(g, inp);
    assert(P.state === 'dodge' && !P.drawn && P.after === null && !P.strike, `${action}: Space must take priority while sheathed`);
    inp.release(action); inp.release('dodge');
    P.clipT = P.clipMeta.cancel; inp.press(action); step(g, inp); inp.release(action);
    assert(P.state === 'draw', `${action}: request must now wait for the draw`);
    P.clipT = P.clipMeta.duration * .62;
    inp.press('dodge'); step(g, inp);
    assert(P.state === 'dodge' && P.after === null && !P.strike && !P.blocking, `${action}: draw interruption must discard the follow-up`);
    assert(P.focus === PLAYER.focusMax, 'cancelling a pending sword art must preserve focus');
  }
});
test('a buffered full-focus sword art starts at dodge recovery without waiting for idle', () => {
  for (const focus of [PLAYER.focusMax, PLAYER.focusMax - 1]) {
    const g = makeGame(), inp = makeInput(), P = g.player;
    P.focus = focus; P.startDodge(); P.clipT = P.clipMeta.cancel;
    inp.press('special'); step(g, inp);
    assert(P.state === (focus === PLAYER.focusMax ? 'special' : 'dodge'), `focus=${focus} state=${P.state}`);
    assert(P.focus === (focus === PLAYER.focusMax ? 0 : focus), 'only a valid sword art spends focus');
  }
});
test('a heavy press during finisher recovery starts as soon as its cancel window opens', () => {
  for (const held of [false, true]) {
    const g = makeGame(), inp = makeInput(), P = g.player;
    P.startAttack('attack4'); P.clipT = P.clipMeta.cancel - .05;
    inp.press('heavy'); step(g, inp);
    if (!held) inp.release('heavy');
    runUntil(g, inp, () => P.clip !== 'attack4', 20);
    assert(held ? P.state === 'charge' : P.clip === 'heavy', `held=${held} state=${P.state} clip=${P.clip}`);
  }
});
test('combo runs attack1 → 2 → 3 → 4 and returns to locomotion', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  const seen = [];
  for (let k = 0; k < 4; k++) {
    inp.press('light'); step(g, inp); inp.release('light');
    runUntil(g, inp, () => P.clip && !seen.includes(P.clip), 60);
    seen.push(P.clip);
    const m = gameMeta(P.clip);
    if (m.combo) runUntil(g, inp, () => P.clipT >= m.combo[0] + 0.02);
  }
  assert(seen.join() === 'attack1,attack2,attack3,attack4', seen.join());
  runUntil(g, inp, () => P.state === 'loco', 120);
  assert(P.state === 'loco');
});
test('holding light charges, releasing fires a heavy', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  inp.press('light');
  runUntil(g, inp, () => P.state === 'charge', 60);
  assert(P.state === 'charge', `state=${P.state}`);
  step(g, inp, 50);
  inp.release('light'); step(g, inp, 2);
  assert(P.state === 'attack' && P.clip === 'heavy' && P.strike.charge > 0.3, `state=${P.state} clip=${P.clip}`);
});

test('freezing on a hit window cannot resolve contacts, clip grass or move projectiles', () => {
  const game = makeGame(), combat = game.combat;
  let steps = 0;
  combat._strike = combat._updateQi = combat._updateArrows = () => { steps++; };
  combat.update(0, .016);
  assert(steps === 0);
  combat.update(.016, .016);
  assert(steps === 3);
});

test('easy combat approaches, chains two connected cuts, spends full focus and starts a fresh chain', () => {
  const g = makeGame(), P = g.player, inp = makeInput(), clips = [];
  g.easyCombat = true;
  const e = addEnemy(g, 'bandit_heavy', -7, -6);
  e.holdUntil = 99;
  P.focus = PLAYER.focusMax;
  let prepared = 0, fired = 0;
  g.swordArts = { prepare() { prepared++; }, fireQi() { fired++; } };
  const off = bus.on('player:attack', ({ clip }) => clips.push(clip));
  try {
    inp.press('light'); step(g, inp);
    assert(P.state === 'loco' && P.autoChain && P.moveMag > 0, 'approach on press without swinging in empty space');
    runUntil(g, inp, () => P.state === 'special', 240);
    assert(P.autoChain && P.distTo(e) <= PLAYER.assistReach, 'the held button must close on the enemy');
    assert(clips.join() === 'attack1,attack2,special', `only swing in range: ${clips}`);
    assert(e.maxHp - e.hp === gameMeta('attack1').damage + gameMeta('attack2').damage, 'assistance must not add damage');
    assert(prepared === 1 && P.focus === 0, 'the equipped art must use the regular cast and focus spend');
    runUntil(g, inp, () => P.clip === 'attack1', 100);
    assert(fired === 1 && clips.at(-1) === 'attack1', 'a sustained hold should resume after the art');
  } finally { off(); }
});

test('easy openers preserve quick taps and manual attacks, but never replay an interrupted approach', () => {
  for (const action of ['tap', 'guard', 'dodge', 'move', 'counter', 'close', 'classic']) {
    const g = makeGame(), P = g.player, inp = makeInput();
    g.easyCombat = action !== 'classic';
    const e = addEnemy(g, 'bandit', 0, action === 'close' ? 2 : 10); e.holdUntil = 99;
    if (action === 'move') inp.move.set(0, 1);
    if (action === 'counter') P.openCounter('evade', e);
    inp.press('light'); step(g, inp);
    if (['move', 'counter', 'close', 'classic'].includes(action)) {
      assert(P.clip === 'attack1', `${action} opening cut should be immediate`);
      continue;
    }
    assert(P.autoChain && P.state === 'loco', `expected an approaching opener for ${action}`);
    inp.release('light');
    if (action !== 'tap') inp.press(action === 'guard' ? 'block' : 'dodge');
    step(g, inp);
    assert(P.state === ({ tap:'attack', guard:'block', dodge:'dodge' })[action], `${action}: got ${P.state}`);
    step(g, inp, 45);
    assert(P.swingId === (action === 'tap' ? 1 : 0), `${action}: unexpected follow-up`);
  }
});

test('two real cuts in a string still cast after a missed swing and knockback, but never on an empty arena', () => {
  for (const distance of [3.7, 6, null]) {
    const g = makeGame(), P = g.player, inp = makeInput();
    g.easyCombat = true; P.focus = PLAYER.focusMax;
    const e = addEnemy(g, 'bandit_heavy', 0, 1.7); e.holdUntil = 99;
    inp.press('light'); step(g, inp);
    P.strike.landed = true;
    P.startAttack('attack2');
    P.startAttack('attack3');
    P.strike.landed = true;
    P.clipT = P.clipMeta.cancel;
    P.autoTarget = e;
    if (distance === null) e.alive = false;
    else e.pos.set(0, 0, -distance);
    step(g, inp);
    if (distance === 3.7) assert(P.state === 'special' && P.focus === 0 && P.attackTarget === e);
    else assert(P.state !== 'special' && P.focus === PLAYER.focusMax);
  }
});

test('easy combat waits for visible enemies, respects a lock, then stops without charging when they leave', () => {
  const g = makeGame(), P = g.player, inp = makeInput();
  g.easyCombat = true;
  const far = addEnemy(g, 'bandit', 0, 18); far.holdUntil = 99;
  inp.press('light'); step(g, inp, 48);
  assert(!P.autoChain && P.state === 'loco' && P.pos.z < 1, 'must not pursue a distant enemy');
  far.pos.z = 11;
  const near = addEnemy(g, 'bandit', -7, 0); near.holdUntil = 99;
  const hidden = addEnemy(g, 'bandit', 0, 2); hidden.hidden = true; hidden.holdUntil = 99;
  step(g, inp);
  assert(P.autoTarget === near && P.moveDir.x < -.9, 'nearest visible enemy should guide movement');
  P.lockOn(far); step(g, inp);
  assert(P.autoTarget === far && P.moveDir.z > .9, 'the explicit lock takes precedence');
  inp.move.set(0, -1); step(g, inp);
  assert(P.moveDir.z < -.9, 'manual steering should win');
  inp.move.set(0, 0); near.despawn(); far.despawn(); step(g, inp, 60);
  assert(!P.autoChain && !P.want('heavy') && P.state === 'loco', 'a cleared arena cannot create a charge');
});

test('holding through a kill waits for the next opponent to come within pursuit range', () => {
  const g = makeGame(), P = g.player, inp = makeInput();
  g.easyCombat = true;
  const near = addEnemy(g, 'bandit', 0, 8), far = addEnemy(g, 'bandit', 0, -22);
  near.holdUntil = far.holdUntil = 99;
  inp.press('light'); step(g, inp, 35);
  assert(P.autoTarget === near && P.autoChain);
  near.despawn(); step(g, inp, 60);
  assert(!P.autoChain && !P.moveMag && P.state === 'loco', 'wait instead of chasing out of range');
  far.pos.z = -8; step(g, inp);
  assert(P.autoChain && P.autoTarget === far && P.moveDir.z < -.9, 'a held attack should resume without a second press');
  far.despawn(); step(g, inp, 60);
  assert(!P.autoChain && P.state === 'loco' && !P.want('heavy'));
});

test('easy combat honours release, evasion, guard, manual heavy and suspension during pursuit', () => {
  for (const action of ['release', 'dodge', 'block', 'heavy', 'suspend']) {
    const g = makeGame(), P = g.player, inp = makeInput();
    g.easyCombat = true;
    const e = addEnemy(g, 'bandit', 0, 12); e.holdUntil = 99;
    inp.press('light'); step(g, inp, 55);
    assert(P.state === 'loco' && P.autoChain && P.vel.z > 3, 'expected active pursuit');
    if (action === 'release') inp.release('light');
    else if (action === 'suspend') P.clearQueuedInput();
    else inp.press(action);
    const z = P.pos.z;
    step(g, inp);
    assert(!P.autoChain && P.moveMag === 0, `${action} should immediately stop automatic movement`);
    if (action === 'dodge') assert(P.state === 'dodge' && P.clip === 'dodgeB', 'no ghost forward dodge');
    if (action === 'block') assert(P.blocking, 'manual guard lost');
    if (action === 'heavy') {
      assert(P.state === 'charge', 'manual heavy should charge');
      inp.release('heavy'); step(g, inp);
      assert(P.clip === 'heavy', 'release C even while light stays down');
    }
    step(g, inp, 90);
    assert(!P.autoChain && !P.want('heavy') && P.state !== 'charge', `${action} must not re-arm the old hold`);
    if (action !== 'heavy') assert(P.pos.z - z < .4, `${action} continued to chase`);
  }
});

test('easy combat cannot spend focus on guards or after releasing before recovery', () => {
  for (const block of [false, true]) {
    const g = makeGame(), P = g.player, inp = makeInput();
    const e = addEnemy(g, 'bandit_heavy', 0, 1.7); e.holdUntil = 99;
    g.easyCombat = true; P.focus = PLAYER.focusMax;
    if (block) e.startBlock(4);
    inp.press('light');
    runUntil(g, inp, () => P.clip === 'attack2' && P.strike.contacts, 70);
    assert(P.autoChain && P.clip === 'attack2' && P.strike.contacts, 'expected a second contact');
    if (!block) inp.release('light');
    step(g, inp, 14);
    assert(P.focus === PLAYER.focusMax, 'focus was spent without two hits and a continuing hold');
    assert(block ? e.hp === e.maxHp && P.clip === 'attack3' : !P.autoChain && P.clip === 'attack2');
  }
});

test('easy combat preserves empty-field charges and the classic setting preserves combat charges', () => {
  for (const easy of [false, true]) {
    const g = makeGame(), P = g.player, inp = makeInput();
    g.easyCombat = easy;
    if (!easy) addEnemy(g, 'bandit', 0, 8).holdUntil = 99;
    inp.press('light'); step(g, inp, 40);
    assert(!P.autoChain && P.state === 'charge', `easy=${easy}: charge lost`);
    inp.release('light'); step(g, inp);
    assert(P.clip === 'heavy', 'release should still strike');
  }
});

test('sliding from a held touch attack to dodge cancels a pending automatic sword art', () => {
  const g = makeGame(), P = g.player, inp = new Input(null);
  g.easyCombat = true; P.focus = PLAYER.focusMax;
  addEnemy(g, 'bandit_heavy', 0, 1.7).holdUntil = 99;
  const tick = () => { inp.update(DT); step(g, inp); };
  inp.touch.hold('light', true);
  for (let i = 0; i < 70 && !(P.clip === 'attack2' && P.strike.landed); i++) tick();
  assert(P.autoChain && P.strike?.previousHit && P.strike.landed, 'touch should chain the same two real hits');
  inp.touch.hold('light', false);
  inp.touch.hold('dodge', true); inp.touch.hold('dodge', false);
  for (let i = 0; i < 15; i++) tick();
  assert(P.state === 'dodge' && !P.autoChain && P.focus === PLAYER.focusMax, 'dodge must beat a full-focus cast');
});
test('dodge grants i-frames inside the window only', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  inp.move.set(1, 0);
  inp.press('dodge'); step(g, inp); inp.release('dodge');
  assert(P.state === 'dodge', `state=${P.state}`);
  const iw = gameMeta(P.clip).iframes;
  let sawI = false, sawAfter = false;
  for (let i = 0; i < 60 && P.state === 'dodge'; i++) {
    step(g, inp);
    if (P.clipT > iw[0] + 0.02 && P.clipT < iw[1] - 0.02) sawI ||= P.iframes;
    if (P.clipT > iw[1] + 0.02) sawAfter ||= P.iframes;
  }
  assert(sawI && !sawAfter, `in=${sawI} after=${sawAfter}`);
});

test('dodge protection matches the impact frame, even at low refresh rates', () => {
  for (const fps of [30, 60, 120]) for (const arrow of [false, true]) {
    const g = makeGame(), P = g.player, e = addEnemy(g), inp = makeInput();
    const hit = () => arrow
      ? g.combat._arrowHits({ pos: V(0, 1, 0), vel: V(0, 0, -10), owner: e }, P)
      : g.combat.enemyHits(e, P, V(0, 1, 0), 'torso', { damage: 10 });
    P.startDodge();
    const [start, end] = P.clipMeta.iframes;
    for (const edge of [start, end]) {
      P.clipT = edge - .5 / fps;
      P.think(1 / fps, inp); P.integrate(1 / fps);
      const impact = P.clipT;
      hit();
      assert((P.hp === P.maxHp) === (edge === start), `${fps} fps, arrow=${arrow}: incorrect protection at ${impact}`);
    }
  }
});

test('authored combat dodges follow the requested direction without turning away from the lock', () => {
  for (const [x, y] of [[1, 1], [-1, -1], [-1, .25], [.6, -1], [0, 0]]) {
    const g = makeGame(), P = g.player, inp = makeInput();
    useAuthoredMotion(P);
    g.camera.heading = .37;
    P.lockOn(addEnemy(g, 'bandit', 0, 9));
    inp.move.set(x, y); inp.press('dodge'); step(g, inp);
    const facing = P.yaw;
    const wanted = P.moveMag ? P.moveDir.clone() : P.forward().negate();
    const distance = PLAYER.dodgeDist[P.clip];
    assert(P.lunge.authored, 'expected authored displacement');
    inp.release('dodge'); inp.move.set(-x, -y); step(g, inp, 8);
    inp.move.set(0, 0); step(g, inp, 18);
    assert(near(P.yaw, facing), 'sidestepping should preserve the lock facing');
    assert(near(P.pos.length(), distance, .12), `unexpected dodge distance ${P.pos.length()}`);
    assert(P.pos.clone().normalize().dot(wanted) > .999, `input ${x},${y} drifted to ${P.pos.toArray()}`);
  }
});

test('a post-dodge return thrust reaches the attacker behind the hero', () => {
  for (const authored of [false, true]) {
    const g = makeGame(), P = g.player, inp = makeInput();
    if (authored) useAuthoredMotion(P);
    const e = addEnemy(g, 'bandit', 0, -3.4);
    e.holdUntil = 99;
    P.startDodge(); P.clipT = P.clipMeta.cancel;
    P.openCounter('evade', e);
    inp.press('light'); step(g, inp); inp.release('light');
    assert(P.clip === 'thrust' && P.attackTarget === e, 'the thrust must acquire the attacker');
    runUntil(g, inp, () => e.hp < e.maxHp, 22);
    assert(near(e.maxHp - e.hp, gameMeta('thrust').damage * 1.35), `authored=${authored}: missed the return strike`);
    assert(!P.counterRemaining && P.pos.z < -1 && Math.abs(P.pos.x) < .15, 'return strike should lunge toward its target');
  }
});

test('releasing a charged sword and dodging in the same frame prioritizes the dodge', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  P.startCharge(); P.chargeT = 0.8;
  inp.press('dodge'); step(g, inp); inp.release('dodge');
  assert(P.state === 'dodge', `release must not swallow the dodge: ${P.state}`);
  step(g, inp, 90);
  assert(P.state === 'loco' && !P.strike, 'the cancelled heavy must not replay after the dodge');
});
test('the special needs a full focus meter', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  inp.press('special'); step(g, inp); inp.release('special'); step(g, inp);
  assert(P.state === 'loco', 'special fired without focus');
  P.focus = PLAYER.focusMax;
  inp.press('special'); step(g, inp); inp.release('special'); step(g, inp);
  assert(P.state === 'special' && P.focus === 0, `state=${P.state} focus=${P.focus}`);
});
test('attacking while sheathed draws first, then swings', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  P.setDrawn(false);
  inp.press('light'); step(g, inp); inp.release('light'); step(g, inp);
  assert(P.state === 'draw', `state=${P.state}`);
  runUntil(g, inp, () => P.state === 'attack', 90);
  assert(P.drawn && P.clip === 'attack1', `drawn=${P.drawn} clip=${P.clip}`);
});

// ------------------------------------------------------------------------------------------------ AI
test('coordinator hands out at most N tokens, spaced in time', () => {
  const c = new Coordinator({ maxAttackers: 2, spacing: 0.5 });
  const a = { token: false }, b = { token: false }, d = { token: false };
  assert(c.request(a, 0) && !c.request(b, 0.1) && c.request(b, 0.6) && !c.request(d, 5), 'grant pattern');
  c.release(a);
  assert(c.request(d, 6) && c.attackers === 2);
});
test('three bandits: never more than two committed attackers', () => {
  const g = makeGame(), inp = makeInput();
  g.player.invulnerable = true;
  for (let k = 0; k < 3; k++) addEnemy(g, 'bandit', Math.sin(k * 2) * 5, Math.cos(k * 2) * 5);
  let maxAtk = 0, attacks = 0, prev = new Set();
  for (let i = 0; i < 60 * 20; i++) {
    step(g, inp);
    let n = 0;
    for (const e of g.enemies) if (e.state === 'attack' || e.state === 'close') { n++; if (!prev.has(e) && e.state === 'attack') attacks++; }
    prev = new Set(g.enemies.filter((e) => e.state === 'attack'));
    maxAtk = Math.max(maxAtk, n);
  }
  assert(maxAtk <= 2, `max attackers ${maxAtk}`);
  assert(attacks >= 4, `only ${attacks} attacks in 20 s`);
});
test('enemy strikes telegraph ≥ 0.3 s before the first hit frame', () => {
  const g = makeGame(), inp = makeInput();
  g.player.invulnerable = true;
  const e = addEnemy(g, 'bandit', 0, 2.0);
  let tele = -1, lead = -1;
  const off = [];
  g.combat.telegraph = (en) => { tele = g.time; lead = en.strikeETA(); off.push(lead); };
  e.state = 'circle'; e.brain = null; step(g, inp);
  e.beginChain(['enemyAttack1']);
  runUntil(g, inp, () => tele > 0, 120);
  assert(tele > 0 && lead >= 0.3, `lead=${lead}`);
});

// ------------------------------------------------------------------------------------------------ combat resolution
function strikePlayer(g, e, clip = 'enemyAttack1') {
  e.state = 'circle'; e.brain ??= { cooldown: 99, radius: 3, dir: 1, switchT: 9, slotAngle: 0, tauntDone: true };
  e.brain.cooldown = 99;
  e.beginChain([clip]);
}
test('an unguarded strike hurts the player', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  const e = addEnemy(g, 'bandit', 0, 1.8);
  strikePlayer(g, e);
  runUntil(g, inp, () => P.hp < P.maxHp, 120);
  assert(P.hp < P.maxHp && P.state === 'react', `hp=${P.hp} state=${P.state}`);
});
test('holding block (pressed early) blocks: posture, no damage', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  const e = addEnemy(g, 'bandit', 0, 1.8);
  inp.press('block'); step(g, inp);
  assert(P.state === 'block');
  strikePlayer(g, e);
  runUntil(g, inp, () => P.posture > 0 || P.hp < P.maxHp, 120);
  assert(P.hp === P.maxHp && P.posture > 0, `hp=${P.hp} posture=${P.posture}`);
});
test('block pressed just before impact is a perfect parry (enemy recoils, focus gained)', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  const e = addEnemy(g, 'bandit', 0, 1.8);
  strikePlayer(g, e);
  runUntil(g, inp, () => e.strikeETA() >= 0 && e.strikeETA() <= 0.08, 120);
  inp.press('block');
  runUntil(g, inp, () => P.state === 'parry' || P.hp < P.maxHp, 30);
  assert(P.state === 'parry' && P.hp === P.maxHp, `state=${P.state} hp=${P.hp}`);
  assert(e.state === 'react' || e.state === 'stagger', `enemy=${e.state}`);
  assert(P.focus >= FEEL.focus.parry, `focus=${P.focus}`);
});
test('a dodge through the strike evades it (i-frames)', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  const e = addEnemy(g, 'bandit', 0, 1.8);
  strikePlayer(g, e);
  runUntil(g, inp, () => e.strikeETA() >= 0 && e.strikeETA() <= 0.1, 120);
  inp.press('dodge'); step(g, inp); inp.release('dodge');
  step(g, inp, 30);
  assert(P.hp === P.maxHp, `hp=${P.hp}`);
});
test('unblockable heavies go through a guard', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  const e = addEnemy(g, 'bandit_heavy', 0, 1.9);
  inp.press('block'); step(g, inp);
  strikePlayer(g, e, 'enemyHeavy');
  runUntil(g, inp, () => P.hp < P.maxHp, 180);
  assert(P.hp < P.maxHp, 'guard held against an unblockable');
});
test('player blade hits a bandit in reach; kills put it in the dead state', () => {
  const g = makeGame(), inp = makeInput(), P = g.player;
  const e = addEnemy(g, 'bandit', 0, 1.6);
  e.state = 'recover'; e.brain = { recoverT: 99, cooldown: 99 };
  inp.press('light'); step(g, inp); inp.release('light');
  runUntil(g, inp, () => e.hp < e.maxHp, 60);
  assert(e.hp < e.maxHp, 'no hit');
  e.hp = 1;
  runUntil(g, inp, () => P.state === 'loco', 90);
  inp.press('light'); step(g, inp); inp.release('light');
  runUntil(g, inp, () => !e.alive, 60);
  assert(!e.alive && e.state === 'dead', `alive=${e.alive} state=${e.state}`);
});
test('posture break staggers, and staggered enemies take bonus damage', () => {
  const g = makeGame(), P = g.player;
  const e = addEnemy(g, 'bandit', 0, 1.6);
  const res = e.onHit({ damage: 1, posture: e.maxPosture + 1, dirX: 0, dirZ: 1 });
  assert(res === 'stagger' && e.state === 'stagger', `res=${res}`);
  const hp = e.hp;
  g.combat.playerHits(P, e, V(0, 1.2, 1.4), 'torso', { damage: 10, posture: 0, kind: 'light', reach: 2, arc: 1 });
  assert(near(hp - e.hp, 15), `damage ${hp - e.hp}`);
});

test('a travelling sword wave killing the last enemy after player death preserves defeat', () => {
  const g = makeGame(), P = g.player, e = addEnemy(g);
  const d = g.director = new Director(g);
  d.state = 'fight'; d.wave = 0; d.gameState = g.state = 'playing';
  let cameraMode;
  g.camera.setMode = mode => { cameraMode = mode; };
  const offDeath = bus.on('player:death', () => d.onPlayerDeath());
  try {
    assert(d.isLastKill(e), 'a living player can still clear the last enemy');
    g.combat.qi.push({ pos: V(0, 1, 0), prev: V(0, 1, 0), dir: V(0, 0, 1), speed: 32,
      life: 1, age: 0, hit: new Set(), owner: P, damage: 100, posture: 0, radius: .72 });
    P.hp = 1;
    g.combat.enemyHits(e, P, V(0, 1, 0), 'torso', { damage: 10, posture: 0, kind: 'enemy' });
    assert(!P.alive && d.state === 'defeat' && cameraMode === 'defeat', 'the enemy strike must begin defeat');
    g.combat.update(.1, .1);
    assert(!e.alive, 'the already launched wave must finish its target');
    assert(d.state === 'defeat' && cameraMode === 'defeat', 'a posthumous kill must not replace defeat with a clear or kill camera');
    d.update(4);
    assert(d.state === 'defeatWait' && g.state === 'defeat', 'the normal retry screen must remain reachable');
  } finally { offDeath(); }
});

// ------------------------------------------------------------------------------------------------ input
test('retrying an arena removes airborne and stuck arrows and disposes their visuals', () => {
  const g = makeGame(); g.spawn = { x: 0, z: 0, yaw: 0 };
  let disposed = 0;
  g.combat.qi.push({});
  g.combat.arrows.push({ mesh: { dispose() { disposed++; } } }, { stuck: 2, mesh: { dispose() { disposed++; } } });
  Game.prototype.resetArena.call(g);
  assert(g.combat.qi.length === 0 && g.combat.arrows.length === 0, 'old projectiles must not enter a retried wave');
  assert(disposed === 2, 'both airborne and grounded arrow visuals must be released');
});

test('retrying during an execution clears cinematic invulnerability and the pinned target', () => {
  const g = makeGame(), P = g.player;
  g.spawn = { x: 0, z: 0, yaw: 0 };
  const target = addEnemy(g); P.startExecute(target);
  assert(P.invulnerable && P.execTarget === target, 'execution must protect its cinematic');
  Game.prototype.resetArena.call(g);
  assert(!P.invulnerable && !P.execTarget && !P.execCounter, 'a restarted fight must release execution state');
  const attacker = addEnemy(g, 'archer');
  const hp = P.hp;
  g.combat._arrowHits({ pos: V(0, 1, 0), vel: V(0, 0, -10), owner: attacker }, P);
  assert(P.hp < hp, 'the revived player must be vulnerable to the next fight');
});

test('returning to title from pause clears suspension and queued input before the next start', () => {
  const g = makeGame();
  g.spawn = { x: 0, z: 0, yaw: 0 }; g.input = new Input(null); g.paused = true; g.combat.paused = true;
  g.app.time.scale = 0; g.app.time.setScale = k => { g.app.time.scale = k; };
  g.resetArena = () => Game.prototype.resetArena.call(g); g.clearInput = () => Game.prototype.clearInput.call(g);
  g.player.buf.light = g.player.clock; g.input._edge('light', true); g.input.update(DT);
  const d = new Director(g);
  d.toTitle();
  assert(!g.paused && !g.combat.paused, 'the title must not inherit the previous pause');
  assert(g.app.time.scale === 1, 'the title must restore simulation speed immediately');
  assert(!g.player.want('light') && !g.input.b.light.down && !g.input.b.light.pressed, 'the new run must not inherit a queued sword');
  d.begin();
  assert(g.state === 'playing' && !g.paused && d.state === 'prewave', 'starting again must be playable immediately');
});

function withDesktopInput(fn) {
  const oldWindow = globalThis.window, oldDocument = globalThis.document;
  const events = { addEventListener() {}, removeEventListener() {} };
  globalThis.window = events; globalThis.document = { ...events, pointerLockElement: null };
  const inp = new Input({ ...events, focus() {} });
  const key = (code) => ({ code, repeat: false, preventDefault() {} });
  try { fn(inp, key); }
  finally {
    inp.dispose();
    if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
    if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
  }
}

test('desktop aliases: releasing J keeps a held mouse attack, releasing one Shift keeps sprinting', () => {
  withDesktopInput((inp, key) => {
    inp._onKeyDown(key('KeyJ')); inp.update(DT);
    inp._onMouseDown({ button: 0 }); inp.update(DT);
    inp._onKeyUp(key('KeyJ')); inp.update(DT);
    assert(inp.b.light.down && !inp.b.light.released, 'releasing J must preserve a held left mouse button');
    inp._onMouseUp({ button: 0 }); inp.update(DT);
    assert(!inp.b.light.down && inp.b.light.released, 'the final attack source releases normally');
    inp._onKeyDown(key('ShiftLeft')); inp._onKeyDown(key('ShiftRight')); inp.update(DT);
    inp._onKeyUp(key('ShiftLeft')); inp.update(DT);
    assert(inp.b.sprint.down && !inp.b.sprint.released, 'right Shift must keep sprinting');
  });
});

test('desktop pause/blur clears pending strikes and camera motion before the next frame', () => {
  withDesktopInput((inp, key) => {
    inp._onKeyDown(key('KeyW')); inp._onKeyDown(key('KeyK')); inp.update(DT);
    inp.locked = true;
    inp._onKeyDown(key('KeyJ'));
    inp._onMouseMove({ movementX: 120, movementY: 80 });
    inp._onWheel({ deltaY: 1, preventDefault() {} });
    inp._onBlur();
    assert(!inp.b.block.down && !inp.b.light.pressed && inp.move.lengthSq() === 0, 'clear must take effect immediately');
    inp.update(DT);
    assert(!inp.b.light.down && !inp.b.light.pressed && !inp.anyPressed, 'no strike may replay after blur');
    assert(inp.b.block.released && inp.move.lengthSq() === 0, 'clear must release the guard and movement');
    assert(inp.look.lengthSq() === 0 && inp.zoom === 0, 'old look and wheel deltas must not move the resumed camera');
    inp._onKeyDown(key('KeyJ')); inp.update(DT);
    assert(inp.b.light.down && inp.b.light.pressed, 'a fresh press after resume must work');
  });
});

test('gamepad aliases combine trigger/button sources and disconnect releases held actions', () => {
  const nav = globalThis.navigator;
  const descriptor = Object.getOwnPropertyDescriptor(nav, 'getGamepads');
  let pads = [{ connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })) }];
  Object.defineProperty(nav, 'getGamepads', { configurable: true, value: () => pads });
  const inp = new Input(null);
  try {
    pads[0].buttons[3].pressed = true; inp.update(DT);
    assert(inp.b.heavy.down && inp.b.heavy.pressed, 'Y must charge even when RT is up');
    inp.update(DT);
    assert(inp.b.heavy.down && !inp.b.heavy.pressed, 'holding Y must not repeat its press');
    pads[0].buttons[7].pressed = true; pads[0].buttons[3].pressed = false; inp.update(DT);
    assert(inp.b.heavy.down && !inp.b.heavy.released, 'RT must keep the shared heavy action held');
    pads = []; inp.update(DT);
    assert(!inp.b.heavy.down && inp.b.heavy.released, 'disconnect must release the action');
  } finally {
    if (descriptor) Object.defineProperty(nav, 'getGamepads', descriptor); else delete nav.getGamepads;
  }
});

test('holding the gamepad pause button toggles once, then requires a new press to resume', () => {
  const nav = globalThis.navigator, descriptor = Object.getOwnPropertyDescriptor(nav, 'getGamepads');
  const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })) };
  Object.defineProperty(nav, 'getGamepads', { configurable: true, value: () => [pad] });
  const g = makeGame();
  g.input = new Input(null, { pointerLock: false }); g.state = 'playing'; g.paused = false;
  g.clearInput = () => Game.prototype.clearInput.call(g);
  g.setPaused = on => Game.prototype.setPaused.call(g, on);
  g.director.setGameState = state => { g.state = state; };
  const frame = () => { g.input.update(DT); Game.prototype._meta.call(g, g.input); };
  try {
    pad.buttons[9].pressed = true; frame();
    assert(g.paused, 'Start must pause the game');
    for (let i = 0; i < 10; i++) { frame(); assert(g.paused, 'a held Start must not unpause on the following frame'); }
    pad.buttons[9].pressed = false; frame();
    assert(g.paused, 'releasing Start does not resume');
    pad.buttons[9].pressed = true; frame();
    assert(!g.paused, 'a fresh Start press resumes');
    for (let i = 0; i < 10; i++) { frame(); assert(!g.paused, 'holding the resume press must not pause again'); }
  } finally {
    g.input.dispose();
    if (descriptor) Object.defineProperty(nav, 'getGamepads', descriptor); else delete nav.getGamepads;
  }
});

test('cleared gamepad buttons and sticks stay idle until each returns to neutral', () => {
  const nav = globalThis.navigator, descriptor = Object.getOwnPropertyDescriptor(nav, 'getGamepads');
  const pad = { connected: true, mapping: 'standard', axes: [1, 0, 1, 0], buttons: Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })) };
  Object.defineProperty(nav, 'getGamepads', { configurable: true, value: () => [pad] });
  const inp = new Input(null);
  try {
    pad.buttons[2].pressed = true; inp.update(DT);
    assert(inp.b.light.down && inp.move.lengthSq() > 0 && inp.look.lengthSq() > 0);
    for (let i = 0; i < 5; i++) {
      inp.clear(); inp.update(DT);
      assert(!inp.b.light.down && !inp.b.light.pressed && !inp.anyPressed, 'clearing a modal must not synthesize a new sword press');
      assert(inp.move.lengthSq() === 0 && inp.look.lengthSq() === 0, 'held sticks must not leak into resumed movement or camera');
    }
    pad.buttons[2].pressed = false; pad.axes[0] = 0; inp.update(DT);
    pad.buttons[2].pressed = true; pad.axes[0] = 1; inp.update(DT);
    assert(inp.b.light.pressed && inp.move.lengthSq() > 0, 'released controls must work without waiting for the other stick');
    assert(inp.look.lengthSq() === 0, 'a still-held look stick stays suppressed');
    pad.axes[2] = 0; inp.update(DT); pad.axes[2] = 1; inp.update(DT);
    assert(inp.look.lengthSq() > 0, 'the look stick works after returning to centre');
  } finally {
    inp.dispose();
    if (descriptor) Object.defineProperty(nav, 'getGamepads', descriptor); else delete nav.getGamepads;
  }
});

test('touch source: held buttons give key edges, the stick moves, a drag looks (smoothed), clear releases', () => {
  const inp = new Input(null), T = inp.touch;
  T.hold('light', true); inp.update(DT);
  assert(inp.b.light.pressed && inp.b.light.down, 'light press edge');
  for (let i = 0; i < 20; i++) inp.update(DT);
  assert(inp.b.light.held > 0.3 && !inp.b.light.pressed, `held ${inp.b.light.held}`);   // long enough for the heavy charge
  T.hold('light', false); inp.update(DT);
  assert(inp.b.light.released && !inp.b.light.down, 'light release edge');
  T.setMove(0, 2); T.n = 1; inp.update(DT);
  assert(near(inp.move.y, 1) && inp.idle < 1e-9, `move ${inp.move.y} idle ${inp.idle}`);
  T.look(0.3, -0.1);
  let lx = 0, ly = 0;
  for (let i = 0; i < 60; i++) { inp.update(DT); lx += inp.look.x; ly += inp.look.y; inp.endFrame(); }
  assert(near(lx, 0.3, 1e-4) && near(ly, -0.1, 1e-4), `look ${lx} ${ly}`);
  T.hold('block', true); inp.update(DT);
  inp.clear(); inp.update(DT);
  assert(!inp.b.block.down && inp.b.block.released && inp.move.lengthSq() === 0, 'clear releases the guard and the stick');
});

test('authored qi width and damage are used by the real travelling-wave collision', () => {
  const g = makeGame();
  const direct = addEnemy(g, 'bandit', 0, 2);
  const outside = addEnemy(g, 'bandit', 1.6, 2);
  direct.hp = outside.hp = 100; direct.maxHp = outside.maxHp = 100;
  g.combat.qi.push({ pos: V(0,1,0), prev: V(0,1,0), dir: V(0,0,1), speed: 32, life: 1, age: 0, hit: new Set(), owner: g.player, damage: 23, posture: 0, radius: .72 });
  g.combat._updateQi(.1);
  assert(near(direct.hp, 77), `custom damage left ${direct.hp}`);
  assert(near(outside.hp, 100), `narrow wave reached side target: ${outside.hp}`);
});

// ------------------------------------------------------------------------------------------------ report
console.log(results.join('\n'));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
