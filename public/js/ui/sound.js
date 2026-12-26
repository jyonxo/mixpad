// The Sound panel: choose a sound, shape it, trim it.
import { $, el, pressed, toast } from './dom.js';
import { drawEditor } from './visuals.js';
import { resolve, playLength, userSamples } from '../engine.js';
import { DRUM_IDS, INSTRUMENTS, midiToFreq } from '../dsp.js';
import { SCALES, NOTE_NAMES, PAD_DEFAULTS } from '../kits.js';
import { loadAudioFile, createMicRecorder } from '../samples.js';

const hz = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`);
const signed = (v, unit) => `${v > 0 ? '+' : ''}${v}${unit}`;
const pct = (v) => `${Math.round(v * 100)}%`;

// Cutoff is logarithmic: equal slider travel per octave.
const toHz = (x) => Math.round(40 * 500 ** x);
const fromHz = (f) => Math.log(f / 40) / Math.log(500);

const SLIDERS = [
  ['pitch', 'Pitch', -24, 24, 1, (v) => signed(v, ' st')],
  ['fine', 'Fine tune', -100, 100, 1, (v) => signed(v, ' ct')],
  ['gain', 'Volume', 0, 1.5, 0.01, pct],
  ['pan', 'Pan', -1, 1, 0.05, (v) => (v === 0 ? 'Centre' : `${pct(Math.abs(v))} ${v < 0 ? 'L' : 'R'}`)],
  ['cutoff', 'Filter frequency', 0, 1, 0.002, hz],
  ['reso', 'Resonance', 0.1, 18, 0.1, (v) => v.toFixed(1)],
  ['attack', 'Attack', 0, 2, 0.01, (v) => `${v.toFixed(2)} s`],
  ['release', 'Release', 0.005, 3, 0.005, (v) => `${v.toFixed(2)} s`],
  ['reverb', 'Reverb send', 0, 1, 0.01, pct],
  ['delay', 'Echo send', 0, 1, 0.01, pct],
];

const select = (label, options, value, onchange) => {
  const node = el('select', { onchange: (e) => onchange(e.target.value), 'aria-label': label });
  for (const [v, text, group] of options) {
    let parent = node;
    if (group) {
      parent = [...node.children].find((c) => c.label === group);
      if (!parent) node.append(parent = el('optgroup', { label: group }));
    }
    parent.append(el('option', { value: v, textContent: text }));
  }
  node.value = value;
  return node;
};

export function createSoundPanel(app) {
  const canvas = $('#wave');
  const mic = createMicRecorder();
  let current = null;
  let dirty = true;
  let drag = null;

  const bank = () => app.bank();
  const settings = () => (bank().kind === 'melodic' ? bank().settings : bank().pads[app.selected]);
  const key = () => (bank().kind === 'melodic' ? app.selectedVoice().key : app.selected);

  const where = () => `${bank().id}:${bank().kind === 'melodic' ? '' : app.selected}`;

  function edit(mutate, label = 'Sound change') {
    mutate();
    app.changed(label);
    dirty = true;
    render();
    app.refresh();
  }

  function source() {
    const b = bank();
    if (b.kind === 'melodic') {
      return [
        select('Instrument', Object.entries(INSTRUMENTS).map(([id, i]) => [id, i.name, i.group]), b.instrument,
          (v) => { edit(() => { b.instrument = v; }); app.audition(); }),
        select('Root note', NOTE_NAMES.map((n, i) => [i, n]), b.root,
          (v) => { edit(() => { b.root = Number(v); }); }),
        select('Scale', Object.entries(SCALES).map(([id, s]) => [id, s.name]), b.scale,
          (v) => { edit(() => { b.scale = v; }); }),
        select('Octave', [0, 1, 2, 3, 4, 5, 6].map((o) => [o, `Octave ${o}`]), b.octave,
          (v) => { edit(() => { b.octave = Number(v); }); app.audition(); }),
        ...(b.extra ? [el('button', { class: 'chip', textContent: 'Remove this tab', onclick: () => app.removeTab() })] : []),
      ];
    }
    const pad = b.pads[app.selected];
    const options = [['', '— empty —'], ...DRUM_IDS.map((id) => [id, id.replaceAll('-', ' '), 'Built in']),
      ...[...userSamples.values()].map((s) => [`sample:${s.id}`, s.name, 'My samples'])];
    const recording = mic.recording;
    return [
      select('Sound', options, pad.sound ?? '', (v) => {
        edit(() => assign(v || null, v.startsWith('sample:') ? userSamples.get(v.slice(7)).name : v.replaceAll('-', ' ')));
        app.audition();
      }),
      el('button', { class: 'chip', textContent: 'Load audio', onclick: () => $('#audioFile').click() }),
      el('button', { class: `chip${recording ? ' primary' : ''}`, textContent: recording ? '■ Stop recording' : '🎙 Record mic', onclick: toggleMic }),
    ];
  }

  function assign(sound, name) {
    const pad = bank().pads[app.selected];
    Object.assign(pad, { sound, name: name.slice(0, 24), start: 0, end: 1 });
  }

  function useSample(sample, target, index) {
    // Undo may have replaced the project while we waited.
    const pad = app.project.banks.find((b) => b.id === target.id).pads[index];
    Object.assign(pad, { sound: `sample:${sample.id}`, name: sample.name.slice(0, 24), start: 0, end: 1 });
    app.changed(`Add ${pad.name} to a pad`);
    render();
    app.refresh();
    app.audition();
  }

  // Remember which bank asked, in case the user switches while we decode.
  const drumTarget = () => (bank().kind === 'drum' ? bank() : null);

  $('#audioFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    const target = drumTarget();
    const index = app.selected;
    if (!file || !target) return;
    try {
      useSample(await loadAudioFile(app.context(), file), target, index);
      toast(`Loaded ${file.name}`);
    } catch (error) {
      toast(error.message);
    }
  });

  async function toggleMic() {
    try {
      if (mic.recording) {
        mic.stop();
        return;
      }
      const target = drumTarget();
      const index = app.selected;
      app.stopEverything();
      const { done } = await mic.start(app.context());
      render();
      toast('Recording… tap stop when done (20 s max)');
      const sample = await done;
      useSample(sample, target, index);
      toast('Recording saved to the pad');
    } catch (error) {
      toast(error.name === 'NotAllowedError' ? 'Microphone access was not allowed.' : error.message);
      render();
    }
  }

  function controls() {
    const s = settings();
    const nodes = SLIDERS.map(([prop, label, min, max, step, format]) => {
      const log = prop === 'cutoff';
      const output = el('output', { textContent: format(s[prop]) });
      const input = el('input', {
        type: 'range', min, max, step, 'aria-label': label,
        oninput: (e) => {
          s[prop] = log ? toHz(Number(e.target.value)) : Number(e.target.value);
          output.textContent = format(s[prop]);
          app.changed(label, `${prop}:${where()}`);
          dirty = true;
        },
        onchange: () => app.audition(),
      });
      input.value = log ? fromHz(s[prop]) : s[prop];
      return el('label', { class: 'control' }, label, output, input);
    });
    const choice = (label, prop, options, cast = String) =>
      el('label', { class: 'control' }, label, el('output'), select(label, options, s[prop], (v) => edit(() => { s[prop] = cast(v); })));
    nodes.push(
      choice('Filter type', 'filterType', [['lowpass', 'Low pass'], ['highpass', 'High pass'], ['bandpass', 'Band pass']]),
      choice('Play mode', 'mode', [['oneshot', 'One shot'], ['gate', 'Hold to play'], ['loop', 'Loop on/off']]),
      choice('Choke group', 'choke', [[0, 'None'], [1, 'Group 1'], [2, 'Group 2'], [3, 'Group 3'], [4, 'Group 4']], Number),
    );
    const reverse = el('button', { class: 'chip', textContent: 'Reverse', onclick: () => { edit(() => { s.reverse = !s.reverse; }); app.audition(); } });
    pressed(reverse, s.reverse);
    const reset = el('button', {
      class: 'chip', textContent: 'Reset',
      onclick: () => edit(() => {
        for (const [prop, value] of Object.entries(PAD_DEFAULTS)) if (prop !== 'choke') s[prop] = value;
        if (bank().kind === 'melodic') s.mode = 'gate';
      }),
    });
    nodes.push(el('div', { class: 'row' }, reverse, reset));
    return nodes;
  }

  function render() {
    const b = bank();
    current = resolve(app.project, b.id, key());
    $('#soundName').textContent = current ? `${current.label}${b.kind === 'melodic' ? ` · ${current.name}` : ''}` : 'Empty pad';
    $('#soundName').style.color = b.color;
    $('#soundInfo').textContent = current
      ? b.kind === 'melodic'
        ? `${midiToFreq(key() + current.settings.pitch + current.settings.fine / 100).toFixed(1)} Hz`
        : `${playLength(current).toFixed(2)} s`
      : 'Choose a sound, load a file or record one';
    $('#soundSource').replaceChildren(...source());
    $('#soundControls').replaceChildren(...controls());
    dirty = true;
  }

  const at = (e) => {
    const box = canvas.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!current) return;
    const s = settings();
    const x = at(e);
    drag = Math.abs(x - s.start) < Math.abs(x - s.end) ? 'start' : 'end';
    canvas.setPointerCapture(e.pointerId);
    move(e);
  });
  function move(e) {
    if (!drag) return;
    const s = settings();
    const x = at(e);
    if (drag === 'start') s.start = Math.min(x, s.end - 0.01);
    else s.end = Math.max(x, s.start + 0.01);
    app.changed('Trim', `trim:${where()}`);
    dirty = true;
  }
  canvas.addEventListener('pointermove', move);
  for (const type of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(type, () => {
      if (!drag) return;
      drag = null;
      app.audition();
      render();
    });
  }
  new ResizeObserver(() => { dirty = true; }).observe(canvas);

  let lastPlayhead = false;
  /** `voice` is the most recent live voice of the selected pad, if any. */
  function frame(voice) {
    let playhead = null;
    if (voice && current && app.context()) {
      const t = (app.context().currentTime - voice.startAt) / playLength(current);
      if (t >= 0 && app.context().currentTime < voice.stopAt) {
        if (voice.loop) playhead = t % 1;
        else if (t <= 1) playhead = t;
      }
    }
    if (dirty || playhead !== null || lastPlayhead) {
      drawEditor(canvas, current, bank().color, playhead);
      lastPlayhead = playhead !== null;
      dirty = false;
    }
  }

  return { render, frame };
}
