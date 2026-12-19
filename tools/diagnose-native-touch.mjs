// Tiny native-pointer fixture: isolates CDP finger release from the game.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(existsSync), headless: true });
const context = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
const page = await context.newPage(), cdp = await context.newCDPSession(page);
const results = [];
const left = { id: 1, x: 120, y: 200 }, right = { id: 2, x: 700, y: 200 };
const html = `<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}div{position:absolute;top:0;bottom:0;width:50%;touch-action:none}#right{left:50%}</style><div id="left"></div><div id="right"></div><script>
window.events=[];window.active=new Set();
for(const el of document.querySelectorAll('div'))for(const type of ['pointerdown','pointerup','pointercancel','lostpointercapture','pointermove'])el.addEventListener(type,e=>{
 if(type==='pointerdown'){active.add(e.pointerId);el.setPointerCapture(e.pointerId)}
 if(type==='pointerup'||type==='pointercancel')active.delete(e.pointerId);
 events.push({type,id:e.pointerId,target:el.id,active:[...active]});e.preventDefault();
});</script>`;
try {
  for (const [name, type, points] of [
    ['move with remaining finger', 'touchMove', [left]],
    ['end with remaining finger', 'touchEnd', [left]],
    ['end with released finger', 'touchEnd', [right]],
    ['end all fingers', 'touchEnd', []],
  ]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {});
    await page.setContent(html);
    const steps = [];
    for (const [step, stepType, touchPoints] of [
      ['left down', 'touchStart', [left]], ['right down', 'touchStart', [left, right]], [name, type, points],
    ]) {
      let error;
      try { await cdp.send('Input.dispatchTouchEvent', { type: stepType, touchPoints }); }
      catch (failure) { error = failure.message; }
      await page.waitForTimeout(150);
      steps.push({ step, error, ...await page.evaluate(() => ({ active: [...active], events: events.splice(0) })) });
    }
    const final = steps.at(-1);
    assert.equal(final.active.length, name.startsWith('move') ? 2 : name === 'end all fingers' ? 0 : 1);
    if (name === 'end with released finger') assert.ok(final.events.some(event => event.type === 'pointerup' && event.target === 'right'));
    if (name === 'end with remaining finger') assert.ok(final.events.some(event => event.type === 'pointerup' && event.target === 'left'));
    results.push({ name, steps });
  }
  mkdirSync('../previews', { recursive: true });
  writeFileSync('../previews/native-touch-driver-diagnosis.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally { await browser.close(); }
