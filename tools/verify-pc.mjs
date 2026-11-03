// PC integration: native keyboard/menu input, with controlled combat fixtures for timing UI.
// Run against the production build: npm run preview, then node tools/verify-pc.mjs.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const base = process.env.GAME_URL ?? 'http://127.0.0.1:4173/';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
  ].find(existsSync),
  headless: true, args: ['--enable-gpu', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(30000);
const errors = [], checks = [];
page.on('pageerror', error => errors.push(error.stack));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
const button = name => page.getByRole('button', { name, exact: true });
mkdirSync('../previews', { recursive: true });
async function ready() {
  await page.waitForFunction(() => window.__ready && window.__full?.game, null, { timeout: 180000 });
  await page.locator('#load').waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.__integration.failed), []);
}
async function begin() {
  await page.locator('.title .go').click();
  await button('继续').click(); await button('继续前行').click();
  await page.waitForFunction(() => window.__full.game.camera.mode === 'follow' && window.__full.game.camera.modeT > 2);
  await page.locator('.ccombat:not([hidden])').waitFor();
}
async function fixture(kind = 'counter') {
  // Deliberately isolated from the story director: use real enemy, strike and combat APIs.
  await page.evaluate(kind => {
    const g = window.__full.game, P = g.player;
    for (const e of g.enemies) if (e.active) e.despawn();
    g.combat.clearTime(); g.app.time.userScale = .15;
    P.revive(); P.setDrawn(true); g.resetCamera(); g.app.time.userScale = .15;
    const e = g.spawnEnemy('bandit_heavy', P.pos.x, P.pos.z + 1.8, Math.PI);
    P.yaw = 0; P.lockOn(e); e.yaw = Math.PI;
    if (kind === 'counter') {
      g.combat.perfectParry(P, e, e.chest(), P.forward());
      g.swordArts.intent.stars = 0; P.focus = 0;
      window.__pcCounterCount = g.events.filter(line => line.includes(' COUNTER ')).length;
    } else {
      e.startStrike(kind === 'danger' ? 'enemyHeavy' : 'enemyAttack1');
      e.clipSpeed = .3;
      g.combat.telegraph(e);
    }
  }, kind);
}
async function inViewport(selector) {
  const box = await page.locator(selector).boundingBox(), viewport = page.viewportSize();
  assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1, `${selector} must fit the viewport`);
}

