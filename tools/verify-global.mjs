// Production regression for loading fallback, modal focus, configuration bounds and mobile scrolling.
// GAME_URL and CHROME_PATH follow the other browser checks. One browser runs sequentially.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const base = process.env.GAME_URL ?? 'http://127.0.0.1:4173/';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(existsSync), headless: true, args: ['--enable-gpu', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const checks = [], errors = [];
let page;
mkdirSync('../previews', { recursive: true });
const button = name => page.getByRole('button', { name, exact: true });
const wait = fn => page.waitForFunction(fn, null, { polling: 100 });
async function load(context, query) {
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', e => errors.push(e.stack));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const started = Date.now();
  await page.goto(`${base}?harness=1${query}`, { waitUntil: 'domcontentloaded' });
  const report = setInterval(() => {
    void page.evaluate(() => ({ ready: window.__ready, label: document.querySelector('#loadLabel')?.textContent,
      modules: window.__integration?.ok.length, frames: window.__app?.G.uFrame.value }))
      .then(status => console.log(JSON.stringify(status))).catch(() => {});
  }, 15000);
  try {
    await page.waitForFunction(() => window.__ready === true && !!window.__full?.game, null, { timeout: 300000, polling: 100 });
    await page.locator('#load').waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => window.__integration.failed), []);
    console.log(`Ready in ${Date.now() - started}ms`);
  } finally { clearInterval(report); }
}
async function begin() {
  await page.locator('.title .go').click();
  await checkFocusCycle(page.getByRole('dialog', { name: '江湖对话', exact: true }));
  await button('继续').click(); await button('继续前行').click();
  await wait(() => !window.__full.game.chapter.modal && window.__full.game.state === 'playing');
}
async function checkFocusCycle(dialog) {
  const fields = dialog.locator('button:visible:not([disabled]), input:visible:not([disabled])');
  await fields.last().focus(); await page.keyboard.press('Tab');
  assert.equal(await fields.first().evaluate(el => el === document.activeElement), true, 'Tab must wrap inside the modal');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await fields.last().evaluate(el => el === document.activeElement), true, 'Shift+Tab must wrap inside the modal');
  await page.locator('#c').focus(); await page.keyboard.press('Tab');
  assert.equal(await fields.first().evaluate(el => el === document.activeElement), true, 'Tab must recover focus from outside the modal');
}
async function swipe(context, selector) {
  const pane = page.locator(selector);
  await pane.evaluate(e => { e.scrollTop = 0; });
  assert.ok(await pane.evaluate(e => e.scrollHeight > e.clientHeight + 20), `${selector} needs scrollable content`);
  const box = await pane.boundingBox(), cdp = await context.newCDPSession(page);
  const x = box.x + box.width * .7, y0 = box.y + box.height - 15, y1 = box.y + 20;
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
    for (let y = y0 - 10; y >= y1; y -= 12) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(300);
    const top = await pane.evaluate(e => e.scrollTop);
    assert.ok(top > 20, `${selector} did not scroll: ${top}`);
    return top;
  } finally { await cdp.detach(); }
}
try {
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await desktop.addInitScript(() => {
    localStorage.setItem('wx.quality', '__proto__');
    const NativeWorker = window.Worker;
    window.__terrainWorkerBlocks = 0;
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        if (String(url).includes('terrain-worker')) {
          window.__terrainWorkerBlocks++;
          throw new DOMException('Terrain worker creation blocked for regression', 'SecurityError');
        }
        super(url, options);
      }
    };
  });
  await load(desktop, '&q=constructor&level=toString&touch=0');
  assert.deepEqual(await page.evaluate(() => ({ map: window.__full.level.id, quality: window.__app.quality.name })), { map: 'niujia', quality: 'low' });
  checks.push('invalid URL and saved configuration fall back to a playable village and low quality');
  assert.equal(await page.evaluate(() => window.__terrainWorkerBlocks > 0 && !!window.__app.scene.getObjectByName('terrain')), true);
  checks.push('blocked terrain worker creation falls back to a complete visible ground mesh without integration errors');
  await begin();
  const manualTrigger = page.locator('[data-do="manual"]');
  await manualTrigger.focus(); await page.keyboard.press('z');
  await checkFocusCycle(page.getByRole('dialog', { name: '全真剑谱', exact: true }));
  await page.keyboard.press('z');
  await wait(() => document.activeElement.matches('[data-do="manual"]'));
  await page.setViewportSize({ width: 844, height: 390 });
  await button('设置').click(); await button('操控设置').click();
  await page.locator('[data-control="motion"]').focus(); await page.keyboard.press('Tab');
  assert.equal(await page.locator('[data-control-reset]').evaluate(el => {
    const field = el.getBoundingClientRect(), pane = el.closest('[data-settings-pane]').getBoundingClientRect();
    return el === document.activeElement && field.top >= pane.top - 1 && field.bottom <= pane.bottom + 1;
  }), true, 'short-screen keyboard navigation must reveal the focused settings control');
  await page.screenshot({ path: '../previews/七星剑境-键盘设置焦点.png' });
  await checkFocusCycle(page.getByRole('dialog', { name: '江湖设置', exact: true }));
  await page.keyboard.press('Escape');
  await wait(() => document.activeElement.matches('[data-do="audio"]'));
  checks.push('story dialogue and manual contain keyboard focus; closing restores the trigger; short-screen settings reveal and contain focused controls');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press('Escape');
  await wait(() => window.__full.game.paused);
  // Reproduce a high-quality adaptive reduction, then switch through the real menu.
  await page.evaluate(() => { window.__app.perf.scale = .72; });
  await page.locator('.pause [data-q="low"]').focus(); await page.keyboard.press('Space');
  const render = await page.evaluate(() => ({ scale: window.__app.pipeline.renderScale, quality: window.__app.quality.name }));
  assert.equal(render.quality, 'low'); assert.ok(render.scale >= .5);
  assert.equal(await page.evaluate(() => window.__full.game.paused), true, 'changing quality with the keyboard must keep the game paused');
  checks.push('manual quality switch respects the new render-resolution minimum');
  await page.locator('.pause [data-act="controls"]').focus(); await page.keyboard.press('Enter');
  await page.locator('.pause.show-ctl').waitFor();
  await page.setViewportSize({ width: 844, height: 390 });
  assert.equal(await page.locator('.pause .pn').evaluate(el => {
    const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
  }), true);
  await page.screenshot({ path: '../previews/七星剑境-横屏暂停菜单.png' });
  await page.keyboard.press('Escape');
  await page.locator('.pause.show-ctl').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.__full.game.paused), true, 'Esc closes controls before resuming');
  await checkFocusCycle(page.getByRole('dialog', { name: '暂停菜单', exact: true }));
  await page.locator('.pause [data-act="resume"]').focus(); await page.keyboard.press('Enter');
  await wait(() => !window.__full.game.paused);
  checks.push('native pause actions accept Enter/Space; controls fit short screens; Esc closes the controls without resuming; keyboard resume restores play');
  await desktop.close();

  const mobile = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await load(mobile, '&q=low&touch=1&verify=1'); await begin();
  // The opt-in QA toolbar covers gameplay buttons at phone widths; hide it while checking real menus.
  const qaStyle = await page.addStyleTag({ content: '.cverify{visibility:hidden!important}' });
  await button('设置').click(); await button('操控设置').click();
  const settings = await swipe(mobile, '[data-settings-pane="controls"]');
  await page.screenshot({ path: '../previews/七星剑境-触屏设置滚动.png' });
  await button('返回江湖').click();
  await page.locator('[data-do="manual"]').click();
  const manual = await swipe(mobile, '.cmanual:not(.caudiopanel) .cmwrap');
  await page.screenshot({ path: '../previews/七星剑境-触屏剑谱滚动.png' });
  await page.locator('[data-book="close"]').click();
  // Earn the three cards through the normal first battle and the visible QA clear action.
  await qaStyle.evaluate(el => el.remove());
  await button('到目标附近').click(); await page.keyboard.press('x');
  await button('继续').click(); await button('继续').click();
  await page.getByRole('button', { name: /^先安顿伤者/ }).click();
  await wait(() => !window.__full.game.director.pending.length && window.__full.game.enemies.some(e => e.active && e.alive));
  await button('清除当前敌人').click();
  await page.addStyleTag({ content: '.cverify{visibility:hidden!important}' });
  await page.getByRole('dialog', { name: '战后悟剑' }).waitFor();
  const progression = await swipe(mobile, '.cprogression-wrap');
  await page.screenshot({ path: '../previews/七星剑境-触屏悟剑滚动.png' });
  await page.locator('.cprogression-x').click();
  assert.equal(await page.evaluate(() => window.__full.game.chapter.modal), false);
  const gestures = await page.evaluate(() => {
    const dispatch = selector => document.querySelector(selector).dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true }));
    return { controls: dispatch('.wxt .zl'), modal: dispatch('.cprogression-wrap') };
  });
  assert.deepEqual(gestures, { controls: false, modal: true });
  await page.locator('.tb[data-a="dodge"]').click();
  await page.locator('.tb[data-a="dodge"].recovering').waitFor();
  checks.push(`native touch scrolls settings (${settings}px), manual (${manual}px) and inscriptions (${progression}px); combat gestures and dodge still work`);
  await wait(() => window.__full.game.player.state === 'loco');
  const lightBox = await page.locator('.tb[data-a="light"]').boundingBox();
  const touch = await mobile.newCDPSession(page);
  try {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: lightBox.x + lightBox.width/2, y: lightBox.y + lightBox.height/2 }] });
    await wait(() => window.__full.game.player.state === 'charge' && window.__full.game.player.chargeT > .25);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.__full.game.player.state), 'loco', 'a cancelled touch charge must not release a heavy attack');
    assert.equal(await page.evaluate(() => window.__full.game.input.touch.n), 0);
  } finally { await touch.detach(); }
  checks.push('native touch cancellation releases the captured finger and cancels uncommitted charge without a heavy attack');
  await mobile.close();
  assert.deepEqual(errors, []);
  writeFileSync('../previews/global-verification.json', JSON.stringify({ checks, errors }, null, 2));
  console.log(JSON.stringify({ checks, errors }, null, 2));
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: '../previews/global-failure.png' }).catch(() => {});
    console.error(await page.evaluate(() => ({ ready: window.__ready, label: document.querySelector('#loadLabel')?.textContent,
      integration: window.__integration, stats: window.__app?.stats(), modal: window.__full?.game.chapter.modal })).catch(() => ({})));
  }
  console.error(error); console.error(errors); process.exitCode = 1;
} finally { await browser.close(); }
