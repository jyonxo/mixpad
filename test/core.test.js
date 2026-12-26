import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

import { synthDrum, synthNote, DRUM_IDS, INSTRUMENTS, rootFor } from '../public/js/dsp.js';
import { defaultBanks, padNote, homeBank, bankTitle } from '../public/js/kits.js';
import {
  createProject, normalizeProject, toggleNote, setLength, quantizeStep, addRecorded, isAudible, toggleChannel, mergePattern, addTab, removeTab,
} from '../public/js/project.js';
import { timeline, swungPosition, stepSeconds } from '../public/js/timing.js';
import { encodeWav, decodeWav, toBase64, fromBase64 } from '../public/js/wav.js';
import { toMidi, gmNote } from '../public/js/midifile.js';
import { createHistory } from '../public/js/history.js';
import { demoProject } from '../public/js/demo.js';

const sane = (data, label) => {
  let peak = 0;
  for (const v of data) {
    assert.ok(Number.isFinite(v), `${label} has a non-finite sample`);
    peak = Math.max(peak, Math.abs(v));
  }
  assert.ok(peak > 0.3 && peak <= 1, `${label} peak ${peak}`);
};

test('every drum sound renders audible, finite audio', () => {
  for (const id of DRUM_IDS) sane(synthDrum(id, 22050), id);
});

test('every instrument renders across its range', () => {
  for (const id of Object.keys(INSTRUMENTS)) {
    for (const midi of [24, 60, 96]) sane(synthNote(id, midi, 22050), `${id} ${midi}`);
  }
});

test('default banks only refer to sounds that exist', () => {
  for (const bank of defaultBanks()) {
    if (bank.kind === 'melodic') assert.ok(INSTRUMENTS[bank.instrument]);
    else {
      assert.equal(bank.pads.length, 16);
      for (const pad of bank.pads) assert.ok(pad.sound === null || DRUM_IDS.includes(pad.sound), pad.sound);
    }
  }
});

test('every instrument has a melodic bank to load onto', () => {
  const melodic = defaultBanks().filter((b) => b.kind === 'melodic').map((b) => b.id);
  for (const [id, { group }] of Object.entries(INSTRUMENTS)) assert.ok(melodic.includes(homeBank(id, group)), id);
});

test('scales map pads to ascending notes', () => {
  const bank = { scale: 'minor-pent', root: 0, octave: 3 };
  assert.deepEqual([0, 1, 4, 5].map((i) => padNote(bank, i)), [48, 51, 58, 60]);
  assert.equal(rootFor(65), 60);
  assert.equal(rootFor(5), 24);
});

test('notes toggle, quantize, overdub and survive length changes', () => {
  const p = createProject().patterns[0];
  toggleNote(p, 'drums', 0, 4);
  assert.equal(p.notes.length, 1);
  toggleNote(p, 'drums', 0, 4);
  assert.equal(p.notes.length, 0);

  assert.equal(quantizeStep(3.6, 1, 16), 4);
  assert.equal(quantizeStep(15.8, 1, 16), 0, 'late hits wrap to the downbeat');
  assert.equal(quantizeStep(2.4444, 0, 16), 2.444);

  addRecorded(p, { step: 2, bank: 'drums', key: 1, vel: 0.5, len: 1 });
  addRecorded(p, { step: 2, bank: 'drums', key: 1, vel: 0.9, len: 1 });
  assert.equal(p.notes.length, 1, 'overdubbing replaces rather than stacks');

  setLength(p, 48);
  assert.deepEqual(p.notes.map((n) => n.step), [2, 18, 34]);
  setLength(p, 16);
  assert.deepEqual(p.notes.map((n) => n.step), [2]);
});

test('swing delays only the off-beats', () => {
  assert.equal(swungPosition(2, 0.5), 2);
  assert.equal(swungPosition(3, 0.5), 3.33);
  const p = createProject();
  p.tempo = 120;
  p.patterns[0].notes.push({ step: 4, bank: 'drums', key: 0, vel: 1, len: 1 });
  const { events, duration } = timeline(p, [0, 0]);
  assert.equal(stepSeconds(120), 0.125);
  assert.deepEqual(events.map((e) => e.time), [0.5, 2.5]);
  assert.equal(duration, 4);
});