try {
  console.log('Loading PC production build…');
  await page.goto(`${base}?q=low&touch=0&harness=1&verify=1`, { waitUntil: 'domcontentloaded' });
  await ready(); await begin();
  console.log('World ready; testing settings and input');
  for (const [key, path] of [['1', 'guard'], ['2', 'pierce'], ['3', 'flow']]) {
    await page.locator('#c').focus(); await page.keyboard.press(key);
    await page.locator(`.cseals [data-seal="${path}"].selected`).waitFor();
  }
  checks.push('1/2/3 switch sword paths and update compact constellation');
  await button('设置').click(); await button('操控设置').click();
  await page.getByRole('slider', { name: '鼠标灵敏度' }).focus(); await page.keyboard.press('End');
  await page.getByRole('slider', { name: '镜头动效' }).focus(); await page.keyboard.press('Home');
  assert.deepEqual(await page.evaluate(() => ({ sensitivity: window.__full.game.input.sens, motion: window.__full.game.camera.effectScale })), { sensitivity: .0044, motion: 0 });
  await page.screenshot({ path: '../previews/七星剑境-PC操控设置.png' });
  await button('返回江湖').click();
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
  assert.deepEqual(await page.evaluate(() => ({ sensitivity: window.__full.game.input.sens, motion: window.__full.game.camera.effectScale })), { sensitivity: .0044, motion: 0 });
  checks.push('native range controls apply immediately and persist after a full reload');
  await begin(); await button('设置').click(); await button('操控设置').click(); await button('恢复操控默认值').click(); await button('返回江湖').click();
  await button('补至三星').click(); await page.locator('#c').focus(); await page.keyboard.press('3'); await page.keyboard.press('e');
  await page.locator('.cseals [data-seal="flow"].sealed').waitFor();
  assert.equal(await page.locator('.cseals>small').innerText(), '共鸣 1/3');
  checks.push('an empowered E cast lights the corresponding resonance seal in the combat dock');
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await fixture(); await page.locator('.ctiming[data-kind="counter"]:not([hidden])').waitFor();
    await inViewport('.ctiming'); await inViewport('.ccombat');
    await page.screenshot({ path: `../previews/七星剑境-PC回锋-${viewport.width}.png` });
    await page.locator('#c').focus(); await page.keyboard.press('j');
    await page.waitForFunction(() => {
      const g = window.__full.game;
      return g.swordArts.intent.stars >= 1 && g.player.counterRemaining === 0 && g.events.filter(line => line.includes(' COUNTER ')).length > window.__pcCounterCount;
    });
    assert.ok(await page.evaluate(() => window.__full.game.player.focus >= 12));
    checks.push(`${viewport.width}x${viewport.height}: real J contact confirms counter, rewards intent/focus, timing and dock fit`);
  }
  await fixture('danger');
  await page.locator('.ctiming[data-kind="danger"]:not([hidden])').waitFor();
  assert.match(await page.locator('.ctiming').innerText(), /Space 闪避.*不可招架/s);
  await page.screenshot({ path: '../previews/七星剑境-PC来袭提示.png' });
  await page.evaluate(() => { const e = window.__full.game.player.lock; e.strike = null; e.state = 'recover'; });
  await page.locator('.ctiming').waitFor({ state: 'hidden' });
  checks.push('unblockable strike shows directional dodge instruction and cancels when strike ends');
  await page.evaluate(() => {
    const g = window.__full.game, P = g.player;
    for (const e of g.enemies) if (e.active) e.despawn();
    P.clearCounter();
    const e = g.spawnEnemy('archer', P.pos.x, P.pos.z + 10, Math.PI);
    e.startShot(e.K.ranged.clip); e.clipSpeed = .3; g.combat.telegraph(e, { ranged: true });
  });
  await page.locator('.ctiming:not([hidden])').waitFor();
  const rangedCue = await page.locator('.ctiming').innerText();
  assert.match(rangedCue, /弓手蓄势/); assert.doesNotMatch(rangedCue, /此刻招架/);
  checks.push('ranged windup never mistakes arrow release for the perfect-parry impact');
  await fixture();
  await page.locator('#c').focus(); await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__full.game.paused);
  assert.equal(await page.locator('.ctiming').isVisible(), false);
  assert.equal(await page.locator('.ccombat').isVisible(), false);
  const before = await page.evaluate(() => window.__full.game.player.counterRemaining);
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__full.game.player.counterRemaining), before);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !window.__full.game.paused);
  await page.locator('.ctiming[data-kind="counter"]:not([hidden])').waitFor();
  await page.keyboard.press('z');
  assert.equal(await page.locator('.ctiming').isVisible(), false);
  await page.keyboard.press('z');
  checks.push('pause and sword manual hide combat feedback and preserve remaining counter time');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__full.game.paused);
  await page.locator('.wx .pause .mn').getByRole('button', { name: /^设置/ }).click();
  const settings = page.getByRole('dialog', { name: '江湖设置' });
  await settings.waitFor();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('.caudiopanel')), true, 'settings must trap reverse Tab focus');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('.caudiopanel')), true);
  await page.keyboard.press('Escape');
  assert.equal(await settings.isVisible(), false);
  assert.equal(await page.evaluate(() => window.__full.game.paused), true);
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('.pause')), true, 'closing settings restores the pause-menu trigger');
  assert.equal(await page.evaluate(() => document.pointerLockElement === null), true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !window.__full.game.paused);
  checks.push('settings opened from pause trap Tab, restore the pause-menu trigger, and close without unpausing or locking the mouse');
  assert.deepEqual(errors, []);
  writeFileSync('../previews/pc-verification.json', JSON.stringify({ checks, errors }, null, 2));
  console.log(JSON.stringify({ checks, errors }, null, 2));
} catch (error) {
  await page.screenshot({ path: '../previews/pc-verification-failure.png' }).catch(() => {});
  console.error(error);
  console.error(JSON.stringify({ checks, errors }, null, 2));
  process.exitCode = 1;
} finally { await browser.close(); }
