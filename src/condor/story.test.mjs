import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CondorQuest, OBJECTIVES, storyHint } from './story.js';

test('mobile quest and relic hints name touch controls while keyboard hints stay intact', () => {
  const mobileHints = Object.values(OBJECTIVES).map(([, hint]) => {
    assert.equal(storyHint(hint, false), hint);
    return storyHint(hint, true);
  }).join(' ');
  assert.doesNotMatch(mobileHints, /按 X|Q 锁定|K 招架|Space 闪避|按 E/);
  for (const glyph of ['锁', '格', '闪', '气']) assert.ok(mobileHints.includes(`「${glyph}」`));
  assert.equal(storyHint('靠近按 X 察看。', true), '靠近点提示察看。');
  assert.equal(storyHint('按 Esc 前往其他演武地图。', true), '点右上角暂停前往其他演武地图。');
});

for (const route of ['aid', 'pursue']) test(`${route}: chapter reaches its ending in order`, () => {
  const q = new CondorQuest();
  assert.equal(q.choose(route), true);
  assert.equal(q.route, route);
  assert.equal(q.clear(1), true);
  assert.equal(q.inspect(), true);
  assert.equal(q.clear(2), true);
  assert.equal(q.confront(), true);
  assert.equal(q.clear(3), true);
  assert.equal(q.finish(), true);
  assert.equal(q.stage, 'complete');
});
test('out-of-order actions and duplicate wave events cannot skip story beats', () => {
  const q = new CondorQuest();
  assert.equal(q.clear(1), false);
  assert.equal(q.inspect(), false);
  assert.equal(q.choose('invalid'), false);
  q.choose('aid');
  assert.equal(q.choose('pursue'), false);
  assert.equal(q.clear(2), false);
  q.clear(1);
  assert.equal(q.clear(1), false);
  assert.equal(q.confront(), false);
  assert.equal(q.stage, 'evidence');
});
