import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const executablePath = process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(existsSync);

test('pause actions, quality and realm selection work through real keyboard input without reaching gameplay', { skip: !executablePath && 'Chrome/Chromium is not installed' }, async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('http://pause.test/**', route => {
      const path = new URL(route.request().url()).pathname;
      let contentType = 'text/javascript', body;
      if (path === '/') {
        contentType = 'text/html';
        body = `<canvas id="c" tabindex="0"></canvas><div id="hud"></div>
          <script type="importmap">{"imports":{"three":"/three.js"}}</script><script type="module">
          import * as THREE from 'three';
          import { bus } from '/src/core/bus.js';
          import { Input } from '/src/game/input.js';
          import { createHUD } from '/src/ui/hud.js';
          import { createSwordTitle } from '/src/condor/presentation.js';
          import { createLevelRuntime } from '/src/levels/runtime.js';
          const canvas = document.querySelector('canvas'), systems = [];
          const app = { camera:new THREE.PerspectiveCamera(), renderer:{domElement:canvas},
            pipeline:{fx:{fade(){}}}, add(s){systems.push(s)}, remove(){} };
          const hud = window.hud = createHUD(app);
          window.bus = bus;
          window.bootCount = Number(sessionStorage.getItem('boots') || 0) + 1;
          sessionStorage.setItem('boots', String(window.bootCount));
          const input = window.input = new Input(canvas,{pointerLock:false});
          const events = window.events = [];
          for(const name of ['ui:start','ui:resume','ui:restart','ui:quality','ui:next']) bus.on(name,p=>{
            events.push([name,p]); if(name==='ui:resume') hud.setState('playing');
            if(name==='ui:restart') sessionStorage.setItem('endingRestarts', String(Number(sessionStorage.getItem('endingRestarts') || 0) + 1));
            if(name==='ui:start') sessionStorage.setItem('starts', String(Number(sessionStorage.getItem('starts') || 0) + 1));
          });
          window.checkInput = ()=>{input.update(1/60); return {start:input.b.start.pressed,lock:input.b.lock.pressed,dodge:input.b.dodge.pressed};};
          createLevelRuntime(app,{level:{id:'steppe',title:'草原',env:{},next:'bamboo'}});
          createSwordTitle({...app,level:{id:'steppe'}},'演武');
          await hud.ready; hud.setState('paused'); window.ready=true;
        </script>`;
      } else if (path === '/three.js' || path === '/three.core.js') {
        body = readFileSync(new URL(`../../node_modules/three/build/${path === '/three.js' ? 'three.module.js' : 'three.core.js'}`, import.meta.url), 'utf8');
      } else if (path === '/src/ui/textures.js') {
        const pixel = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
        body = `export async function buildTextures(){return {seals:${JSON.stringify(Object.fromEntries(['title','sword','xia','fall'].map(key => [key, pixel])))}}}`;
      } else if (path === '/src/core/lamps.js') body = 'export const lamps={add(){}}';
      else if (path === '/src/core/atmosphere.js') body = 'export const patchMaterial=x=>x';
      else if (path === '/src/core/globals.js') body = 'export const LAYERS={WORLD:0}';
      else if (path === '/src/fx/storm.js') body = 'export function createLightning(){}';
      else if (path.startsWith('/src/') && path.endsWith('.js')) body = readFileSync(new URL(`../..${path}`, import.meta.url), 'utf8');
      else return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ contentType, body });
    });
    await page.goto('http://pause.test/'); await page.waitForFunction(() => window.ready);
    await page.evaluate(() => { sessionStorage.setItem('starts','0'); window.input.clear(); window.hud.setState('title'); });
    await page.waitForFunction(() => document.activeElement.id === 'c');
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('.title .go').evaluate(el => el === document.activeElement), true, 'Tab from the canvas must reach the title action');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.locator('.ctitle-realms a').last().evaluate(el => el === document.activeElement), true, 'realm links must participate in title focus navigation');
    await page.keyboard.press('Enter'); await page.waitForURL('**/?level=town');
    await page.waitForFunction(() => window.ready);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('starts')), '0', 'activating a realm link must not start the departing game');
    const controls = page.locator('[data-act="controls"]');
    await controls.evaluate(async button => {
      window.hud.setState('playing');
      window.hud.setState('paused');
      button.focus();
      await new Promise(requestAnimationFrame);
    });
    assert.equal(await controls.evaluate(el => el === document.activeElement), true, 'opening the menu must not steal an early selection');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.pause').evaluate(el => el.classList.contains('show-ctl')), true, 'Enter must activate the native controls button');
    assert.deepEqual(await page.evaluate(() => window.checkInput()), { start: false, lock: false, dodge: false });
    await page.setViewportSize({ width: 844, height: 390 });
    assert.equal(await page.locator('.pause .pn').evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
    }), true, 'expanded controls must fit a short landscape screen and scroll inside the menu');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.pause').evaluate(el => el.classList.contains('show-ctl')), false);
    assert.equal(await page.evaluate(() => { window.input.update(1/60); return window.input.b.pause.pressed; }), false, 'closing controls must not also resume gameplay');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('.pause').evaluate(el => el.classList.contains('show-ctl')), true);
    await page.keyboard.press('Space');
    assert.equal(await page.locator('.pause').evaluate(el => el.classList.contains('show-ctl')), false, 'Space must activate without being swallowed by gameplay');
    const quality = page.getByRole('button', { name: '流畅', exact: true });
    await quality.focus(); await page.keyboard.press('Enter');
    assert.equal(await quality.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => window.events.filter(([name]) => name === 'ui:quality').length), 1);
    assert.deepEqual(await page.evaluate(() => window.checkInput()), { start: false, lock: false, dodge: false });
    const realm = page.getByRole('button', { name: '演武·竹林', exact: true });
    await realm.focus(); await page.keyboard.press('Tab');
    assert.equal(await page.locator('[data-level="town"]').evaluate(el => el === document.activeElement), true, 'Tab must reach the next realm');
    await page.getByRole('button', { name: /重来/ }).focus(); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.events.filter(([name]) => name === 'ui:restart').length), 1);
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: /继续/ }).focus(); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.hud.state), 'playing');
    await page.waitForFunction(() => document.activeElement.id === 'c');
    await page.evaluate(() => { window.input.clear(); window.hud.setState('paused'); });
    await realm.focus(); await page.keyboard.press('Enter');
    await page.waitForURL('**/?level=bamboo');
    await page.waitForFunction(() => window.ready);
    const boots = await page.evaluate(() => {
      sessionStorage.setItem('endingRestarts', '0');
      window.bus.emit('game:state', { state: 'victory' });
      for (let i = 0; i < 60; i++) window.hud.update(.1, 0, null, .1);
      return window.bootCount;
    });
    await page.addStyleTag({ content: '.wx .end.on .go{animation:none;opacity:1}' });
    const forward = page.locator('.victory .go');
    await page.keyboard.press('Tab');
    assert.equal(await forward.evaluate(el => el === document.activeElement), true, 'the victory action must be keyboard reachable');
    await forward.click();
    await page.waitForFunction(previous => window.ready && window.bootCount > previous, boots);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('endingRestarts')), '0', 'forward travel must never issue a restart first');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
