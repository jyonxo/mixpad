// Pure sound synthesis: every built-in sound is computed into a Float32Array,
// so there are no sample files to download or license.

const TAU = Math.PI * 2;

export const midiToFreq = (m) => 440 * 2 ** ((m - 69) / 12);

/** Deterministic noise, so a sound is identical every time it is generated. */
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

function render(sr, seconds, fn) {
  const out = new Float32Array(Math.ceil(sr * seconds));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / sr, i);
  return out;
}

const decay = (t, tau) => Math.exp(-t / tau);
const sat = (x, drive = 1) => Math.tanh(x * drive) / Math.tanh(drive);

/** Phase accumulator so pitch sweeps stay continuous. */
function phasor(sr) {
  let p = 0;
  return (f) => {
    const cur = p;
    p = (p + f / sr) % 1;
    return cur;
  };
}

const sin = (p) => Math.sin(TAU * p);
const tri = (p) => 1 - 4 * Math.abs(p - 0.5);

// PolyBLEP keeps saw and square waves from aliasing badly on high notes.
function blep(p, dt) {
  if (p < dt) { const x = p / dt; return x + x - x * x - 1; }
  if (p > 1 - dt) { const x = (p - 1) / dt; return x * x + x + x + 1; }
  return 0;
}
const saw = (p, dt) => 2 * p - 1 - blep(p, dt);
const square = (p, dt, width = 0.5) =>
  (p < width ? 1 : -1) + blep(p, dt) - blep((p + 1 - width) % 1, dt);

/** Zero-delay state variable filter; stable under fast cutoff modulation. */
function svf(sr, type = 'low', q = 0.707) {
  let ic1 = 0, ic2 = 0;
  return (x, cutoff) => {
    const g = Math.tan(Math.PI * Math.min(Math.max(cutoff, 10), sr * 0.45) / sr);
    const k = 1 / q;
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + g * a2 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    if (type === 'low') return v2;
    if (type === 'band') return v1;
    return x - k * v1 - v2;
  };
}

function finish(sr, data, peak = 0.89) {
  let max = 0;
  for (const v of data) max = Math.max(max, Math.abs(v));
  const g = max > 0 ? peak / max : 0;
  // Short fades at both ends prevent clicks.
  const fadeIn = Math.min(data.length, Math.floor(sr * 0.0008));
  const fadeOut = Math.min(data.length, Math.floor(sr * 0.008));
  for (let i = 0; i < data.length; i++) data[i] *= g;
  for (let i = 0; i < fadeIn; i++) data[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) data[data.length - 1 - i] *= i / fadeOut;
  return data;
}

// ---------------------------------------------------------------- percussion

function kick(sr, { f0 = 150, f1 = 48, sweep = 0.035, amp = 0.16, len = 0.5, click = 0.4, drive = 1.6 }) {
  const ph = phasor(sr), n = rng(11);
  return render(sr, len, (t) => {
    const f = f1 + (f0 - f1) * decay(t, sweep);
    return sat(sin(ph(f)) * decay(t, amp) + n() * decay(t, 0.002) * click, drive);
  });
}

function snare(sr, { tone = 185, noise = 0.12, body = 0.08, snap = 1, hp = 1500, len = 0.35, seed = 21 }) {
  const a = phasor(sr), b = phasor(sr), n = rng(seed), f = svf(sr, 'high', 0.8);
  return render(sr, len, (t) =>
    (sin(a(tone)) + 0.6 * sin(b(tone * 1.78))) * decay(t, body) * 0.7 +
    f(n(), hp) * decay(t, noise) * snap);
}

// Six detuned squares, the classic analogue cymbal recipe.
function metal(sr, { decayTime = 0.04, len = 0.12, hp = 7000, base = 205, noise = 0.3, seed = 31, attack = 0.001 }) {
  const ratios = [1, 1.4828, 1.7983, 2.5460, 2.6303, 3.8967];
  const phs = ratios.map(() => phasor(sr)), n = rng(seed);
  const f1 = svf(sr, 'high', 0.9), f2 = svf(sr, 'band', 1.2);
  return render(sr, len, (t) => {
    let s = 0;
    ratios.forEach((r, i) => { s += phs[i](base * r * 2) < 0.5 ? 1 : -1; });
    s = s / 6 + n() * noise;
    return f1(f2(s, hp * 1.3) + s * 0.4, hp) * decay(t, decayTime) * Math.min(1, t / attack);
  });
}

