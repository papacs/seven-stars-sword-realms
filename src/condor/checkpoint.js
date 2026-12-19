import { SWORD_PATHS } from './sword-intent.js';
import { SwordBuild } from './sword-build.js';
import { MYSTERY_CLUES } from './mystery.js';
import { OBJECTIVES } from './story.js';

// A fight is saved just before startWave, including before the opening gift.
// Nothing earned or spent inside a half-finished fight can leak into the next attempt.
export const BATTLE_STAGES = ['ambush', 'reinforcements', 'duel'];
export const rewardsAt = stage => ['meeting', 'ambush'].includes(stage) ? 0
  : ['evidence', 'reinforcements'].includes(stage) ? 1 : 2;

const isPath = id => SWORD_PATHS.some(p => p.id === id);
const distinct = (ids, max, valid) => Array.isArray(ids) && ids.length <= max &&
  new Set(ids).size === ids.length && ids.every(valid);

export function validCheckpoint(data, maxHp) {
  if (!data || typeof data.stage !== 'string' || !Object.hasOwn(OBJECTIVES, data.stage)) return false;
  const { stage, route, clues, seed, choices, hp, focus, stars, path, seals, x, z, yaw } = data;
  if (stage === 'meeting' ? route !== null : !['aid', 'pursue'].includes(route)) return false;
  if (!distinct(clues, 3, id => MYSTERY_CLUES.some(c => c.id === id)) ||
      (clues.includes('bell') && !clues.includes('stele'))) return false;
  if (!isPath(path) || !distinct(seals, 2, isPath) || !Number.isInteger(stars) || stars < 0 || stars > 7) return false;
  if (![hp, focus, x, z, yaw].every(Number.isFinite) || hp <= 0 || hp > maxHp || focus < 0 || focus > 100 ||
      Math.hypot(x, z) > 72.01 || Math.abs(yaw) > 1e6) return false;
  if ((seed >>> 0) !== seed || !Array.isArray(choices) || choices.length > rewardsAt(stage)) return false;
  // Replay the actual draft. A forged level, invalid card or unearned wave is never applied.
  return new SwordBuild(seed).replay('niujia', seed, choices);
}

export function captureCheckpoint(game, previous = null) {
  const { quest: { stage, route }, mystery } = game.chapter;
  const { player, swordBuild, swordArts: { intent } } = game;
  const choices = [...swordBuild.choices];
  // A deferred inscription may be claimed mid-fight. Save the choice, not the live combat stats.
  if (previous?.stage === stage && BATTLE_STAGES.includes(stage)) {
    return { ...previous, choices, path: intent.path };
  }
  return { stage, route, clues: [...mystery.discoveries], seed: swordBuild.seed, choices,
    hp: player.hp, focus: player.focus, x: player.pos.x, z: player.pos.z, yaw: player.yaw,
    stars: intent.stars, path: intent.path, seals: [...intent.seals] };
}

export function storySlot(params, maxHp) {
  // QA, recording and scripted starts must never overwrite a player's run.
  const test = ['verify', 'harness', 'demo', 'record', 'state', 'wave'].some(key => params.has(key));
  if (test && params.get('checkpoint') !== '1') return null;
  const key = test ? 'wx.niujia.test.v1' : 'wx.niujia.v1';
  let current = null;
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (validCheckpoint(data, maxHp)) current = data;
  } catch { /* Corrupt or unavailable storage must not block starting a new game. */ }
  return {
    get current() { return current; },
    save(data) {
      current = data;
      try { localStorage.setItem(key, JSON.stringify(data)); return true; }
      catch { return false; }
    },
  };
}
