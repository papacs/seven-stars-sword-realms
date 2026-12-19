// Run against a local build. The QA storage namespace never touches the normal story slot.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const base = process.env.GAME_URL ?? 'http://127.0.0.1:4173/';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome',
].find(existsSync), headless:true, args:['--enable-gpu','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
const dir = '../previews/assisted';
mkdirSync(dir,{recursive:true});
const page = await browser.newPage({ viewport:{ width:1280, height:720 }, hasTouch:true });
page.setDefaultTimeout(60000);
const errors = [];
page.on('pageerror', e => { errors.push(e.message); console.error(e); });
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) {
  errors.push(m.text()); console.error(m.text());
} });
const button = name => page.getByRole('button',{name,exact:typeof name === 'string'});
const shot = name => page.screenshot({path:`${dir}/${name}.png`,style:'.cverify{visibility:hidden!important}'});
const read = () => page.evaluate(() => {
  const g = window.__full.game;
  return { ...g.chapter.quest, saved:JSON.parse(localStorage.getItem('wx.niujia.test.v1')), build:g.swordBuild.snapshot(),
    auto:g.player.autoChain, state:g.state, focus:g.player.focus, stars:g.swordArts.intent.stars, hp:g.player.hp,
    foes:g.enemies.filter(e=>e.active && e.alive).length, cast:g.swordArts.lastCast, actions:g.events.slice(-10) };
});
async function load(touch) {
  console.log('Loading',touch?'touch':'desktop');
  await page.goto(`${base}?q=low&verify=1&harness=1&checkpoint=1&touch=${Number(touch)}`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__ready && window.__full?.game?.progression,null,{timeout:300000,polling:150});
  await page.locator('#load').waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>window.__integration.failed),[]);
  console.log('Ready', await page.evaluate(() => ({ readyMs: Math.round(performance.now()), ...window.__full.terrain.timings })));
}
try {
  await load(false);
  await shot('title');
  await page.locator('.title .go').click();
  await button('继续').click(); await button('继续前行').click();
  await page.keyboard.press('x');
  await page.waitForFunction(()=>window.__full.game.chapter.approach.active);
  await page.waitForFunction(()=>!window.__full.game.chapter.approach.active);
  await page.locator('.cprompt:visible').waitFor();
  await shot('approach');
  await page.keyboard.press('x'); await button('继续').click(); await button('继续').click();
  await button(/^先安顿伤者/).click();
  await page.waitForFunction(()=>window.__full.game.enemies.some(e=>e.active&&e.alive));
  const battle = await read();
  assert.equal(battle.saved.stage,'ambush'); assert.equal(battle.saved.stars,0);
  assert.equal(battle.stars,3); assert.equal(battle.foes,2);
  console.log('Approach and route passed');
  await page.locator('#c').focus();
  await page.keyboard.down('j');
  await page.waitForFunction(()=>window.__full.game.player.autoChain);
  const combat = await page.evaluate(async () => {
    const g = window.__full.game, mesh = window.__app.scene.getObjectByName('fx.swordLight');
    const frames=[], clips=new Set(), hits=[], start=performance.now();
    let last=start, peak=0;
    while (performance.now()-start < 22000 && g.chapter.quest.stage === 'ambush' && g.state==='playing') {
      const now=await new Promise(requestAnimationFrame);
      if (now>last) frames.push(now-last);
      last=now; peak=Math.max(peak,mesh.geometry.instanceCount); clips.add(g.player.clip);
      const p = g.player;
      if (p.strike?.landed && hits.at(-1)?.swing !== p.strike.swing) {
        hits.push({swing:p.strike.swing, clip:p.clip, prev:p.strike.previousHit, focus:p.focus});
      }
    }
    frames.sort((a,b)=>a-b);
    return { frames:frames.length, medianMs:frames[Math.floor(frames.length*.5)], p95Ms:frames[Math.floor(frames.length*.95)], peak, clips:[...clips], hits };
  });
  await page.keyboard.up('j');
  console.log('Hold only',combat,await read());
  assert.ok(combat.clips.includes('attack2') && combat.peak>0);
  assert.ok((await read()).cast,'full focus and two connected attacks should cast a sword art');
  if ((await read()).stage === 'ambush') await button('清除当前敌人').click();
  await page.locator('.cprogression:visible').waitFor();
  const earned = await read();
  assert.equal(earned.saved.stage,'evidence');
  await page.setViewportSize({width:844,height:390});
  await load(true);
  await shot('continue-mobile');
  assert.match(await page.locator('.ctitle-save').innerText(),/待悟 1/);
  await page.setViewportSize({width:390,height:844}); await shot('continue-portrait');
  await page.setViewportSize({width:1280,height:720}); await shot('continue');
  await page.locator('.ctitle-new').tap();
  await page.keyboard.press('Escape');
  assert.equal((await read()).state,'title');
  await page.locator('.title .go').tap();
  const resumed=await read();
  for (const key of ['stage','hp','focus','stars','build']) assert.deepEqual(resumed[key],earned[key],key);
  await page.locator('.cprogression-open').tap();
  assert.deepEqual((await read()).build.pending,earned.build.pending);
  await page.locator('.cinscription-card').first().tap();
  assert.deepEqual((await read()).saved.choices,earned.build.pending.ids.slice(0,1));
  const hideTools = await page.addStyleTag({content:'.cverify{display:none!important}'});
  await button('设置').tap(); await button('操控设置').tap();
  await page.getByRole('slider',{name:'滑动灵敏度'}).focus(); await page.keyboard.press('End');
  assert.equal(await page.evaluate(()=>window.__full.game.input.touch.sensitivity),2);
  await page.locator('[data-easy]').uncheck(); assert.equal(await page.evaluate(()=>window.__full.game.easyCombat),false);
  await page.locator('[data-control-reset]').tap(); await shot('settings');
  await button('返回江湖').tap();
  await hideTools.evaluate(node=>node.remove());
  console.log('Resume, draft and settings passed');
  await button('补满七星').click();
  await page.locator('.tb[data-a=special]').tap();
  await page.waitForFunction(()=>{
    const mesh = window.__app.scene.getObjectByName('fx.swordLight');
    if (mesh.geometry.instanceCount >= 7 && mesh.material.uniforms.uClock.value >= .215) {
      window.__app.freeze(true); return true;
    }
    return false;
  });
  await shot('union');
  await page.evaluate(()=>window.__app.freeze(false));
  await page.waitForFunction(()=>window.__full.game.player.state==='loco');
  await page.evaluate(()=>window.__full.game.director.toTitle());
  await page.locator('.ctitle-new').tap(); await button('重新启程').tap();
  await button('继续').tap(); await button('继续前行').tap();
  assert.equal((await read()).saved.stage,'meeting'); assert.deepEqual((await read()).saved.choices,[]);
  assert.equal((await read()).focus,0);
  assert.deepEqual(errors,[]);
  console.log('Seven-star burst, overwrite and clean start passed');
} catch (e) {
  console.error(e,await read().catch(()=>null));
  await shot('failure').catch(()=>{});
  process.exitCode=1;
} finally { await browser.close(); }
