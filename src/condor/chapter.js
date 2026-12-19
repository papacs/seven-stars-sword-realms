import * as THREE from 'three';
import { Actor } from '../game/actor.js';
import { bus } from '../core/bus.js';
import { lamps } from '../core/lamps.js';
import { CondorQuest, OBJECTIVES, storyHint } from './story.js';
import { LEVEL, markCleared } from '../levels/index.js';
import { createVillageGate } from './gate.js';
import { createSwordArts } from './sword-arts.js';
import { createSoundPanel } from './sound-panel.js';
import { swordManual } from './sword-manual.js';
import { createExperienceQA } from './experience-qa.js';
import { createEncounterExperience } from './encounter.js';
import { createSwordTitle } from './presentation.js';
import { BATTLE_STAGES, captureCheckpoint, rewardsAt, storySlot } from './checkpoint.js';
import { createApproach } from './approach.js';
import { Mystery, MYSTERY_CLUES, mysteryEnding } from './mystery.js';
import { createMysteryProps } from './mystery-props.js';
import { cycleDialogFocus, restoreDialogFocus } from '../ui/dialog-focus.js';
import './chapter.css';

export async function createCondorChapter(app, game) {
  const quest = new CondorQuest(), d = game.director, P = game.player;
  const mystery = new Mystery();
  const approach = createApproach(game);
  const chapter = game.chapter = { modal: false, quest, mystery, approach };
  const touch = game.input.touch.enabled;
  await createVillageGate(app);
  const relics = createMysteryProps(app);
  document.body.classList.add('condor-story');
  const ch = await game.makeCharacter({ kind: 'hero', seed: 701 });
  const npc = new Actor(game, ch, { id: 'guo', kind: 'hero', team: 0 });
  npc.place(-4.8, 1.5, 0.6); npc.ch.sword.setDrawn(false); npc.anim.setArmed?.(false);
  npc.setLocomotion(0, 0, 0, false);
  // The guest has a distinct muted robe; geometry, skinning and mocap stay with the upstream assets.
  npc.group.traverse(o => { if (o.isMesh && o.material) {
    const tint = m => { const c = m.clone(); if (c.color) c.color.multiply(new THREE.Color(0.7, 0.82, 0.78)); return c; };
    o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
  } });
  app.scene.add(npc.group);
  lamps.add({ pos: npc.pos.clone().add(new THREE.Vector3(0, 1.9, 1.3)), color: [1, 0.63, 0.32], weight: 4, flicker: 0.12 });
  lamps.add({ get: () => P.pos.clone().add(new THREE.Vector3(0, 1.7, 0)), color: [0.35, 0.52, 0.65], weight: 1.4 });
  const clue = new THREE.Vector3(LEVEL.layout.stele.x + 1.6, 0, LEVEL.layout.stele.z + 0.7);
  clue.y = game.heightAt(clue.x, clue.z);
  // A physical sealed letter on a rock: it stays in the world and can be approached from any angle.
  const paper = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.018, 0.26),
    new THREE.MeshStandardMaterial({ color: 0xc6b48a, roughness: 0.95, emissive: 0x231b09 }));
  paper.position.copy(clue).y += 0.3; paper.rotation.y = 0.4; app.scene.add(paper);
  const seal = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.022, 0.08), new THREE.MeshStandardMaterial({ color: 0x762c22, roughness: 0.85 }));
  seal.position.copy(paper.position).y += 0.02; app.scene.add(seal);
  const clueLamp = lamps.add({ pos: clue.clone().add(new THREE.Vector3(0, 0.6, 0)), color: [0.5, 0.65, 0.55], weight: 0 });

  const root = document.createElement('div'); root.id = 'condor';
  root.innerHTML = `<div class="cq" hidden><small>射雕 · 序章</small><h2></h2><p></p></div>
    <div class="cloc"><b>牛家村</b>临安府 · 庆元年间</div>
    <div class="ctarget" hidden></div><button class="cprompt" hidden></button>
    <button type="button" class="cguide" hidden><i aria-hidden="true">↑</i><span></span><em></em></button>
    <div class="cactions" hidden><button data-do="manual"><kbd>Z</kbd>剑谱</button><button data-do="interact"><kbd>X</kbd>交谈 / 察看</button><button data-do="camera"><kbd>B</kbd>视角归位</button><button data-do="audio">设置</button></div>
    <section class="cdialog" role="dialog" aria-label="江湖对话" aria-modal="true" hidden><div class="cdwrap"><div class="cdlabel">射雕英雄传 · 同人序章</div><div class="cdspeaker"></div><p class="cdtext"></p><div class="cdchoices"></div><span class="cdcount"></span></div></section>
    ${swordManual(touch)}

    <div class="ccredit">同人可玩序章 · 基于 jbang2004 开源《长风》 · 资源署名与许可见 CREDITS.md</div>`;
  document.body.append(root);
  const $ = s => root.querySelector(s);
  const bookWrap = $('.cmanual .cmwrap');
  bookWrap.insertAdjacentHTML('afterbegin', '<nav class="cbooknav" aria-label="剑谱章节"><button data-book="moves">剑招</button><button data-book="mystery">雨夜异闻</button><button data-book="close">合上剑谱</button></nav>');
  $('.cmanual .cmgrid').insertAdjacentHTML('afterend', `<section class="cmysterybook" aria-label="雨夜异闻"><header><small>拾遗 · 留意主路之外</small><h2>雨夜异闻 <span></span></h2><p>旧物未必会说真话。将听见的、看见的留在此处，再回头对照。</p></header><div class="cmysteryentries"></div></section>`);
  root.insertAdjacentHTML('beforeend', '<div class="cmysterynotice" role="status" hidden></div>');
  const dialog = $('.cdialog'), choices = $('.cdchoices'), panel = $('.cq'), marker = $('.ctarget'), prompt = $('.cprompt'), guide = $('.cguide');
  const guideArrow = guide.querySelector('i'), guideText = guide.querySelector('span'), guideAction = guide.querySelector('em');
  let pages = [], pageIndex = 0, after = null, started = false, manual = false, manualFocus = null, lastStage = '', wasLocked = false, endingDelay = 0;
  createSwordArts(app, game, root);
  createEncounterExperience(app, game, root);
  const sound = createSoundPanel(game, root, { isAllowed: () => started, open: modalOn, close: modalOff });
  let previewBoss = null;
  let discoveryTime = 0, bellReward = false;
  const slot = storySlot(app.params, P.maxHp);
  const saveStatus = document.createElement('span');
  saveStatus.className = 'csave-status'; saveStatus.setAttribute('role', 'status');
  panel.querySelector('small').append(saveStatus);
  let savedTime = 0;
  function save() {
    if (!slot || !started || !P.alive || bellReward) return;
    const stored = slot.save(captureCheckpoint(game, slot.current));
    saveStatus.textContent = stored ? '本机已存' : '仅本页保留';
    savedTime = stored ? 3 : 8;
  }
  bus.on('inscription:learned', save);
  bus.on('sword:path', save);
  bus.on('sword:art', () => { if (!BATTLE_STAGES.includes(quest.stage)) save(); });

  function renderJournal() {
    $('.cmysterybook h2 span').textContent = `${mystery.discoveries.size} / 3`;
    $('.cmysterybook header p').textContent = storyHint(mystery.nextClue?.hint ?? '三处异闻已齐。旧剑痕与藏纸上的剑路相合，纸边还留着半月缺口。先收在剑谱里，回头与主线线索对照。', game.input.touch.enabled);
    $('.cmysteryentries').replaceChildren(...MYSTERY_CLUES.map((entry, i) => {
      const found = mystery.discoveries.has(entry.id), article = document.createElement('article');
      article.classList.toggle('found', found);
      const label = document.createElement('small'); label.textContent = `${String(i + 1).padStart(2, '0')} · ${found ? '已记' : '待察'}`;
      const title = document.createElement('h3'); title.textContent = entry.id === 'bell' && !found ? '檐下铜铃' : entry.name;
      const text = document.createElement('p'); text.textContent = found ? entry.record : storyHint(entry.hint, game.input.touch.enabled);
      article.append(label, title, text); return article;
    }));
  }
  function foundRelic(id) {
    renderJournal();
    updateObjective();
    $('.cmysterynotice').textContent = mystery.complete ? '三处异闻已齐 · 可回铜铃旁听余声' : `${MYSTERY_CLUES.find(c => c.id === id).name} · 已记入剑谱异闻`;
    discoveryTime = 4;
    if (id === 'bell') bellReward = true;
    else save();
    bus.emit('ui:sfx', { kind: 'focus' });
  }
  renderJournal();

  function updateObjective() {
    let [title, text] = OBJECTIVES[quest.stage];
    if (quest.stage === 'complete') {
      title = `雨夜异闻 · ${mystery.discoveries.size} / 3`;
      text = mystery.nextClue?.hint ?? '三处异闻已齐 · 此夜谜局已破。可自由练剑，或按 Esc 前往其他演武地图。';
    }
    panel.querySelector('h2').textContent = title;
    if (game.easyCombat && quest.stage === 'ambush')
      text = touch ? '长按「斩」追击，满气命中两剑接剑境。滑到「闪」躲招。' : '长按左键或 J 追击，满气命中两剑接剑境。空格躲招。';
    if (quest.stage === 'meeting')
      text = touch ? '点「前往」走近灯下的郭啸天，再点提示交谈。' : '按 X 走近灯下的郭啸天，再按 X 交谈。';
    panel.querySelector('p').textContent = storyHint(text, touch);
    root.dataset.stage = quest.stage; root.dataset.route = quest.route ?? '';
  }
  function cinema(speaker, wide = false, focus = null) {
    if (focus) {
      game.camera.setMode('story', { pos: [focus.x + 2.3, focus.y + 1.2, focus.z + 2.3], target: focus.toArray(), blend: 3 });
      return;
    }
    const p = speaker === '丘处机' ? P.pos : speaker === '黑衣首领' && previewBoss ? previewBoss.pos : npc.pos;
    const other = speaker === '丘处机' ? npc.pos : P.pos;
    const dx = other.x - p.x, dz = other.z - p.z, len = Math.hypot(dx, dz) || 1;
    const x = dx / len, z = dz / len, dist = wide ? 5.1 : 3.0;
    game.camera.setMode('story', {
      pos: [p.x + x * dist + z * 1.6, p.y + 1.65, p.z + z * dist - x * 1.6],
      target: [p.x, p.y + 1.18, p.z], blend: 1.5,
    });
  }
  function modalOn() {
    wasLocked = game.input.locked;
    chapter.modal = true; game.input.clear(); game.input.exitLock();
    document.body.classList.add('condor-dialogue');
    bus.emit('chapter:modal', { open: true });
    prompt.hidden = true; marker.hidden = true; $('.cactions').hidden = true;
    app.pipeline?.fx?.letterbox?.(true); game.letterboxT = 0;
  }
  function modalOff() {
    chapter.modal = false; game.clearInput(); P.controlEnabled = !game.paused && game.state === 'playing';
    if (bellReward) { bellReward = false; P.gainFocus(35); game.swordArts.earn(2, '旧铃回响'); save(); }
    document.body.classList.remove('condor-dialogue');
    bus.emit('chapter:modal', { open: false });
    dialog.hidden = true; $('.cmanual').hidden = true;
    $('.caudiopanel').hidden = true;
    $('.cactions').hidden = false;
    app.pipeline?.fx?.letterbox?.(false);
    game.camera.setMode('follow', { heading: game.camera.heading, blend: 1.6 });
    updateObjective();
    if (wasLocked && !game.paused && game.state === 'playing') game.input.requestLock();
  }
  function showPage() {
    const page = pages[pageIndex];
    $('.cdspeaker').textContent = page.speaker;
    $('.cdtext').textContent = page.text;
    $('.cdcount').textContent = `${String(pageIndex + 1).padStart(2, '0')} / ${String(pages.length).padStart(2, '0')}`;
    choices.replaceChildren();
    cinema(page.speaker, page.wide, page.focus);
    const opts = page.choices ?? [{ label: pageIndex === pages.length - 1 ? '继续前行' : '继续', action: advance }];
    for (const opt of opts) {
      const button = document.createElement('button'); button.textContent = opt.label;
      if (opt.note) { const note = document.createElement('small'); note.textContent = opt.note; button.append(note); }
      button.onclick = () => { bus.emit('ui:sfx', { kind: 'seal' }); opt.action(); };
      choices.append(button);
    }
    choices.querySelector('button')?.focus({ preventScroll: true });
  }
  function advance() {
    if (pageIndex < pages.length - 1) { pageIndex++; showPage(); }
    else { const fn = after; after = null; modalOff(); fn?.(); }
  }
  function talk(lines, then) {
    modalOn(); pages = lines; pageIndex = 0; after = then;
    dialog.hidden = false; showPage();
  }
  function wave(i) {
    save();
    d.clearSent = false; d.sheathed = false; d.startWave(i);
    if (i === 2) {
      const spawn = d.pending[0];
      if (spawn) { spawn.x = bossSpot.x; spawn.z = bossSpot.z; }
      previewBoss = null;
    }
    game.camera.setMode('follow', { heading: Math.PI, blend: 1.4 });
    game.letterboxT = 0; app.pipeline?.fx?.letterbox?.(false); updateObjective();
  }
  const bossSpot = { x: 2.5, z: -4.5 };
  function setRouteEnemies(route) {
    LEVEL.waves[0].enemies = route === 'aid' ? ['bandit', 'bandit'] : ['bandit', 'bandit', 'spearman'];
  }
  function select(route) {
    if (!quest.choose(route)) return;
    setRouteEnemies(route);
    P.gainFocus(route === 'aid' ? 100 : 40);
    modalOff(); wave(0);
  }
  function nearbyInteraction() {
    const main = quest.stage === 'evidence' ? { id: 'letter', pos: clue, name: '察看密令', reach: 3.5 }
      : ['meeting', 'return'].includes(quest.stage) ? { id: 'npc', pos: npc.pos, name: '与郭啸天交谈', reach: 3.2 } : null;
    let closest = main && P.pos.distanceTo(main.pos) < main.reach ? main : null;
    if (['meeting', 'evidence', 'return', 'complete'].includes(quest.stage)) {
      for (const entry of MYSTERY_CLUES) {
        const point = relics[entry.id], distance = Math.hypot(P.pos.x - point.pos.x, P.pos.z - point.pos.z);
        if (distance < 2.8 && (!closest || distance + .35 < P.pos.distanceTo(closest.pos))) {
          closest = { id: entry.id, pos: point.pos, name: `察看${entry.id === 'bell' ? '檐下铜铃' : entry.name}` };
        }
      }
    }
    return closest;
  }
  function bellPage(text) {
    return { speaker: '檐下铜铃', focus: relics.bell.focus, text, choices: [
      { label: mystery.bellRings ? '再叩一下' : '轻叩铜铃', note: '铃身已有敲击的旧痕', action: () => {
        const outcome = mystery.ringBell(); relics.ringBell(outcome === 'warning');
        const lines = {
          first: '第一声。铃响得很近，竹林里的回声却来得太迟。铃舌上缠着一根细线，还可以再叩。',
          second: mystery.discoveries.has('stele') ? '第二声。细线松了，一角纸从铜铃底部露出。林间的回声忽然停了。你要继续，还是收手？' : '第二声。铃身嗡嗡响着，你还辨不出这两道回声。碑后那半行字，也许能解释这只铃的机关。',
          warning: '第三声刚落，竹林深处也响了一声，迟了半拍。细线重新绷紧，纸角缩了回去。你攥住铃身，四下复归雨声。',
        };
        pages[pageIndex] = bellPage(lines[outcome] ?? '铃声已歇，那张纸条仍在你的剑谱中。'); showPage();
      } },
      { label: '收手听雨', note: '有时，不出第三下也是答案', action: () => {
        if (mystery.leaveBell()) {
          foundRelic('bell');
          pages = [
            { speaker: '丘处机', focus: relics.bell.focus, text: '你按碑句扶住铃身，等第二声余音散去，才松开那根细线。铃腹掉出一张油纸：“照旧痕，候来客。回风收势，右偏半寸。”六点墨旁，留着一个空圈。' },
            { speaker: '无名留笺', focus: relics.bell.focus, text: '纸背还有一句极淡的字：“长风过处，莫问姓名。”有人照着旧剑痕记下了你的剑路，再把它交给今夜的黑衣人。可是，留下剑痕的人又是谁？' },
          ]; pageIndex = 0; after = () => { if (mystery.complete) relics.reveal(); }; showPage();
        } else modalOff();
      } },
    ] };
  }
  function inspectRelic(id) {
    if (id === 'bell') {
      if (mystery.discoveries.has('bell')) return talk([{ speaker: '檐下铜铃', focus: relics.bell.focus, text: mystery.complete ? '三处记号，如今都已在你的剑谱里。你扶住铃舌，等雨声缓上一拍。铃下的六处浅痕，似乎正围着一处空白。' : '油纸已收进剑谱。铃下只剩半截细线，在风里轻晃。两声之后，不必再问。' }], () => { if (mystery.complete) relics.reveal(); });
      mystery.leaveBell();
      talk([bellPage('檐下这只旧铃没有积灰，铃舌上却多了一根新线。线的另一头，牵着一张藏在铃腹里的纸。碑后似乎刻过与叩铃有关的话。')]);
    } else {
      if (mystery.discover(id)) foundRelic(id);
      const record = MYSTERY_CLUES.find(c => c.id === id);
      talk([{ speaker: record.name, focus: relics[id].focus, text: record.record }]);
    }
  }
  function waypoint() {
    if (quest.stage === 'evidence') return clue;
    if (quest.stage === 'meeting' || quest.stage === 'return') return npc.pos;
    if (quest.stage === 'complete' && mystery.nextClue) return relics[mystery.nextClue.id].pos;
    return null;
  }
  function interact() {
    if (chapter.modal || game.state !== 'playing' || !started) return;
    const near = nearbyInteraction();
    if (!near) {
      const target = waypoint();
      if (target) approach.toggle(target);
      return;
    }
    approach.cancel();
    if (near && ['gate', 'stele', 'bell'].includes(near.id)) return inspectRelic(near.id);
    if (quest.stage === 'meeting' && P.distTo(npc) < 3.2) {
      talk([
        { speaker: '郭啸天', text: '道长！黑衣人进村不抢钱，只问一个青衣道人。他们说你今夜一定来。你们……约好了？' },
        { speaker: '丘处机', text: '贫道只收到一封无名信，可没约人淋雨。先说眼下的事：谁受伤，谁带信？' },
        { speaker: '郭啸天', text: '伤者在灯下，信使正往村门退，只能先顾一头。还有，门槛旧剑痕竟与你的握剑手势相似，得空也请看看。', choices: [
          { label: '先安顿伤者', note: '两名追兵 · 以完整真气迎战', action: () => select('aid') },
          { label: '迎上去截住信使', note: '额外枪兵加入 · 寻迹后真气充盈', action: () => select('pursue') },
        ] },
      ]);
    } else if (quest.stage === 'evidence' && P.pos.distanceTo(clue) < 3.5) {
      talk([
        { speaker: '丘处机', text: '蜡封缺了半个月牙。密令写着：“道人停灯下，二人围庙；若追过村门，添枪手一名。试其剑，勿问第七人。”落款是昨日。原来两条路都埋好了伏兵。' },
        { speaker: '丘处机', text: quest.route === 'aid' ? '还好先护住了伤者。写信的人忙着算剑路，倒没算贫道会先救人。纸背还有“右偏半寸”四字……先收好，竹林里又多了弓弦声。' : '那枪手果然在等我。信使却丢下了丹丸，倒省了贫道赶路的力气。先调匀内息，再去问问，谁这么爱替人安排。' },
      ], () => { if (quest.inspect()) { paper.visible = seal.visible = false; P.gainFocus(100); wave(1); } });
    } else if (quest.stage === 'return' && P.distTo(npc) < 3.2) {
      // Reveal the actual opponent for his line, then reuse the same pooled body for the duel.
      previewBoss = game.pool.swordmaster[0];
      previewBoss.place(bossSpot.x, bossSpot.z, Math.atan2(P.pos.x - bossSpot.x, P.pos.z - bossSpot.z));
      previewBoss.ch.setVisible(true); previewBoss.ch.sword.setDrawn(true);
      previewBoss.setLocomotion(0, 0, 0, true); previewBoss.pose(0.016, game.time);
      talk([
        { speaker: '郭啸天', text: '这不是官印，是一枚缺星的私印。昨夜有人借灯，在碑前站了半宿。道长，竹影后的那个人，手上也缠着同样的细线。' },
        { speaker: '丘处机', text: '你们追的不是信，是贫道的剑。既然认得回风收势，何不出来看清楚？' },
        { speaker: '黑衣首领', text: '收势右偏半寸，果然与旧痕一样。有人叫我记住你的每一剑，却不许我问留下旧痕的人。第七个名字，你最好也别问。', wide: true },
      ], () => { if (quest.confront()) { P.hp = P.maxHp; bus.emit('player:hp', { hp: P.hp, max: P.maxHp }); P.gainFocus(100); wave(2); } });
    }
  }
  function ending() {
    talk([
      ...mysteryEnding(mystery, quest.route),
      { speaker: mystery.complete ? '雨夜异闻 · 第七处留白' : '风雨牛家村 · 未署名的信', text: mystery.complete ? '郭啸天笑了：“热汤有，只是道长下回赴约，可别把追兵也带来。”你把“长风”纸条夹入剑谱。救人、退敌、破谜，今夜的账算清了；第七个名字，留待来日。' : '郭啸天去添热汤，村里终于只剩雨声。若还想查清留信人的把戏，可留下来循指引找旧物；线索都记在「剑谱 → 雨夜异闻」。', choices: [
        { label: '重走这一夜', note: '返回标题，可从头再来', action: () => { markCleared('niujia'); d.toTitle(); } },
        { label: '留在牛家村', note: mystery.complete ? '异闻已齐 · 自由练剑' : `异闻 ${mystery.discoveries.size}/3 · 跟随指引补齐线索`, action: () => { quest.finish(); modalOff(); d.explore(); markCleared('niujia'); bus.emit('chapter:complete'); updateObjective(); save(); } },
      ] },
    ]);
  }
  function begin(checkpoint = null) {
    started = true; d.explore(); panel.hidden = false;
    if (checkpoint) {
      const { stage, route, clues, hp, focus, x, z, yaw } = checkpoint;
      quest.stage = stage; quest.route = route;
      mystery.discoveries = new Set(clues); renderJournal(); updateObjective();
      if (route) setRouteEnemies(route);
      paper.visible = seal.visible = ['meeting', 'ambush', 'evidence'].includes(stage);
      P.place(x, z, yaw); P.hp = hp; P.gainFocus(focus - P.focus);
      bus.emit('player:hp', { hp, max: P.maxHp });
      game.progression.restore(checkpoint, rewardsAt(stage));
      game.swordArts.restore(checkpoint);
      game.clearInput(); game.camera.resetBehind(yaw);
      const battle = BATTLE_STAGES.indexOf(stage);
      if (battle >= 0) wave(battle);
      else if (stage === 'ending') ending();
      return;
    }
    updateObjective();
    talk([
      { speaker: '临安府 · 牛家村', text: '七日前，你收到一封无名信：“雨起牛家村，来客莫回头。”今夜如约而来，等你的却是一村追兵。', wide: true },
      { speaker: '丘处机', text: '请人赴约，连把伞也不备。前面灯下有人，先问清楚，再拔剑。', wide: true },
    ], () => { game.hud?.showHint?.(true); save(); });
  }
  d.begin = () => begin(slot?.current);
  const oldRestart = d.restartWave.bind(d);
  d.restartWave = () => {
    if (['meeting', 'evidence', 'return', 'ending', 'complete'].includes(quest.stage)) {
      chapter.modal = false; dialog.hidden = true; manual = false; sound.hide(); $('.cmanual').hidden = true; $('.caudiopanel').hidden = true;
      document.body.classList.remove('condor-dialogue'); bus.emit('chapter:modal', { open: false });
      game.resetArena(); d.explore(); game.paused = false; game.combat.paused = false;
      app.pipeline?.fx?.fade?.(0, 1, 'black'); game.camera.setMode('follow', { force: true });
    } else oldRestart();
    updateObjective();
  };
  const oldToTitle = d.toTitle.bind(d);
  d.toTitle = () => {
    endingDelay = discoveryTime = 0; bellReward = false; chapter.modal = false;
    savedTime = 0; saveStatus.textContent = ''; P.gainFocus(-P.focus);
    manual = false; sound.hide(); $('.cmanual').hidden = true; previewBoss = null;
    document.body.classList.remove('condor-dialogue');
    app.pipeline?.fx?.letterbox?.(false); game.letterboxT = 0;
    mystery.reset(); quest.stage = 'meeting'; quest.route = null; renderJournal();
    paper.visible = seal.visible = true;
    panel.hidden = true; dialog.hidden = true; $('.cactions').hidden = true; started = false; oldToTitle();
    title?.setCheckpoint(slot?.current);
  };
  bus.on('wave:clear', ({ index }) => {
    if (!quest.clear(index)) return;
    d.state = 'explore'; d.t = 0; game.player.lockOn(null); game.letterboxT = 0;
    app.pipeline?.fx?.letterbox?.(false); game.camera.setMode('follow', { blend: 1.5 });
    updateObjective();
    save();
    if (quest.stage === 'ending') endingDelay = 4;
  });
  function toggleManual() {
    if (!started || game.state !== 'playing' || (chapter.modal && !manual)) return;
    if (manual) { manual = false; modalOff(); restoreDialogFocus(manualFocus, $('[data-do="manual"]')); }
    else {
      manualFocus = document.activeElement;
      manual = true; modalOn(); $('.cmanual').hidden = false;
      bookWrap.scrollTop = 0; $('[data-book="moves"]').focus({ preventScroll: true });
    }
  }
  $('.cmclose').onclick = toggleManual;
  root.addEventListener('click', e => {
    const bookAction = e.target.closest('[data-book]')?.dataset.book;
    if (bookAction === 'close') toggleManual();
    else if (bookAction) $(bookAction === 'mystery' ? '.cmysterybook' : '.cmanual .cmgrid').scrollIntoView({ block: 'start' });
    const action = e.target.closest('[data-do]')?.dataset.do;
    if (action === 'manual') toggleManual(); else if (action === 'interact') interact();
    else if (action === 'camera') game.resetCamera();
    else if (action === 'audio') sound.toggle();
  });
  prompt.onclick = interact;
  guide.onclick = () => {
    if (chapter.modal || game.state !== 'playing' || !started) return;
    const target = waypoint();
    if (!target) return;
    if (nearbyInteraction()?.pos === target) interact();
    else approach.toggle(target);
  };
  addEventListener('keydown', e => {
    if (game.progression?.isOpen) return;
    if (sound.isOpen) return;
    if (chapter.modal && cycleDialogFocus(e, manual ? $('.cmanual:not(.caudiopanel)') : dialog)) return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (chapter.modal && !manual && (e.code === 'Enter' || e.code === 'Space')) {
      if (e.target?.closest?.('.cdchoices button')) { e.stopImmediatePropagation(); return; }
      e.preventDefault(); e.stopImmediatePropagation();
      if (!pages[pageIndex]?.choices) advance();
    } else if ((e.code === 'KeyZ') || (manual && e.code === 'Escape')) {
      e.preventDefault(); e.stopImmediatePropagation(); toggleManual();
    } else if (e.code === 'KeyX') { e.preventDefault(); e.stopImmediatePropagation(); interact(); }
    else if (chapter.modal) { e.stopImmediatePropagation(); }
  }, true);

  // Deliberately visible local QA controls: exercise the quest graph through UI, never hidden browser mutations.
  createExperienceQA(app, game, root, [
      ['到目标附近', () => { const target = quest.stage === 'evidence' ? clue : npc.pos; P.place(target.x + 1.8, target.z + 1.2, Math.PI); game.camera.snap(); }],
      ...[['gate', '到旧剑痕附近'], ['stele', '到碑阴附近'], ['bell', '到铜铃附近']].map(([id, name]) => [name, () => {
        const target = relics[id].pos; P.place(target.x, target.z + .9, Math.PI); game.camera.resetBehind(Math.PI);
      }]),
      ['清除当前敌人', () => { if (d.pending.length) return; for (const e of game.enemies) if (e.active && e.alive) { e.hp = 1; game.combat.playerHits(P, e, e.chest(), 'torso', { damage: 9999, posture: 9999, kind: 'special', reach: 9, arc: 9 }); } }],
  ]);
  const projected = new THREE.Vector3();
  const targetRing = new THREE.Mesh(new THREE.RingGeometry(.54, .57, 48),
    new THREE.MeshBasicMaterial({ color: 0xdac28c, transparent: true, opacity: .6, depthWrite: false, side: THREE.DoubleSide }));
  targetRing.rotation.x = -Math.PI / 2; targetRing.layers.set(1); targetRing.visible = false; app.scene.add(targetRing);
  app.add({ update(dt, t, a, rawDt = dt) {
    if (endingDelay > 0 && game.state === 'playing' && !chapter.modal) {
      endingDelay = Math.max(0, endingDelay - rawDt);
      if (endingDelay === 0) ending();
    }
    npc.lookTarget = P.distTo(npc) < 9 ? P : null;
    npc.pose(dt, t);
    if (previewBoss && chapter.modal) previewBoss.pose(dt, t);
    if (quest.stage !== lastStage) { lastStage = quest.stage; updateObjective(); }
    panel.hidden = !started || game.state !== 'playing' || chapter.modal;
    $('.cloc').hidden = game.state !== 'playing' || chapter.modal;
    $('.cactions').hidden = !started || game.state !== 'playing' || chapter.modal;
    const canExplore = started && game.state === 'playing' && !chapter.modal && !game.paused;
    if (canExplore && savedTime > 0 && (savedTime -= rawDt) <= 0) saveStatus.textContent = '';
    $('.cmysterynotice').hidden = discoveryTime <= 0 || !canExplore;
    if (canExplore) discoveryTime = Math.max(0, discoveryTime - rawDt);
    const nextRelic = quest.stage === 'complete' ? mystery.nextClue : null;
    const target = waypoint();
    const targetName = nextRelic ? `异闻 · ${nextRelic.id === 'bell' ? '檐下铜铃' : nextRelic.name}` : target === clue ? '苔碑 · 遗落的密令' : '灯下 · 郭啸天';
    const usable = !!target && started && game.state === 'playing' && !chapter.modal;
    const near = canExplore ? nearbyInteraction() : null;
    guide.hidden = !usable; targetRing.visible = usable;
    clueLamp.weight = quest.stage === 'evidence' ? 2.5 : 0;
    if (usable) {
      const distance = Math.hypot(P.pos.x - target.x, P.pos.z - target.z);
      const steps = Math.ceil(distance);
      projected.copy(target).applyMatrix4(app.camera.matrixWorldInverse);
      guideArrow.style.transform = `rotate(${Math.atan2(projected.x, -projected.z)}rad)`;
      const directionText = `${targetName}　${steps} 步`;
      if (guideText.textContent !== directionText) guideText.textContent = directionText;
      const action = near?.pos === target ? '交互' : approach.active ? '停止' : '前往';
      const actionText = touch ? action : `X ${action}`;
      if (guideAction.textContent !== actionText) guideAction.textContent = actionText;
      targetRing.position.copy(target); targetRing.position.y = game.heightAt(target.x, target.z) + .06;
      targetRing.scale.setScalar(1 + Math.sin(t * 2.5) * .12);
      projected.copy(target); projected.y += nextRelic ? (nextRelic.id === 'bell' ? 2.1 : .65) : target === clue ? .65 : 2.15;
      projected.project(app.camera);
      marker.hidden = projected.z > 1 || projected.z < -1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1;
      marker.style.left = `${(projected.x * .5 + .5) * innerWidth}px`;
      marker.style.top = `${(-projected.y * .5 + .5) * innerHeight}px`;
      const markerText = `${nextRelic ? targetName : target === clue ? '遗落的密令' : '郭啸天'} · ${steps}步`;
      if (marker.textContent !== markerText) marker.textContent = markerText;
    } else marker.hidden = true;
    prompt.hidden = !near;
    if (near && prompt.dataset.target !== near.id) {
      prompt.dataset.target = near.id; prompt.innerHTML = `<kbd>${game.input.touch.enabled ? '点击' : 'X'}</kbd>${near.name}`;
    }
    sound.update();
  } });
  const title = createSwordTitle(app, '风雨牛家村 · 丘处机的江湖初夜', () => begin(), game.easyCombat);
  title?.setCheckpoint(slot?.current);
  if (app.params.get('state') === 'playing' || app.params.has('demo')) begin();
  return chapter;
}
