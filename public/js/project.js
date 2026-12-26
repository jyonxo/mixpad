// The project data model. Pure functions only, so it can be unit tested.
import { defaultBanks, extraBank, EXTRA_TABS, PAD_DEFAULTS, SCALES } from './kits.js';
import { INSTRUMENTS, DRUM_IDS } from './dsp.js';

export const FORMAT = 'mixpad';
export const VERSION = 1;
export const PATTERN_SLOTS = 8;
export const LENGTHS = [16, 32, 48, 64];
export const PATTERN_NAMES = 'ABCDEFGH';

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function emptyPattern(i) {
  return { name: PATTERN_NAMES[i], length: 16, notes: [] };
}

export function createProject(name = 'My Beat') {
  return {
    format: FORMAT,
    version: VERSION,
    name,
    tempo: 100,
    swing: 0,
    master: 0.8,
    fx: { reverbSize: 0.5, delayDivision: 3, delayFeedback: 0.35 },
    banks: defaultBanks(),
    patterns: Array.from({ length: PATTERN_SLOTS }, (_, i) => emptyPattern(i)),
    song: [],
    mutes: [],
    solos: [],
  };
}

/**
 * A note is { step, bank, key, vel, len }.
 * `key` is the pad index for drum banks and the MIDI note for melodic banks,
 * so changing a bank's scale never rewrites what was recorded.
 */
export const sameVoice = (n, bank, key) => n.bank === bank && n.key === key;

export const findNote = (pattern, bank, key, step) =>
  pattern.notes.findIndex((n) => sameVoice(n, bank, key) && Math.floor(n.step + 1e-6) === step);

export function toggleNote(pattern, bank, key, step, vel = 0.9) {
  const i = findNote(pattern, bank, key, step);
  if (i >= 0) {
    pattern.notes.splice(i, 1);
    return null;
  }
  const note = { step, bank, key, vel, len: 1 };
  pattern.notes.push(note);
  return note;
}

/** Snap a live hit to the grid (`grid` in 16th steps, 0 = keep as played). */
export function quantizeStep(position, grid, length) {
  const q = grid > 0 ? Math.round(position / grid) * grid : position;
  const wrapped = ((q % length) + length) % length;
  return (Math.round(wrapped * 1000) / 1000) % length;
}

export function addRecorded(pattern, note) {
  const i = pattern.notes.findIndex(
    (n) => sameVoice(n, note.bank, note.key) && Math.abs(n.step - note.step) < 0.25);
  if (i >= 0) pattern.notes[i] = note;
  else pattern.notes.push(note);
  return note;
}

export function setLength(pattern, length) {
  // Growing a pattern repeats it, which is what you want when extending a loop.
  if (length > pattern.length) {
    const base = pattern.notes.filter((n) => n.step < pattern.length);
    for (let off = pattern.length; off < length; off += pattern.length) {
      for (const n of base) if (n.step + off < length) pattern.notes.push({ ...n, step: n.step + off });
    }
  } else {
    pattern.notes = pattern.notes.filter((n) => n.step < length);
  }
  pattern.length = length;
}

/**
 * `mutes` and `solos` hold channel ids: a bank id for a whole instrument, or
 * "bank:pad" for a single drum sound.
 */
/**
 * Layer `source` on top of `target` without losing anything from either. The
 * shorter one is repeated to the longer one's length, and where both have the
 * same sound on the same step the target's note stays.
 */
export function mergePattern(target, source) {
  const length = Math.max(target.length, source.length);
  const layer = structuredClone(source);
  setLength(layer, length);
  setLength(target, length);
  let added = 0;
  for (const n of layer.notes) {
    if (target.notes.some((t) => sameVoice(t, n.bank, n.key) && Math.abs(t.step - n.step) < 0.25)) continue;
    target.notes.push(n);
    added += 1;
  }
  return added;
}

/** Add a tab holding `instrument`. Returns it, or null when all slots are taken. */
export function addTab(project, instrument) {
  for (let slot = 1; slot <= EXTRA_TABS; slot++) {
    if (project.banks.some((b) => b.id === `extra-${slot}`)) continue;
    const bank = extraBank(slot, instrument);
    project.banks.splice(project.banks.findIndex((b) => b.id === 'fx'), 0, bank);
    return bank;
  }
  return null;
}

/** Remove an added tab along with everything recorded on it. */
export function removeTab(project, id) {
  project.banks = project.banks.filter((b) => !(b.extra && b.id === id));
  for (const pattern of project.patterns) pattern.notes = pattern.notes.filter((n) => n.bank !== id);
  for (const list of ['mutes', 'solos']) project[list] = project[list].filter((x) => x !== id);
}

export const countNotes = (project, bankId) =>
  project.patterns.reduce((sum, p) => sum + p.notes.filter((n) => n.bank === bankId).length, 0);

export function isAudible(project, bankId, key) {
  const covers = (list) => list.includes(bankId) || list.includes(`${bankId}:${key}`);
  if (covers(project.mutes)) return false;
  return !project.solos.length || covers(project.solos);
}

/** Switching solo on lifts any mute covering the channel, and vice versa. */
export function toggleChannel(project, list, id) {
  if (project[list].includes(id)) {
    project[list] = project[list].filter((x) => x !== id);
    return;
  }
  project[list].push(id);
  const other = list === 'solos' ? 'mutes' : 'solos';
  const cleared = list === 'solos' ? [id, id.split(':')[0]] : [id];
  project[other] = project[other].filter((x) => !cleared.includes(x));
}

const num = (v, lo, hi, fallback) => (Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
const str = (v, fallback, max = 60) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : fallback);

