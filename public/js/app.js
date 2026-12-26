// Application state and wiring.
import { $, el, pressed, toast } from './ui/dom.js';
import { createHistory } from './history.js';
import { createScope, drawWave, fitCanvas } from './ui/visuals.js';
import { createSoundPanel } from './ui/sound.js';
import { createSequencer } from './ui/sequencer.js';
import { createFxPanel } from './ui/fx.js';
import { createFiles } from './ui/files.js';
import { createInstrumentPicker } from './ui/instruments.js';
import { createPiano, pianoOffset, lowestNote } from './ui/piano.js';
import { createGraph, updateGraph, resolve, startVoice, userSamples } from './engine.js';
import { createAudioSession } from './audio-session.js';
import { createTransport } from './transport.js';
import { createBackgroundPlayer } from './background.js';
import { padNote, noteName, bankTitle, bankShort } from './kits.js';
import { normalizeProject, usedSamples, toggleChannel, removeTab, countNotes, clamp } from './project.js';
import { ask } from './ui/ask.js';
import { stepSeconds } from './timing.js';
import { demoProject } from './demo.js';
import { saveProject, loadProject, listProjects, loadSample, newId } from './storage.js';

// Pad 0 is bottom left, matching the keyboard rows.
const KEYS = ['z', 'x', 'c', 'v', 'a', 's', 'd', 'f', 'q', 'w', 'e', 'r', '1', '2', '3', '4'];
const CODES = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Digit4'];
const LEVELS_ROOT = 4; // the pad that plays the sound at its own pitch
const signed = (n) => `${n > 0 ? '+' : ''}${n}`;
const VISUAL_ORDER = [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3];

let graph = null;
let saveTimer = null;
let dirtySave = false;
const history = createHistory();
let take = 0; // each recording pass undoes as one step
const held = new Map(); // pointer or key id -> { voice, note, startedAt }
const loops = new Map(); // bank:key -> voice
const padEls = [];
let lastVoice = null;
let lastColor = '#7c7cff';

const app = {
  project: null,
  projectId: null,
  bankIndex: 0,
  selected: 0,
  levels: false, // "16 pitches": every pad plays the selected drum sound
  piano: localStorage.getItem('mixpad:view') === 'piano',
  pianoKey: null, // last piano key played
  fullKeys: localStorage.getItem('mixpad:full') === 'yes',
  bank: () => app.project.banks[app.bankIndex],
  graph: () => graph,
  context: () => session.ctx,
  keyFor: (pad) => (app.bank().kind === 'melodic' ? padNote(app.bank(), pad) : app.levels ? app.selected : pad),
  tuneFor: (pad) => (app.levels ? pad - LEVELS_ROOT : 0),
  // Drum kits always use pads; the piano is for melody instruments.
  pianoShowing: () => app.piano && app.bank().kind === 'melodic',
  selectedVoice: () => ({
    bank: app.bank().id,
    key: app.pianoShowing() ? app.pianoKey ?? lowestNote(app.bank()) : app.keyFor(app.selected),
  }),
};

const session = createAudioSession({
  onContext(ctx) {
    graph = createGraph(ctx, app.project ?? demoProject());
    loops.clear();
    lastVoice = null;
  },
  onState(state) {
    if (state === 'running') $('#nowPlaying').textContent = 'Ready';
  },
});

const transport = createTransport({
  getGraph: () => graph,
  getProject: () => app.project,
  onStop() {
    loops.clear();
    padEls.forEach((p) => p.classList.remove('looping'));
    syncTransport();
  },
  onRecorded() {
    app.changed('Recording', `take:${take}`);
    sequencer.render();
  },
});
app.transport = transport;

let bgBlocked = false;
const background = createBackgroundPlayer({
  onChange(active, status) {
    pressed($('#bgBtn'), active);
    bgBlocked = status === 'blocked';
    $('#bgBtn').textContent = status === 'rendering' ? 'Preparing…' : bgBlocked ? 'Tap to play' : active ? 'Stop lock play' : 'Lock play';
    if (status === 'playing') toast('Playing. You can lock your screen now.');
    if (bgBlocked) toast('Ready. Tap the button again to start.', 4000);
  },
});