function clap(sr, { len = 0.4, centre = 1200, tail = 0.09, seed = 41 }) {
  const n = rng(seed), f = svf(sr, 'band', 1.4);
  return render(sr, len, (t) => {
    let e = 0;
    for (const at of [0, 0.011, 0.022]) if (t >= at) e += decay(t - at, 0.006);
    if (t >= 0.03) e += decay(t - 0.03, tail);
    return f(n(), centre) * e;
  });
}

function tom(sr, { f = 110, len = 0.45, amp = 0.14, noise = 0.08, bend = 0.6, seed = 51 }) {
  const ph = phasor(sr), n = rng(seed), lp = svf(sr, 'low');
  return render(sr, len, (t) =>
    sin(ph(f * (1 + bend * decay(t, 0.03)))) * decay(t, amp) + lp(n(), f * 12) * decay(t, 0.02) * noise * 4);
}

/** Sum of decaying partials: bells, blocks, cowbells, triangles. */
function modal(sr, { partials, len = 0.5, wave = sin, noise = 0, hp = 0, seed = 61 }) {
  const phs = partials.map(() => phasor(sr)), n = rng(seed), f = svf(sr, 'high');
  return render(sr, len, (t) => {
    let s = 0;
    for (let i = 0; i < partials.length; i++) {
      const [freq, gain, tau] = partials[i];
      s += wave(phs[i](freq)) * gain * decay(t, tau);
    }
    s += n() * noise * decay(t, 0.004);
    return hp ? f(s, hp) : s;
  });
}

function shake(sr, { len = 0.18, hp = 5000, attack = 0.02, tail = 0.04, seed = 71, grain = 0 }) {
  const n = rng(seed), f = svf(sr, 'high', 1);
  return render(sr, len, (t) => {
    const e = t < attack ? t / attack : decay(t - attack, tail);
    const g = grain ? 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * grain * t)) : 1;
    return f(n(), hp) * e * g;
  });
}

// ---------------------------------------------------------------- effects

function sweepTone(sr, { len, from, to, wave = 'sine', curve = 1, env = 'fall', vibrato = 0, vibRate = 7 }) {
  const ph = phasor(sr);
  return render(sr, len, (t) => {
    const x = t / len;
    const f = from * (to / from) ** (x ** curve) * (1 + vibrato * Math.sin(TAU * vibRate * t));
    const p = ph(f);
    const s = wave === 'saw' ? saw(p, f / sr) : wave === 'square' ? square(p, f / sr) : sin(p);
    const e = env === 'rise' ? x * x : env === 'flat' ? Math.min(1, (1 - x) * 6) : (1 - x) ** 2;
    return s * e;
  });
}

function noiseSweep(sr, { len, from, to, env = 'rise', q = 3, seed = 81 }) {
  const n = rng(seed), f = svf(sr, 'band', q);
  return render(sr, len, (t) => {
    const x = t / len;
    const e = env === 'rise' ? x * x : env === 'arc' ? Math.sin(Math.PI * x) : (1 - x) ** 2;
    return f(n(), from * (to / from) ** x) * e;
  });
}

function scratch(sr) {
  const ph = phasor(sr), n = rng(91), f = svf(sr, 'band', 4);
  return render(sr, 0.45, (t) => {
    const speed = Math.sin(TAU * 4.5 * t);
    const hz = 250 + 900 * Math.abs(speed);
    return f(saw(ph(hz), hz / sr) * 0.7 + n() * 0.6, hz * 2.5) * Math.abs(speed) ** 0.6;
  });
}

function glitch(sr) {
  const n = rng(101), ph = phasor(sr);
  let hz = 400, held = 0;
  return render(sr, 0.4, (t, i) => {
    if (i % Math.floor(sr * 0.025) === 0) { hz = 100 + Math.abs(n()) * 3000; held = n(); }
    return (square(ph(hz), hz / sr) * 0.7 + held * 0.3) * (1 - t / 0.4);
  });
}