function cleanSettings(raw = {}, base = PAD_DEFAULTS) {
  return {
    pitch: num(raw.pitch, -24, 24, base.pitch),
    fine: num(raw.fine, -100, 100, base.fine),
    gain: num(raw.gain, 0, 1.5, base.gain),
    pan: num(raw.pan, -1, 1, base.pan),
    filterType: ['lowpass', 'highpass', 'bandpass'].includes(raw.filterType) ? raw.filterType : base.filterType,
    cutoff: num(raw.cutoff, 40, 20000, base.cutoff),
    reso: num(raw.reso, 0.1, 18, base.reso),
    attack: num(raw.attack, 0, 2, base.attack),
    release: num(raw.release, 0.005, 3, base.release),
    start: num(raw.start, 0, 0.99, base.start),
    end: num(raw.end, 0.01, 1, base.end),
    reverse: Boolean(raw.reverse ?? base.reverse),
    mode: ['oneshot', 'gate', 'loop'].includes(raw.mode) ? raw.mode : base.mode,
    choke: Math.round(num(raw.choke, 0, 4, base.choke)),
    reverb: num(raw.reverb, 0, 1, base.reverb),
    delay: num(raw.delay, 0, 1, base.delay),
  };
}

/**
 * Turn untrusted JSON (an imported file or an old save) into a valid project.
 * Unknown fields are dropped and out-of-range values clamped.
 */
export function normalizeProject(raw) {
  if (!raw || typeof raw !== 'object' || raw.format !== FORMAT) throw new Error('This is not a MixPad project file.');
  if (raw.version > VERSION) throw new Error('This project was made with a newer version of MixPad.');
  const base = createProject();
  const p = {
    ...base,
    name: str(raw.name, base.name),
    tempo: num(raw.tempo, 40, 240, base.tempo),
    swing: num(raw.swing, 0, 0.6, 0),
    master: num(raw.master, 0, 1, base.master),
    fx: {
      reverbSize: num(raw.fx?.reverbSize, 0.05, 1, base.fx.reverbSize),
      delayDivision: num(raw.fx?.delayDivision, 1, 8, base.fx.delayDivision),
      delayFeedback: num(raw.fx?.delayFeedback, 0, 0.85, base.fx.delayFeedback),
    },
  };

  const rawBanks = Array.isArray(raw.banks) ? raw.banks : [];
  // Tabs the user added sit just before FX.
  const extras = [];
  for (let slot = 1; slot <= EXTRA_TABS; slot++) {
    const src = rawBanks.find((b) => b?.id === `extra-${slot}`);
    if (src && Object.hasOwn(INSTRUMENTS, src.instrument)) extras.push(extraBank(slot, src.instrument));
  }
  const layout = [...base.banks];
  layout.splice(layout.findIndex((b) => b.id === 'fx'), 0, ...extras);

  p.banks = layout.map((bank) => {
    const src = rawBanks.find((b) => b?.id === bank.id);
    if (!src) return bank;
    if (bank.kind === 'melodic') {
      return {
        ...bank,
        instrument: Object.hasOwn(INSTRUMENTS, src.instrument) ? src.instrument : bank.instrument,
        octave: Math.round(num(src.octave, 0, 6, bank.octave)),
        root: Math.round(num(src.root, 0, 11, 0)),
        scale: Object.hasOwn(SCALES, src.scale) ? src.scale : bank.scale,
        settings: cleanSettings(src.settings, bank.settings),
      };
    }
    return {
      ...bank,
      transpose: Math.round(num(src.transpose, -24, 24, 0)),
      pads: bank.pads.map((pad, i) => {
        const s = src.pads?.[i];
        if (!s) return pad;
        const sound = DRUM_IDS.includes(s.sound) || /^sample:[\w-]+$/.test(s.sound) ? s.sound : null;
        return { ...cleanSettings(s, pad), sound, name: str(s.name, pad.name, 24) };
      }),
    };
  });

  const bankById = new Map(p.banks.map((b) => [b.id, b]));
  p.patterns = base.patterns.map((pat, i) => {
    const src = raw.patterns?.[i];
    if (!src) return pat;
    const length = LENGTHS.includes(src.length) ? src.length : 16;
    const notes = (Array.isArray(src.notes) ? src.notes : []).slice(0, 4000).flatMap((n) => {
      const bank = bankById.get(n?.bank);
      if (!bank || !Number.isFinite(n.step) || n.step < 0 || n.step >= length) return [];
      const [lo, hi] = bank.kind === 'drum' ? [0, 15] : [0, 127];
      if (!Number.isInteger(n.key) || n.key < lo || n.key > hi) return [];
      const note = { step: n.step, bank: n.bank, key: n.key, vel: num(n.vel, 0.05, 1, 0.9), len: num(n.len, 0.1, 64, 1) };
      // Drum hits can carry their own pitch offset (from 16 pitches mode).
      const tune = Math.round(num(n.tune, -24, 24, 0));
      return [bank.kind === 'drum' && tune ? { ...note, tune } : note];
    });
    return { name: str(src.name, pat.name, 24), length, notes };
  });

  p.song = (Array.isArray(raw.song) ? raw.song : [])
    .filter((i) => Number.isInteger(i) && i >= 0 && i < PATTERN_SLOTS).slice(0, 128);
  const channels = new Set(p.banks.flatMap((b) => [b.id, ...(b.pads ?? []).map((_, i) => `${b.id}:${i}`)]));
  for (const key of ['mutes', 'solos']) p[key] = (Array.isArray(raw[key]) ? raw[key] : []).filter((id) => channels.has(id));
  return p;
}

/** Ids of the user samples a project actually uses. */
export function usedSamples(project) {
  const ids = new Set();
  for (const bank of project.banks) {
    for (const pad of bank.pads ?? []) {
      if (pad.sound?.startsWith('sample:')) ids.add(pad.sound.slice(7));
    }
  }
  return [...ids];
}