const sequencer = createSequencer(app);
const soundPanel = createSoundPanel(app);
const fxPanel = createFxPanel(app);
const files = createFiles(app);
const instruments = createInstrumentPicker(app);
$('#instrumentsBtn').addEventListener('click', () => instruments.open());
const scope = createScope($('#scope'), () => graph?.analyser);

// ---------------------------------------------------------------- saving, undo

app.save = async () => {
  clearTimeout(saveTimer);
  if (!dirtySave || !app.project) return;
  dirtySave = false;
  try {
    await saveProject({ id: app.projectId, updated: Date.now(), data: app.project });
    localStorage.setItem('mixpad:last', app.projectId);
  } catch {
    dirtySave = true;
    toast('Could not save on this device. Export a project file to keep your work.', 5000);
  }
};

function persist() {
  dirtySave = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(app.save, 600);
  if (graph) updateGraph(graph, app.project);
}

/**
 * Call after every edit. `label` is what Undo will say it undid; edits with the
 * same `group` made in quick succession undo together.
 */
app.changed = (label = 'Change', group = null) => {
  history.record(JSON.stringify(app.project), label, group);
  persist();
  syncHistory();
};

function syncHistory() {
  for (const [id, label, verb] of [['#undoBtn', history.undoLabel, 'Undo'], ['#redoBtn', history.redoLabel, 'Redo']]) {
    $(id).disabled = !label;
    $(id).title = label ? `${verb}: ${label}` : `Nothing to ${verb.toLowerCase()}`;
    $(id).setAttribute('aria-label', $(id).title);
  }
}

function travel(direction) {
  releaseAll();
  const step = history[direction]();
  if (!step) return toast(`Nothing to ${direction}.`);
  // Tabs can appear or vanish, so stay on the same one rather than the same position.
  const viewing = app.bank().id;
  app.project = JSON.parse(step.state);
  app.bankIndex = Math.max(0, app.project.banks.findIndex((b) => b.id === viewing));
  persist();
  renderAll();
  syncHistory();
  toast(`${direction === 'undo' ? 'Undid' : 'Redid'}: ${step.label}`);
}

function syncSolo() {
  const { solos, mutes } = app.project;
  const text = solos.length ? 'Solo on · clear' : 'Muted channels · clear';
  document.querySelectorAll('.clear-solo').forEach((b) => {
    b.hidden = !solos.length && !mutes.length;
    b.textContent = text;
  });
}

function channelsChanged(label) {
  app.changed(label);
  sequencer.render();
  fxPanel.render();
  syncSolo();
}

app.toggleChannel = (list, id) => {
  toggleChannel(app.project, list, id);
  channelsChanged(list === 'solos' ? 'Solo' : 'Mute');
};

document.querySelectorAll('.clear-solo').forEach((b) => b.addEventListener('click', () => {
  app.project.solos = [];
  app.project.mutes = [];
  channelsChanged('Clear solo and mute');
}));

app.open = async (project, id) => {
  await app.save();
  transport.stop();
  background.stop();
  app.project = normalizeProject(project);
  app.levels = false;
  app.bankIndex = Math.min(app.bankIndex, app.project.banks.length - 1);
  app.projectId = id;
  await Promise.all(usedSamples(app.project).filter((s) => !userSamples.has(s)).map(async (s) => {
    const sample = await loadSample(s).catch(() => null);
    if (sample) userSamples.set(s, sample);
  }));
  transport.pattern = 0;
  transport.songMode = false;
  history.reset(JSON.stringify(app.project));
  persist();
  renderAll();
  syncHistory();
};

// ---------------------------------------------------------------- playing

function flash(index) {
  const pad = padEls[index];
  if (!pad) return;
  pad.classList.add('hit');
  setTimeout(() => pad.classList.remove('hit'), 110);
}

