const FIELDS = { parry: 'parries', evade: 'evades', counter: 'counters', kill: 'kills', hurt: 'damage', art: 'arts' };
const STATS = ['seconds', 'parries', 'evades', 'counters', 'kills', 'damage', 'arts'];
const RECORD_KEY = /^[a-z][a-z0-9_-]*:[1-9]\d*$/;

export const SCORE_RULES = '基础 1000 分；制敌 +50；受伤每点 -8；每模拟秒 -2；回锋 +100、招架 +40、极闪 +30、剑境 +25，技巧合计最多 +400。';

export function scoreBattle(stats) {
  const technique = Math.min(400, stats.counters * 100 + stats.parries * 40 + stats.evades * 30 + stats.arts * 25);
  const score = Math.max(0, Math.round(1000 + stats.kills * 50 + technique - stats.damage * 8 - stats.seconds * 2));
  return { score, rank: score >= 1200 ? 'S' : score >= 1000 ? 'A' : score >= 700 ? 'B' : 'C' };
}

// A battle uses the game's simulation clock; pauses and dialogue do not cost points.
export class BattleRecord {
  constructor(now = 0) {
    this.start = now;
    this.parries = this.evades = this.counters = this.kills = this.damage = this.arts = 0;
  }
  record(event, amount = 1) {
    const field = FIELDS[event];
    if (!field || !Number.isFinite(amount) || amount <= 0) return false;
    this[field] += amount; return true;
  }
  result(now) {
    const stats = { seconds: Math.max(0, Math.round(now - this.start)), parries: this.parries, evades: this.evades,
      counters: this.counters, kills: this.kills, damage: this.damage, arts: this.arts };
    return { ...stats, ...scoreBattle(stats) };
  }
}

function cleanResult(value) {
  if (!value || !STATS.every(key => Number.isFinite(value[key]) && value[key] >= 0)) return null;
  const stats = Object.fromEntries(STATS.map(key => [key, value[key]]));
  const scored = scoreBattle(stats);
  return Number.isFinite(scored.score) ? { ...stats, ...scored } : null;
}

// One local best per map and wave, never a cumulative score or a global leaderboard.
export class RunRecord {
  constructor(saved = {}) {
    this.bests = Object.create(null);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;
    for (const [key, value] of Object.entries(saved)) {
      const result = RECORD_KEY.test(key) && cleanResult(value);
      if (result) this.bests[key] = result;
    }
  }
  best(level, wave) { return this.bests[`${level}:${wave}`] ?? null; }
  record(level, wave, value) {
    const key = `${level}:${wave}`, result = cleanResult(value);
    if (!RECORD_KEY.test(key) || !result) return { best: null, improved: false };
    const previous = this.bests[key];
    const improved = !previous || result.score > previous.score || result.score === previous.score && (
      result.damage < previous.damage || result.damage === previous.damage && (
        result.counters > previous.counters || result.counters === previous.counters && result.seconds < previous.seconds));
    if (improved) this.bests[key] = result;
    return { best: this.bests[key], improved };
  }
}
