import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const executablePath = process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(existsSync);

test('two-thumb combat slides from charge or guard to dodge without losing movement or firing twice', {
  skip: !executablePath && 'Chrome/Chromium is not installed',
}, async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    await page.route('http://touch.test/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: `
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js"}}</script>
        <div class="wx" style="position:absolute;inset:0" data-state="playing"></div>` });
      if (!path.endsWith('.js')) return route.fulfill({ status: 404 });
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL('../..' + path, import.meta.url)) });
    });
    await page.goto('http://touch.test/');
    await page.evaluate(async () => {
      const { Input } = await import('/src/game/input.js');
      const { Player } = await import('/src/game/player.js');
      const { createTouchControls } = await import('/src/ui/touch.js');
      const input = new Input(document.createElement('canvas'), { pointerLock: false });
      const game = { input, enemies: [], camera: { heading: 0 }, collideStatic() {}, heightAt: () => 0,
        AnimatorClass: class { play() {} stop() {} setLocomotion() {} } };
      const p = game.player = new Player(game, {});
      const controls = createTouchControls({ params: new URLSearchParams('touch=1'), add(){}, remove(){} },
        { game, hud: { el: document.querySelector('.wx') } });
      window.readLook = sensitivity => {
        input.update(1); // settle the touch smoothing between samples
        input.touch.sensitivity = sensitivity;
        return input.look.toArray();
      };
      window.tick = (frames = 1) => {
        for (let i = 0; i < frames; i++) {
          input.update(1 / 60);
          p.think(1 / 60, input);
          p.integrate(1 / 60);
          controls.update(1 / 60);
          input.endFrame();
        }
        return { state: p.state, clip: p.clip, pointers: input.touch.n, move: input.move.toArray(),
          dodge: input.b.dodge.pressed, held: input.b.light.down || input.b.block.down, dirX: p.lunge.dir.x };
      };
      window.tick();
    });
    const cdp = await page.context().newCDPSession(page);
    const send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const tick = frames => page.evaluate(value => window.tick(value), frames);
    const button = async name => {
      const box = await page.locator(`[data-a="${name}"]`).boundingBox();
      return { id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const light = await button('light'), dodge = await button('dodge');
    const moving = { id: 1, x: 80, y: 379 };
    await send('touchStart', { ...moving, x: 9 });
    assert.deepEqual((await tick()).move, [0, 0], 'a landing near the bezel must be neutral');
    await send('touchMove', moving);
    assert.deepEqual((await tick()).move, [1, 0]);
    await send('touchStart', moving, light);
    assert.equal((await tick()).clip, 'attack1');
    assert.equal((await tick(90)).state, 'charge');
    assert.equal(await page.locator('[data-a=light].full').count(), 1, 'the ring signals full charge');
    assert.equal(await page.locator('[data-a=dodge] .c-btn-label').textContent(), '滑入闪避');
    await send('touchMove', moving, { ...light, x: light.x - 24 });
    assert.equal((await tick()).state, 'charge', 'drift outside the dodge ring must not release the charge');
    await send('touchMove', moving, dodge);
    const evasive = await tick();
    assert.equal(evasive.state, 'dodge');
    assert.ok(evasive.dodge && !evasive.held && evasive.pointers === 2 && evasive.dirX < -.9);
    await send('touchMove', moving, light);
    await send('touchMove', moving, dodge);
    assert.equal((await tick()).dodge, false, 'sliding back and forth must not repeat a dodge');
    await send('touchEnd', dodge);
    const lifted = await tick();
    assert.equal(lifted.pointers, 1);
    assert.deepEqual(lifted.move, [1, 0]);
    await send('touchEnd');
    assert.equal((await tick(80)).pointers, 0);

    await send('touchStart', light);
    assert.equal((await tick(45)).state, 'charge');
    await send('touchEnd');
    assert.equal((await tick()).clip, 'heavy', 'a normal release still commits the heavy strike');
    assert.equal((await tick(120)).state, 'loco');

    await send('touchStart', { id: 3, x: 450, y: 180 });
    await send('touchMove', { id: 3, x: 500, y: 200 });
    const normal = await page.evaluate(() => window.readLook(1.5));
    await send('touchMove', { id: 3, x: 550, y: 220 });
    const faster = await page.evaluate(() => window.readLook(1));
    assert.ok(normal.every((v, i) => v > 0 && Math.abs(faster[i] / v - 1.5) < 1e-5),
      'a live sensitivity change scales both axes, starting from 100%');
    await send('touchEnd');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForSelector('.wx.portrait');
    await send('touchStart', await button('block'));
    assert.equal((await tick()).state, 'block');
    await send('touchMove', await button('dodge'));
    assert.equal((await tick()).state, 'dodge');
    await send('touchCancel');
    assert.equal((await tick()).pointers, 0);
    assert.equal(await page.locator('.tb.on').count(), 0);
  } finally {
    await browser.close();
  }
});