/** Play any voice immediately (pads, keyboard, MIDI, grid preview). */
app.playVoice = (bankId, key, vel = 0.9, tune = 0) => {
  session.unlock();
  const sound = resolve(app.project, bankId, key, 44100, tune);
  if (!sound || !graph) return null;
  const mode = sound.settings.mode;
  const id = `${bankId}:${key}:${tune}`;
  if (mode === 'loop' && loops.has(id)) {
    loops.get(id).stop();
    loops.delete(id);
    return null;
  }
  const voice = startVoice(graph, app.project, sound, { vel, loop: mode === 'loop' });
  voice.loop = mode === 'loop';
  if (voice.loop) loops.set(id, voice);
  lastColor = sound.bank.color;
  $('#nowPlaying').textContent = `${bankTitle(sound.bank)} · ${sound.name}`;
  return voice;
};

/** Start a note from a pad or piano key and remember it until release. */
function strike(id, bankId, key, tune, vel) {
  session.unlock();
  if ($('#repeatBtn').getAttribute('aria-pressed') === 'true' && graph) {
    transport.startRepeat(id, bankId, key, vel, Number($('#repeatRate').value), tune);
    held.set(id, { repeat: true });
    return;
  }
  const voice = app.playVoice(bankId, key, vel, tune);
  if (voice) lastVoice = voice;
  const note = transport.playing && transport.recording && voice
    ? transport.record(bankId, key, vel, undefined, undefined, tune) : null;
  const mode = voice && resolve(app.project, bankId, key).settings.mode;
  held.set(id, { voice, note, mode, startedAt: graph?.ctx.currentTime ?? 0 });
}

function press(id, index, vel) {
  if (held.has(id)) return;
  const bank = app.bank();
  const key = app.keyFor(index);
  const tune = app.tuneFor(index);
  // In 16 pitches mode the pads are one sound, so the selection stays put.
  if (!app.levels) select(index);
  if ($('#selectBtn').getAttribute('aria-pressed') === 'true') return;
  flash(index);
  strike(id, bank.id, key, tune, vel);
  padEls[index].classList.toggle('looping', loops.has(`${bank.id}:${key}:${tune}`));
}

function pressKey(id, midi, vel) {
  if (held.has(id)) return;
  if (app.pianoKey !== midi) {
    app.pianoKey = midi;
    soundPanel.render();
    sequencer.render();
  }
  strike(id, app.bank().id, midi, 0, vel);
  held.get(id).midi = midi;
  piano.light(midi, true);
}

const touchVelocity = () => $('#velBtn').getAttribute('aria-pressed') === 'true';
const piano = createPiano($('#piano'), {
  // As on a real keyboard, further down the key is louder.
  onPress: (id, midi, depth) => pressKey(id, midi, touchVelocity() ? clamp(0.25 + depth, 0.3, 1) : 0.9),
  onRelease: (id) => release(id),
});

function release(id) {
  const h = held.get(id);
  if (!h) return;
  held.delete(id);
  // Another finger or key may still be holding the same note.
  if (h.midi !== undefined && ![...held.values()].some((o) => o.midi === h.midi)) piano.light(h.midi, false);
  if (h.repeat) return transport.stopRepeat(id);
  if (h.mode !== 'gate' || !h.voice) return;
  h.voice.stop();
  if (h.note) {
    const steps = (graph.ctx.currentTime - h.startedAt) / stepSeconds(app.project.tempo);
    h.note.len = clamp(Math.round(steps * 4) / 4, 0.25, 64);
    app.changed('Recording', `take:${take}`);
    sequencer.render();
  }
}

const releaseAll = () => [...held.keys()].forEach(release);

app.audition = () => {
  if (!session.ctx) return;
  const { bank, key } = app.selectedVoice();
  const sound = resolve(app.project, bank, key);
  if (!sound || sound.settings.mode === 'loop') return;
  lastVoice?.stop(undefined, 0.02);
  lastVoice = startVoice(graph, app.project, sound, { vel: 0.9, hold: sound.settings.mode === 'gate' ? 0.6 : undefined });
};

// ---------------------------------------------------------------- rendering

function select(index) {
  if (app.selected === index) return;
  app.selected = index;
  lastVoice = null;
  padEls.forEach((p, i) => p.classList.toggle('selected', i === index));
  soundPanel.render();
  sequencer.render();
}

