import * as THREE from 'three';
import { bus } from '../core/bus.js';
import { lamps } from '../core/lamps.js';
import { LAYERS } from '../core/globals.js';
import { SwordIntent, SWORD_PATHS } from './sword-intent.js';
import { createActionFeedback } from './action-feedback.js';
import { createSwordProgression } from './progression.js';
import { createSwordLight } from '../fx/sword-light.js';

// Timing builds intent; changing empowered paths completes a three-seal constellation.
export function createSwordArts(app, game, root) {
  createActionFeedback(app, game, root);
  const intent = new SwordIntent(), P = game.player;
  const light = createSwordLight(app.scene);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  bus.on('enemy:hit', hit => {
    if (hit.pos && hit.dir && !reduced.matches && game.state === 'playing' && !game.chapter?.modal)
      light.impact(hit, SWORD_PATHS.find(p => p.id === intent.path).color);
  });
  const hud = document.createElement('section'); hud.className = 'csword'; hud.setAttribute('aria-label', '七星剑意');
  hud.innerHTML = `<div class="cscaption"><span>七星剑境</span><small>SEVEN STARS</small></div>
    <div class="cspaths">${SWORD_PATHS.map(p => `<button data-path="${p.id}" aria-pressed="false" aria-describedby="cs-path-${p.id}"><kbd aria-hidden="true">${p.key}</kbd><span><b>${p.name}</b><strong>${p.art}</strong><small id="cs-path-${p.id}">${p.description}</small></span><i aria-label="共鸣印记"></i></button>`).join('')}</div>
    <div class="csstars" role="meter" aria-label="剑意" aria-valuemin="0" aria-valuemax="7">${Array.from({ length: 7 }, (_, i) => `<i data-star="${i}"></i>`).join('')}</div>
    <div class="csread"><b></b><span></span></div><p></p>
    <div class="csresonance"></div>`;
  // Story and practice maps initialize settings in different orders. The panel
  // belongs only to settings; keep it detached until that container exists.
  root.querySelector('.cssettings')?.append(hud);
  const notice = document.createElement('div'); notice.className = 'csnotice'; notice.setAttribute('role', 'status'); root.append(notice);
  let noticeAge = 10, activeCast = null;
  function announce(text) { notice.textContent = text; noticeAge = 0; }
  let lastRender = '';
  function render() {
    const key = `${intent.path}:${intent.stars}:${[...intent.seals]}:${Math.floor(P.focus)}`;
    if (key === lastRender) return;
    lastRender = key;
    const path = SWORD_PATHS.find(p => p.id === intent.path);
    hud.style.setProperty('--sword', path.color);
    hud.querySelectorAll('[data-path]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.path === intent.path)));
    hud.querySelectorAll('[data-path]').forEach(b => b.classList.toggle('sealed', intent.seals.has(b.dataset.path)));
    hud.querySelectorAll('[data-star]').forEach((el, i) => el.classList.toggle('lit', i < intent.stars));
    hud.querySelector('.csstars').setAttribute('aria-valuenow', intent.stars);
    const completes = intent.seals.size === 2 && !intent.seals.has(intent.path);
    hud.querySelector('.csread b').textContent = intent.stars === 7 ? '七星齐明 · 北斗合一' : intent.stars >= 3 ? (completes ? '第三印 · 共鸣合一' : '三颗星 · 强化已就') : '识破 +2 · 踏隙 / 制敌 +1';
    hud.querySelector('.csread span').textContent = `${intent.stars} / 7`;
    hud.querySelector('p').textContent = `当前剑境 · ${path.art} · 真气 ${Math.floor(P.focus)}%`;
    hud.querySelector('.csresonance').textContent = intent.seals.size ? `三路共鸣 ${intent.seals.size}/3 · 换用未亮的剑路，强化成印` : '三路各施一次强化剑境 · 第三路北斗合一';
    hud.classList.toggle('ready', P.focus >= 100);
    hud.classList.toggle('union', intent.stars === 7 || (completes && intent.stars >= 3));
    hud.dataset.path = intent.path; hud.dataset.stars = String(intent.stars);
  }
  function select(id) {
    const inSettings = !!hud.closest('.caudiopanel:not([hidden])');
    if (!P.alive || (!inSettings && (game.state !== 'playing' || game.chapter?.modal))) return;
    if (P.state === 'special') { announce('收势后再换剑路'); return; }
    if (intent.path === id || !intent.select(id)) return;
    render(); announce(`${SWORD_PATHS.find(p => p.id === id).name} · 剑路切换`);
    bus.emit('sword:path', { path: id });
    bus.emit('ui:sfx', { kind: 'tick' });
  }
  hud.addEventListener('click', e => { const id = e.target.closest('[data-path]')?.dataset.path; if (id) select(id); });
  addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || game.chapter?.modal) return;
    const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
    if (i >= 0) { e.preventDefault(); select(SWORD_PATHS[i].id); }
  });
  function earn(amount, label) {
    if (game.state !== 'playing' || game.chapter?.modal || !P.alive) return;
    const gained = intent.gain(amount);
    if (gained) { render(); announce(`${label} · 剑意 +${gained}${intent.stars === 7 ? ' · 七星齐明' : ''}`); }
  }
  bus.on('player:parry', p => { if (p.perfect) earn(2, '识破'); });
  bus.on('player:evade', p => { if (p.perfect) earn(1, '踏隙'); });
  bus.on('player:counter', () => earn(1, '借势回锋'));
  bus.on('enemy:death', () => earn(1, '制敌'));
  let openingGift = false;
  bus.on('wave:start', p => { if (p.index === 1 && !openingGift) { openingGift = true; earn(3, '凝神入阵'); } });
  bus.on('player:death', () => { intent.reset(); activeCast = null; light.clear(); render(); });
  bus.on('game:state', p => { if (p.state === 'title') { intent.reset(); intent.select('pierce'); openingGift = false; activeCast = null; noticeAge = 10; render(); } });

  // A terrain-conforming constellation and a narrow luminous ring, all in world space.
  const positions = [[-1.9, -.8], [-1.3, -.1], [-.65, -.45], [0, 0], [.8, .2], [1.35, .95], [.35, 1.5]];
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12 * 3), 3));
  const lineMat = new THREE.LineBasicMaterial({ color: 0xa8eaff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const lines = new THREE.LineSegments(geo, lineMat); lines.layers.set(LAYERS.TRANSPARENT); lines.frustumCulled = false;
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xa8eaff, transparent: true, opacity: 0, side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.1, 2.14, 96), ringMat); ring.rotation.x = -Math.PI / 2;
  ring.layers.set(LAYERS.TRANSPARENT); ring.frustumCulled = false;
  const starGeo = new THREE.SphereGeometry(.055, 10, 6), starMat = ringMat.clone();
  const stars = new THREE.InstancedMesh(starGeo, starMat, positions.length);
  stars.layers.set(LAYERS.TRANSPARENT); stars.frustumCulled = false;
  const matrix = new THREE.Matrix4(), world = positions.map(() => new THREE.Vector3());
  const sigilGroup = new THREE.Group();
  sigilGroup.add(lines, ring, stars); sigilGroup.visible = false;
  app.scene.add(sigilGroup);
  let sigilAge = 0, sigilLife = 1.4, sigilRadius = 1;
  const resetLight = () => { sigilGroup.visible = false; light.clear(); root.classList.remove('casting'); };
  bus.on('game:state', p => { if (p.state === 'title') resetLight(); });
  bus.on('wave:start', resetLight);
  function sigil(plan, pos) {
    sigilGroup.visible = true;
    if (!reduced.matches) light.cast(plan, pos, P.yaw);
    sigilAge = 0; sigilLife = plan.union ? 2.1 : 1.35; sigilRadius = plan.path === 'guard' ? plan.radius : 2.5;
    const color = new THREE.Color(plan.union ? '#ffe1a0' : plan.color).multiplyScalar(plan.union ? 3.3 : 2.0);
    lineMat.color.copy(color); ringMat.color.copy(color); starMat.color.copy(color);
    // Put the constellation ahead of the sword hand so it reads in the normal shoulder camera.
    const cs = Math.cos(P.yaw), sn = Math.sin(P.yaw);
    positions.forEach(([x, z], i) => {
      const dx = x * 1.25, dz = z * 1.25 + 2.1;
      world[i].set(pos.x + dx * cs + dz * sn, 0, pos.z - dx * sn + dz * cs);
    });
    world.forEach(p => { p.y = game.heightAt(p.x, p.z) + .07; });
    const attr = geo.attributes.position;
    for (let i = 0; i < world.length - 1; i++) { attr.setXYZ(i * 2, ...world[i].toArray()); attr.setXYZ(i * 2 + 1, ...world[i + 1].toArray()); }
    attr.needsUpdate = true;
    if (plan.union) for (const point of world) game.vfx?.hitGlow?.(point, .38, [1, .82, .4]);
    ring.position.copy(pos); ring.position.y = game.heightAt(pos.x, pos.z) + .09;
    lamps.flash(pos.clone().add(new THREE.Vector3(0, 1, 0)), new THREE.Color(plan.color).toArray(), plan.union ? 10 : 6, .45);
  }
  let freezeCountdown = 0;
  const arts = {
    intent, earn, panel: hud,
    restore({ stars, seals, path }) {
      intent.stars = stars; intent.seals = new Set(seals); intent.select(path);
      render();
    },
    prepare() {
      activeCast = intent.cast();
      root.classList.add('casting');
      if (!reduced.matches) light.prepare(activeCast);
      if (!app.params.has('record')) game.camera.setMode('follow', { heading: P.yaw, force: true, blend: 5 });
      render();
    },
    fireQi(actor, combat) {
      const plan = activeCast ?? intent.cast(); activeCast = null; render();
      sigil(plan, actor.pos);
      const path = SWORD_PATHS.find(p => p.id === plan.path);
      const beforeQi = combat.qi.length, beforeHp = actor.hp;
      announce(`${plan.resonance ? '三路共鸣 · 北斗合一 · ' : plan.union ? '北斗合一 · ' : plan.empowered ? '剑境 · ' : ''}${path.art}`);
      if (plan.path === 'guard') {
        actor.hp = Math.min(actor.maxHp, actor.hp + plan.heal);
        bus.emit('player:hp', { hp: actor.hp, max: actor.maxHp });
        for (const enemy of game.enemies) if (enemy.active && enemy.alive && actor.distTo(enemy) <= plan.radius) {
          combat.playerHits(actor, enemy, enemy.chest(), 'torso', { damage: plan.damage, posture: plan.posture, kind: 'special', reach: plan.radius, arc: Math.PI * 2 });
        }
        game.vfx?.shockwave?.(actor.pos.x, actor.pos.z, plan.empowered ? 1.6 : 1);
      } else {
        const origin = actor.pos.clone(); origin.y += 1.1;
        for (const angle of plan.angles) {
          const dir = new THREE.Vector3(Math.sin(actor.yaw + angle), 0, Math.cos(actor.yaw + angle));
          const pos = origin.clone().addScaledVector(dir, .8);
          const handle = game.vfx?.qiWave?.(pos, dir, { color: plan.union ? '#ffe0a0' : plan.color, width: (plan.path === 'pierce' ? .65 : .85) * (plan.union ? 1.3 : 1), speed: plan.speed, life: plan.life });
          combat.qi.push({ pos: pos.clone(), prev: pos.clone(), dir, speed: plan.speed, life: plan.life, age: 0,
            hit: new Set(), handle, owner: actor, damage: plan.damage, posture: plan.posture, radius: plan.radius });
        }
      }
      game.camera.shake(plan.union ? .4 : .2);
      bus.emit('special', { swordArt: true, pos: actor.pos.clone(), dir: { x: Math.sin(actor.yaw), y: 0, z: Math.cos(actor.yaw) } });
      bus.emit('sword:art', { ...plan, name: path.art });
      arts.lastCast = { name: path.art, projectiles: combat.qi.length - beforeQi, healed: actor.hp - beforeHp, union: plan.union };
      if (arts.freezeNext) { arts.freezeNext = false; freezeCountdown = 2; }
      game.log('sword art', plan.path, plan.empowered ? 'empowered' : 'normal', plan.union ? 'seven stars' : '');
    },
  };
  game.swordArts = arts; render();
  createSwordProgression(app, game, root);
  let refresh = 0;
  app.add({ update(dt, t, a, rawDt = dt) {
    if (freezeCountdown > 0 && --freezeCountdown === 0) app.freeze(true);
    refresh += rawDt;
    if (refresh >= .1) { render(); refresh = 0; }
    if (noticeAge < 2 || notice.style.opacity !== '0') {
      noticeAge += rawDt;
      notice.style.opacity = game.chapter?.modal || game.state !== 'playing' || noticeAge >= 2
        ? '0' : String(Math.min(1, (2 - noticeAge) * 3));
    }
    if (game.paused || game.chapter?.modal) return;
    if (P.state !== 'special' && root.classList.contains('casting')) root.classList.remove('casting');
    if (activeCast) {
      if (P.state !== 'special') { activeCast = null; light.cancel(); }
      else if (!reduced.matches) light.gather(P.pos, P.yaw, P.clipT / (P.clipMeta?.hit?.[0]?.[0] ?? .64));
    }
    light.update(dt);
    if (!sigilGroup.visible) return;
    sigilAge += dt;
    if (sigilAge >= sigilLife) { sigilGroup.visible = false; return; }
    const fade = 1 - sigilAge / sigilLife, born = Math.min(1, sigilAge * 9);
    lineMat.opacity = starMat.opacity = fade * born;
    ringMat.opacity = fade * born * .65;
    ring.scale.setScalar((.2 + Math.min(1, sigilAge * 1.8) * .8) * sigilRadius / 2.1);
    for (let i = 0; i < world.length; i++) {
      const k = 1 + Math.sin(sigilAge * 8 + i) * .2;
      stars.setMatrixAt(i, matrix.makeScale(k,k,k).setPosition(world[i]));
    }
    stars.instanceMatrix.needsUpdate = true;
  } });
  return arts;
}
