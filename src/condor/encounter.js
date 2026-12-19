import { bus } from '../core/bus.js';
import { LEVEL } from '../levels/index.js';
import { BattleRecord, RunRecord, SCORE_RULES } from './battle-record.js';
import { storyHint } from './story.js';

const TRIALS = [
  { label: '精准招架一次', hint: '敌刃将落时按 K，识破来势', event: 'parry' },
  { label: '施展一次剑境', hint: '击中、招架积气，满气按 E', event: 'art' },
  { label: '完成一次极限闪避', hint: '红色重击将至时按 Space', event: 'evade' },
  { label: '完成一次借势回锋', hint: '识破或踏隙后，接近按 J 回锋', event: 'counter' },
];

export class Encounter extends BattleRecord {
  constructor(index, title, now) {
    super(now);
    this.index = index; this.title = title; this.trial = TRIALS[(index - 1) % TRIALS.length];
    this.complete = false;
  }
  record(event, amount = 1) {
    if (!super.record(event, amount)) return false;
    if (this.complete || event !== this.trial.event) return false;
    this.complete = true; return true;
  }
  result(now) {
    return { title: this.damage === 0 ? '无伤破阵' : this.parries + this.evades >= 2 ? '见招拆招' : '破阵而出',
      ...super.result(now), complete: this.complete };
  }
}

// Optional combat experiments teach timing without blocking the story.
export function createEncounterExperience(app, game, root) {
  const level = app.level ?? LEVEL, storageKey = 'wx.battle-records.v1';
  let saved = {}, storedLocally = true;
  try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch { storedLocally = false; }
  const records = new RunRecord(saved);
  const panel = document.createElement('section'); panel.className = 'cencounter'; panel.hidden = true;
  panel.innerHTML = '<small>本场试招 · 额外剑意 +2 / 真气 +30</small><b></b><p></p><span></span>';
  const rewardText = panel.querySelector('small'), trialTitle = panel.querySelector('b'), hintText = panel.querySelector('p'), remainingText = panel.querySelector('span');
  const result = document.createElement('section'); result.className = 'cresult'; result.hidden = true;
  result.setAttribute('role', 'status');
  root.append(panel, result);
  let current = null, summaryTime = 0, refresh = 0, rewardedWave = 0, rewardedThisAttempt = false;
  function record(event, amount) {
    if (!current || game.state !== 'playing' || game.chapter?.modal || !game.player.alive) return;
    if (current.record(event, amount)) {
      if (rewardedWave !== current.index) {
        rewardedWave = current.index; rewardedThisAttempt = true;
        game.swordArts.earn(2, '试招有成'); game.player.gainFocus(30);
      }
      panel.classList.add('complete'); bus.emit('ui:sfx', { kind: 'seal' });
    }
  }
  bus.on('wave:start', p => {
    current = new Encounter(p.index, p.title, game.time); summaryTime = 0; rewardedThisAttempt = false;
    panel.classList.remove('complete'); result.hidden = true;
  });
  bus.on('player:parry', p => { if (p.perfect) record('parry'); });
  bus.on('player:evade', p => { if (p.perfect) record('evade'); });
  bus.on('player:counter', () => record('counter'));
  bus.on('sword:art', () => record('art'));
  bus.on('enemy:death', () => record('kill'));
  bus.on('player:hurt', p => record('hurt', p.damage));
  bus.on('wave:clear', ({ index } = {}) => {
    if (!current || index !== undefined && index !== current.index) return;
    const s = current.result(game.time);
    const { best, improved } = records.record(level.id, current.index, s);
    if (improved) try { localStorage.setItem(storageKey, JSON.stringify(records.bests)); storedLocally = true; } catch { storedLocally = false; }
    const gap = best.score - s.score;
    const trialSummary = s.complete ? (rewardedThisAttempt ? '试招已成 · 带着新的剑意继续前行' : '试招再成 · 本场奖励已领') : '下场试试招架与闪避，借来势凝成剑意';
    result.dataset.rank = s.rank; result.dataset.score = String(s.score);
    result.innerHTML = `<small>${current.title} · 战斗小结</small><h2><span class="cbattle-rank">${s.rank}</span> · ${s.title}</h2><p class="cbattle-score" title="${SCORE_RULES}"><b>${s.score}</b> 分 · ${improved ? '刷新最佳' : gap ? `距最佳 ${gap} 分` : '追平最佳'}</p><div><b>${s.seconds}<i>用时 / 秒</i></b><b>${s.parries}<i>精准招架</i></b><b>${s.evades}<i>极限闪避</i></b></div><p class="ccounter-result">借势回锋 <b>${s.counters}</b> 次 · 受到伤害 ${Math.round(s.damage)}<br>剑境 ${s.arts} 次 · 制敌 ${s.kills} 人</p><p class="cbattle-best">${level.title} · 第 ${current.index} 场<br>${storedLocally ? '本机本场最佳' : '本次本场最佳（未保存）'} ${best.rank} · ${best.score} 分<br>受伤少、回锋多、用时快可提高评分</p><p>${trialSummary}</p>`;
    current = null; summaryTime = 7;
  });
  // Manual retries keep resources, so keep the paid trial too. A real defeat offers the teaching bonus again.
  bus.on('player:death', () => { current = null; summaryTime = 0; rewardedWave = 0; });
  bus.on('game:state', p => { if (p.state === 'title') { current = null; summaryTime = 0; rewardedWave = 0; } });
  app.add({ update(dt, t, a, raw = dt) {
    const visible = game.state === 'playing' && !game.paused && !game.chapter?.modal;
    panel.hidden = !visible || !current;
    result.hidden = !visible || summaryTime <= 0;
    if (visible) summaryTime = Math.max(0, summaryTime - raw);
    refresh += raw; if (!current || refresh < .2) return; refresh = 0;
    const reward = rewardedWave === current.index && !rewardedThisAttempt ? '本场试招 · 奖励已领，可继续练习' : '本场试招 · 额外剑意 +2 / 真气 +30';
    const title = current.complete ? (rewardedThisAttempt ? '试招有成 · 已获奖励' : '试招有成 · 奖励已领') : current.trial.label;
    const hint = current.complete ? (rewardedThisAttempt ? '剑意 +2 · 真气 +30' : '本次练习已达成，重来不重复领取') : storyHint(current.trial.hint, game.input?.touch?.enabled);
    const remaining = game.enemies.filter(e => e.active && e.alive).length + game.director.pending.length;
    const status = `${current.title} · 余敌 ${remaining}`;
    if (rewardText.textContent !== reward) rewardText.textContent = reward;
    if (trialTitle.textContent !== title) trialTitle.textContent = title;
    if (hintText.textContent !== hint) hintText.textContent = hint;
    if (remainingText.textContent !== status) remainingText.textContent = status;
  } });
}