app.renderPads = () => {
  const bank = app.bank();
  document.documentElement.style.setProperty('--bank', bank.color);
  const keysOn = app.pianoShowing();
  $('#piano').hidden = !keysOn;
  $('#pads').hidden = keysOn;
  if (keysOn) piano.render(bank);
  const nodes = VISUAL_ORDER.map((i) => {
    const key = app.keyFor(i);
    const tune = app.tuneFor(i);
    const sound = resolve(app.project, bank.id, key, 44100, tune);
    const name = bank.kind === 'melodic' ? noteName(key) : app.levels ? `${signed(tune)} st` : bank.pads[i].name;
    const canvas = el('canvas');
    const pad = el('button', {
      class: `pad${i === (app.levels ? LEVELS_ROOT : app.selected) ? ' selected' : ''}${sound ? '' : ' empty'}${loops.has(`${bank.id}:${key}:${tune}`) ? ' looping' : ''}`,
      style: `--c:${bank.color}`,
      'aria-label': `Pad ${i + 1}: ${name}`,
    }, canvas, el('kbd', { textContent: KEYS[i].toUpperCase() }), el('b', { textContent: name }));
    pad.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      pad.setPointerCapture(e.pointerId);
      let vel = 0.9;
      if ($('#velBtn').getAttribute('aria-pressed') === 'true') {
        const box = pad.getBoundingClientRect();
        vel = clamp(1.05 - (e.clientY - box.top) / box.height, 0.3, 1);
      }
      press(e.pointerId, i, vel);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(type, (e) => release(e.pointerId));
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
    // Keyboard activation of a focused pad (screen readers, Enter key).
    pad.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.repeat) { press('enter', i, 0.9); release('enter'); } });
    padEls[i] = pad;
    return { pad, canvas, sound };
  });
  $('#pads').replaceChildren(...nodes.map((n) => n.pad));
  thumbs = nodes.map((n) => ({ ...n, color: bank.color }));
  requestAnimationFrame(drawThumbs);
  renderPitchBar();
};

function renderPitchBar() {
  const bank = app.bank();
  const melodic = bank.kind === 'melodic';
  const keysOn = app.pianoShowing();
  const [low, high] = keysOn ? [lowestNote(bank), lowestNote(bank) + 24] : [app.keyFor(0), app.keyFor(15)];
  $('#pitchLabel').textContent = melodic
    ? `${bankTitle(bank)} · ${noteName(low)} to ${noteName(high)}`
    : app.levels ? `${bank.pads[app.selected].name} · 16 pitches${bank.transpose ? ` (${signed(bank.transpose)})` : ''}`
      : `Kit pitch ${signed(bank.transpose)} st`;
  $('#pitchDown').disabled = melodic ? bank.octave <= 0 : bank.transpose <= -24;
  $('#pitchUp').disabled = melodic ? bank.octave >= 6 : bank.transpose >= 24;
  $('#levelsBtn').hidden = melodic;
  $('#selectBtn').hidden = keysOn;
  // Full width hides the side panel so the keys get the whole screen.
  const full = keysOn && app.fullKeys;
  document.body.classList.toggle('full-keys', full);
  $('#fullBtn').hidden = !keysOn;
  $('#fullBtn').replaceChildren(full ? '⤡' : '⤢', el('span', { class: 'wide', textContent: full ? ' Panels' : ' Full width' }));
  $('#fullBtn').setAttribute('aria-label', full ? 'Show the side panels' : 'Full width keyboard');
  pressed($('#fullBtn'), full);
  $('#pianoBtn').textContent = keysOn ? '▦ Pads' : '🎹 Piano';
  pressed($('#pianoBtn'), keysOn);
  for (const [id, arrow] of [['#pitchDown', 'down'], ['#pitchUp', 'up']]) {
    const word = melodic ? ' Octave' : arrow === 'up' ? ' Up' : ' Down';
    $(id).querySelector('.wide').textContent = word;
    $(id).setAttribute('aria-label', melodic ? `Octave ${arrow}` : `Pitch ${arrow}`);
  }
  pressed($('#levelsBtn'), app.levels);
}

