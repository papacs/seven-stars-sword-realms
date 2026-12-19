import * as THREE from 'three';
import { bus } from '../core/bus.js';
import { SWORD_PATHS } from './sword-intent.js';
import './action-feedback.css';

// Read the real controller and confirmed combat events; no separate UI cooldowns.
export function createActionFeedback(app, game, root) {
  const P = game.player;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const dock = document.createElement('section');
  dock.className = 'ccombat'; dock.hidden = true;
  dock.setAttribute('aria-label', '招式与身法状态');
  const actions = [
    ['light', 'J', '斩', '连剑'], ['heavy', 'C', '破', '重剑'],
    ['block', 'K', '守', '招架'], ['dodge', 'SPACE', '闪', '身法'], ['lock', 'Q', '锁', '锁敌'],
  ];
  dock.innerHTML = `<div class="cstance"><i></i><span></span><small></small><div class="caction-meter"><b></b></div></div>
    <div class="cswordstatus"><kbd>E</kbd><span></span><i aria-hidden="true"><b></b></i><small></small></div>
    <div class="cseals"><small>共鸣 <b>0/3</b></small>${SWORD_PATHS.map(p => `<span data-seal="${p.id}" style="--sword:${p.color}"><kbd>${p.key}</kbd><i aria-hidden="true"></i>${p.name.slice(0, 1)}</span>`).join('')}<em>1 / 2 / 3 换势</em></div>
    <div class="ckeys">${actions.map(([action, key, glyph, label]) => `<div data-action="${action}"><b>${glyph}</b><span>${label}</span><kbd>${key}</kbd></div>`).join('')}</div>`;
  const timing = document.createElement('div'); timing.className = 'ctiming'; timing.hidden = true;
  timing.innerHTML = '<i aria-hidden="true"></i><div><b></b><span></span></div><small aria-hidden="true"></small><em aria-hidden="true"><b></b></em>';
  const hits = document.createElement('div'); hits.className = 'chits'; hits.setAttribute('aria-hidden', 'true');
  root.append(hits, dock, timing);
  const stance = dock.querySelector('.cstance'), name = stance.querySelector('span'), hint = stance.querySelector('small');
  const meter = stance.querySelector('.caction-meter');
  const swordStatus = dock.querySelector('.cswordstatus'), swordName = swordStatus.querySelector('span'), swordQi = swordStatus.querySelector('small');
  const seals = dock.querySelector('.cseals'), sealCount = seals.querySelector('small b');
  const sealMarks = SWORD_PATHS.map(p => [p, seals.querySelector(`[data-seal="${p.id}"]`)]);
  const timingIcon = timing.querySelector('i'), timingTitle = timing.querySelector('div b'), timingHint = timing.querySelector('div span'), timingTime = timing.querySelector('small');
  const keys = actions.map(([action]) => [action, dock.querySelector(`[data-action="${action}"]`)]);
  const marks = Array.from({ length: 6 }, () => {
    const el = document.createElement('div'); el.className = 'chit'; el.hidden = true;
    el.innerHTML = '<i></i><b></b><small></small>'; hits.append(el);
    return { el, number: el.querySelector('b'), label: el.querySelector('small'), pos: new THREE.Vector3(), age: 9 };
  });
  let next = 0, feedback = '', feedbackDetail = '', feedbackAge = 9, feedbackTone = 'gold';
  const threats = new Map();
  const offs = [], on = (event, fn) => offs.push(bus.on(event, fn));
  const canShow = () => game.state === 'playing' && !game.paused && !game.chapter?.modal && P.alive;
  function say(text, tone = 'gold', detail = '') { if (!canShow()) return; feedback = text; feedbackDetail = detail; feedbackAge = 0; feedbackTone = tone; }
  function hideFeedback() { feedbackAge = 9; timing.hidden = true; for (const m of marks) m.age = 9; }
  function clearFeedback() { threats.clear(); hideFeedback(); }
  on('enemy:telegraph', p => {
    if (!canShow()) return;
    const enemy = game.enemies.find(e => e.id === p.id);
    if (!enemy?.alive || !enemy.active || enemy.hidden) return;
    const strike = enemy.strike, shot = enemy.state === 'shoot' ? enemy.shot : null;
    if (!strike && !shot) return;
    const eta = shot ? ((enemy.clipMeta?.shootAt ?? enemy.clipMeta?.duration * .6) - enemy.clipT) / (enemy.clipSpeed || 1) : enemy.strikeETA();
    threats.set(p.id, { enemy, strike, shot, age: 0, initial: Math.max(.1, eta), unblockable: !!p.unblockable });
  });
  on('enemy:hit', p => {
    if (!canShow() || !p.pos) return;
    // Fan-shaped qi can hit one enemy several times in a frame: show one legible total.
    const same = marks.find(m => m.id === p.id && m.age < .1);
    const m = same ?? marks[next++ % marks.length];
    m.damage = (same ? m.damage : 0) + p.damage; m.id = p.id;
    m.pos.copy(p.pos); m.age = 0;
    m.el.dataset.heavy = String(!!p.heavy); m.el.dataset.kill = String(!!p.kill);
    m.number.textContent = p.execute ? '绝' : String(m.damage);
    m.label.textContent = p.kill ? '制敌' : p.heavy ? '重击' : '';
  });
  on('player:parry', p => { if (p.perfect) say('识破 · 借势回锋', 'jade'); });
  on('player:evade', p => { if (p.perfect) say('踏隙 · 借势回锋', 'jade'); });
  on('player:counter', () => say(game.swordArts?.intent.stars >= 7 ? '回锋 · 剑意已满' : '回锋 · 剑意 +1', 'jade', '真气 +12 · 守转为攻'));
  on('player:hurt', () => say('受击 · 闪避脱身', 'red'));
  on('enemy:posture', p => { if (p.broken !== false) say(game.input.touch.enabled ? '破势 · 靠近点斩追击' : '破势 · 靠近按 J 追击'); });
  on('chapter:modal', hideFeedback);
  on('game:state', p => { if (p.state === 'playing' || p.state === 'paused') hideFeedback(); else clearFeedback(); });
  on('player:death', clearFeedback);
  const projected = new THREE.Vector3();
  // The cue is tied to the actual swing/shot, so interruption or a sidestep removes it immediately.
  function updateTiming() {
    let nearest = null, best = Infinity;
    for (const [id, threat] of threats) {
      const e = threat.enemy, s = threat.strike;
      const live = e.active && e.alive && !e.hidden && threat.age < 1.5 && (threat.shot
        ? e.state === 'shoot' && e.shot === threat.shot && !e.shot.fired
        : e.state === 'attack' && e.strike === s && !e.hitSet.has(P));
      if (!live) { threats.delete(id); continue; }
      const eta = threat.shot ? ((e.clipMeta?.shootAt ?? e.clipMeta?.duration * .6) - e.clipT) / (e.clipSpeed || 1) : e.strikeETA();
      if (eta < 0) { threats.delete(id); continue; }
      const distance = P.distTo(e);
      if (distance > (threat.shot ? 23 : s.reach + 1.8) || Math.abs(e.angleTo(P)) > (s?.arc ?? 1) + .6) continue;
      const score = eta + distance * .02;
      if (score < best) { nearest = threat; nearest.eta = eta; best = score; }
    }
    const remaining = P.counterRemaining ?? 0;
    // An imminent second attacker takes priority over the invitation to counter.
    const threat = nearest && (remaining <= 0 || nearest.eta < .25) ? nearest : null;
    timing.hidden = !threat && remaining <= 0;
    if (timing.hidden) return;
    const touch = game.input.touch.enabled;
    if (threat) {
      const e = threat.enemy, dx = e.pos.x - P.pos.x, dz = e.pos.z - P.pos.z;
      const heading = game.camera.heading, right = -Math.cos(heading) * dx + Math.sin(heading) * dz, forward = Math.sin(heading) * dx + Math.cos(heading) * dz;
      const sector = (Math.round(Math.atan2(right, forward) / (Math.PI / 4)) + 8) % 8;
      const facing = (Math.sin(P.yaw) * dx + Math.cos(P.yaw) * dz) / Math.max(.01, Math.hypot(dx, dz)) > -.25;
      const evade = threat.unblockable || !facing;
      timing.dataset.kind = evade ? 'danger' : 'guard';
      timing.classList.toggle('imminent', !threat.shot && threat.eta <= .15);
      timingIcon.textContent = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][sector];
      timingTitle.textContent = `${['前方', '右前', '右侧', '右后', '身后', '左后', '左侧', '左前'][sector]} · ${threat.shot ? e.kind === 'archer' ? '弓手蓄势' : '远招蓄势' : threat.unblockable ? '重击来袭' : '刀锋将至'}`;
      timingHint.textContent = evade ? `${touch ? '点「闪」' : 'Space 闪避'} · ${threat.unblockable ? '不可招架' : '转身后可招架'}`
        : threat.shot ? `${touch ? '按住「格」' : 'K / 右键 按住防守'} · 或侧闪避开`
        : `${touch ? '点「格」' : 'K / 右键'} · ${threat.eta <= .15 ? '此刻招架' : '看准落剑时机'}`;
      timingTime.textContent = threat.shot ? '蓄势' : threat.eta <= .15 ? '将至' : '见招';
      timing.style.setProperty('--timing', Math.min(1, Math.max(0, 1 - threat.eta / threat.initial)));
    } else {
      timing.dataset.kind = 'counter'; timing.classList.remove('imminent'); timingIcon.textContent = '锋';
      timingTitle.textContent = '借势回锋 · 破绽已开';
      timingHint.textContent = touch ? '点「斩」追击 · 命中凝聚剑意' : 'J / 左键追击 · C 重剑反击';
      timingTime.textContent = `${remaining.toFixed(1)}s`;
      timing.style.setProperty('--timing', Math.min(1, remaining / (P.counterDuration || 1.6)));
    }
  }
  let tick = 0, lastStatus = '';
  const system = {
    update(dt, t, a, rawDt = dt) {
      const visible = canShow(); dock.hidden = !visible; hits.hidden = !visible;
      if (!visible) { timing.hidden = true; return; }
      feedbackAge += rawDt;
      for (const threat of threats.values()) threat.age += dt;
      for (const m of marks) {
        m.age += dt;
        if (m.age >= .7) {
          if (!m.el.hidden) m.el.hidden = true;
          continue;
        }
        projected.copy(m.pos).project(app.camera);
        m.el.hidden = projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > .96 || Math.abs(projected.y) > .94;
        if (m.el.hidden) continue;
        m.el.style.left = `${(projected.x * .5 + .5) * 100}%`;
        m.el.style.top = `${(-projected.y * .5 + .5) * 100}%`;
        m.el.style.opacity = String(Math.min(1, (.7 - m.age) * 5));
        m.el.style.transform = reducedMotion.matches ? 'translate(-50%, -50%)'
          : `translate(-50%, calc(-50% - ${m.age * 38}px)) scale(${1 + Math.max(0, .12 - m.age) * 2})`;
      }
      tick += rawDt; if (tick < .04) return; tick = 0;
      updateTiming();
      const intent = game.swordArts?.intent, path = SWORD_PATHS.find(p => p.id === intent?.path);
      const status = path ? `${path.id}/${P.focus}/${intent.stars}/${[...intent.seals]}` : '';
      if (swordStatus.hidden === !!path) swordStatus.hidden = !path;
      if (path && lastStatus !== status) {
        swordStatus.style.setProperty('--sword', path.color);
        swordStatus.style.setProperty('--qi', Math.min(1, P.focus / 100));
        swordStatus.classList.toggle('ready', P.focus >= 100);
        swordName.textContent = path.art;
        swordQi.textContent = `${Math.floor(P.focus)}% · ✦ ${intent.stars}/7`;
        swordStatus.setAttribute('aria-label', `${path.art}，真气 ${Math.floor(P.focus)}%，剑意 ${intent.stars} 星`);
        sealCount.textContent = `${intent.seals.size}/3`;
        for (const [p, mark] of sealMarks) {
          mark.classList.toggle('selected', p.id === intent.path);
          mark.classList.toggle('sealed', intent.seals.has(p.id));
        }
        const changePath = game.input.touch.enabled ? '点「剑路」换势' : '按 1、2、3 换剑路';
        seals.setAttribute('aria-label', `三路共鸣 ${intent.seals.size}/3，当前${path.name}。${changePath}`);
      }
      lastStatus = status;
      const state = P.state, meta = P.clipMeta;
      const assist = game.easyCombat && (P.inCombat || P.autoTarget || ['intro','fight'].includes(game.director.state));
      let text = assist ? (game.input.touch.enabled ? '长按「斩」连招' : '长按左键 / J 连招') : '从容行剑';
      let detail = assist ? '满气命中两剑接剑境 · 空格闪避' : '按下出剑 · 长按转蓄力', tone = 'quiet', progress = null;
      if (state === 'attack') {
        text = P.clip === 'heavy' ? '重剑 · 破阵' : P.clip === 'thrust' ? '追身 · 刺' : `连剑 · ${['一', '二', '三', '四'][Math.max(0, P.comboIdx)] ?? '终'}式`;
        const combo = meta?.combo;
        const open = combo && P.clipT >= combo[0] && P.clipT <= combo[1];
        detail = open ? '连剑可接 · 再按 J' : '行剑中'; tone = open ? 'gold' : 'quiet';
        if (P.strike?.riposte && P.counterRemaining > 0 && P.strike.counterWindow === P.counterWindow) { text = '回锋 · 剑出'; tone = 'jade'; }
      } else if (state === 'charge') {
        progress = Math.min(1, P.chargeT / .75); text = progress >= 1 ? '蓄势已满' : '凝神 · 蓄势';
        detail = '松手劈斩 · Space 撤步'; tone = 'gold';
      } else if (state === 'dodge') {
        const cancel = meta?.cancel ?? .4;
        progress = Math.min(1, P.clipT / cancel); text = progress >= 1 ? '身法可接' : '踏风 · 闪身';
        detail = progress >= 1 ? 'J 追身 · Space 连闪' : '收势中'; tone = 'jade';
      } else if (state === 'block' || state === 'parry') {
        text = state === 'parry' ? '借势 · 反击' : '守势 · 招架'; detail = '落剑瞬间按 K 识破'; tone = 'jade';
      } else if (state === 'special') {
        text = '剑境 · 释放'; detail = '剑意随锋而出'; tone = 'gold';
      } else if (state === 'react') {
        text = '受击 · 收势'; detail = '稍后可闪避脱身'; tone = 'red';
      } else if (P.lock?.alive) {
        text = '锁敌 · 已定'; detail = 'Q 解锁 · B 视角归位';
      } else if (P.sprinting) {
        text = '轻功 · 疾行'; detail = 'J 追身出剑';
      }
      if (P.autoChain && state !== 'special') {
        if (state === 'loco') text = '追身 · 近敌';
        detail = '连招中 · 松手停追 · 空格闪避'; tone = 'jade';
      }
      if (feedbackAge < 1.1) { text = feedback; tone = feedbackTone; if (feedbackDetail) detail = feedbackDetail; }
      if (name.textContent !== text) name.textContent = text;
      if (hint.textContent !== detail) hint.textContent = detail;
      if (stance.dataset.tone !== tone) stance.dataset.tone = tone;
      if (meter.hidden !== (progress === null)) meter.hidden = progress === null;
      if (progress !== null) meter.style.setProperty('--progress', progress);
      for (const [action, el] of keys) {
        const active = action === 'light' ? state === 'attack' && P.clip !== 'heavy'
          : action === 'heavy' ? state === 'charge' || P.clip === 'heavy' && state === 'attack'
          : action === 'block' ? state === 'block' || state === 'parry'
          : action === 'dodge' ? state === 'dodge' : !!P.lock?.alive;
        el.classList.toggle('active', active || game.input.b[action].down);
      }
    },
    dispose() { offs.forEach(off => off()); dock.remove(); hits.remove(); timing.remove(); app.remove(system); },
  };
  app.add(system);
  return system;
}
