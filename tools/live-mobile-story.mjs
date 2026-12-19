// Continue an existing controls session; QA buttons only travel, buff and clear battles.
// Dialogue, interactions, reward cards and the bell puzzle use native clicks or touch taps.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

export async function continueMobileStory(page, checks) {
  return continueStory(page, checks, true, 'aid');
}

export async function continueDesktopStory(page, checks) {
  return continueStory(page, checks, false, 'pursue');
}

async function continueStory(page, checks, touch, route) {
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { polling: 100 });
  const button = name => page.getByRole('button', { name, exact: true });
  const activate = locator => touch ? locator.tap() : locator.click();
  const device = touch ? '手机' : '桌面';
  const state = () => page.evaluate(() => {
    const g = window.__full.game;
    return { stage: g.chapter.quest.stage, route: g.chapter.quest.route, modal: g.chapter.modal,
      enemies: g.enemies.filter(e => e.active && e.alive).length,
      claimed: g.swordBuild.snapshot().claimed.length, clues: [...g.chapter.mystery.discoveries] };
  });
  assert.equal((await state()).stage, 'meeting');
  assert.equal((await state()).modal, false);
  if (touch) assert.ok(await page.evaluate(() => navigator.maxTouchPoints > 0 && matchMedia('(pointer:coarse)').matches));
  else assert.equal(await page.evaluate(() => !!document.pointerLockElement), false, 'controls must release desktop pointer lock before the story QA handoff');
  mkdirSync('../previews', { recursive: true });
  let qaStyle = await page.addStyleTag({ content: '.cverify{visibility:hidden!important}' });

  async function qaAction(name) {
    await qaStyle.evaluate(el => el.remove());
    try { await activate(button(name)); }
    finally { qaStyle = await page.addStyleTag({ content: '.cverify{visibility:hidden!important}' }); }
  }
  async function dialogFits() {
    const viewport = page.viewportSize();
    for (const selector of ['.cdspeaker', '.cdtext', '.cdchoices']) {
      const box = await page.locator(selector).boundingBox();
      assert.ok(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= viewport.width + 1 &&
        box.y + box.height <= viewport.height + 1, `${selector} must fit the dialogue viewport: ${JSON.stringify(box)}`);
    }
  }
  async function nextPage() {
    await dialogFits();
    assert.equal(await page.locator('.cdchoices button').count(), 1, 'nextPage must not choose a branch');
    await activate(page.locator('.cdchoices button'));
  }
  async function finishPages() {
    for (let n = 0; n < 8; n++) {
      if (!await page.locator('.cdialog:not([hidden])').count()) return;
      await nextPage();
    }
    assert.fail('dialogue did not finish within eight pages');
  }
  async function inspect(travel, target) {
    await qaAction(travel);
    const prompt = page.locator(`.cprompt[data-target="${target}"]:not([hidden])`);
    await prompt.waitFor(); await activate(prompt);
    await page.locator('.cdialog:not([hidden])').waitFor();
    await dialogFits();
  }
  async function clearTo(stage, rewards) {
    await wait(() => window.__full.game.director.pending.length === 0);
    await qaAction('清除当前敌人');
    await wait(expected => window.__full.game.chapter.quest.stage === expected, stage);
    if (!rewards) return;
    await page.getByRole('dialog', { name: '战后悟剑', exact: true }).waitFor();
    const before = (await state()).claimed;
    await activate(page.locator('.cinscription-card').first());
    await wait(() => !window.__full.game.progression.isOpen);
    assert.equal((await state()).claimed, before + 1, 'choosing a reward card must apply the inscription');
  }

  try {
    await qaAction('补气');
    await inspect('到目标附近', 'npc');
    await page.screenshot({ path: `../previews/七星剑境-线上${device}剧情对话.png` });
    await nextPage(); await nextPage(); await dialogFits();
    await activate(page.getByRole('button', { name: route === 'aid' ? /^先安顿伤者/ : /^迎上去截住信使/ }));
    await wait(() => !window.__full.game.director.pending.length && window.__full.game.enemies.some(e => e.active && e.alive));
    assert.equal((await state()).route, route); assert.equal((await state()).enemies, route === 'aid' ? 2 : 3);
    await clearTo('evidence', true);
    await inspect('到目标附近', 'letter');
    assert.match(await page.locator('.cdtext').innerText(), /昨日/);
    await finishPages();
    await clearTo('return', true);
    await inspect('到目标附近', 'npc'); await finishPages();
    await clearTo('ending', false);
    await page.locator('.cdialog:not([hidden])').waitFor();
    await nextPage(); await nextPage(); await dialogFits();
    await page.screenshot({ path: `../previews/七星剑境-线上${device}剧情结尾.png` });
    await activate(page.getByRole('button', { name: /^留在牛家村/ }));
    assert.equal((await state()).stage, 'complete');
    assert.equal((await state()).claimed, 2);
    checks.push(`${touch ? 'native mobile taps' : 'desktop clicks'} complete the ${route} route, sealed letter, two inscription choices, boss dialogue and free-roam ending; battle clears and travel use visible QA controls`);

    assert.deepEqual((await state()).clues, []);
    for (const [travel, id, next, count] of [
      ['到旧剑痕附近', 'gate', '碑阴残句', 1], ['到碑阴附近', 'stele', '檐下铜铃', 2],
    ]) {
      await inspect(travel, id); await finishPages();
      await wait(name => document.querySelector('.cguide span').textContent.includes(name), next);
      assert.equal((await state()).clues.length, count);
      assert.match(await page.locator('.cq h2').innerText(), new RegExp(`${count} / 3`));
    }
    await inspect('到铜铃附近', 'bell');
    await activate(page.getByRole('button', { name: /^轻叩铜铃/ }));
    await activate(page.getByRole('button', { name: /^再叩一下/ }));
    assert.match(await page.locator('.cdtext').innerText(), /第二声/);
    await activate(page.getByRole('button', { name: /^收手听雨/ }));
    await finishPages();
    await wait(() => document.querySelector('.cguide').hidden);
    assert.deepEqual(new Set((await state()).clues), new Set(['gate', 'stele', 'bell']));
    assert.match(await page.locator('.cq h2').innerText(), /3 \/ 3/);
    assert.match(await page.locator('.cq p').innerText(), /谜局已破/);
    await page.screenshot({ path: `../previews/七星剑境-线上${device}异闻完成.png` });
    const viewport = page.viewportSize();
    checks.push(`${touch ? 'mobile' : 'desktop'} post-story guidance advances through all three relics; native prompt and two-ring puzzle controls finish 3/3 and clear the guide; dialogue text and choices fit ${viewport.width}×${viewport.height}`);
  } finally { await qaStyle.evaluate(el => el.remove()); }
}
