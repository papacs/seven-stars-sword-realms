import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAudioSession } from './session.js';
import { createDirector } from './audio.js';
import { createEngine } from './engine.js';
import { step } from './sfx.js';

function context() {
  return { state: 'suspended', resumes: 0, closes: 0,
    async resume() { this.resumes++; this.state = 'running'; },
    async suspend() { this.state = 'suspended'; },
    async close() { this.closes++; this.state = 'closed'; },
  };
}
test('unlocks inside the gesture before building the graph', async () => {
  const c = context(), order = [];
  c.resume = async () => { order.push('resume'); c.state = 'running'; };
  const s = createAudioSession({ createContext: () => c, build: () => { order.push('build'); return {}; }, isHidden: () => false });
  assert.equal(await s.start(), true); assert.deepEqual(order, ['resume', 'build']);
});
test('a failed graph is closed and the next gesture can retry', async () => {
  const contexts = []; let builds = 0;
  const s = createAudioSession({ createContext: () => { const c = context(); contexts.push(c); return c; },
    build: () => { if (++builds === 1) throw Error('device failed'); return {}; }, isHidden: () => false });
  assert.equal(await s.start(), false); assert.equal(contexts[0].closes, 1);
  assert.equal(await s.start(), true); assert.equal(contexts.length, 2); assert.ok(s.graph);
});
test('interrupted contexts resume without building another graph', async () => {
  const c = context(); let builds = 0;
  const s = createAudioSession({ createContext: () => c, build: () => { builds++; return {}; }, isHidden: () => false });
  await s.start(); c.state = 'interrupted'; await s.start();
  assert.equal(c.state, 'running'); assert.equal(c.resumes, 2); assert.equal(builds, 1);
});
test('a late suspend cannot leave a newly visible tab silent', async () => {
  const c = context(); let hidden = false, finishSuspend;
  const s = createAudioSession({ createContext: () => c, build: () => ({}), isHidden: () => hidden });
  await s.start();
  c.suspend = () => new Promise(resolve => { finishSuspend = () => { c.state = 'suspended'; resolve(); }; });
  hidden = true; const hiding = s.sync(); hidden = false; await s.sync();
  finishSuspend(); await hiding;
  assert.equal(c.state, 'running'); assert.equal(c.resumes, 2);
});
test('resume rejection preserves a usable graph and a later gesture recovers', async () => {
  const c = context(); let denied = true;
  c.resume = async () => { if (denied) throw Error('activation required'); c.state = 'running'; };
  const s = createAudioSession({ createContext: () => c, build: () => ({}), isHidden: () => false });
  assert.equal(await s.start(), false); assert.ok(s.graph); assert.match(s.error, /activation/);
  denied = false; assert.equal(await s.start(), true); assert.equal(s.error, null);
});
test('a closed context is replaced and disposal prevents recreation', async () => {
  let builds = 0;
  const s = createAudioSession({ createContext: () => context(), build: () => ({ id: ++builds }), isHidden: () => false });
  await s.start(); await s.ctx.close(); await s.start(); assert.equal(s.graph.id, 2);
  s.dispose(); assert.equal(await s.start(), false); assert.equal(builds, 2);
});
test('dialogue and pause suppress combat transients; restoring a wave never plays its old sting', () => {
  const calls = [];
  const E = { ctx: { currentTime: 0 }, rng: () => .5, setMuffle() {} };
  const music = { setState: name => calls.push(name), sting: name => calls.push(`sting:${name}`) };
  const d = createDirector(E, { setLevel() {} }, music, {}, { voices: false });
  d.handle('wave:start', { boss: true, silent: true });
  assert.equal(calls.includes('sting:boss'), false);
  d.handle('chapter:modal', { open: true });
  d.handle('special'); d.handle('enemy:hit', { kill: true }); d.handle('player:hurt');
  assert.equal(calls.at(-1), 'calm');
  d.handle('chapter:modal', { open: false });
  assert.equal(calls.at(-1), 'boss');
  d.handle('game:state', { state: 'paused' });
  d.handle('sword:whoosh'); // Would require real WebAudio nodes if the guard were missing.
});
test('synthetic crowd calls are opt-in and never build an unwanted voice choir', () => {
  const E = { ctx: { currentTime: 0 }, rng: () => .5 };
  const d = createDirector(E, {}, {}, {}, { voices: false });
  d.handle('crowd', { calm: 1, panic: 1, scream: 1 });
  assert.equal(d.crowd.built, false);
});