/** Melodic banks move by octaves, drum kits by semitones. */
function shiftPitch(direction) {
  const bank = app.bank();
  const [prop, lo, hi] = bank.kind === 'melodic' ? ['octave', 0, 6] : ['transpose', -24, 24];
  const next = clamp(bank[prop] + direction, lo, hi);
  if (next === bank[prop]) return;
  releaseAll();
  app.pianoKey = null;
  bank[prop] = next;
  app.changed(`Pitch of ${bankTitle(bank)}`, `pitch:${bank.id}`);
  app.refresh();
  soundPanel.render();
}
$('#pitchDown').addEventListener('click', () => shiftPitch(-1));
$('#pitchUp').addEventListener('click', () => shiftPitch(1));
$('#pianoBtn').addEventListener('click', () => {
  releaseAll();
  app.piano = !app.pianoShowing();
  localStorage.setItem('mixpad:view', app.piano ? 'piano' : 'pads');
  if (app.piano && app.bank().kind === 'drum') {
    app.showBank(app.project.banks.findIndex((b) => b.id === 'piano'));
    return toast('The keys play melody instruments, so you are on the Piano tab now.', 3500);
  }
  app.showBank(app.bankIndex);
});
$('#fullBtn').addEventListener('click', () => {
  releaseAll();
  app.fullKeys = !app.fullKeys;
  localStorage.setItem('mixpad:full', app.fullKeys ? 'yes' : 'no');
  renderPitchBar();
});
$('#levelsBtn').addEventListener('click', () => {
  releaseAll();
  if (!app.levels && !resolve(app.project, app.bank().id, app.selected)) return toast('Pick a pad with a sound first.');
  app.levels = !app.levels;
  app.refresh();
});

let thumbs = [];
function drawThumbs() {
  for (const { canvas, sound, color } of thumbs) {
    const g = fitCanvas(canvas);
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (sound) drawWave(g, sound.data, { color, width: canvas.width, height: canvas.height, px: 4, reverse: sound.settings.reverse });
  }
}
new ResizeObserver(drawThumbs).observe($('#pads'));

/** Pad names, thumbnails and grid labels after a sound changes. */
app.refresh = () => {
  renderBanks();
  app.renderPads();
  sequencer.render();
  fxPanel.render();
};

app.removeTab = async () => {
  const bank = app.bank();
  if (!bank.extra) return;
  const notes = countNotes(app.project, bank.id);
  if (!await ask({
    title: `Remove the ${bankTitle(bank)} tab?`,
    lines: [notes ? `This also removes the ${notes} ${notes === 1 ? 'note' : 'notes'} recorded on it, in every pattern.` : 'Nothing is recorded on it.', 'You can undo this with ↶.'],
    choices: [{ value: true, label: 'Remove tab', primary: true }],
  })) return;
  releaseAll();
  removeTab(app.project, bank.id);
  app.changed(`Remove the ${bankTitle(bank)} tab`);
  app.showBank(0);
  fxPanel.render();
};

function renderBanks() {
  $('#banks').replaceChildren(...app.project.banks.map((bank, i) => {
    // Tabs are named after what is on them. Small screens get the short form.
    const button = el('button', {
      style: `--c:${bank.color}`, 'aria-label': bankTitle(bank), 'data-bank': bank.id,
      onclick: () => app.showBank(i),
    }, el('span', { class: 'full', textContent: bankTitle(bank) }), el('span', { class: 'short', textContent: bankShort(bank) }));
    pressed(button, i === app.bankIndex);
    return button;
  }));
}

app.showBank = (i) => {
  releaseAll();
  app.levels = false;
  app.pianoKey = null;
  app.bankIndex = i;
  lastColor = app.bank().color;
  lastVoice = null;
  renderBanks();
  app.renderPads();
  soundPanel.render();
  sequencer.render();
};

function syncTransport() {
  $('#playBtn').textContent = transport.playing ? '■' : '▶';
  $('#playBtn').classList.toggle('on', transport.playing);
  pressed($('#recBtn'), transport.recording);
}

function syncHeader() {
  const p = app.project;
  $('#projectName').textContent = p.name;
  $('#tempo').value = p.tempo;
  $('#swing').value = p.swing;
  $('#swingOut').textContent = `${Math.round(p.swing * 100)}%`;
  $('#master').value = p.master;
}

