// Default banks and scales.
import { INSTRUMENTS } from './dsp.js';

export const SCALES = {
  minor: { name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  'minor-pent': { name: 'Minor Pentatonic', steps: [0, 3, 5, 7, 10] },
  'major-pent': { name: 'Major Pentatonic', steps: [0, 2, 4, 7, 9] },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  harmonic: { name: 'Harmonic Minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  chromatic: { name: 'Chromatic', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (midi) => `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

/** MIDI note played by pad `index` (0 = bottom left) of a melodic bank. */
export function padNote(bank, index) {
  const { steps } = SCALES[bank.scale] ?? SCALES.minor;
  return 12 * (bank.octave + 1) + bank.root + 12 * Math.floor(index / steps.length) + steps[index % steps.length];
}

export const PAD_DEFAULTS = Object.freeze({
  pitch: 0, fine: 0, gain: 0.8, pan: 0, filterType: 'lowpass', cutoff: 20000, reso: 0.7,
  attack: 0, release: 0.08, start: 0, end: 1, reverse: false, mode: 'oneshot', choke: 0,
  reverb: 0, delay: 0,
});

/** The bank an instrument loads onto when picked from the instrument list. */
const GROUP_BANKS = { Bass: 'bass', Keys: 'keys', Synth: 'lead', Pads: 'pads', Strings: 'strings', Guitar: 'guitar', Pluck: 'guitar', Mallet: 'mallets', Winds: 'winds' };
export const homeBank = (id, group) => (id === 'piano' ? 'piano' : GROUP_BANKS[group]);

const drumPad = ([sound, name, extra]) => ({ ...PAD_DEFAULTS, sound, name, ...extra });

const OPEN = { choke: 1 };
const DRUMS = [
  // Pad 1 is bottom left, as on a hardware controller.
  ['kick-acoustic', 'Kick'], ['snare-acoustic', 'Snare'], ['hat-closed', 'Closed Hat', OPEN], ['hat-open', 'Open Hat', OPEN],
  ['kick-deep', 'Deep Kick'], ['snare-tight', 'Tight Snare'], ['clap', 'Clap'], ['rim', 'Rimshot'],
  ['tom-floor', 'Floor Tom'], ['tom-low', 'Low Tom'], ['tom-mid', 'Mid Tom'], ['tom-high', 'High Tom'],
  ['crash', 'Crash'], ['ride', 'Ride'], ['hat-pedal', 'Pedal Hat', OPEN], ['snap', 'Snap'],
];
const BEATBOX = [
  ['kick-808', '808 Kick'], ['snare-808', '808 Snare'], ['hat-808', '808 Hat', OPEN], ['hat-808-open', '808 Open', OPEN],
  ['kick-punch', 'Punch Kick'], ['snare-fat', 'Fat Snare'], ['clap-808', '808 Clap'], ['cowbell', 'Cowbell'],
  ['conga-low', 'Lo Conga'], ['conga-high', 'Hi Conga'], ['maracas', 'Maracas'], ['clave', 'Clave'],
  ['impact', 'Boom'], ['sub-drop', 'Sub Drop'], ['rev-cymbal', 'Reverse Cym'], ['shaker', 'Shaker'],
];
const PERC = [
  ['conga-low', 'Lo Conga'], ['conga-high', 'Hi Conga'], ['conga-slap', 'Slap'], ['djembe', 'Djembe'],
  ['bongo-low', 'Lo Bongo'], ['bongo-high', 'Hi Bongo'], ['darbuka', 'Darbuka'], ['timbale', 'Timbale'],
  ['shaker', 'Shaker'], ['tambourine', 'Tambourine'], ['cabasa', 'Cabasa'], ['guiro', 'Guiro'],
  ['agogo-low', 'Lo Agogo'], ['agogo-high', 'Hi Agogo'], ['woodblock', 'Block'], ['triangle', 'Triangle'],
];
const FX = [
  ['riser', 'Riser'], ['downer', 'Downer'], ['whoosh', 'Whoosh'], ['impact', 'Impact'],
  ['laser', 'Laser'], ['zap', 'Zap'], ['siren', 'Siren'], ['airhorn', 'Air Horn'],
  ['scratch', 'Scratch'], ['glitch', 'Glitch'], ['blip', 'Blip'], ['coin', 'Coin'],
  ['bell', 'Bell'], ['synth-rise', 'Synth Rise'], ['sub-drop', 'Sub Drop'], ['rev-cymbal', 'Reverse Cym'],
];

const melodic = (id, name, color, instrument, octave, extra = {}) => ({
  id, name, color, kind: 'melodic', instrument, octave, root: 0, scale: 'minor',
  settings: { ...PAD_DEFAULTS, mode: 'gate', ...extra },
});
const drum = (id, name, color, list) => ({ id, name, color, kind: 'drum', transpose: 0, pads: list.map(drumPad) });

// Instrument names too long for a phone-sized tab.
const SHORT = {
  'sub-bass': '808 Sub', 'synth-bass': 'Syn Bass', 'square-bass': 'Sq Bass', 'reese-bass': 'Reese', 'wobble-bass': 'Wobble',
  'finger-bass': 'Fingered', epiano: 'E Piano', harpsichord: 'Harpsi', 'rock-organ': 'Rock Org', accordion: 'Accord.',
  'music-box': 'Mus Box', 'chip-lead': 'Chip', 'soft-lead': 'Soft Ld', 'poly-synth': '80s Poly',
  'pwm-lead': 'Hollow', screech: 'Screech', 'muted-guitar': 'Muted Gt', 'nylon-guitar': 'Nylon Gt', 'rock-guitar': 'Drive Gt',
  'synth-pluck': 'Pluck', vibes: 'Vibes', 'fm-bell': 'Bell', glockenspiel: 'Glock', xylophone: 'Xylo', 'steel-drum': 'Steel',
  tubular: 'Chimes', saxophone: 'Sax', sax: 'Sax', 'pan-flute': 'Pan Flt', harmonica: 'Harmon.', clarinet: 'Clarinet',
  'acid-bass': 'Acid', marimba: 'Marimba',
};

/** What a tab is called: melody banks are named after the instrument on them. */
export const bankTitle = (bank) => (bank.kind === 'melodic' ? INSTRUMENTS[bank.instrument].name : bank.name);
export const bankShort = (bank) => (bank.kind === 'melodic' ? SHORT[bank.instrument] ?? bankTitle(bank) : bank.short ?? bank.name);

/** Tabs the user can add on top of the built-in ones (keeps MIDI export under 16 channels). */
export const EXTRA_TABS = 6;
const EXTRA_COLORS = ['#38bdf8', '#f97316', '#e879f9', '#84cc16', '#facc15', '#2dd4bf'];

/** A new melody tab for `instrument`, set up like that instrument's usual bank. */
export function extraBank(slot, instrument) {
  const home = defaultBanks().find((b) => b.id === homeBank(instrument, INSTRUMENTS[instrument].group));
  return { ...home, id: `extra-${slot}`, name: `Tab ${slot}`, color: EXTRA_COLORS[slot - 1], instrument, extra: true };
}

export function defaultBanks() {
  return [
    drum('drums', 'Drums', '#ff5470', DRUMS),
    drum('808', '808', '#ff8a3d', BEATBOX),
    { ...drum('perc', 'Percussion', '#ffd23f', PERC), short: 'Perc' },
    melodic('bass', 'Bass', '#3ddc97', 'synth-bass', 2),
    melodic('piano', 'Piano', '#f4f1e8', 'piano', 4, { reverb: 0.15, release: 0.35 }),
    melodic('keys', 'Keys', '#2ec5ff', 'epiano', 4, { reverb: 0.15, release: 0.25 }),
    melodic('lead', 'Lead', '#7c7cff', 'super-lead', 4, { gain: 0.6, delay: 0.2 }),
    melodic('pads', 'Pads', '#c77dff', 'strings', 3, { gain: 0.6, reverb: 0.35, attack: 0.05, release: 0.5 }),
    melodic('strings', 'Strings', '#fb7185', 'violin', 4, { gain: 0.65, reverb: 0.25, release: 0.3 }),
    melodic('guitar', 'Guitar', '#e0a458', 'nylon-guitar', 3, { reverb: 0.12, release: 0.3 }),
    melodic('mallets', 'Mallets', '#5eead4', 'kalimba', 4, { mode: 'oneshot', reverb: 0.2 }),
    melodic('winds', 'Winds', '#a3e635', 'flute', 4, { gain: 0.65, reverb: 0.2, release: 0.15 }),
    drum('fx', 'FX', '#ff6ad5', FX),
    { ...drum('user', 'My Sounds', '#9aa8c7', Array.from({ length: 16 }, (_, i) => [null, `Empty ${i + 1}`])), short: 'Mine' },
  ];
}