function airhorn(sr) {
  const freqs = [466, 470, 587, 592];
  const phs = freqs.map(() => phasor(sr)), lp = svf(sr, 'low', 1.5);
  return render(sr, 0.9, (t) => {
    let s = 0;
    freqs.forEach((f, i) => { s += saw(phs[i](f), f / sr); });
    const e = Math.min(1, t / 0.02) * Math.min(1, (0.9 - t) / 0.12);
    return sat(lp(s / 2, 3500), 2) * e;
  });
}

const DRUM_RECIPES = {
  'kick-acoustic': [kick, { f0: 160, f1: 55, amp: 0.13, click: 0.7 }],
  'kick-deep': [kick, { f0: 120, f1: 41, sweep: 0.05, amp: 0.25, len: 0.8, click: 0.2 }],
  'kick-808': [kick, { f0: 110, f1: 45, sweep: 0.025, amp: 0.45, len: 1.4, click: 0.15, drive: 1.2 }],
  'kick-punch': [kick, { f0: 260, f1: 52, sweep: 0.02, amp: 0.12, len: 0.4, click: 0.8, drive: 4 }],
  'snare-acoustic': [snare, {}],
  'snare-tight': [snare, { tone: 230, noise: 0.07, body: 0.05, hp: 2200, len: 0.25, seed: 22 }],
  'snare-808': [snare, { tone: 170, noise: 0.09, body: 0.12, snap: 0.6, hp: 3000, seed: 23 }],
  'snare-fat': [snare, { tone: 150, noise: 0.18, body: 0.11, hp: 700, len: 0.5, seed: 24 }],
  rim: [modal, { partials: [[1700, 1, 0.012], [480, 0.7, 0.02], [2900, 0.4, 0.006]], len: 0.09, noise: 0.5 }],
  snap: [clap, { centre: 2400, tail: 0.03, len: 0.2, seed: 42 }],
  clap: [clap, {}],
  'clap-808': [clap, { centre: 1000, tail: 0.14, len: 0.55, seed: 43 }],
  'hat-closed': [metal, {}],
  'hat-pedal': [metal, { decayTime: 0.025, len: 0.09, hp: 5200, seed: 32 }],
  'hat-open': [metal, { decayTime: 0.2, len: 0.65, seed: 33 }],
  'hat-808': [metal, { decayTime: 0.03, len: 0.1, noise: 0.05, hp: 8000, base: 263 }],
  'hat-808-open': [metal, { decayTime: 0.25, len: 0.8, noise: 0.05, hp: 7500, base: 263 }],
  crash: [metal, { decayTime: 0.6, len: 2, hp: 3800, noise: 1.2, base: 290, seed: 34 }],
  ride: [metal, { decayTime: 0.45, len: 1.4, hp: 5200, noise: 0.15, base: 340, seed: 35 }],
  'rev-cymbal': [(sr) => metal(sr, { decayTime: 0.5, len: 1.5, hp: 4000, noise: 1, base: 290 }).reverse(), {}],
  'tom-low': [tom, { f: 85, amp: 0.18, len: 0.6 }],
  'tom-mid': [tom, { f: 125 }],
  'tom-high': [tom, { f: 185, amp: 0.11, len: 0.35 }],
  'tom-floor': [tom, { f: 65, amp: 0.22, len: 0.7 }],
  'conga-low': [tom, { f: 190, amp: 0.1, len: 0.35, noise: 0.15, bend: 0.12 }],
  'conga-high': [tom, { f: 290, amp: 0.08, len: 0.3, noise: 0.15, bend: 0.1 }],
  'conga-slap': [tom, { f: 330, amp: 0.035, len: 0.18, noise: 0.6, bend: 0.2 }],
  'bongo-low': [tom, { f: 380, amp: 0.05, len: 0.2, noise: 0.12, bend: 0.15 }],
  'bongo-high': [tom, { f: 520, amp: 0.04, len: 0.16, noise: 0.12, bend: 0.15 }],
  djembe: [tom, { f: 95, amp: 0.13, len: 0.45, noise: 0.5, bend: 0.3 }],
  darbuka: [tom, { f: 240, amp: 0.07, len: 0.25, noise: 0.45, bend: 0.5 }],
  cowbell: [modal, { partials: [[540, 1, 0.14], [800, 0.8, 0.1]], len: 0.45, wave: (p) => (p < 0.5 ? 1 : -1), hp: 450 }],
  clave: [modal, { partials: [[2500, 1, 0.025]], len: 0.15 }],
  woodblock: [modal, { partials: [[900, 1, 0.03], [1540, 0.5, 0.018]], len: 0.16, noise: 0.3 }],
  triangle: [modal, { partials: [[4100, 1, 0.5], [6300, 0.6, 0.35], [8900, 0.3, 0.2]], len: 1.4 }],
  'agogo-low': [modal, { partials: [[670, 1, 0.12], [1780, 0.5, 0.07]], len: 0.4 }],
  'agogo-high': [modal, { partials: [[920, 1, 0.1], [2440, 0.5, 0.06]], len: 0.35 }],
  timbale: [modal, { partials: [[310, 1, 0.12], [690, 0.6, 0.08], [1130, 0.4, 0.05]], len: 0.45, noise: 0.8 }],
  tambourine: [modal, { partials: [[5200, 0.5, 0.07], [7400, 0.5, 0.09], [9800, 0.4, 0.06], [11300, 0.3, 0.05]], len: 0.35, noise: 2, hp: 4000 }],
  shaker: [shake, {}],
  maracas: [shake, { len: 0.09, hp: 6500, attack: 0.012, tail: 0.015, seed: 72 }],
  cabasa: [shake, { len: 0.22, hp: 7500, attack: 0.03, tail: 0.05, seed: 73, grain: 90 }],
  guiro: [shake, { len: 0.35, hp: 2500, attack: 0.25, tail: 0.02, seed: 74, grain: 38 }],
  riser: [noiseSweep, { len: 2, from: 200, to: 9000 }],
  downer: [noiseSweep, { len: 2, from: 9000, to: 150, env: 'fall', seed: 82 }],
  whoosh: [noiseSweep, { len: 0.8, from: 300, to: 5000, env: 'arc', q: 2, seed: 83 }],
  impact: [kick, { f0: 90, f1: 30, sweep: 0.12, amp: 0.7, len: 2, click: 1, drive: 5 }],
  'sub-drop': [sweepTone, { len: 1.6, from: 120, to: 28, env: 'flat' }],
  laser: [sweepTone, { len: 0.35, from: 2400, to: 120, wave: 'square', curve: 0.5 }],
  zap: [sweepTone, { len: 0.18, from: 4000, to: 60, wave: 'saw', curve: 0.4 }],
  siren: [sweepTone, { len: 1.5, from: 700, to: 700, env: 'flat', vibrato: 0.3, vibRate: 2.5 }],
  'synth-rise': [sweepTone, { len: 1.8, from: 110, to: 1760, wave: 'saw', env: 'rise' }],
  blip: [sweepTone, { len: 0.12, from: 880, to: 1760, wave: 'square' }],
  coin: [(sr) => {
    const ph = phasor(sr);
    return render(sr, 0.5, (t) => {
      const f = t < 0.07 ? 988 : 1319;
      return square(ph(f), f / sr) * (t < 0.07 ? 1 : decay(t - 0.07, 0.14));
    });
  }, {}],
  bell: [modal, { partials: [[660, 1, 0.8], [1327, 0.6, 0.5], [1790, 0.4, 0.3], [2794, 0.25, 0.2]], len: 2.2 }],
  scratch: [scratch, {}],
  glitch: [glitch, {}],
  airhorn: [airhorn, {}],
};