function renderAll() {
  if (graph) updateGraph(graph, app.project);
  syncHeader();
  syncTransport();
  renderBanks();
  app.renderPads();
  soundPanel.render();
  sequencer.render();
  sequencer.renderSong();
  fxPanel.render();
  syncSolo();
}

// ---------------------------------------------------------------- transport UI

app.play = () => {
  session.unlock();
  if (background.active) background.stop();
  transport.start();
  syncTransport();
};

app.stopEverything = () => {
  releaseAll();
  transport.stop();
  background.stop();
};

$('#playBtn').addEventListener('click', () => (transport.playing || background.active ? app.stopEverything() : app.play()));

$('#recBtn').addEventListener('click', () => {
  transport.recording = !transport.recording;
  if (transport.recording) {
    take += 1;
    if (!transport.playing) {
      app.play();
      toast('Count-in… then play the pads.');
    }
  }
  syncTransport();
});

$('#metroBtn').addEventListener('click', () => {
  transport.metronome = !transport.metronome;
  pressed($('#metroBtn'), transport.metronome);
});

$('#bgBtn').addEventListener('click', async () => {
  session.unlock();
  if (bgBlocked) {
    await background.resume();
    bgBlocked = false;
    $('#bgBtn').textContent = 'Stop lock play';
    return;
  }
  if (background.active) return background.stop();
  const song = transport.songMode && app.project.song.length;
  const order = song ? app.project.song : [transport.pattern];
  if (!order.some((i) => app.project.patterns[i].notes.length)) return toast('Make a pattern first.');
  transport.stop();
  try {
    await background.start(app.project, [...order]);
  } catch (error) {
    toast(error.message, 4000);
  }
});

function setTempo(value) {
  if (!Number.isFinite(value)) return syncHeader();
  app.project.tempo = clamp(Math.round(value), 40, 240);
  app.changed('Tempo', 'tempo');
  syncHeader();
}
$('#tempo').addEventListener('change', (e) => setTempo(Number(e.target.value || NaN)));
$('#tempoDown').addEventListener('click', () => setTempo(app.project.tempo - 1));
$('#tempoUp').addEventListener('click', () => setTempo(app.project.tempo + 1));
let taps = [];
$('#tapBtn').addEventListener('pointerdown', () => {
  const now = performance.now();
  if (taps.length && now - taps.at(-1) > 2000) taps = [];
  taps = [...taps, now].slice(-5);
  if (taps.length > 1) setTempo(60000 / ((taps.at(-1) - taps[0]) / (taps.length - 1)));
});
$('#swing').addEventListener('input', (e) => { app.project.swing = Number(e.target.value); app.changed('Swing', 'swing'); syncHeader(); });
$('#master').addEventListener('input', (e) => { app.project.master = Number(e.target.value); app.changed('Volume', 'volume'); });
$('#undoBtn').addEventListener('click', () => travel('undo'));
$('#redoBtn').addEventListener('click', () => travel('redo'));
$('#quantize').addEventListener('change', (e) => { transport.quantize = Number(e.target.value); });
for (const id of ['#repeatBtn', '#velBtn', '#selectBtn']) {
  $(id).addEventListener('click', () => {
    releaseAll();
    pressed($(id), $(id).getAttribute('aria-pressed') !== 'true');
  });
}
$('#projectBtn').addEventListener('click', () => files.open());

// Portrait-style layout with a Pads tab (a phone held sideways shows both).
const narrow = matchMedia('(max-width: 860px) and (min-height: 521px), (max-width: 860px) and (orientation: portrait)');
function showTab(name) {
  document.body.dataset.view = name;
  const panel = name === 'pads' ? 'seq' : name;
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === (narrow.matches ? name : panel))));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === panel));
  if (name === 'pads') app.project && app.renderPads();
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => { releaseAll(); showTab(b.dataset.tab); }));
narrow.addEventListener('change', () => showTab(document.body.dataset.view));

// ---------------------------------------------------------------- keyboard, MIDI

