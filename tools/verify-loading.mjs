// Production loading check: blocked web fonts, unknown scene fallback and early, deduplicated character requests.
// Run against a built preview. Uses the same GAME_URL / CHROME_PATH variables as the other browser checks.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(existsSync), headless: true, args: ['--enable-gpu', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let releaseFonts;
const fontsHeld = new Promise(resolve => { releaseFonts = resolve; });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let blockedFonts = 0;
  await page.route('https://fonts.googleapis.com/**', async route => {
    blockedFonts++;
    await fontsHeld;
    await route.abort().catch(() => {});
  });
  await page.addInitScript(() => {
    window.__loadStages = [];
    let progress;
    Object.defineProperty(window, '__load', {
      configurable: true,
      get: () => progress,
      set: fn => { progress = (p, label) => { window.__loadStages.push({ p, label, at: performance.now() }); fn(p, label); }; },
    });
  });
  const base = process.env.GAME_URL ?? 'http://127.0.0.1:4173/';
  await page.goto(`${base}?q=low&harness=1&scene=missing-scene`, { waitUntil: 'commit' });
  await page.waitForFunction(() => !!window.__app, null, { timeout: 30000 });
  await page.evaluate(() => {
    window.__partialWorldRenders = 0;
    window.__constructionUpdates = 0;
    const app = window.__app, ready = app.ready;
    const probe = { update() { window.__constructionUpdates++; } };
    app.add(probe);
    app.ready = function(...args) {
      app.remove(probe);
      const env = window.__full?.env;
      window.__environmentBeforeInit = { pmremVersion: env?.envTexture.pmremVersion };
      const compile = app.renderer.compileAsync;
      app.renderer.compileAsync = function(...args) {
        window.__environmentAtCompile = {
          storm: app.G.uStorm.value, targetStorm: window.__full?.level.env.storm,
          pmremVersion: env?.envTexture.pmremVersion,
        };
        return compile.apply(this, args);
      };
      return ready.apply(this, args);
    };
    const pipeline = window.__app.pipeline, render = pipeline.render;
    pipeline.render = function (...args) {
      if (!window.__full?.game) window.__partialWorldRenders++;
      return render.apply(this, args);
    };
  });
  assert.equal(blockedFonts, 1, 'font stylesheet must still be blocked while the game boots');
  console.log('Game renderer starts while Google Fonts remains unavailable');
  await page.waitForFunction(() => window.__ready && !!window.__full?.game, null, { timeout: 300000, polling: 250 });
  const report = await page.evaluate(() => ({
    readyAtMs: Math.round(performance.now()),
    level: window.__full.level.id,
    failed: window.__integration.failed,
    partialWorldRenders: window.__partialWorldRenders,
    constructionUpdates: window.__constructionUpdates,
    environmentBeforeInit: window.__environmentBeforeInit,
    environmentAtCompile: window.__environmentAtCompile,
    authoredSkins: !!window.__full.game.player.ch.skin && window.__full.game.enemies.every(enemy => !!enemy.ch.skin),
    stages: window.__loadStages,
    unusedFabricArm: performance.getEntriesByType('resource')
      .filter(entry => /\/textures\/(rough_linen|brown_leather)\/arm_/.test(entry.name)).map(entry => entry.name),
    resources: performance.getEntriesByType('resource').filter(entry => /\/assets\/(models|anims)\/[^?]+\.glb(?:\.gz)?(?:[?#]|$)/.test(entry.name))
      .map(entry => ({ url: new URL(entry.name).pathname, start: Math.round(entry.startTime), end: Math.round(entry.responseEnd), bytes: entry.encodedBodySize })),
  }));
  assert.equal(report.level, 'niujia', 'unknown scene must load the full game');
  assert.deepEqual(report.failed, []);
  assert.deepEqual(errors, []);
  assert.equal(report.authoredSkins, true, 'all actors must use their authored model rather than a fallback');
  assert.deepEqual(report.unusedFabricArm, [], 'cloth and leather must not download unused ARM textures');
  assert.equal(report.partialWorldRenders, 0, 'the opaque loader must not hide repeated partial-world draws');
  assert.equal(report.constructionUpdates, 0, 'building the scene must not repeatedly update partial systems');
  assert.equal(report.environmentAtCompile.storm, report.environmentAtCompile.targetStorm, 'instant level weather must be initialized before compilation');
  assert.ok(report.environmentAtCompile.pmremVersion > report.environmentBeforeInit.pmremVersion,
    'the first environment update must capture final level lighting before compilation');
  const earth = report.stages.find(stage => stage.label === '地 · earth');
  assert.ok(earth);
  assert.equal(report.resources.length, 6, 'village needs exactly its five character models and shared mocap');
  assert.equal(new Set(report.resources.map(entry => entry.url)).size, 6, 'warmup and actors must reuse each request');
  assert.ok(report.resources.every(entry => entry.start < earth.at), 'character downloads must begin before terrain baking');
  assert.ok(!report.resources.some(entry => /shieldman|assassin/.test(entry.url)), 'other map casts must not be downloaded');
  report.totalCharacterBytes = report.resources.reduce((sum, entry) => sum + entry.bytes, 0);
  report.checks = ['font outage does not block renderer or gameplay', 'unknown scene falls back to full game',
    'current map characters and mocap request early and only once', 'no unrelated model downloads',
    'no unused cloth or leather ARM downloads',
    'no partial-system updates or invisible world draws during construction',
    'final level weather and environment capture ready before compilation', 'no runtime or integration errors'];
  mkdirSync('../previews', { recursive: true });
  writeFileSync('../previews/loading-verification.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  releaseFonts();
  await browser.close();
}
