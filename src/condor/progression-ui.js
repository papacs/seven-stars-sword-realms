import { SWORD_INSCRIPTIONS } from './sword-build.js';
import './progression-ui.css';

const GLYPHS = { chain: '连', break: '破', counter: '锋', qi: '气', guard: '守', dew: '露' };
const COLORS = { chain: '#dfcc9d', break: '#e8b292', counter: '#a2e3d0', qi: '#a7d2ed', guard: '#bfd59f', dew: '#a5d6ce' };

// Presentation only: the runtime owns reward allocation, pause and pointer lock.
export function createProgressionUI(game, root, { onSelect, onClose, onOpen }) {
  const overlay = document.createElement('section');
  overlay.className = 'cprogression'; overlay.hidden = true;
  overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '战后悟剑');
  overlay.innerHTML = `<div class="cprogression-wrap">
    <header><div><small>七星剑境 · 本局修行</small><h1 id="cprogression-title" tabindex="-1">落锋成铭</h1></div><button type="button" class="cprogression-x" aria-label="关闭剑铭">×</button></header>
    <div class="cprogression-intro"><p></p><span></span></div>
    <div class="cinscription-cards"></div>
    <footer><div><span></span><small class="cprogression-lifecycle">本局生效 · 失败重试保留 · 重开清空</small></div><button type="button" class="cprogression-close"></button></footer>
  </div>`;
  root.append(overlay);
  const $ = selector => overlay.querySelector(selector);
  const heading = $('h1'), cardsRoot = $('.cinscription-cards');
  const action = document.createElement('button'); action.type = 'button'; action.className = 'cprogression-open';
  action.innerHTML = '<kbd>G</kbd><span>剑铭</span>'; action.setAttribute('aria-keyshortcuts', 'G');
  root.querySelector('.cactions')?.append(action);
  action.addEventListener('click', () => onOpen?.());
  const learned = [], collection = createLearned();
  cardsRoot.after(collection); collection.hidden = true;
  let open = false, previousFocus = null, cards = [], levels = {}, pendingCount = 0, signature = '';

  function createLearned() {
    const section = document.createElement('section'); section.className = 'cinscriptions-learned';
    section.setAttribute('aria-label', '本局已悟剑铭');
    section.innerHTML = '<header><small>以战悟剑 · 本局生效</small><h2>已悟剑铭 <span></span></h2></header><div class="cinscriptions-grid"></div><p class="cinscriptions-empty">尚未刻下剑铭。破阵后可从三枚剑铭中领悟其一。</p>';
    return section;
  }
  function attachLearned() {
    let added = false;
    // Settings is created after sword arts on the story map, so attach when it exists.
    for (const anchor of [root.querySelector('.cmanual:not(.caudiopanel) .cmgrid'), root.querySelector('[data-settings-pane="sword"] .cssettingstip')]) {
      if (!anchor || anchor.parentElement.querySelector('.cinscriptions-learned')) continue;
      const section = createLearned(); anchor.after(section); learned.push(section); added = true;
    }
    return added;
  }
  function renderLearned(section) {
    const owned = SWORD_INSCRIPTIONS.filter(mark => levels[mark.id] > 0);
    section.querySelector('h2 span').textContent = `${owned.length} / ${SWORD_INSCRIPTIONS.length}`;
    section.querySelector('.cinscriptions-empty').hidden = owned.length > 0;
    section.querySelector('.cinscriptions-grid').replaceChildren(...owned.map(mark => {
      const rank = levels[mark.id], article = document.createElement('article');
      article.style.setProperty('--mark', COLORS[mark.id]);
      article.innerHTML = '<i aria-hidden="true"></i><div><h3></h3><small></small><p></p></div>';
      article.querySelector('i').textContent = GLYPHS[mark.id];
      article.querySelector('h3').textContent = mark.name;
      article.querySelector('small').textContent = rank >= 2 ? '二阶 · 已臻圆满' : '一阶 · 可再精进';
      article.querySelector('p').textContent = mark.effects[rank - 1];
      return article;
    }));
  }
  function updateCopy() {
    const choosing = cards.length > 0;
    heading.textContent = choosing ? '落锋成铭' : '本局剑铭';
    $('.cprogression-intro p').textContent = choosing ? '一战一悟，三铭择一。让下一剑，走出自己的路。' : '每枚剑铭皆由实战而来，叠成这一局的行剑之道。';
    $('.cprogression-intro span').textContent = pendingCount > 0 ? `待悟 ${pendingCount} 次` : '局内成长 · 每铭至多二阶';
    $('footer span').textContent = choosing ? '按 1 / 2 / 3，或点击卡片领悟' : '已悟效果可随时在剑谱和设置中查看';
    $('.cprogression-close').textContent = choosing ? '暂不选择 · Esc / G' : '返回江湖 · Esc / G';
    collection.hidden = choosing;
  }
  function choose(id) { if (open && cards.some(card => card.id === id)) onSelect?.(id); }
  $('.cprogression-x').addEventListener('click', () => onClose?.());
  $('.cprogression-close').addEventListener('click', () => onClose?.());
  cardsRoot.addEventListener('click', event => {
    const id = event.target.closest('[data-inscription]')?.dataset.inscription;
    if (id) choose(id);
  });
  addEventListener('keydown', event => {
    if (!open) {
      if (event.code === 'KeyG' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey &&
          game.state === 'playing' && !game.paused && !game.chapter?.modal) {
        event.preventDefault(); event.stopImmediatePropagation(); onOpen?.();
      }
      return;
    }
    // Keep shortcuts out of gameplay; Enter works only on the focused native button.
    event.stopImmediatePropagation();
    if (event.code === 'Tab') {
      event.preventDefault();
      const buttons = [...overlay.querySelectorAll('button:not([disabled])')];
      const index = buttons.indexOf(document.activeElement);
      const next = index < 0 ? (event.shiftKey ? buttons.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next]?.focus({ preventScroll: true }); return;
    }
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Escape' || event.code === 'KeyG') { event.preventDefault(); onClose?.(); return; }
    const index = ['Digit1', 'Digit2', 'Digit3'].indexOf(event.code);
    if (index >= 0) { event.preventDefault(); if (cards[index]) choose(cards[index].id); return; }
    if ((event.code === 'Enter' || event.code === 'Space') && !event.target.closest('button')) event.preventDefault();
  }, true);
  addEventListener('keyup', event => { if (open) event.stopImmediatePropagation(); }, true);

  const ui = {
    show(offer) {
      if (!open) previousFocus = document.activeElement;
      cards = offer.slice(0, 3); open = true; overlay.hidden = false;
      cardsRoot.replaceChildren(...cards.map((card, index) => {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'cinscription-card'; button.dataset.inscription = card.id;
        button.style.setProperty('--mark', COLORS[card.id]);
        button.innerHTML = '<div class="cinscription-card-top"><kbd></kbd><span></span></div><i class="cinscription-glyph" aria-hidden="true"></i><h3></h3><p class="cinscription-description"></p><div class="cinscription-effect"><small>领悟后</small><p></p></div><small class="cinscription-previous"></small><b class="cinscription-pick">领悟此铭 <span aria-hidden="true">↗</span></b>';
        button.querySelector('kbd').textContent = String(index + 1);
        button.querySelector('.cinscription-card-top span').textContent = card.level === 2 ? '精进 · 二阶' : '初悟 · 一阶';
        button.querySelector('.cinscription-glyph').textContent = GLYPHS[card.id];
        button.querySelector('h3').textContent = card.name;
        button.querySelector('.cinscription-description').textContent = card.description;
        button.querySelector('.cinscription-effect p').textContent = card.effects[card.level - 1];
        button.querySelector('.cinscription-previous').textContent = card.level === 2 ? `当前一阶：${card.effects[0]}` : '本局持续生效 · 后续可再精进';
        return button;
      }));
      updateCopy(); ui.render({ levels, pendingCount });
      heading.focus({ preventScroll: true });
    },
    hide() {
      if (!open) return;
      open = false; overlay.hidden = true;
      if (previousFocus?.isConnected && !previousFocus.closest('[hidden]')) previousFocus.focus({ preventScroll: true });
      else requestAnimationFrame(() => {
        if (open) return;
        const target = previousFocus?.isConnected && !previousFocus.closest('[hidden]') ? previousFocus : action;
        if (!target.closest('[hidden]')) target.focus({ preventScroll: true });
      });
    },
    render(state) {
      levels = state.levels; pendingCount = state.pendingCount;
      const added = attachLearned(), next = JSON.stringify([levels, pendingCount]);
      if (added || next !== signature) {
        signature = next;
        for (const section of [...learned, collection]) renderLearned(section);
        action.querySelector('span').textContent = pendingCount > 0 ? `剑铭 · 待悟 ${pendingCount}` : '剑铭';
        action.dataset.pending = String(pendingCount > 0);
        action.setAttribute('aria-label', pendingCount > 0 ? `剑铭，待悟 ${pendingCount} 次，按 G 打开` : '剑铭，查看本局已悟，按 G 打开');
      }
      if (open) updateCopy();
    },
    get isOpen() { return open; },
  };
  ui.render({ levels, pendingCount });
  return ui;
}
