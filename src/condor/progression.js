import { bus } from '../core/bus.js';
import { LEVEL } from '../levels/index.js';
import { SwordBuild, SWORD_INSCRIPTIONS } from './sword-build.js';
import { createProgressionUI } from './progression-ui.js';

// A run owns its choices. Retrying an encounter keeps them; returning to the title resets them.
export function createSwordProgression(app, game, root) {
  const seed = () => (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  const build = game.swordBuild = new SwordBuild(seed());
  const waiting = new Set();
  let opened = false, wasLocked = false, autoOpen = 0, refresh = 0;
  const P = game.player;
  const ui = createProgressionUI(game, root, { onSelect: choose, onClose: close, onOpen: open });
  function cards() {
    for (const key of waiting) {
      const offer = build.offer(key);
      if (offer.length) return offer;
      if (build.snapshot().claimed.includes(key)) waiting.delete(key);
    }
    return [];
  }
  function render() { ui.render({ levels: build.snapshot().levels, pendingCount: waiting.size }); }
  function open() {
    if (opened || game.state !== 'playing' || game.paused || game.chapter?.modal || !P.alive) return false;
    opened = true; autoOpen = 0;
    wasLocked = game.input.locked;
    game.chapter.modal = true;
    game.clearInput(); game.input.exitLock(); P.controlEnabled = false;
    document.body.classList.add('condor-dialogue');
    bus.emit('chapter:modal', { open: true });
    ui.show(cards()); render();
    return true;
  }
  function close(restore = true) {
    if (!opened) return;
    opened = false; ui.hide(); game.chapter.modal = false;
    game.clearInput(); P.controlEnabled = game.state === 'playing';
    document.body.classList.remove('condor-dialogue');
    bus.emit('chapter:modal', { open: false });
    if (restore && wasLocked && !game.paused && game.state === 'playing') game.input.requestLock();
  }
  function choose(id) {
    if (!opened || !build.choose(id)) return false;
    const key = waiting.values().next().value;
    waiting.delete(key);
    const inscription = SWORD_INSCRIPTIONS.find(item => item.id === id);
    game.log('inscription', id, build.level(id));
    bus.emit('inscription:learned', { id, name: inscription.name, level: build.level(id) });
    bus.emit('ui:sfx', { kind: 'seal' });
    render();
    if (waiting.size) ui.show(cards()); else close();
    return true;
  }
  function restore({ seed, choices }, earned) {
    build.replay(LEVEL.id, seed, choices);
    waiting.clear();
    for (let i = choices.length + 1; i <= earned; i++) waiting.add(`${LEVEL.id}:${i}`);
    cards(); render();
    autoOpen = 0;
  }
  game.progression = { build, open, close, restore, get isOpen() { return opened; }, get pendingCount() { return waiting.size; } };
  bus.on('wave:clear', p => {
    // No post-boss choice: every reward should have another encounter in which to matter.
    if (p.index >= LEVEL.waves.length) { autoOpen = 0; return; }
    if (p.index < 1 || !P.alive) return;
    const key = `${LEVEL.id}:${p.index}`;
    if (waiting.has(key) || build.snapshot().claimed.includes(key)) return;
    waiting.add(key); cards(); render();
    autoOpen = 1.5;
  });
  bus.on('sword:art', () => {
    if (game.state === 'playing' && P.alive) P.gainFocus(15 * build.level('qi'));
  });
  bus.on('enemy:death', () => {
    const heal = 4 * build.level('dew');
    if (!heal || game.state !== 'playing' || !P.alive || game.chapter?.modal) return;
    const previous = P.hp;
    P.hp = Math.min(P.maxHp, P.hp + heal);
    if (P.hp !== previous) bus.emit('player:hp', { hp: P.hp, max: P.maxHp });
  });
  bus.on('game:state', p => {
    if (p.state !== 'title') return;
    close(false); waiting.clear(); build.reset(seed()); autoOpen = 0; render();
  });
  app.add({ update(dt, t, a, raw = dt) {
    const quiet = !game.director.pending.length && !game.enemies.some(enemy => enemy.active && enemy.alive);
    if (autoOpen > 0 && quiet && game.state === 'playing' && !game.paused && !game.chapter?.modal && P.alive) {
      autoOpen = Math.max(0, autoOpen - raw);
      if (autoOpen === 0) open();
    }
    refresh += raw;
    if (refresh >= .2) { render(); refresh = 0; }
  } });
  render();
  return game.progression;
}
