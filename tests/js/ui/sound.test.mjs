// node --test — the alert sounds: the four generators of the old dashboard, and when a sound plays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_GAP_MS, shouldPlay, createSound } from '../../../static/ui/sound.mjs';

function param(log) {
  return {
    setValueAtTime: (v, t) => log.push(['set', v, t]),
    exponentialRampToValueAtTime: (v, t) => log.push(['ramp', v, t]),
  };
}

class FakeContext {
  static made = [];
  constructor() {
    this.currentTime = 10;
    this.state = 'suspended';
    this.destination = {};
    this.oscs = [];
    this.gains = [];
    FakeContext.made.push(this);
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  createOscillator() {
    const o = { type: 'sine', freq: [], connect() {}, start(t) { o.startAt = t; }, stop(t) { o.stopAt = t; } };
    o.frequency = param(o.freq);
    this.oscs.push(o);
    return o;
  }
  createGain() {
    const g = { log: [], connect() {} };
    g.gain = param(g.log);
    this.gains.push(g);
    return g;
  }
}

const near = (a, b) => Math.abs(a - b) < 1e-9;
function tone(o, { type, hz, start, stop }) {
  assert.equal(o.type, type);
  assert.equal(o.freq[0][0], 'set');
  assert.equal(o.freq[0][1], hz);
  assert.ok(near(o.freq[0][2], start), `set at ${o.freq[0][2]}, want ${start}`);
  assert.ok(near(o.startAt, start), `start ${o.startAt}, want ${start}`);
  assert.ok(near(o.stopAt, stop), `stop ${o.stopAt}, want ${stop}`);
}

function played(name) {
  FakeContext.made = [];
  const sound = createSound({ AudioContextImpl: FakeContext });
  sound.unlock();
  sound.play(name);
  const [ctx] = FakeContext.made;
  return { ctx, sound };
}

test('beep: one 800 Hz sine for 0.1 s', () => {
  const { ctx, sound } = played('beep');
  assert.equal(ctx.state, 'running');
  assert.equal(ctx.oscs.length, 1);
  tone(ctx.oscs[0], { type: 'sine', hz: 800, start: 10, stop: 10.1 });
  assert.deepEqual(ctx.gains[0].log[0], ['set', 0.1, 10]);
  assert.equal(sound.played, 1);
});

test('notification: 523, 659 and 784 Hz sines of 0.15 s, 50 ms apart', () => {
  const { ctx } = played('notification');
  assert.equal(ctx.oscs.length, 3);
  [523, 659, 784].forEach((hz, i) =>
    tone(ctx.oscs[i], { type: 'sine', hz, start: 10 + i * 0.05, stop: 10 + i * 0.05 + 0.15 }));
  assert.equal(ctx.gains[0].log[0][1], 0.05);
});

test('alert: 400, 800 and 400 Hz squares of 0.2 / 3 s, 100 ms apart', () => {
  const { ctx } = played('alert');
  assert.equal(ctx.oscs.length, 3);
  [400, 800, 400].forEach((hz, i) =>
    tone(ctx.oscs[i], { type: 'square', hz, start: 10 + i * 0.1, stop: 10 + i * 0.1 + 0.2 / 3 }));
  assert.equal(ctx.gains[0].log[0][1], 0.08);
});

test('retro video game: a 220 -> 55 Hz square sweep over 0.3 s and a 1.5 x harmonic 20 ms later', () => {
  const { ctx } = played('retro_videogame');
  assert.equal(ctx.oscs.length, 2);
  const [a, b] = ctx.oscs;
  tone(a, { type: 'square', hz: 220, start: 10, stop: 10.3 });
  assert.equal(a.freq[1][0], 'ramp');
  assert.equal(a.freq[1][1], 55);
  assert.ok(near(a.freq[1][2], 10.3));
  tone(b, { type: 'square', hz: 330, start: 10.02, stop: 10.02 + 0.18 });
  assert.equal(b.freq[1][1], 82.5);
  assert.deepEqual(ctx.gains.map((g) => g.log[0][1]), [0.12, 0.06]);
});

test('without an AudioContext, or before unlock, play is a no-op', () => {
  const none = createSound({ AudioContextImpl: undefined });
  none.unlock();
  assert.doesNotThrow(() => none.play('beep'));
  assert.equal(none.played, 0);

  FakeContext.made = [];
  const locked = createSound({ AudioContextImpl: FakeContext });
  locked.play('beep');
  assert.equal(locked.played, 0);
  assert.equal(FakeContext.made.length, 0);
  locked.unlock();
  locked.unlock();
  assert.equal(FakeContext.made.length, 1);
  locked.play('no-such-sound');
  assert.equal(locked.played, 0);

  const broken = createSound({ AudioContextImpl: class { constructor() { throw new Error('no audio'); } } });
  assert.doesNotThrow(() => broken.unlock());
  assert.doesNotThrow(() => broken.play('beep'));
  assert.equal(broken.played, 0);
});

test('a sound plays when it is on, live, visible, 250 ms after the last, for a chosen family', () => {
  const base = {
    settings: { soundAlerts: true, soundFamilies: null },
    traffic: { protocol: 'SSH' }, paused: false, visible: true, lastAt: 0, now: 10_000,
  };
  assert.equal(MIN_GAP_MS, 250);
  assert.equal(shouldPlay(base), true);
  assert.equal(shouldPlay({ ...base, settings: { ...base.settings, soundAlerts: false } }), false);
  assert.equal(shouldPlay({ ...base, paused: true }), false);
  assert.equal(shouldPlay({ ...base, visible: false }), false);
  assert.equal(shouldPlay({ ...base, lastAt: 9_800 }), false);
  assert.equal(shouldPlay({ ...base, lastAt: 9_750 }), true);
  const ics = { ...base.settings, soundFamilies: ['ics'] };
  assert.equal(shouldPlay({ ...base, settings: ics }), false);
  assert.equal(shouldPlay({ ...base, settings: ics, traffic: { protocol: 'MODBUS' } }), true);
  assert.equal(shouldPlay({ ...base, settings: ics, traffic: { family: 'ics' } }), true);
  assert.equal(shouldPlay({ ...base, settings: { ...base.settings, soundFamilies: [] } }), false);
});
