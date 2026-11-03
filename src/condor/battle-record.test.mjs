import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BattleRecord, RunRecord, scoreBattle } from './battle-record.js';

const stats = (extra = {}) => ({ seconds: 40, parries: 2, evades: 1, counters: 1, kills: 2, damage: 20, arts: 1, ...extra });

test('battle scoring counts confirmed actions and elapsed simulation seconds only', () => {
  const battle = new BattleRecord(10);
  for (const event of ['parry', 'parry', 'evade', 'counter', 'kill', 'kill', 'art']) battle.record(event);
  battle.record('hurt', 20);
  assert.deepEqual(battle.result(50), { ...stats(), score: 1095, rank: 'A' });
  assert.deepEqual(battle.result(50), battle.result(50), 'wall-clock time cannot change the same sim-time result');
  assert.equal(battle.result(9).seconds, 0);
  assert.equal(battle.record('hurt', -9), false);
  assert.equal(battle.record('counter', NaN), false);
  assert.equal(battle.record('unconfirmed'), false);
});

test('less damage, more counters and faster clears improve scores; technique farming is bounded', () => {
  const base = scoreBattle(stats()).score;
  assert.ok(scoreBattle(stats({ damage: 19 })).score > base);
  assert.ok(scoreBattle(stats({ counters: 2 })).score > base);
  assert.ok(scoreBattle(stats({ seconds: 39 })).score > base);
  assert.equal(scoreBattle(stats({ counters: 40 })).score, scoreBattle(stats({ counters: 400 })).score);
  assert.equal(scoreBattle(stats({ damage: 1000 })).score, 0);
  for (const [damage, rank] of [[0, 'S'], [20, 'A'], [55, 'B'], [90, 'C']]) assert.equal(scoreBattle(stats({ damage })).rank, rank);
});

test('map and wave bests do not accumulate across duplicate clear events or retries', () => {
  const run = new RunRecord(), value = stats();
  assert.equal(run.record('niujia', 1, value).improved, true);
  const first = JSON.stringify(run.bests);
  assert.equal(run.record('niujia', 1, value).improved, false);
  assert.equal(run.record('niujia', 1, stats({ damage: 30 })).improved, false);
  assert.equal(JSON.stringify(run.bests), first);
  assert.equal(run.best('niujia', 2), null);
  assert.equal(run.best('bamboo', 1), null);
  run.record('bamboo', 1, stats({ damage: 0 }));
  assert.equal(run.best('niujia', 1).score, 1095);
  assert.equal(run.record('niujia', 1, stats({ damage: 0 })).improved, true);
  assert.ok(run.best('niujia', 1).score > 1095);
});

test('local best snapshots round-trip and corrupted browser data cannot become a record', () => {
  const original = new RunRecord(); original.record('niujia', 1, stats());
  const saved = JSON.parse(JSON.stringify(original.bests));
  saved['niujia:1'].score = 999999;
  saved['niujia:2'] = { score: 999999 };
  saved['niujia:3'] = stats({ damage: -1 });
  saved['invalid:0'] = stats(); saved['<script>:1'] = stats();
  const restored = new RunRecord(saved);
  assert.deepEqual(restored.best('niujia', 1), original.best('niujia', 1));
  assert.equal(Object.keys(restored.bests).length, 1);
  assert.equal(restored.record('niujia', 0, stats()).improved, false);
  assert.equal(restored.record('niujia', 2, stats({ seconds: Infinity })).improved, false);
  assert.equal(Object.keys(new RunRecord(null).bests).length, 0);
});
