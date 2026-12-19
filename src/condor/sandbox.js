import { bus } from '../core/bus.js';
import { createSwordArts } from './sword-arts.js';
import { createSoundPanel } from './sound-panel.js';
import { swordManual } from './sword-manual.js';
import { createExperienceQA } from './experience-qa.js';
import { createEncounterExperience } from './encounter.js';
import { createSwordTitle } from './presentation.js';
import { cycleDialogFocus, restoreDialogFocus } from '../ui/dialog-focus.js';
import './chapter.css';

// Original environments become practice maps for the same authored sword system.
export function createSwordSandbox(app, game) {
  const modal = game.chapter = { modal: false, sandbox: true };
  const root = document.createElement('div'); root.id = 'condor';
  root.innerHTML = `<div class="cloc"><b>${app.level.title}</b>七星剑境 · 演武篇</div>
    <div class="cactions" hidden><button data-do="manual"><kbd>Z</kbd>剑谱</button><button data-do="camera"><kbd>B</kbd>视角归位</button><button data-do="audio">设置</button></div>
    ${swordManual(game.input.touch.enabled, true)}
    <div class="ccredit">七星剑境改编 · 剑路 / 剑意 / 剑阵为本作新增 · 场景与动作源自 jbang2004 开源《长风》</div>`;
  document.body.append(root); document.body.classList.add('condor-story');
  let bookOpen = false, bookFocus = null, locked = false;
  const actions = root.querySelector('.cactions'), book = root.querySelector('.csandboxbook');
  function open() {
    locked = game.input.locked; modal.modal = true; game.input.clear(); game.input.exitLock();
    document.body.classList.add('condor-dialogue'); bus.emit('chapter:modal', { open: true });
  }
  function close() {
    modal.modal = false; game.input.clear(); book.hidden = true;
    document.body.classList.remove('condor-dialogue'); bus.emit('chapter:modal', { open: false });
    if (locked && !game.paused) game.input.requestLock();
  }
  const sound = createSoundPanel(game, root, { isAllowed: () => game.state !== 'title', open, close });
  createSwordArts(app, game, root);
  createEncounterExperience(app, game, root);
  createExperienceQA(app, game, root);
  function toggleBook() {
    if (game.state === 'title' || (modal.modal && !bookOpen)) return;
    if (bookOpen) { bookOpen = false; close(); restoreDialogFocus(bookFocus, root.querySelector('[data-do="manual"]')); }
    else { bookFocus = document.activeElement; bookOpen = true; open(); book.hidden = false; root.querySelector('.cmclose').focus(); }
  }
  root.querySelector('.cmclose').onclick = toggleBook;
  root.addEventListener('click', e => {
    const action = e.target.closest('[data-do]')?.dataset.do;
    if (action === 'manual') toggleBook(); else if (action === 'camera') game.resetCamera(); else if (action === 'audio') sound.toggle();
  });
  addEventListener('keydown', e => {
    if (game.progression?.isOpen) return;
    if (sound.isOpen) return;
    if (bookOpen && cycleDialogFocus(e, book)) return;
    if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyZ' || (bookOpen && e.code === 'Escape'))) {
      e.preventDefault(); e.stopImmediatePropagation(); toggleBook();
    } else if (bookOpen) e.stopImmediatePropagation();
  }, true);
  const title = document.querySelector('.scr.title');
  if (title) {
    title.querySelector('.tt').textContent = '七星剑境';
    title.querySelector('.tt').style.fontSize = 'clamp(64px,8.9vh,140px)';
    title.querySelector('.tg').textContent = `${app.level.title} · 演武`;
    title.querySelector('.en b').textContent = 'SEVEN STARS · SWORD REALMS';
    title.querySelector('.en i').textContent = '三路剑法 · 见招拆招 · 七星合一';
  }
  createSwordTitle(app, `${app.level.title} · 三路演武`, null, game.easyCombat);
  app.add({ update() { actions.hidden = game.state !== 'playing' || modal.modal; root.querySelector('.cloc').hidden = actions.hidden; sound.update(); } });
}
