// static/ui/sound.mjs — the alert sounds: when one plays, and the four generators of the old
// dashboard on the Web Audio API. Every tone is scheduled on the audio clock, so a chime keeps
// its spacing even when the main thread is busy.

import { familyOf } from '../families.mjs';

export const MIN_GAP_MS = 250;

export function shouldPlay({ settings, traffic, paused, visible, lastAt, now }) {
  if (!settings?.soundAlerts || paused || !visible) return false;
  if (now - lastAt < MIN_GAP_MS) return false;
  const families = settings.soundFamilies;
  return families == null || families.includes(familyOf(traffic));
}

function tone(ctx, { type, hz, to = null, at, duration, gain }) {
  const start = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.type = type;
  osc.frequency.setValueAtTime(hz, start);
  if (to != null) osc.frequency.exponentialRampToValueAtTime(to, start + duration);
  amp.gain.setValueAtTime(gain, start);
  amp.gain.exponentialRampToValueAtTime(0.01, start + duration);
  osc.start(start);
  osc.stop(start + duration);
}

const GENERATORS = Object.freeze({
  beep: (ctx) => tone(ctx, { type: 'sine', hz: 800, at: 0, duration: 0.1, gain: 0.1 }),
  notification: (ctx) => [523, 659, 784].forEach((hz, i) =>
    tone(ctx, { type: 'sine', hz, at: i * 0.05, duration: 0.15, gain: 0.05 })),
  alert: (ctx) => [400, 800, 400].forEach((hz, i) =>
    tone(ctx, { type: 'square', hz, at: i * 0.1, duration: 0.2 / 3, gain: 0.08 })),
  retro_videogame: (ctx) => {
    tone(ctx, { type: 'square', hz: 220, to: 55, at: 0, duration: 0.3, gain: 0.12 });
    tone(ctx, { type: 'square', hz: 330, to: 82.5, at: 0.02, duration: 0.18, gain: 0.06 });
  },
});

export function createSound({ AudioContextImpl = globalThis.AudioContext ?? globalThis.webkitAudioContext } = {}) {
  let ctx = null;
  let played = 0;
  return {
    // browsers only start audio from a user gesture, so the sound button and the Test button call this
    unlock() {
      if (!AudioContextImpl) return;
      try {
        ctx ??= new AudioContextImpl();
        if (ctx.state === 'suspended') ctx.resume()?.catch?.(() => {});
      } catch {
        ctx = null;
      }
    },
    play(name) {
      if (!ctx || !Object.hasOwn(GENERATORS, name)) return;
      try {
        GENERATORS[name](ctx);
        played += 1;
      } catch {
        // a closed or broken context is not worth an error on every attack
      }
    },
    get played() { return played; },
  };
}