const typing = (e) => e.target.matches('input:not([type=range]), textarea, select') || $('#menu').open || $('#confirm').open || $('#instruments').open;
window.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
    e.preventDefault();
    return travel(key === 'y' || e.shiftKey ? 'redo' : 'undo');
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (e.code === 'Space') {
    e.preventDefault();
    $('#playBtn').click();
    return;
  }
  // R is a pad key, so record lives on Shift+R and Enter.
  if (e.code === 'KeyR' && e.shiftKey) return $('#recBtn').click();
  if (e.code === 'Minus') return shiftPitch(-1);
  if (e.code === 'Equal') return shiftPitch(1);
  if (app.pianoShowing()) {
    const offset = pianoOffset(e.code);
    if (offset === null) return;
    e.preventDefault();
    return pressKey(e.code, lowestNote(app.bank()) + offset, 0.9);
  }
  const index = CODES.indexOf(e.code);
  if (index >= 0) press(e.code, index, 0.9);
});
window.addEventListener('keyup', (e) => release(e.code));
window.addEventListener('blur', releaseAll);

app.connectMidi = async () => {
  if (!navigator.requestMIDIAccess) return toast('This browser has no MIDI support (Safari on iOS does not).', 4000);
  const access = await navigator.requestMIDIAccess();
  const listen = () => access.inputs.forEach((input) => {
    input.onmidimessage = ({ data: [status, note, velocity] }) => {
      const type = status & 0xf0;
      const id = `midi${note}`;
      // Akai-style controllers send pads from note 36 upwards.
      const index = note - 36;
      if (type === 0x90 && velocity > 0) {
        if (app.pianoShowing()) pressKey(id, note, velocity / 127);
        else if (index >= 0 && index < 16) press(id, index, velocity / 127);
      } else if (type === 0x80 || type === 0x90) {
        release(id);
      }
    };
  });
  listen();
  access.onstatechange = listen;
  toast(access.inputs.size ? `Connected: ${[...access.inputs.values()].map((i) => i.name).join(', ')}` : 'No controller found yet. Plug one in.', 4000);
};

// ---------------------------------------------------------------- frame loop

let lastStepKey = '';
let wakeLock = null;

async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
    }
  } catch { /* denied, e.g. low power mode */ }
}

function frame() {
  requestAnimationFrame(frame);
  if (!app.project) return;
  const ctx = session.ctx;
  const position = transport.playing && ctx && !transport.countIn ? transport.positionAt(ctx.currentTime) : null;
  const stepKey = position ? `${position.pattern}:${Math.floor(position.step)}` : '';
  if (stepKey !== lastStepKey) {
    lastStepKey = stepKey;
    if (position) {
      const step = Math.floor(position.step);
      const bank = app.bank();
      for (const n of app.project.patterns[position.pattern].notes) {
        if (Math.floor(n.step) !== step || n.bank !== bank.id) continue;
        if (app.pianoShowing()) {
          piano.flash(n.key);
          continue;
        }
        for (let i = 0; i < 16; i++) {
          if (app.keyFor(i) === n.key && app.tuneFor(i) === (app.levels ? n.tune ?? 0 : 0)) flash(i);
        }
      }
      $('#position').textContent = `${'ABCDEFGH'[position.pattern]} · ${Math.floor(step / 16) + 1}.${Math.floor((step % 16) / 4) + 1}`;
    } else {
      $('#position').textContent = transport.countIn ? 'Count-in' : '';
    }
    $('#patterns').children[transport.queued]?.classList.add('queued');
  }
  sequencer.frame(position);
  soundPanel.frame(lastVoice);
  scope(lastColor);
}

setInterval(() => keepAwake(transport.playing && document.visibilityState === 'visible'), 2000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  releaseAll();
  app.save();
});
window.addEventListener('pagehide', () => app.save());

// ---------------------------------------------------------------- boot

async function boot() {
  showTab('pads');
  let record = null;
  try {
    const last = localStorage.getItem('mixpad:last');
    record = (last && await loadProject(last)) || (await listProjects())[0];
  } catch { /* private mode: run without saving */ }
  if (record) {
    try {
      await app.open(record.data, record.id);
    } catch {
      record = null;
    }
  }
  if (!record) await app.open(demoProject(), newId());
  frame();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();