test('mute and solo', () => {
  const p = createProject();
  p.mutes = ['bass'];
  assert.equal(isAudible(p, 'bass'), false);
  toggleChannel(p, 'solos', 'bass');
  assert.equal(isAudible(p, 'bass'), true, 'solo lifts the mute');
  assert.equal(isAudible(p, 'drums'), false);

  p.mutes = [];
  p.solos = ['drums:0'];
  assert.equal(isAudible(p, 'drums', 0), true);
  assert.equal(isAudible(p, 'drums', 1), false);
  p.solos = ['drums'];
  p.mutes = ['drums:1'];
  assert.equal(isAudible(p, 'drums', 0), true);
  assert.equal(isAudible(p, 'drums', 1), false);
  toggleChannel(p, 'solos', 'drums:1');
  assert.equal(isAudible(p, 'drums', 1), true);
  toggleChannel(p, 'mutes', 'drums:1');
  assert.deepEqual([p.solos, p.mutes], [['drums'], ['drums:1']]);
  assert.deepEqual(normalizeProject({ ...p, solos: ['drums:2', 'drums:99', 'nope'] }).solos, ['drums:2']);
});

test('a project survives a save and load round trip', () => {
  const p = demoProject();
  assert.deepEqual(normalizeProject(JSON.parse(JSON.stringify(p))), p);
});

test('imported files are rejected or cleaned', () => {
  assert.throws(() => normalizeProject({}), /not a MixPad/);
  assert.throws(() => normalizeProject({ format: 'mixpad', version: 99 }), /newer version/);
  const p = normalizeProject({
    format: 'mixpad', version: 1, tempo: 9000, name: 5, song: [0, 99, 'a'],
    banks: [
      { id: 'drums', pads: [{ sound: '<script>', gain: 50, mode: 'x' }] },
      { id: 'bass', instrument: 'toString', scale: '__proto__' },
    ],
    patterns: [{ length: 7, notes: [
      { step: 0, bank: 'drums', key: 99 }, { step: -1, bank: 'drums', key: 0 },
      { step: 0, bank: 'nope', key: 0 }, { step: 1, bank: 'drums', key: 0, vel: 7 },
    ] }],
  });
  assert.equal(p.tempo, 240);
  assert.equal(p.name, 'My Beat');
  assert.deepEqual(p.song, [0]);
  assert.equal(p.banks[0].pads[0].sound, null);
  assert.equal(p.banks[0].pads[0].gain, 1.5);
  assert.equal(p.banks[0].pads[0].mode, 'oneshot');
  assert.equal(p.banks[3].instrument, 'synth-bass');
  assert.equal(p.banks[3].scale, 'minor');
  assert.deepEqual(p.patterns[0].notes, [{ step: 1, bank: 'drums', key: 0, vel: 1, len: 1 }]);
});

test('drum pitch offsets survive a save; melodic notes ignore them', () => {
  const p = createProject();
  p.banks[0].transpose = -3;
  p.patterns[0].notes.push({ step: 0, bank: 'drums', key: 1, vel: 1, len: 1, tune: 7 });
  p.patterns[0].notes.push({ step: 0, bank: 'bass', key: 40, vel: 1, len: 1, tune: 7 });
  const back = normalizeProject(JSON.parse(JSON.stringify(p)));
  assert.equal(back.banks[0].transpose, -3);
  assert.deepEqual(back.patterns[0].notes.map((n) => n.tune), [7, undefined]);
});

test('pasting with Add keeps both patterns and repeats the shorter one', () => {
  const note = (step, key, vel = 0.9) => ({ step, bank: 'drums', key, vel, len: 1 });
  const target = { name: 'B', length: 32, notes: [note(0, 0, 0.2), note(20, 1)] };
  const source = { name: 'A', length: 16, notes: [note(0, 0), note(4, 2)] };
  assert.equal(mergePattern(target, source), 3);
  assert.equal(target.length, 32);
  for (const [step, key] of [[0, 0], [20, 1], [4, 2], [16, 0], [20, 2]]) {
    assert.ok(target.notes.some((n) => n.step === step && n.key === key), `${step}/${key}`);
  }
  assert.equal(target.notes.length, 5);
  assert.equal(target.notes.find((n) => n.step === 0).vel, 0.2, 'the existing note wins');
  assert.equal(source.notes.length, 2, 'the copied pattern is not changed');
});