// Enforce the WebAudio scheduling contract while exercising the actual engine and footstep graph.
function schedulingContext() {
  const calls = [];
  const at = time => {
    if (time < 0 || !Number.isFinite(time)) throw new RangeError(`negative audio time: ${time}`);
  };
  const param = () => ({ value: 0,
    setValueAtTime(value, time) { at(time); calls.push(['param', time, value]); },
    linearRampToValueAtTime(value, time) { at(time); calls.push(['param', time, value]); },
    exponentialRampToValueAtTime(value, time) { at(time); calls.push(['param', time, value]); },
    setTargetAtTime(value, time) { at(time); calls.push(['param', time, value]); },
    cancelScheduledValues(time) { at(time); },
  });
  const node = () => ({
    connect(target) { return target; }, disconnect() {},
    ...Object.fromEntries(['gain', 'frequency', 'Q', 'threshold', 'knee', 'ratio', 'attack', 'release', 'delayTime', 'playbackRate', 'pan'].map(key => [key, param()])),
    start(time, offset = 0) { at(time); at(offset); calls.push(['start', time]); },
    stop(time) { at(time); calls.push(['stop', time]); },
    getFloatTimeDomainData(data) { data.fill(0); },
  });
  return {
    calls, currentTime: 0, sampleRate: 8000, destination: node(),
    ...Object.fromEntries(['Gain', 'DynamicsCompressor', 'BiquadFilter', 'Analyser', 'Delay', 'Convolver', 'ChannelMerger', 'BufferSource', 'Oscillator', 'StereoPanner', 'WaveShaper'].map(type => [`create${type}`, node])),
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { duration: length / sampleRate, getChannelData: channel => data[channel] };
    },
  };
}

test('grass footsteps at context unlock never schedule negative source or envelope times', () => {
  for (const time of [0, .010666666666666666, .04]) {
    const ctx = schedulingContext(), E = createEngine(ctx);
    ctx.currentTime = time;
    assert.doesNotThrow(() => step(E, time, { speed: 5, road: false }));
    const sources = ctx.calls.filter(([kind]) => kind === 'start');
    assert.equal(sources.at(-1)[1], Math.max(0, time - .04));
    assert.ok(ctx.calls.some(([kind, at, value]) => kind === 'param' && at === sources.at(-1)[1] && value === 0), 'the rustle envelope must share the source start');
  }
});

test('scheduled footsteps preserve the forty millisecond lead for offline or future audio', () => {
  const ctx = schedulingContext(), E = createEngine(ctx);
  step(E, 3, { speed: 5, road: false });
  assert.equal(ctx.calls.filter(([kind]) => kind === 'start').at(-1)[1], 2.96);
  assert.ok(ctx.calls.some(([kind, at, value]) => kind === 'param' && at === 2.96 && value === 0));
});

test('rapid group impacts share a hit graph and still announce the first kill', () => {
  const ctx = schedulingContext(), E = createEngine(ctx);
  const d = createDirector(E, {}, {}, {}, { voices: false });
  const starts = () => ctx.calls.filter(([kind]) => kind === 'start').length;
  d.handle('enemy:hit', { damage: 22 }, 1);
  const one = starts();
  assert.ok(one > 0);
  d.handle('enemy:hit', { damage: 22 }, 1.01);
  assert.equal(starts(), one);
  d.handle('enemy:hit', { damage: 22, kill: true }, 1.02);
  const kill = starts();
  assert.ok(kill > one);
  d.handle('enemy:hit', { damage: 22, kill: true }, 1.025);
  assert.equal(starts(), kill);
  d.handle('enemy:hit', { damage: 22 }, 1.12);
  assert.ok(starts() > kill);
});

test('connected cuts rise in pitch and a counter adds an answering fifth', () => {
  const ctx = schedulingContext(), E = createEngine(ctx);
  const d = createDirector(E, {}, {}, {}, { voices: false });
  const scheduled = (t, frequency) => ctx.calls.some(([kind, at, value]) =>
    kind === 'param' && Math.abs(t - at) < 1e-6 && Math.abs(value - frequency) < 1e-4);
  for (const combo of [1, 2, 3]) d.handle('enemy:hit', { combo }, combo);
  assert.ok(!scheduled(1.012, 880) && scheduled(2.012, 880) && scheduled(3.012, 987.77));
  d.handle('enemy:hit', { counter: true }, 3.01);
  assert.ok(scheduled(3.022, 1174.66) && scheduled(3.06, 1174.66 * 1.5));
});
