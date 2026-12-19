import { mulberry32 } from '../core/noise.js';

export const SWORD_INSCRIPTIONS = [
  { id: 'chain', name: '连山', description: '轻剑连段后两式与空翻追斩的伤害提高。', effects: ['轻剑后段伤害 +20%', '轻剑后段伤害 +40%'] },
  { id: 'break', name: '破军', description: '重剑更易击破敌人架势。', effects: ['重剑架势伤害 +30%', '重剑架势伤害 +60%'] },
  { id: 'counter', name: '回锋', description: '识破与踏隙后有更充裕的反击时间。', effects: ['回锋窗口延长 0.3 秒', '回锋窗口延长 0.6 秒'] },
  { id: 'qi', name: '星河', description: '施展剑境后收回真气，更快再出下一剑。', effects: ['剑境释放后返还 15 真气', '剑境释放后返还 30 真气'] },
  { id: 'guard', name: '定息', description: '按住招架时更稳，普通格挡承受更少架势。', effects: ['格挡承受架势 -20%', '格挡承受架势 -40%'] },
  { id: 'dew', name: '饮露', description: '制敌后恢复气血，越战越从容。', effects: ['制敌恢复 4 气血', '制敌恢复 8 气血'] },
];

// One run owns its seed and ledger. Retrying a wave never creates a second reward.
export class SwordBuild {
  constructor(seed = Date.now()) { this.reset(seed); }
  reset(seed = this.seed) {
    this.seed = Number(seed) >>> 0;
    this._random = mulberry32(this.seed);
    this.levels = new Map();
    this.claimed = new Set();
    this.choices = [];
    this.pending = null;
    return this;
  }
  level(id) { return this.levels.get(id) ?? 0; }
  offer(wave) {
    if (wave === undefined || wave === null || wave === '') return [];
    const key = String(wave);
    if (this.claimed.has(key)) return [];
    if (!this.pending) {
      const available = SWORD_INSCRIPTIONS.filter(card => this.level(card.id) < 2);
      for (let i = available.length - 1; i > 0; i--) {
        const j = Math.floor(this._random() * (i + 1));
        [available[i], available[j]] = [available[j], available[i]];
      }
      if (!available.length) { this.claimed.add(key); return []; }
      this.pending = { wave: key, ids: available.slice(0, 3).map(card => card.id) };
    }
    return this.pending.ids.map(id => ({ ...SWORD_INSCRIPTIONS.find(card => card.id === id), level: this.level(id) + 1 }));
  }
  choose(id) {
    if (!this.pending?.ids.includes(id) || this.level(id) >= 2) return false;
    this.levels.set(id, this.level(id) + 1);
    this.claimed.add(this.pending.wave);
    this.choices.push(id);
    this.pending = null;
    return true;
  }
  // Only the seed and ordered picks are needed to reconstruct every draw, including a deferred one.
  replay(level, seed, choices) {
    this.reset(seed);
    return choices.every((id, i) => {
      this.offer(`${level}:${i + 1}`);
      return this.choose(id);
    });
  }
  snapshot() {
    return { levels: Object.fromEntries(this.levels), claimed: [...this.claimed],
      pending: this.pending ? { wave: this.pending.wave, ids: [...this.pending.ids] } : null };
  }
}