test('undo and redo step through labelled changes', () => {
  let time = 0;
  const h = createHistory(3, () => time);
  h.reset('a');
  assert.equal(h.undo(), null);
  h.record('b', 'one');
  h.record('b', 'no change');
  h.record('c', 'drag', 'slider');
  h.record('d', 'drag', 'slider');
  assert.equal(h.undo().state, 'b', 'a drag is one step');
  assert.equal(h.redoLabel, 'drag');
  assert.equal(h.redo().state, 'd');
  time = 5000;
  h.record('e', 'drag', 'slider');
  assert.equal(h.undo().state, 'd', 'a later drag is its own step');
  h.record('f', 'new edit');
  assert.equal(h.redo(), null, 'editing drops the redo stack');
  h.record('g', 'x');
  h.record('h', 'y');
  assert.deepEqual([h.undo(), h.undo(), h.undo(), h.undo()].map((s) => s?.state), ['g', 'f', 'd', undefined], 'oldest steps fall off');
});

test('added tabs are named after their instrument, survive a save and can be removed', () => {
  const p = createProject();
  const tab = addTab(p, 'cello');
  assert.equal(bankTitle(tab), 'Cello');
  assert.equal(p.banks[p.banks.indexOf(tab) + 1].id, 'fx');
  p.patterns[0].notes.push({ step: 0, bank: tab.id, key: 48, vel: 1, len: 1 });
  p.solos = [tab.id];
  const back = normalizeProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(back, p);
  for (let i = 0; i < 5; i++) assert.ok(addTab(back, 'harp'));
  assert.equal(addTab(back, 'harp'), null, 'six added tabs at most');
  removeTab(back, tab.id);
  assert.equal(back.banks.some((b) => b.id === tab.id), false);
  assert.deepEqual([back.patterns[0].notes, back.solos], [[], []]);
  removeTab(back, 'drums');
  assert.ok(back.banks.some((b) => b.id === 'drums'), 'built-in tabs stay');
});

test('WAV and base64 round trip', () => {
  const data = Float32Array.from([0, 0.5, -0.5, 1, -1]);
  const wav = encodeWav([data], 44100);
  assert.equal(wav.byteLength, 54);
  const back = decodeWav(fromBase64(toBase64(wav)));
  assert.equal(back.rate, 44100);
  back.data.forEach((v, i) => assert.ok(Math.abs(v - data[i]) < 0.001));
  assert.throws(() => decodeWav(new ArrayBuffer(10)));
  assert.throws(() => decodeWav(encodeWav([data], 1)));
});

test('MIDI export writes a well formed file', () => {
  const p = demoProject();
  const bytes = toMidi(p, p.song);
  const text = (at) => String.fromCharCode(...bytes.slice(at, at + 4));
  assert.equal(text(0), 'MThd');
  let at = 14;
  let tracks = 0;
  while (at < bytes.length) {
    assert.equal(text(at), 'MTrk');
    const len = new DataView(bytes.buffer).getUint32(at + 4);
    at += 8 + len;
    assert.deepEqual([...bytes.slice(at - 3, at)], [0xff, 0x2f, 0]);
    tracks += 1;
  }
  assert.equal(at, bytes.length);
  assert.equal(tracks, bytes[11]);
  assert.equal(gmNote('hat-808-open', 0), 46);
  assert.equal(gmNote('kick-deep', 5), 36);
  assert.equal(gmNote(null, 5), 41);
});

test('the service worker caches every shipped script', async () => {
  const sw = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  const list = sw.slice(sw.indexOf('...['), sw.indexOf('].map'));
  for (const file of await readdir(new URL('../public/js/', import.meta.url), { recursive: true })) {
    if (file.endsWith('.js')) assert.ok(list.includes(`'${file.slice(0, -3)}'`), `${file} missing from sw.js`);
  }
});