export const DRUM_IDS = Object.keys(DRUM_RECIPES);

export function synthDrum(id, sr) {
  const recipe = DRUM_RECIPES[id];
  if (!recipe) throw new Error(`Unknown sound: ${id}`);
  return finish(sr, recipe[0](sr, recipe[1]));
}

// ---------------------------------------------------------------- melodic

const env = (t, len, a, d, s, r) => {
  const hold = t < a ? t / a : s + (1 - s) * Math.exp(-(t - a) / d);
  return t > len - r ? hold * Math.max(0, (len - t) / r) : hold;
};

/** Detuned oscillator stack through a low pass with its own envelope. */
function stack(sr, f, {
  len = 1.5, voices = [0], wave = saw, sub = 0, a = 0.005, d = 0.3, s = 0.6, r = 0.15,
  cutoff = 3000, envAmount = 0, envTime = 0.2, q = 0.8, drive = 0, vibrato = 0, noise = 0,
  wobble = 0, wobbleRate = 5,
}) {
  const phs = voices.map(() => phasor(sr)), subPh = phasor(sr);
  const lp = svf(sr, 'low', q), n = rng(111);
  // Spread the starting phases so stacked voices do not cancel or spike.
  phs.forEach((p, i) => { for (let k = 0; k < i * 137; k++) p(f); });
  return render(sr, len, (t) => {
    const vib = vibrato ? 1 + vibrato * Math.min(1, t / 0.4) * Math.sin(TAU * 5.2 * t) : 1;
    let x = 0;
    for (let i = 0; i < voices.length; i++) {
      const hz = f * 2 ** (voices[i] / 1200) * vib;
      x += wave(phs[i](hz), hz / sr);
    }
    x /= Math.sqrt(voices.length);
    if (sub) x += sin(subPh(f / 2)) * sub;
    if (noise) x += n() * noise;
    const lfo = wobble ? 1 + wobble * Math.sin(TAU * wobbleRate * t) : 1;
    x = lp(x, (cutoff + envAmount * decay(t, envTime)) * lfo);
    if (drive) x = sat(x, drive);
    return x * env(t, len, a, d, s, r);
  });
}

