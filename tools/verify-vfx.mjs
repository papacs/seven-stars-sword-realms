// Real sword arts plus render-scale fixtures verify the transparent pass and paused emission.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(existsSync), headless: true, args: ['--enable-gpu', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(30000);
const errors = [], checks = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
const button = name => page.getByRole('button', { name, exact: true });
mkdirSync('../previews', { recursive: true });
try {
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto(`${process.env.GAME_URL ?? 'http://127.0.0.1:4173/'}?q=low&verify=1&harness=1`, { waitUntil: 'domcontentloaded' });
  await page.screenshot({path:'../previews/七星剑境-起势.png'});
  await page.waitForFunction(() => window.__ready && !!window.__full?.game, null, { timeout: 300000, polling: 100 });
  await page.locator('#load').waitFor({ state: 'detached' });
  console.log('World ready for sword-effect inspection');
  await page.locator('.title .go').click(); await button('继续').click(); await button('继续前行').click();
  await page.waitForFunction(() => window.__full.game.camera.modeT > 2.8);
  for (const [key, name] of [['2', '惊雷贯日'], ['3', '流云三叠'], ['1','回风剑围']]) {
    await button('补满七星').click();
    await page.locator('#c').focus(); await page.keyboard.press(key); await page.keyboard.press('e');
    await page.waitForFunction(() => {
      const g = window.__full.game, blades = window.__app.scene.getObjectByName('fx.swordArray');
      if (g.player.state === 'special' && g.player.clipT > .48 && !g.player.strike.qiFired && blades?.visible && blades.count === 7) {
        window.__app.freeze(true); return true;
      }
    });
    await page.screenshot({path:`../previews/七星剑境-${name}-列阵.png`,style:'.cverify{display:none!important}'});
    await page.evaluate(() => window.__app.freeze(false));
    await page.waitForFunction(name => {
      const app=window.__app, g=window.__full.game;
      if (g.swordArts.lastCast?.name !== name || !app.scene.getObjectByName('fx.swordArray').visible ||
          app.scene.getObjectByName('fx.swordLight').material.uniforms.uClock.value < .143) return false;
      if (name !== '回风剑围' && !g.combat.qi.some(q => q.handle && q.handle.age > .08 && !q.handle.dead)) return false;
      app.freeze(true); return true;
    }, name);
    const particles = () => page.evaluate(() => window.__app.scene.getObjectByName('fx.debris').geometry.instanceCount);
    // A cast can finish an emission during the frame on which the harness freezes.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const before = await particles(); await page.waitForTimeout(350);
    assert.equal(await particles(), before, 'paused sword waves must not keep adding debris');
    for (const scale of [.5, .62, .8, 1]) {
      const resolution = await page.evaluate(scale => {
        const app = window.__app; app.pipeline.setRenderScale(scale);
        return { actual: app.G.uSceneResolution.value.toArray(), expected: [app.pipeline.SW, app.pipeline.SH] };
      }, scale);
      assert.deepEqual(resolution.actual, resolution.expected);
      await page.waitForTimeout(150);
      if (scale === .62 || scale === 1) await page.screenshot({ path: `../previews/七星剑境-${name}-${scale}.png`,style:'.cverify{display:none!important}' });
    }
    checks.push(`${name}: real empowered cast renders at 50%, 62%, 80% and 100% with correct depth coordinates; frozen debris stays fixed`);
    await page.evaluate(() => window.__app.freeze(false));
    await page.waitForFunction(() => window.__full.game.player.state === 'loco');
  }
  assert.deepEqual(await page.evaluate(() => window.__integration.failed), []);
  assert.deepEqual(errors, []);
  writeFileSync('../previews/vfx-verification.json', JSON.stringify({ checks, errors }, null, 2));
  console.log(JSON.stringify({ checks, errors }, null, 2));
} catch (error) {
  await page.screenshot({ path: '../previews/vfx-failure.png' }).catch(() => {});
  console.error(error); console.error(errors); process.exitCode = 1;
} finally { await browser.close(); }
