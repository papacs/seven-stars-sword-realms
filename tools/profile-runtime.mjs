// Reproducible local runtime sample; use PROFILE_TAG=before/after against the corresponding build.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { continueDesktopStory } from './live-mobile-story.mjs';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(existsSync), headless: true, args: ['--enable-gpu', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [], samples = [];
const tag = process.env.PROFILE_TAG ?? 'sample';
const diagnostic = process.env.DIAGNOSE === '1';
const cdp = diagnostic ? await page.context().newCDPSession(page) : null;
let bootDiagnostics;

page.on('pageerror', e => errors.push(e.stack));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const started = Date.now();
let readyMs = 0;
const heartbeat = setInterval(() => {
  void page.evaluate(() => ({ stage: document.querySelector('#loadLabel')?.textContent, ready: !!window.__ready }))
    .then(value => console.log(JSON.stringify(value))).catch(() => {});
}, 15000);
try {
  if (diagnostic) {
    await page.addInitScript(() => {
      window.__bootDiag = { stages: [], systems: [], compile: [] };
      let progress, appValue;
      Object.defineProperty(window, '__load', { configurable: true, get: () => progress, set(fn) {
        progress = (p, label) => { window.__bootDiag.stages.push({ p, label, at: performance.now() }); fn(p, label); };
      } });
      Object.defineProperty(window, '__app', { configurable: true, get: () => appValue, set(app) {
        appValue = app;
        const add = app.add;
        const seen = new WeakSet(), restore = [];
        app.add = function(sys) {
          if (seen.has(sys)) return add.call(this, sys);
          seen.add(sys);
          const record = { type: sys.constructor.name, keys: Object.keys(sys).slice(0, 12), at: performance.now(),
            caller: new Error().stack.split('\n').slice(2, 4), calls: 0, totalMs: 0, maxMs: 0 };
          window.__bootDiag.systems.push(record);
          for (const key of ['update', 'lateUpdate']) if (sys[key]) {
            const original = sys[key];
            restore.push(() => { sys[key] = original; });
            sys[key] = function(...args) { const t = performance.now(); try { return original.apply(this, args); }
              finally { const ms = performance.now() - t; record.calls++; record.totalMs += ms; record.maxMs = Math.max(record.maxMs, ms); } };
          }
          return add.call(this, sys);
        };
        const compile = app.renderer.compileAsync;
        app.renderer.compileAsync = function(...args) {
          const start = performance.now(), result = compile.apply(this, args);
          const record = { at: start, synchronousMs: performance.now() - start,
            storm: app.G.uStorm.value, targetStorm: window.__full?.level.env.storm,
            pmremVersion: window.__full?.env.envTexture.pmremVersion };
          window.__bootDiag.compile.push(record);
          return Promise.resolve(result).finally(() => { record.totalMs = performance.now() - start; });
        };
        window.__restoreDiag = () => {
          for (const fn of restore) fn(); app.add = add; app.renderer.compileAsync = compile;
        };
      } });
    });
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
    await cdp.send('Profiler.start');
  }
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto(`${process.env.GAME_URL ?? 'http://127.0.0.1:4173/'}?q=low&harness=1&verify=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ready && !!window.__full?.game, null, { timeout: 300000, polling: 100 });
  await page.locator('#load').waitFor({ state: 'detached' }); clearInterval(heartbeat);
  readyMs = Date.now() - started;
  if (diagnostic) {
    const { profile } = await cdp.send('Profiler.stop');
    mkdirSync('../previews', { recursive: true });
    writeFileSync(`../previews/runtime-${tag}-boot.cpuprofile`, JSON.stringify(profile));
    bootDiagnostics = await page.evaluate(() => {
      const result = structuredClone(window.__bootDiag); window.__restoreDiag(); return result;
    });
    writeFileSync(`../previews/runtime-${tag}-boot.json`, JSON.stringify(bootDiagnostics, null, 2));
  }
  console.log(`Ready in ${Date.now() - started}ms`);
  await page.locator('.title .go').click();
  await page.getByRole('button', { name: '继续', exact: true }).click();
  await page.getByRole('button', { name: '继续前行', exact: true }).click();
  await page.waitForFunction(() => window.__full.game.camera.modeT > 2.8);
  if (process.env.AFTER_STORY === '1') {
    await continueDesktopStory(page, []);
    if (diagnostic) {
      await cdp.send('Profiler.start');
      await page.waitForTimeout(5000);
      const { profile } = await cdp.send('Profiler.stop');
      writeFileSync(`../previews/runtime-${tag}-gameplay.cpuprofile`, JSON.stringify(profile));
    }
  }
  for (const viewport of [{ width: 1440, height: 900 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    const result = await page.evaluate(async () => {
      const app = window.__app, game = window.__full.game;
      if (!game.player.ch.skin || game.enemies.some(enemy => !enemy.ch.skin)) throw new Error('Authored character skins failed to load');
      const gl = app.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
      const cpu = {}, originals = {};
      for (const key of ['_tick', '_late']) {
        const original = game[key];
        originals[key] = original;
        game[key] = function (...args) { const t = performance.now(); const r = original.apply(this, args); (cpu[key] ??= []).push(performance.now() - t); return r; };
      }
      const frames = await new Promise(done => {
        const deltas = []; let last;
        function step(t) { if (last !== undefined) deltas.push(t - last); last = t;
          if (deltas.length >= 80) done(deltas); else requestAnimationFrame(step); }
        requestAnimationFrame(step);
      });
      const percentile = (a, p) => [...a].sort((a, b) => a - b)[Math.min(a.length - 1, Math.floor(a.length * p))];
      const objects = [];
      app.scene.traverse(o => {
        if (!o.isMesh || !o.visible) return;
        for (let p = o.parent; p; p = p.parent) if (!p.visible) return;
        const triangles = Math.min(o.geometry.index?.count ?? o.geometry.attributes.position?.count ?? 0, o.geometry.drawRange.count) / 3 * (o.count ?? o.geometry.instanceCount ?? 1);
        if (triangles > 10000 && Number.isFinite(triangles)) objects.push({ name: o.name || o.type, triangles: Math.round(triangles), layer: o.layers.mask });
      });
      app.pipeline.params.profile = 'sync'; app.pipeline.profiler.reset();
      await new Promise(done => { let n = 0; function step() { if (++n >= 16) done(); else requestAnimationFrame(step); } requestAnimationFrame(step); });
      const gpu = app.pipeline.profiler.medians(); app.pipeline.params.profile = false;
      for (const key of Object.keys(originals)) game[key] = originals[key];
      return { stats: app.stats(), shadowMaps: [app.shadows?.sunFar, app.shadows?.sunNear].map(light => light?.shadow.mapSize.toArray()),
        resourceBytes: performance.getEntriesByType('resource').reduce((sum, entry) => sum + entry.encodedBodySize, 0),
        renderScale: app.pipeline.renderScale, cameraPosition: app.camera.position.toArray(),
        playerPosition: game.player.pos.toArray(),
        gpuRenderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        medianFrameMs: percentile(frames, .5), p95FrameMs: percentile(frames, .95),
        cpuMs: Object.fromEntries(Object.entries(cpu).map(([key, values]) => [key, { median: percentile(values, .5), p95: percentile(values, .95) }])),
        gpu, objects: objects.sort((a, b) => b.triangles - a.triangles).slice(0, 15) };
    });
    samples.push({ viewport, ...result });
    await page.screenshot({ path: `../previews/runtime-${process.env.PROFILE_TAG ?? 'sample'}-${viewport.width}.png` });
    console.log(JSON.stringify({ viewport, gpu: result.gpu, cpu: result.cpuMs, medianFrameMs: result.medianFrameMs }));
  }
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__full.game.paused);
  for (const [quality, sizes] of [['high', [4096, 2048]], ['med', [2048, 1024]], ['low', [2048, 1024]]]) {
    await page.locator(`.pause [data-q="${quality}"]`).click();
    await page.waitForFunction(expected => {
      const shadows = window.__app.shadows;
      return shadows.sunFar.shadow.map.width === expected[0] && shadows.sunNear.shadow.map.width === expected[1];
    }, sizes);
    await page.waitForTimeout(150);
  }
  mkdirSync('../previews', { recursive: true });
  writeFileSync(`../previews/runtime-${tag}.json`, JSON.stringify({ readyMs, bootDiagnostics, samples, errors }, null, 2));
  if (errors.length) throw new Error(errors.join('\n'));
} finally { clearInterval(heartbeat); await browser.close(); }