function additive(sr, f, { len = 1.5, partials, a = 0.004, r = 0.1, click = 0, vibrato = 0 }) {
  const phs = partials.map(() => phasor(sr)), n = rng(121);
  return render(sr, len, (t) => {
    const vib = vibrato ? 1 + vibrato * Math.sin(TAU * 6 * t) : 1;
    let x = 0;
    for (let i = 0; i < partials.length; i++) {
      const [ratio, gain, tau] = partials[i];
      if (f * ratio < sr * 0.45) x += sin(phs[i](f * ratio * vib)) * gain * decay(t, tau);
    }
    x += n() * click * decay(t, 0.003);
    return x * Math.min(1, t / a) * Math.min(1, (len - t) / r);
  });
}

function fm(sr, f, { len = 2, ratio = 1, index = 2, indexDecay = 0.4, tau = 0.8, tine = 0 }) {
  const c = phasor(sr), m = phasor(sr), t2 = phasor(sr);
  return render(sr, len, (t) => {
    const mod = sin(m(f * ratio)) * index * decay(t, indexDecay);
    const x = Math.sin(TAU * c(f) + mod) + (f * 14 < sr * 0.45 ? sin(t2(f * 14)) * tine * decay(t, 0.02) : 0);
    return x * Math.min(1, t / 0.004) * decay(t, tau) * Math.min(1, (len - t) / 0.1);
  });
}

/** Karplus-Strong plucked string with fractional delay so it stays in tune. */
function pluckString(sr, f, { len = 2, damp = 0.996, bright = 0.5, seed = 131, drive = 0, buzz = 0 }) {
  const period = sr / f - 0.5;
  const size = Math.ceil(period) + 2;
  const line = new Float32Array(size), n = rng(seed);
  let prevNoise = 0;
  for (let i = 0; i < size; i++) { prevNoise += (n() - prevNoise) * (0.3 + bright * 0.7); line[i] = prevNoise; }
  let w = 0, last = 0;
  return render(sr, len, (t) => {
    let read = w - period;
    while (read < 0) read += size;
    const i0 = Math.floor(read), frac = read - i0;
    const out = line[i0 % size] * (1 - frac) + line[(i0 + 1) % size] * frac;
    line[w] = (out + last) * 0.5 * damp;
    last = out;
    w = (w + 1) % size;
    let x = out;
    if (buzz) x += Math.max(0, out) ** 2 * buzz * Math.sin(TAU * f * 6 * t);
    if (drive) x = sat(x * 3, drive);
    return x * Math.min(1, (len - t) / 0.1);
  });
}

