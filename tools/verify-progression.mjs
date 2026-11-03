// Real story/menu input plus controlled fixtures for passive combat effects and duplicate clears.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const base = process.env.GAME_URL ?? 'http://127.0.0.1:4173/';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(existsSync), headless: true, args: ['--enable-gpu', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(30000);
const errors = [], checks = [];
page.on('pageerror', e => errors.push(e.stack));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
mkdirSync('../previews', { recursive: true });
const button = name => page.getByRole('button', { name, exact: true });
const state = () => page.evaluate(() => {
  const g = window.__full.game;
  return { stage: g.chapter.quest?.stage, build: g.swordBuild.snapshot(), pending: g.progression.pendingCount,
    open: g.progression.isOpen, modal: g.chapter.modal, path: g.swordArts.intent.path, clock: g.player.clock,
    focus: g.player.focus, hp: g.player.hp, paused: g.paused, state: g.state, director: g.director.state };
});
async function ready() {
  await page.waitForFunction(() => window.__ready && window.__full?.game?.progression, null, { timeout: 180000 });
  await page.locator('#load').waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.__integration.failed), []);
}
async function finishPages() {
  while (await page.locator('.cdialog:not([hidden])').count()) {
    const next = page.locator('.cdchoices button');
    if (await next.count() !== 1) return;
    await next.click();
  }
}
async function clear(stage) {
  await page.waitForFunction(() => window.__full.game.director.pending.length === 0 && window.__full.game.enemies.some(e => e.active && e.alive));
  await button('清除当前敌人').click();
  await page.waitForFunction(s => window.__full.game.chapter.quest.stage === s, stage);
}
async function screenshot(path) {
  const style = await page.addStyleTag({ content: '.cverify{visibility:hidden!important}' });
  try { await page.screenshot({ path: `../previews/${path}` }); } finally { await style.evaluate(el => el.remove()); }
}
try {
  console.log('Loading progression production build…');
  // Start with production pointer-lock behavior; harness=1 deliberately disables it.
  await page.goto(`${base}?q=low&touch=0&verify=1`, { waitUntil: 'domcontentloaded' });
  await ready(); await page.locator('.title .go').click(); await finishPages();
  await button('到目标附近').click(); await page.keyboard.press('x');
  await button('继续').click(); await button('继续').click();
  await page.getByRole('button', { name: /^先安顿伤者/ }).click();
  await clear('evidence');
  await page.getByRole('dialog', { name: '战后悟剑' }).waitFor();
  const initial = await state(), choices = initial.build.pending.ids;
  assert.equal(choices.length, 3); assert.equal(new Set(choices).size, 3);
  await page.waitForTimeout(350); assert.equal((await state()).clock, initial.clock);
  await page.keyboard.press('Enter'); await page.keyboard.press('Space');
  assert.equal((await state()).stage, 'evidence'); assert.deepEqual((await state()).build.levels, {});
  await screenshot('七星剑境-战后悟剑-1440.png');
  await page.setViewportSize({ width: 1280, height: 720 });
  const dialog = await page.locator('.cprogression-wrap').boundingBox();
  assert.ok(dialog && dialog.x >= 0 && dialog.y >= 0 && dialog.x + dialog.width <= 1281 && dialog.y + dialog.height <= 721);
  await screenshot('七星剑境-战后悟剑-1280.png');
  await page.keyboard.press('Escape');
  assert.equal((await state()).open, false); assert.equal((await state()).paused, false);
  // A real canvas gesture locks the mouse: the HUD button is no longer clickable.
  await page.locator('#c').click({ position: { x: 400, y: 300 } });
  await page.waitForFunction(() => !!document.pointerLockElement);
  await page.keyboard.press('g');
  await page.getByRole('dialog', { name: '战后悟剑' }).waitFor();
  assert.equal(await page.evaluate(() => document.pointerLockElement === null), true);
  assert.deepEqual((await state()).build.pending.ids, choices);
  await page.keyboard.press('1');
  await page.waitForFunction(() => !window.__full.game.progression.isOpen);
  await page.waitForFunction(() => !!document.pointerLockElement);
  const learned = await state();
  assert.equal(learned.build.levels[choices[0]], 1); assert.equal(learned.path, initial.path);
  assert.equal(learned.pending, 0); assert.deepEqual(learned.build.claimed, ['niujia:1']);
  checks.push('story clear offers three unique inscriptions; time freezes; Enter/Space never advance hidden dialogue; Esc defers without reroll; real pointer lock releases for G; 1 selects without switching sword path');
  await page.keyboard.press('g');
  assert.equal(await page.locator('.cinscription-cards button').count(), 0);
  assert.match(await page.getByRole('dialog', { name: '战后悟剑' }).innerText(), /已悟剑铭/);
  await page.keyboard.press('g');
  await page.waitForFunction(() => !!document.pointerLockElement);
  // The remaining deterministic fixtures use the QA toolbar, which needs a cursor.
  await page.evaluate(() => {
    const input = window.__full.game.input;
    input.pointerLock = false; input.onUnlock = () => {}; input.exitLock();
  });
  await page.waitForFunction(() => !document.pointerLockElement);
  // Passive fixtures use the real E/kill paths, then restore the earned build.
  await page.evaluate(() => { const g = window.__full.game; g.swordBuild.levels.set('qi', 2); g.player.gainFocus(100); });
  await page.locator('#c').focus(); await page.keyboard.press('e');
  await page.waitForFunction(() => window.__full.game.player.state === 'special');
  await page.waitForFunction(() => window.__full.game.player.state === 'loco');
  assert.equal((await state()).focus, 30);
  await page.evaluate(() => {
    const g = window.__full.game, P = g.player;
    g.swordBuild.levels.set('dew', 2); P.hp = 60;
    g.spawnEnemy('bandit', P.pos.x, P.pos.z + 2, Math.PI);
  });
  await button('清除当前敌人').click();
  await page.waitForFunction(() => !window.__full.game.enemies.some(e => e.active && e.alive));
  assert.equal((await state()).hp, 68);
  await page.waitForTimeout(1800); assert.equal((await state()).pending, 0);
  await page.evaluate(levels => { window.__full.game.swordBuild.levels = new Map(Object.entries(levels)); }, learned.build.levels);
  checks.push('星河 refunds 30 focus through real E; 饮露 heals eight on a real kill; repeating a cleared wave grants no extra inscription');
  await button('模拟战败').click();
  await page.waitForFunction(() => window.__full.game.state === 'defeat');
  await page.locator('#c').focus(); await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__full.game.state === 'playing');
  assert.deepEqual((await state()).build.levels, learned.build.levels);
  checks.push('death and current-encounter retry preserve earned inscriptions and claimed-wave ledger');
  await button('到目标附近').click(); await page.keyboard.press('x'); await finishPages();
  await clear('return');
  await page.getByRole('dialog', { name: '战后悟剑' }).waitFor();
  assert.equal((await state()).pending, 1);
  await page.keyboard.press('2');
  assert.equal(Object.values((await state()).build.levels).reduce((a, b) => a + b, 0), 2);
  await page.keyboard.press('z');
  await page.locator('.cmanual:not(.caudiopanel):not([hidden]) .cinscriptions-learned').waitFor();
  await screenshot('七星剑境-已悟剑铭.png'); await page.keyboard.press('z');
  await button('到目标附近').click(); await page.keyboard.press('x'); await finishPages();
  await clear('ending');
  await page.waitForFunction(() => !window.__full.game.progression.isOpen);
  await page.locator('.cdialog:not([hidden])').waitFor();
  await finishPages();
  await page.getByRole('button', { name: /^留在牛家村/ }).click();
  assert.equal((await state()).stage, 'complete'); assert.equal((await state()).pending, 0);
  checks.push('second encounter grants a second choice; learned effects appear in the sword manual; final boss grants no useless post-run choice; story ending completes');
  const recordKeys = await page.evaluate(() => Object.keys(localStorage).filter(k => k.includes('battle')));
  assert.ok(recordKeys.length > 0, 'battle records must be persisted locally');
  await page.evaluate(() => window.__full.game.director.toTitle());
  assert.deepEqual((await state()).build.levels, {}); assert.equal((await state()).pending, 0);
  checks.push('returning to the title clears run progression while keeping local battle records');
  // A practice map exercises the automatic-wave director, without the story override.
  console.log('Story progression passed; loading practice map…');
  await page.goto(`${base}?level=steppe&q=low&touch=0&harness=1&verify=1`, { waitUntil: 'domcontentloaded' }); await ready();
  await page.locator('.title .go').click();
  await page.waitForFunction(() => window.__full.game.director.pending.length === 0 && window.__full.game.enemies.some(e => e.active && e.alive));
  await page.evaluate(() => {
    const g = window.__full.game, P = g.player;
    for (const e of g.enemies) if (e.active && e.alive) { e.hp = 1; g.combat.playerHits(P, e, e.chest(), 'torso', { damage: 9999, posture: 9999, kind: 'special', reach: 9, arc: 9 }); }
  });
  await page.getByRole('dialog', { name: '战后悟剑' }).waitFor();
  const wave = await page.evaluate(() => window.__full.game.director.wave);
  await page.waitForTimeout(400); assert.equal(await page.evaluate(() => window.__full.game.director.wave), wave);
  await page.keyboard.press('3');
  await page.waitForFunction(w => window.__full.game.director.wave === w + 1, wave);
  checks.push('practice map freezes between waves for selection, then automatically begins the next encounter');
  assert.deepEqual(errors, []);
  writeFileSync('../previews/progression-verification.json', JSON.stringify({ checks, errors }, null, 2));
  console.log(JSON.stringify({ checks, errors }, null, 2));
} catch (error) {
  await page.screenshot({ path: '../previews/progression-failure.png' }).catch(() => {});
  console.error(error); console.error(JSON.stringify({ checks, errors, state: await state().catch(() => null) }, null, 2));
  process.exitCode = 1;
} finally { await browser.close(); }
