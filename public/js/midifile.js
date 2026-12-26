// Standard MIDI File export, for taking a beat into a DAW.
import { swungPosition } from './timing.js';
import { bankTitle } from './kits.js';

const PPQ = 480;
const TICKS_PER_STEP = PPQ / 4;

// General MIDI percussion numbers for the built-in drum sounds.
const GM = {
  kick: 36, snare: 38, rim: 37, clap: 39, snap: 39, 'hat-closed': 42, 'hat-pedal': 44, 'hat-open': 46,
  'hat-808-open': 46, 'hat-808': 42, 'tom-floor': 41, 'tom-low': 45, 'tom-mid': 47, 'tom-high': 50,
  crash: 49, ride: 51, tambourine: 54, cowbell: 56, bongo: 60, conga: 63, timbale: 65, agogo: 67,
  cabasa: 69, maracas: 70, guiro: 73, clave: 75, woodblock: 76, triangle: 81, shaker: 82,
};

export function gmNote(sound, padIndex) {
  if (sound) {
    if (GM[sound]) return GM[sound];
    const family = Object.keys(GM).find((k) => sound.startsWith(k));
    if (family) return GM[family];
  }
  return 36 + padIndex;
}

function varLen(value) {
  const out = [value & 0x7f];
  while ((value >>= 7)) out.unshift((value & 0x7f) | 0x80);
  return out;
}

const chunk = (type, data) => [
  ...[...type].map((c) => c.charCodeAt(0)),
  (data.length >>> 24) & 255, (data.length >>> 16) & 255, (data.length >>> 8) & 255, data.length & 255,
  ...data,
];

function track(name, events) {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const text = [...new TextEncoder().encode(name)];
  const data = [0, 0xff, 0x03, ...varLen(text.length), ...text];
  let last = 0;
  for (const e of events) {
    data.push(...varLen(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  data.push(0, 0xff, 0x2f, 0);
  return chunk('MTrk', data);
}

export function toMidi(project, order) {
  const usPerBeat = Math.round(60_000_000 / project.tempo);
  const tempo = track(project.name, [
    { tick: 0, order: 0, bytes: [0xff, 0x51, 3, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255] },
  ]);
  const tracks = [tempo];
  let channel = 0;
  for (const bank of project.banks) {
    const drums = bank.kind === 'drum';
    const events = [];
    let offset = 0;
    for (const index of order) {
      const pattern = project.patterns[index];
      for (const n of pattern.notes) {
        if (n.bank !== bank.id) continue;
        const key = drums ? gmNote(bank.pads[n.key].sound, n.key) : n.key;
        const on = Math.round((offset + swungPosition(n.step, project.swing)) * TICKS_PER_STEP);
        const off = on + Math.max(1, Math.round(n.len * TICKS_PER_STEP));
        events.push({ tick: on, order: 2, bytes: [0x90, key, Math.max(1, Math.round(n.vel * 127))] });
        events.push({ tick: off, order: 1, bytes: [0x80, key, 0] });
      }
      offset += pattern.length;
    }
    if (!events.length) continue;
    // Channel 10 (index 9) is reserved for percussion.
    let ch = 9;
    if (!drums) {
      ch = channel === 9 ? ++channel : channel;
      channel += 1;
    }
    for (const e of events) e.bytes[0] |= ch;
    tracks.push(track(bankTitle(bank), events));
  }
  const header = chunk('MThd', [0, 1, 0, tracks.length, PPQ >> 8, PPQ & 255]);
  return new Uint8Array([...header, ...tracks.flat()]);
}