export const INSTRUMENTS = {
  'sub-bass': { name: '808 Sub', group: 'Bass', make: (sr, f) => additive(sr, f, { len: 2, partials: [[1, 1, 1.4], [2, 0.25, 0.3], [3, 0.08, 0.1]], click: 0.15 }) },
  'synth-bass': { name: 'Synth Bass', group: 'Bass', make: (sr, f) => stack(sr, f, { voices: [-6, 6], sub: 0.7, cutoff: 350, envAmount: 2200, envTime: 0.12, d: 0.4, s: 0.55 }) },
  'acid-bass': { name: 'Acid Bass', group: 'Bass', make: (sr, f) => stack(sr, f, { len: 1.2, cutoff: 220, envAmount: 3500, envTime: 0.16, q: 7, drive: 2.5 }) },
  'square-bass': { name: 'Square Bass', group: 'Bass', make: (sr, f) => stack(sr, f, { wave: (p, dt) => square(p, dt), cutoff: 700, envAmount: 900, s: 0.7 }) },
  epiano: { name: 'Electric Piano', group: 'Keys', make: (sr, f) => fm(sr, f, { index: 1.6, tau: 0.9, tine: 0.12 }) },
  piano: { name: 'Piano', group: 'Keys', make: (sr, f) => additive(sr, f, { len: 2.4, click: 0.25, partials: [[1, 1, 1.1], [1.001, 0.5, 1.4], [2.003, 0.5, 0.6], [3.01, 0.25, 0.4], [4.02, 0.14, 0.25], [5.04, 0.08, 0.18], [6.06, 0.05, 0.12]] }) },
  organ: { name: 'Organ', group: 'Keys', make: (sr, f) => additive(sr, f, { len: 2, a: 0.008, r: 0.05, vibrato: 0.004, partials: [[0.5, 0.5, 99], [1, 1, 99], [2, 0.6, 99], [3, 0.35, 99], [4, 0.25, 99], [8, 0.1, 99]] }) },
  clav: { name: 'Clav', group: 'Keys', make: (sr, f) => pluckString(sr, f, { len: 1.2, damp: 0.99, bright: 1, seed: 132 }) },
  'super-lead': { name: 'Super Saw', group: 'Synth', make: (sr, f) => stack(sr, f, { voices: [-18, -10, -4, 0, 5, 11, 17], cutoff: 6500, a: 0.01, s: 0.75 }) },
  'chip-lead': { name: 'Chiptune', group: 'Synth', make: (sr, f) => stack(sr, f, { len: 1.2, wave: (p, dt) => square(p, dt, 0.25), cutoff: 12000, a: 0.001, s: 0.6, vibrato: 0.008 }) },
  'soft-lead': { name: 'Soft Lead', group: 'Synth', make: (sr, f) => stack(sr, f, { wave: tri, voices: [-4, 4], cutoff: 5000, a: 0.03, s: 0.8, vibrato: 0.006 }) },
  brass: { name: 'Brass', group: 'Synth', make: (sr, f) => stack(sr, f, { voices: [-7, 0, 7], cutoff: 900, envAmount: 2600, envTime: 0.3, a: 0.06, s: 0.8 }) },
  guitar: { name: 'Guitar', group: 'Pluck', make: (sr, f) => pluckString(sr, f, { damp: 0.997, bright: 0.45 }) },
  harp: { name: 'Harp', group: 'Strings', make: (sr, f) => pluckString(sr, f, { len: 2.5, damp: 0.999, bright: 0.2, seed: 133 }) },
  'synth-pluck': { name: 'Synth Pluck', group: 'Pluck', make: (sr, f) => stack(sr, f, { len: 1, voices: [-8, 8], cutoff: 400, envAmount: 6000, envTime: 0.07, d: 0.18, s: 0 }) },
  marimba: { name: 'Marimba', group: 'Mallet', make: (sr, f) => additive(sr, f, { len: 1.4, click: 0.2, partials: [[1, 1, 0.35], [3.93, 0.35, 0.07], [9.2, 0.1, 0.03]] }) },
  vibes: { name: 'Vibraphone', group: 'Mallet', make: (sr, f) => additive(sr, f, { len: 2.5, vibrato: 0.003, partials: [[1, 1, 1.3], [4, 0.25, 0.4], [10, 0.05, 0.1]] }) },
  'fm-bell': { name: 'Crystal Bell', group: 'Mallet', make: (sr, f) => fm(sr, f, { len: 2.5, ratio: 3.5, index: 3, indexDecay: 0.8 }) },
  strings: { name: 'Strings', group: 'Strings', make: (sr, f) => stack(sr, f, { len: 3, voices: [-13, -6, 0, 7, 12], cutoff: 3200, a: 0.25, s: 0.9, r: 0.6, vibrato: 0.004 }) },
  'warm-pad': { name: 'Warm Pad', group: 'Pads', make: (sr, f) => stack(sr, f, { len: 3, voices: [-9, 9, 1200], wave: tri, sub: 0.3, cutoff: 1800, a: 0.4, s: 0.85, r: 0.8 }) },
  choir: { name: 'Choir', group: 'Pads', make: (sr, f) => stack(sr, f, { len: 3, voices: [-11, 0, 11], cutoff: 1100, q: 2.5, noise: 0.05, a: 0.3, s: 0.9, r: 0.7, vibrato: 0.008 }) },
  flute: { name: 'Flute', group: 'Winds', make: (sr, f) => stack(sr, f, { len: 2, wave: tri, cutoff: Math.min(f * 3, 9000), noise: 0.06, a: 0.08, s: 0.85, vibrato: 0.007 }) },
  'reese-bass': { name: 'Reese Bass', group: 'Bass', make: (sr, f) => stack(sr, f, { len: 2, voices: [-22, 0, 22], sub: 0.5, cutoff: 900, a: 0.01, s: 0.85 }) },
  'wobble-bass': { name: 'Wobble Bass', group: 'Bass', make: (sr, f) => stack(sr, f, { len: 2, voices: [-8, 8], sub: 0.6, cutoff: 700, q: 4, wobble: 0.85, wobbleRate: 4, drive: 1.8, s: 0.9 }) },
  'fm-bass': { name: 'FM Bass', group: 'Bass', make: (sr, f) => fm(sr, f, { len: 1.4, ratio: 1, index: 4, indexDecay: 0.12, tau: 0.6 }) },
  'finger-bass': { name: 'Finger Bass', group: 'Bass', make: (sr, f) => pluckString(sr, f, { len: 1.6, damp: 0.995, bright: 0.15, seed: 134 }) },
  harpsichord: { name: 'Harpsichord', group: 'Keys', make: (sr, f) => pluckString(sr, f, { len: 1.8, damp: 0.996, bright: 0.95, seed: 135 }) },
  'rock-organ': { name: 'Rock Organ', group: 'Keys', make: (sr, f) => additive(sr, f, { len: 2, a: 0.004, r: 0.05, vibrato: 0.007, click: 0.3, partials: [[1, 1, 99], [1.5, 0.6, 99], [2, 0.8, 99], [3, 0.6, 99], [4, 0.5, 99], [6, 0.35, 99], [8, 0.3, 99]] }) },
  accordion: { name: 'Accordion', group: 'Keys', make: (sr, f) => stack(sr, f, { len: 2, wave: (p, dt) => square(p, dt, 0.35), voices: [-9, 0, 9], cutoff: 3500, a: 0.05, s: 0.9 }) },
  'music-box': { name: 'Music Box', group: 'Keys', make: (sr, f) => additive(sr, f, { len: 2, click: 0.15, partials: [[2, 1, 0.8], [5.4, 0.3, 0.25], [8.9, 0.12, 0.1]] }) },
  'poly-synth': { name: '80s Poly', group: 'Synth', make: (sr, f) => stack(sr, f, { len: 2, voices: [-12, 0, 12, 1200], cutoff: 1500, envAmount: 3000, envTime: 0.5, a: 0.01, s: 0.65, r: 0.3 }) },
  'pwm-lead': { name: 'Hollow Lead', group: 'Synth', make: (sr, f) => stack(sr, f, { wave: (p, dt) => square(p, dt, 0.12), voices: [-6, 6], cutoff: 7000, s: 0.7, vibrato: 0.006 }) },
  screech: { name: 'Screech Lead', group: 'Synth', make: (sr, f) => stack(sr, f, { voices: [-5, 5], cutoff: 1200, envAmount: 4000, envTime: 0.4, q: 6, drive: 3, s: 0.8 }) },
  'muted-guitar': { name: 'Muted Guitar', group: 'Guitar', make: (sr, f) => pluckString(sr, f, { len: 0.7, damp: 0.96, bright: 0.4, seed: 136 }) },
  'nylon-guitar': { name: 'Nylon Guitar', group: 'Guitar', make: (sr, f) => pluckString(sr, f, { len: 2, damp: 0.996, bright: 0.12, seed: 137 }) },
  'rock-guitar': { name: 'Overdrive Guitar', group: 'Guitar', make: (sr, f) => pluckString(sr, f, { len: 2.5, damp: 0.999, bright: 0.8, drive: 5, seed: 138 }) },
  banjo: { name: 'Banjo', group: 'Pluck', make: (sr, f) => pluckString(sr, f, { len: 1, damp: 0.985, bright: 1, seed: 139 }) },
  sitar: { name: 'Sitar', group: 'Pluck', make: (sr, f) => pluckString(sr, f, { len: 2.5, damp: 0.998, bright: 0.9, buzz: 1.5, seed: 140 }) },
  koto: { name: 'Koto', group: 'Pluck', make: (sr, f) => pluckString(sr, f, { len: 1.8, damp: 0.994, bright: 0.75, seed: 141 }) },
  kalimba: { name: 'Kalimba', group: 'Mallet', make: (sr, f) => additive(sr, f, { len: 1.4, click: 0.3, partials: [[1, 1, 0.45], [5.9, 0.25, 0.08], [2.01, 0.1, 0.2]] }) },
  xylophone: { name: 'Xylophone', group: 'Mallet', make: (sr, f) => additive(sr, f, { len: 0.8, click: 0.5, partials: [[1, 1, 0.14], [3, 0.5, 0.06], [6.2, 0.2, 0.03]] }) },
  glockenspiel: { name: 'Glockenspiel', group: 'Mallet', make: (sr, f) => additive(sr, f, { len: 2, click: 0.2, partials: [[2, 1, 0.9], [5.51, 0.4, 0.35], [10.8, 0.2, 0.1]] }) },
  'steel-drum': { name: 'Steel Drum', group: 'Mallet', make: (sr, f) => fm(sr, f, { len: 1.4, ratio: 2, index: 1.8, indexDecay: 0.25, tau: 0.4 }) },
  tubular: { name: 'Tubular Bells', group: 'Mallet', make: (sr, f) => fm(sr, f, { len: 3, ratio: 1.41, index: 2.5, indexDecay: 1.5, tau: 1.1 }) },
  trumpet: { name: 'Trumpet', group: 'Winds', make: (sr, f) => stack(sr, f, { len: 2, cutoff: 1800, envAmount: 2500, envTime: 0.15, q: 1.6, a: 0.035, s: 0.85, vibrato: 0.007 }) },
  sax: { name: 'Saxophone', group: 'Winds', make: (sr, f) => stack(sr, f, { len: 2, cutoff: 1500, q: 3, noise: 0.08, drive: 1.6, a: 0.05, s: 0.85, vibrato: 0.01 }) },
  clarinet: { name: 'Clarinet', group: 'Winds', make: (sr, f) => stack(sr, f, { len: 2, wave: (p, dt) => square(p, dt), cutoff: Math.min(f * 5, 8000), a: 0.05, s: 0.9, vibrato: 0.004 }) },
  'pan-flute': { name: 'Pan Flute', group: 'Winds', make: (sr, f) => stack(sr, f, { len: 2, wave: tri, cutoff: Math.min(f * 2.5, 8000), noise: 0.18, a: 0.07, s: 0.75, vibrato: 0.009 }) },
  harmonica: { name: 'Harmonica', group: 'Winds', make: (sr, f) => stack(sr, f, { len: 2, wave: (p, dt) => square(p, dt, 0.3), voices: [-7, 7], cutoff: 2600, q: 2, a: 0.04, s: 0.9, vibrato: 0.012 }) },
  violin: { name: 'Violin', group: 'Strings', make: (sr, f) => stack(sr, f, { len: 2.5, voices: [-4, 4], cutoff: 3800, q: 1.4, noise: 0.03, a: 0.12, s: 0.9, r: 0.25, vibrato: 0.011 }) },
  cello: { name: 'Cello', group: 'Strings', make: (sr, f) => stack(sr, f, { len: 2.5, voices: [-5, 5], sub: 0.3, cutoff: 1500, q: 1.6, a: 0.15, s: 0.9, r: 0.3, vibrato: 0.008 }) },
};

export function synthNote(instrument, midi, sr) {
  const inst = INSTRUMENTS[instrument];
  if (!inst) throw new Error(`Unknown instrument: ${instrument}`);
  return finish(sr, inst.make(sr, midiToFreq(midi)), 0.7);
}

/** Notes are generated once per octave (on C) and pitched from there. */
export const rootFor = (midi) => Math.min(96, Math.max(24, Math.round(midi / 12) * 12));
