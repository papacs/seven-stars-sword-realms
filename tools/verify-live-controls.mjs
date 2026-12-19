// Production keyboard/mouse plus native multi-touch input. One browser, sequential pages.
// GAME_URL=https://play1.heyluckyme.com/ node tools/verify-live-controls.mjs
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { continueDesktopStory, continueMobileStory } from './live-mobile-story.mjs';

const base = process.env.GAME_URL ?? 'http://127.0.0.1:4173/';
const bootTimeoutMs = Number(process.env.BOOT_TIMEOUT_MS) || 300000;
const devices = [...new Set((process.env.DEVICES ?? 'desktop,mobile').split(',').map(value => value.trim()))];
assert.ok(devices.length && devices.every(device => ['desktop', 'mobile'].includes(device)), 'DEVICES accepts desktop,mobile');
const reportPath = devices.length === 1 ? `../previews/production-${devices[0]}-verification.json` : '../previews/production-controls-verification.json';
const checks = [], loading = [], gameplayStats = [], errors = [], consoleErrors = [], networkFailures = [];
const closingDevices = new Set();
const pendingByDevice = new Map();
const pendingSnapshot = pending => [...pending.values()].map(item => ({ ...item, elapsedMs: Date.now() - item.startedAt }))
  .sort((a, b) => b.elapsedMs - a.elapsedMs).slice(0, 5);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(existsSync), headless: true, args: ['--enable-gpu', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
mkdirSync('../previews', { recursive: true });
let page, activeDevice;
const wait = fn => page.waitForFunction(fn, null, { polling: 16 });
const position = () => page.evaluate(() => window.__full.game.player.pos.toArray());
const moved = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const idle = () => wait(() => window.__full.game.player.state === 'loco');

async function load(context, device, query) {
  activeDevice = device; page = await context.newPage(); page.setDefaultTimeout(30000);
  const pending = new Map(); pendingByDevice.set(device, pending);
  page.on('request', request => pending.set(request, { url: request.url(), type: request.resourceType(), startedAt: Date.now() }));
  page.on('requestfinished', request => pending.delete(request));
  page.on('pageerror', error => errors.push({ device, message: error.stack ?? error.message }));
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push({ device, message: message.text(), url: message.location().url });
  });
  page.on('requestfailed', request => {
    pending.delete(request);
    networkFailures.push({ device, url: request.url(), error: request.failure()?.errorText,
      duringContextClose: closingDevices.has(device) });
  });
  page.on('response', response => {
    if (response.status() >= 400) networkFailures.push({ device, url: response.url(), status: response.status() });
  });
  const url = new URL(base);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const started = Date.now();
  const heartbeat = setInterval(() => {
    void page.evaluate(() => {
      let gpuRenderer;
      if (window.__app?.renderer) {
        const gl = window.__app.renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
        gpuRenderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      }
      return { ready: !!window.__ready, stage: document.querySelector('#loadLabel')?.textContent,
        modules: window.__integration?.ok.length, frame: window.__app?.G.uFrame.value, gpuRenderer };
    }).then(status => console.log(JSON.stringify({ device, elapsedMs: Date.now() - started,
      pendingRequests: pendingSnapshot(pending), ...status }))).catch(() => {});
  }, 15000);
  try {
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    assert.ok(response?.ok(), `${device}: main page returned ${response?.status()}`);
    await page.waitForFunction(() => window.__ready === true && !!window.__full?.game, null, { timeout: bootTimeoutMs, polling: 100 });
    const readyMs = Date.now() - started;
    await page.locator('#load').waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => window.__integration.failed), []);
    assert.equal(await page.evaluate(() => !!window.__full.game.player.ch.skin &&
      window.__full.game.enemies.every(enemy => !!enemy.ch.skin)), true, `${device}: authored character models loaded`);
    loading.push({ device, url: url.href, readyMs, pendingAtReady: pendingSnapshot(pending), ...await page.evaluate(() => {
      const navigation = performance.getEntriesByType('navigation')[0];
      const resources = performance.getEntriesByType('resource');
      const gl = window.__app.renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
      return { domContentLoadedMs: Math.round(navigation.domContentLoadedEventEnd),
        resources: resources.length, transferredBytes: resources.reduce((sum, item) => sum + item.transferSize, 0),
        gpuRenderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        hardwareConcurrency: navigator.hardwareConcurrency,
        viewport: { width: innerWidth, height: innerHeight }, isMobile: matchMedia('(pointer:coarse)').matches,
        stats: window.__app.stats() };
    }) });
    console.log(`${device} ready in ${readyMs}ms`);
  } finally { clearInterval(heartbeat); }
}

