import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const executablePath = process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/opt/google/chrome/chrome',
].find(existsSync);

test('real menus keep keyboard focus visible and touch interruptions preserve independent input sources', { skip: !executablePath && 'Chrome/Chromium is not installed' }, async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
    await page.route('http://menus.test/**', route => {
      const path = new URL(route.request().url()).pathname;
      let contentType = 'text/javascript', body;
      if (path === '/') {
        contentType = 'text/html';
        body = `<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/progression-style.css"><button id="before">Before menu</button><script type="importmap">{"imports":{"three":"/three/three.module.js"}}</script><script type="module">
          import { createSwordSandbox } from '/src/condor/sandbox.js';
          import { createProgressionUI } from '/src/condor/progression-ui.js';
          import { SWORD_INSCRIPTIONS } from '/src/condor/sword-build.js';
          const systems = [], game = window.game = { state:'playing', paused:false,
            input:{ clear(){}, exitLock(){}, requestLock(){}, touch:{enabled:false} }, camera:{} };
          createSwordSandbox({level:{title:'演武'}, add(s){systems.push(s)}}, game);
          const progression = createProgressionUI(game, document.querySelector('#condor'), {
            onClose(){progression.hide(); game.chapter.modal=false;},
            onOpen(){game.chapter.modal=true; progression.show(SWORD_INSCRIPTIONS.slice(0,3).map(card=>({...card,level:1})));}
          });
          document.body.insertAdjacentHTML('beforeend','<button id="after">After menu</button>');
          function update(){for(const s of systems)s.update?.(); requestAnimationFrame(update)} update();
          window.ready = true;
        </script>`;
      } else if (path === '/style.css') { contentType = 'text/css'; body = source('./chapter.css'); }
      else if (path === '/progression-style.css') { contentType = 'text/css'; body = source('./progression-ui.css'); }
      else if (path === '/src/condor/sandbox.js') body = source('./sandbox.js');
      else if (path === '/src/condor/sword-manual.js') body = source('./sword-manual.js');
      else if (path === '/src/condor/sound-panel.js') body = source('./sound-panel.js');
      else if (path === '/src/condor/progression-ui.js') body = source('./progression-ui.js');
      else if (path === '/src/condor/sword-build.js') body = source('./sword-build.js');
      else if (path === '/src/core/noise.js') body = source('../core/noise.js');
      else if (path === '/src/core/bus.js') body = source('../core/bus.js');
      else if (path === '/src/game/input.js') body = source('../game/input.js');
      else if (path === '/src/ui/touch.js') body = source('../ui/touch.js');
      else if (path === '/src/ui/dialog-focus.js') body = source('../ui/dialog-focus.js');
      else if (path === '/three/three.module.js') body = source('../../node_modules/three/build/three.module.js');
      else if (path === '/three/three.core.js') body = source('../../node_modules/three/build/three.core.js');
      else if (path.endsWith('.css')) body = '';
      else body = 'export const bus={emit(){}}; export const SWORD_PATHS=[]; export function createSwordArts(){} export function createExperienceQA(){} export function createEncounterExperience(){} export function createSwordTitle(){}';
      return route.fulfill({ contentType, body });
    });
    await page.goto('http://menus.test/');
    await page.waitForFunction(() => window.ready).catch(error => { throw new Error(`${error.message}; ${errors.join('; ')}`); });
    const manual = page.locator('[data-do=manual]'), closeBook = page.locator('.cmclose');
    await manual.focus(); await page.keyboard.press('z');
    await page.keyboard.press('Tab');
    assert.equal(await closeBook.evaluate(el => el === document.activeElement), true, 'forward Tab must stay inside the book');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await closeBook.evaluate(el => el === document.activeElement), true, 'reverse Tab must stay inside the book');
    await page.locator('#before').focus(); await page.keyboard.press('Tab');
    assert.equal(await closeBook.evaluate(el => el === document.activeElement), true, 'Tab must recover focus from outside the modal');
    await page.locator('#before').focus(); await page.keyboard.press('Shift+Tab');
    assert.equal(await closeBook.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('z');
    await page.waitForFunction(() => document.activeElement.matches('[data-do=manual]'));

    await page.locator('[data-do=audio]').click();
    await page.getByRole('button', { name: '操控设置', exact: true }).click();
    const reset = page.locator('[data-control-reset]'), pane = page.locator('[data-settings-pane=controls]');
    await pane.evaluate(el => { el.style.maxHeight = '95px'; el.scrollTop = 0; });
    await page.locator('[data-control=motion]').focus(); await page.keyboard.press('Tab');
    assert.equal(await reset.evaluate(el => el === document.activeElement), true);
    assert.equal(await reset.evaluate(el => {
      const field = el.getBoundingClientRect(), scroll = el.closest('[data-settings-pane]').getBoundingClientRect();
      return field.top >= scroll.top - 1 && field.bottom <= scroll.bottom + 1;
    }), true, 'keyboard focus must scroll the last control into view on short screens');
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('[data-audio=close]').evaluate(el => el === document.activeElement), true, 'settings must wrap forward');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await reset.evaluate(el => el === document.activeElement), true, 'settings must wrap backward');
    await page.locator('#after').focus(); await page.keyboard.press('Tab');
    assert.equal(await page.locator('[data-audio=close]').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement.matches('[data-do=audio]'));
    assert.equal(await page.evaluate(() => window.game.chapter.modal), false);

    await page.locator('.cprogression-open').click();
    await page.locator('.cprogression-wrap').evaluate(el => { el.style.maxHeight = '180px'; el.scrollTop = 0; });
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.locator('.cprogression-close').evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator('.cprogression-close').evaluate(el => {
      const button = el.getBoundingClientRect(), panel = el.closest('.cprogression-wrap').getBoundingClientRect();
      return button.top >= panel.top - 1 && button.bottom <= panel.bottom + 1;
    }), true, 'reverse Tab must reveal the offscreen progression footer');
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('.cprogression-x').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement.matches('.cprogression-open'));

    const touch = await page.evaluate(async () => {
      const { Input } = await import('/src/game/input.js');
      const { createTouchControls } = await import('/src/ui/touch.js');
      const { bus } = await import('/src/core/bus.js');
      const root = document.createElement('div'); root.className = 'wx'; root.dataset.state = 'playing'; document.body.append(root);
      const input = new Input(document.createElement('canvas'), { pointerLock: false });
      const player = { state: 'loco', drawn: true, focus: 0, clearQueuedInput() { this.state = 'loco'; } };
      const game = { input, player, clearInput() { input.clear(); player.clearQueuedInput(); } };
      const controls = createTouchControls({ params: new URLSearchParams('touch=1'), add(){}, remove(){} }, { game, hud: { el: root } });
      controls.update(1 / 60, 0);
      const chapterRoot = document.querySelector('#condor');
      const story = document.createElement('section'), compact = document.createElement('div');
      story.className = 'cdialog'; story.hidden = true; story.innerHTML = '<button>继续</button>';
      compact.className = 'ccombat'; chapterRoot.append(story, compact);
      const chrome = () => [root.querySelector('.tb'), root.querySelector('.stick'), root.querySelector('.tp'), compact, story.querySelector('button'), root.querySelector('.wxrot')]
        .map(el => getComputedStyle(el).visibility);
      story.hidden = false; const dialogueChrome = chrome();
      story.hidden = true; document.body.classList.add('condor-dialogue');
      const otherModalChrome = chrome().slice(0, 4);
      document.body.classList.remove('condor-dialogue');
      const restoredChrome = chrome().slice(0, 4);
      story.remove(); compact.remove();
      function point(selector, type, id, x = 100, y = 250) {
        root.querySelector(selector).dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
        input.update(1 / 60);
      }
      point('.zl', 'pointerdown', 11); point('.zl', 'pointermove', 11, 160, 210);
      point('[data-a=block]', 'pointerdown', 12); point('[data-a=light]', 'pointerdown', 13);
      player.state = 'charge';
      point('[data-a=light]', 'pointercancel', 13);
      const cancelled = { state: player.state, moving: input.move.lengthSq() > 0, block: input.b.block.down, light: input.b.light.down, pointers: input.touch.n };
      const hybrid = [];
      const key = (code, down) => dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true }));
      const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })) };
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
      for (const source of ['keyboard', 'gamepad', 'virtual', 'heavy']) {
        if (source === 'keyboard') key('KeyJ', true);
        else if (source === 'gamepad') pad.buttons[2].pressed = true;
        else if (source === 'virtual') input.virtual.hold('light', true);
        else key('KeyC', true);
        point('[data-a=light]', 'pointerdown', 30); player.state = 'charge';
        point('[data-a=light]', 'pointercancel', 30);
        hybrid.push(player.state);
        key('KeyJ', false); key('KeyC', false); pad.buttons[2].pressed = false; input.virtual.hold('light', false); input.update(1 / 60);
      }
      delete navigator.getGamepads;
      point('[data-a=light]', 'pointerdown', 31); player.state = 'charge';
      point('[data-a=light]', 'lostpointercapture', 31);
      const lostCapture = player.state;
      point('[data-a=light]', 'pointerdown', 32); player.state = 'charge';
      point('[data-a=light]', 'pointerup', 32);
      const deliberateRelease = player.state;
      point('[data-a=light]', 'pointerdown', 14); player.state = 'charge';
      dispatchEvent(new Event('blur'));
      const blurred = { state: player.state, pointers: input.touch.n, pressed: !!root.querySelector('.tb.on, .stick.live') };
      point('.zl', 'pointerdown', 21); point('.zl', 'pointermove', 21, 160, 210);
      point('[data-a=light]', 'pointerdown', 22);
      const resumed = { moving: input.move.lengthSq() > 0, light: input.b.light.down };
      bus.emit('chapter:modal', { open: true }); input.update(1 / 60);
      const modal = { pointers: input.touch.n, pressed: !!root.querySelector('.tb.on, .stick.live'), moving: input.move.lengthSq() > 0, light: input.b.light.down };
      controls.dispose(); input.dispose(); root.remove();
      return { cancelled, hybrid, lostCapture, deliberateRelease, blurred, resumed, modal, dialogueChrome, otherModalChrome, restoredChrome };
    });
    assert.deepEqual(touch.dialogueChrome, ['hidden', 'hidden', 'visible', 'hidden', 'visible', 'hidden'], 'story text must hide combat controls and the rotate hint while keeping pause and dialogue controls visible');
    assert.deepEqual(touch.otherModalChrome, ['visible', 'visible', 'visible', 'visible'], 'settings/manual modal state must not trigger the story-only chrome selector');
    assert.deepEqual(touch.restoredChrome, ['visible', 'visible', 'visible', 'visible'], 'closing story dialogue must restore combat chrome');
    assert.deepEqual(touch.cancelled, { state: 'loco', moving: true, block: true, light: false, pointers: 2 }, 'cancelled charge must not fire or release the other fingers');
    assert.deepEqual(touch.hybrid, ['charge', 'charge', 'charge', 'charge'], 'keyboard, gamepad, virtual light and heavy inputs retain their held charge');
    assert.equal(touch.lostCapture, 'loco');
    assert.equal(touch.deliberateRelease, 'charge', 'a deliberate release must keep the charge available for its committed strike');
    assert.deepEqual(touch.blurred, { state: 'loco', pointers: 0, pressed: false }, 'blur must clear touch ownership and queued charge');
    assert.deepEqual(touch.resumed, { moving: true, light: true }, 'new fingers must work immediately after blur');
    assert.deepEqual(touch.modal, { pointers: 0, pressed: false, moving: false, light: false }, 'opening a modal must release captured combat gestures');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