async function begin(touch = false) {
  const activate = locator => touch ? locator.tap() : locator.click();
  await activate(page.locator('.title .go'));
  for (const name of ['继续', '继续前行']) {
    const viewport = page.viewportSize();
    for (const selector of ['.cdspeaker', '.cdtext', '.cdchoices']) {
      const box = await page.locator(selector).boundingBox();
      assert.ok(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= viewport.width + 1 &&
        box.y + box.height <= viewport.height + 1, `${selector}: opening dialogue fits ${viewport.width}×${viewport.height}`);
    }
    if (touch && name === '继续') {
      assert.equal(await page.locator('.wxrot').evaluate(el => getComputedStyle(el).visibility), 'hidden');
      await page.waitForTimeout(650);
      await page.screenshot({ path: '../previews/production-mobile-portrait-dialogue.png' });
    }
    await activate(page.getByRole('button', { name, exact: true }));
  }
  await wait(() => !window.__full.game.chapter.modal && window.__full.game.chapter.quest.stage === 'meeting' &&
    window.__full.game.camera.mode === 'follow' && window.__full.game.camera.modeT > 2.8);
}

try {
  if (devices.includes('desktop')) {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  // No harness: normal pointer capture. QA tools are hidden during controls, then used for progression.
  await load(desktop, 'desktop-1440x900', { q: 'low', touch: '0', verify: '1' });
  const desktopQaStyle = await page.addStyleTag({ content: '.cverify{display:none!important}' });
  await page.screenshot({ path: '../previews/production-desktop-title.png' });
  await begin();
  await page.locator('#c').focus(); await page.keyboard.press('f');
  await wait(() => window.__full.game.player.drawn && window.__full.game.player.state === 'loco');
  const swings = await page.evaluate(() => window.__full.game.player.swingId);
  await page.mouse.click(720, 500);
  await wait(() => document.pointerLockElement === document.querySelector('#c'));
  await page.waitForFunction(before => window.__full.game.player.swingId > before, swings, { polling: 16 });
  await idle();
  const heading = await page.evaluate(() => window.__full.game.camera.heading);
  await page.mouse.move(720, 450); await page.mouse.move(850, 420, { steps: 8 });
  await page.waitForFunction(before => Math.abs(window.__full.game.camera.heading - before) > .05, heading);
  await page.mouse.down({ button: 'right' });
  await wait(() => window.__full.game.player.state === 'block');
  await page.mouse.up({ button: 'right' }); await idle();
  checks.push('desktop: no-harness pointer capture with QA toolbar hidden; first left-click attacks and acquires pointer lock, mouse motion turns camera and right-button hold/release guards cleanly');

  const start = await position();
  await page.keyboard.down('w');
  await wait(() => window.__full.game.input.move.y > .9 && window.__full.game.player.vel.length() > 1);
  await page.waitForFunction(before => {
    const p = window.__full.game.player.pos; return Math.hypot(p.x - before[0], p.z - before[2]) > .4;
  }, start);
  await page.keyboard.down('Space'); await wait(() => window.__full.game.player.state === 'dodge');
  await page.keyboard.up('Space'); await page.keyboard.up('w'); await idle();
  await wait(() => window.__full.game.input.move.lengthSq() === 0 && window.__full.game.player.vel.length() < .1);
  const travelled = moved(start, await position());
  await page.keyboard.press('Escape'); await wait(() => window.__full.game.paused);
  assert.equal(await page.evaluate(() => window.__full.game.input.move.lengthSq()), 0);
  await page.locator('.pause [data-act="resume"]').click(); await wait(() => !window.__full.game.paused);
  await page.screenshot({ path: '../previews/production-desktop-controls.png' });
  checks.push(`desktop: native W moves ${travelled.toFixed(2)}m, W+Space performs directional dodge, release stops movement; Escape/resume clears held input`);
  // Real buffered input must draw the sheathed sword before the recovery attack/charge.
  for (const key of ['j', 'c']) {
    await page.keyboard.press('f');
    await wait(() => !window.__full.game.player.drawn && window.__full.game.player.state === 'loco');
    await page.keyboard.press('Space');
    await wait(() => window.__full.game.player.state === 'dodge' && window.__full.game.player.clipU > .6);
    if (key === 'c') await page.keyboard.down(key); else await page.keyboard.press(key);
    await wait(() => window.__full.game.player.state === 'draw');
    if (key === 'c') {
      await wait(() => window.__full.game.player.state === 'charge');
      assert.equal(await page.evaluate(() => window.__full.game.player.drawn), true);
      await page.keyboard.up(key);
    }
    await wait(() => window.__full.game.player.state === 'attack');
    assert.equal(await page.evaluate(() => window.__full.game.player.drawn), true);
    await idle();
  }
  checks.push('desktop: sheathed dodge recovery draws before J attacks and held C charges; releasing C attacks with the sword in hand');
  // After normal mouse checks, keep the QA progression phase unlocked so real toolbar clicks can target buttons.
  await wait(() => document.pointerLockElement === document.querySelector('#c'));
  await page.evaluate(() => { window.__full.game.input.pointerLock = false; document.exitPointerLock(); });
  await wait(() => window.__full.game.paused);
  await page.locator('.pause [data-act="resume"]').click(); await wait(() => !window.__full.game.paused);
  await desktopQaStyle.evaluate(element => element.remove());
  for (const [key, name] of [['2', '惊雷贯日'], ['3', '流云三叠']]) {
    await page.getByRole('button', { name: '补满七星', exact: true }).click();
    await page.locator('#c').focus(); await page.keyboard.press(key); await page.keyboard.press('e');
    await page.waitForFunction(name => window.__full.game.swordArts.lastCast?.name === name &&
      window.__full.game.combat.qi.some(q => q.handle?.age > .08 && !q.handle.dead), name, { polling: 16 });
    await page.evaluate(() => window.__app.freeze(true));
    const clean = await page.addStyleTag({ content: '.cverify{visibility:hidden!important}' });
    try { await page.screenshot({ path: `../previews/production-desktop-${name}.png` }); }
    finally { await clean.evaluate(element => element.remove()); await page.evaluate(() => window.__app.freeze(false)); }
    await idle();
  }
  checks.push('desktop: real E casts empowered pierce and fan sword arts without shader errors; screenshots captured at the live render scale (QA supplies focus/intent)');
  await continueDesktopStory(page, checks);
  assert.deepEqual(await page.evaluate(() => window.__integration.failed), []);
  gameplayStats.push({ device: activeDevice, phase: 'after-story', ...await page.evaluate(() => window.__app.stats()) });
  closingDevices.add(activeDevice); await desktop.close();
  }

  if (devices.includes('mobile')) {
  const mobile = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await load(mobile, 'mobile-844x390', { q: 'low', touch: '1', harness: '1', verify: '1' });
  const qaStyle = await page.addStyleTag({ content: '.cverify{display:none!important}' });
  await page.screenshot({ path: '../previews/production-mobile-title.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '../previews/production-mobile-portrait-title.png' });
  await begin(true);
  checks.push('mobile: native taps start the game in 390×844 portrait; opening dialogue and choices fit before rotating to landscape');
  await page.setViewportSize({ width: 844, height: 390 });
  const cdp = await mobile.newCDPSession(page);
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const point = (id, x, y) => ({ id, x, y, radiusX: 5, radiusY: 5, force: 1 });
  const centre = async selector => {
    const box = await page.locator(selector).boundingBox(); assert.ok(box, selector);
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 845 && box.y + box.height <= 391, `${selector} fits landscape viewport`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  try {
    await page.locator('.tb[data-a="draw"]').tap();
    await wait(() => window.__full.game.player.drawn && window.__full.game.player.state === 'loco');
    const light = await centre('.tb[data-a="light"]'), dodge = await centre('.tb[data-a="dodge"]');
    async function swipe(selector, id) {
      const pane = page.locator(selector);
      await pane.evaluate(element => { element.scrollTop = 0; });
      assert.ok(await pane.evaluate(element => element.scrollHeight > element.clientHeight + 20), `${selector} needs scrollable content`);
      const box = await pane.boundingBox(), x = box.x + box.width * .65;
      const y0 = box.y + box.height - 20, y1 = box.y + 20;
      await send('touchStart', [point(id, x, y0)]);
      for (let step = 1; step <= 12; step++) {
        await send('touchMove', [point(id, x, y0 + (y1 - y0) * step / 12)]); await page.waitForTimeout(25);
      }
      await send('touchEnd', []);
      await page.waitForTimeout(200);
      const scroll = await pane.evaluate(element => element.scrollTop);
      assert.ok(scroll > 20, `${selector} must scroll through native touch, got ${scroll}`);
      return scroll;
    }
    const finger = point(1, 125, 285), movingFinger = point(1, 185, 285);
    const mobileStart = await position(), before = await page.evaluate(() => window.__full.game.player.swingId);
    await send('touchStart', [finger]); await send('touchMove', [movingFinger]);
    await wait(() => window.__full.game.input.touch.n === 1 && window.__full.game.input.touch.move.x > .8);
    await page.waitForFunction(before => {
      const p = window.__full.game.player.pos; return Math.hypot(p.x - before[0], p.z - before[2]) > .3;
    }, mobileStart);
    await send('touchStart', [movingFinger, point(2, light.x, light.y)]);
    await wait(() => window.__full.game.input.touch.n === 2 && window.__full.game.input.b.light.down);
    // Chromium ends the listed contact (verified by diagnose-native-touch.mjs), despite CDP's empty-list prose.
    await send('touchEnd', [point(2, light.x, light.y)]);
    await wait(() => window.__full.game.input.touch.n === 1);
    await page.waitForFunction(before => window.__full.game.player.swingId > before, before, { polling: 16 });
    assert.equal(await page.evaluate(() => window.__full.game.input.touch.n), 1, 'lifting attack finger keeps movement finger');
    assert.ok(await page.evaluate(() => window.__full.game.input.touch.move.x > .8));
    await idle();
    await send('touchStart', [movingFinger, point(3, dodge.x, dodge.y)]);
    await wait(() => window.__full.game.player.state === 'dodge');
    await send('touchEnd', [point(3, dodge.x, dodge.y)]);
    await wait(() => window.__full.game.input.touch.n === 1);
    assert.equal(await page.evaluate(() => window.__full.game.input.touch.n), 1);
    await send('touchEnd', []); await idle();
    await wait(() => window.__full.game.input.touch.n === 0 && window.__full.game.input.move.lengthSq() === 0 &&
      !window.__full.game.input.b.sprint.down && !window.__full.game.input.b.dodge.down && window.__full.game.player.vel.length() < .1);
    checks.push('mobile: real two-finger joystick+strike and joystick+dodge; releasing the action finger preserves movement, releasing all fingers clears movement/sprint/actions');

    const beforeLook = await page.evaluate(() => window.__full.game.camera.heading);
    await send('touchStart', [point(4, 455, 200)]);
    for (let step = 1; step <= 5; step++) {
      await send('touchMove', [point(4, 455 + 18 * step, 200 - 5 * step)]); await page.waitForTimeout(30);
    }
    await send('touchEnd', []);
    await page.waitForFunction(before => Math.abs(window.__full.game.camera.heading - before) > .05, beforeLook);
    await send('touchStart', [point(5, light.x, light.y)]);
    await wait(() => window.__full.game.player.state === 'charge' && window.__full.game.player.chargeT > .4);
    await send('touchEnd', []);
    await wait(() => window.__full.game.player.clip === 'heavy' && window.__full.game.player.strike?.charge > .3);
    await idle();
    await send('touchStart', [point(6, light.x, light.y)]);
    await wait(() => window.__full.game.player.state === 'charge');
    await send('touchCancel', []);
    await wait(() => window.__full.game.player.state === 'loco' && window.__full.game.input.touch.n === 0);
    assert.equal(await page.evaluate(() => window.__full.game.player.strike), null, 'native cancellation must not commit a heavy');
    await page.locator('.tp').tap(); await wait(() => window.__full.game.paused);
    assert.equal(await page.evaluate(() => window.__full.game.input.touch.n), 0);
    await page.locator('.pause [data-act="resume"]').tap(); await wait(() => !window.__full.game.paused);
    checks.push('mobile: native right-side drag turns camera; holding 斩 then lifting releases a charged heavy; touchCancel discards uncommitted charge; touch pause/resume clears fingers');

    await page.getByRole('button', { name: '设置', exact: true }).tap();
    await page.getByRole('button', { name: '操控设置', exact: true }).tap();
    const settingsScroll = await swipe('[data-settings-pane="controls"]', 7);
    await page.screenshot({ path: '../previews/production-mobile-settings.png' });
    await page.getByRole('button', { name: '剑境选择', exact: true }).tap();
    await page.locator('.cssettings button[data-path="flow"]').tap();
    await page.getByRole('button', { name: '返回江湖', exact: true }).tap();
    await page.locator('[data-do="manual"]').tap();
    const manualScroll = await swipe('.cmanual:not(.caudiopanel) .cmwrap', 8);
    await page.screenshot({ path: '../previews/production-mobile-manual.png' });
    await page.locator('[data-book="close"]').tap();
    checks.push(`mobile: settings (${settingsScroll}px) and manual (${manualScroll}px) scroll through native touch; sword selection and closing menus restore gameplay`);

    await qaStyle.evaluate(element => { element.sheet.disabled = true; });
    try { await page.getByRole('button', { name: '补满七星', exact: true }).tap(); }
    finally { await qaStyle.evaluate(element => { element.sheet.disabled = false; }); }
    const oldScale = await page.evaluate(() => {
      const pipeline = window.__app.pipeline, old = pipeline.renderScale;
      pipeline.setRenderScale(.62); return old;
    });
    try {
      await page.locator('.tb[data-a="special"]').tap();
      await wait(() => window.__full.game.swordArts.lastCast?.name === '流云三叠' &&
        window.__full.game.combat.qi.some(q => q.handle?.age > .08 && !q.handle.dead));
      const resolution = await page.evaluate(() => {
        const app = window.__app; app.freeze(true);
        return { actual: app.G.uSceneResolution.value.toArray(), expected: [app.pipeline.SW, app.pipeline.SH] };
      });
      assert.deepEqual(resolution.actual, resolution.expected, 'mobile soft depth must use scaled scene resolution');
      await page.waitForTimeout(150);
      await page.screenshot({ path: '../previews/production-mobile-sword-art.png' });
      checks.push(`mobile: actual 气 tap casts empowered 流云三叠; 62% scene resolution ${resolution.actual.join('×')} matches soft-depth coordinates (QA supplies focus/intent)`);
    } finally {
      await page.evaluate(scale => { window.__app.freeze(false); window.__app.pipeline.setRenderScale(scale); }, oldScale);
    }
    await idle();
    assert.equal(await page.evaluate(() => window.__full.game.chapter.quest.stage), 'meeting');
    await page.screenshot({ path: '../previews/production-mobile-controls.png' });
  } finally {
    await send('touchCancel', []).catch(() => {}); await cdp.detach(); await qaStyle.evaluate(element => element.remove());
  }
  await continueMobileStory(page, checks);
  assert.deepEqual(await page.evaluate(() => window.__integration.failed), []);
  gameplayStats.push({ device: activeDevice, phase: 'after-story', ...await page.evaluate(() => window.__app.stats()) });
  closingDevices.add(activeDevice); await mobile.close();
  }
  assert.deepEqual(errors, []);
  const essentialNetworkFailures = networkFailures.filter(item => !item.duringContextClose && new URL(item.url).origin === new URL(base).origin);
  assert.deepEqual(essentialNetworkFailures, [], 'production game resources must load successfully');
  assert.deepEqual(consoleErrors.filter(item => !/fonts\.(googleapis|gstatic)\.com/.test(`${item.url} ${item.message}`)), []);
} catch (error) {
  errors.push({ device: activeDevice, message: error.stack ?? error.message });
  await page?.screenshot({ path: reportPath.replace('verification.json', 'failure.png') }).catch(() => {});
  console.error(error); process.exitCode = 1;
} finally {
  const report = { base, checkedAt: new Date().toISOString(), bootTimeoutMs, devices, physicalPhoneTested: false,
    pendingRequests: Object.fromEntries([...pendingByDevice].map(([device, pending]) => [device, pendingSnapshot(pending)])),
    loading, gameplayStats, checks, errors, consoleErrors, networkFailures };
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
}
