// Look-ahead sequencer: a coarse timer schedules sample-accurate events a
// little in advance on the audio clock.
import { startNote, startVoice, resolve, click } from './engine.js';
import { stepSeconds, swungPosition } from './timing.js';
import { quantizeStep, addRecorded } from './project.js';

const AHEAD = 0.12;

export function createTransport({ getGraph, getProject, onStop, onRecorded }) {
  const worker = new Worker(new URL('./ticker.worker.js', import.meta.url));
  const skip = new WeakSet();
  const repeats = new Map(); // touch id -> { bank, key, vel, next, interval }
  const t = {
    playing: false,
    recording: false,
    metronome: false,
    songMode: false,
    quantize: 1,
    pattern: 0,
    queued: null,
    songPos: 0,
    step: 0,
    nextTime: 0,
    countIn: 0,
    history: [], // recently scheduled steps, for the playhead and recording
  };

  const order = () => {
    const song = getProject().song;
    return t.songMode && song.length ? song : null;
  };

  function scheduleStep(graph, project) {
    const sec = stepSeconds(project.tempo);
    const time = t.nextTime;
    if (t.countIn > 0) {
      if (t.countIn % 4 === 0) click(graph, time, t.countIn === 16);
      t.countIn -= 1;
      t.nextTime += sec;
      return;
    }
    const pattern = project.patterns[t.pattern];
    if (t.step >= pattern.length) t.step = 0;
    t.history.push({ time, step: t.step, pattern: t.pattern, songPos: t.songPos });
    if (t.history.length > 64) t.history.shift();
    if (t.metronome && t.step % 4 === 0) click(graph, time, t.step % 16 === 0);
    for (const n of pattern.notes) {
      if (Math.floor(n.step) !== t.step) continue;
      if (skip.has(n)) { skip.delete(n); continue; }
      const offset = (swungPosition(n.step, project.swing) - t.step) * sec;
      startNote(graph, project, { ...n, duration: n.len * sec }, time + offset);
    }
    t.nextTime += sec;
    t.step += 1;
    if (t.step >= pattern.length) {
      t.step = 0;
      const song = order();
      if (song) {
        t.songPos = (t.songPos + 1) % song.length;
        t.pattern = song[t.songPos];
      } else if (t.queued !== null) {
        t.pattern = t.queued;
        t.queued = null;
      }
    }
  }

  function tick() {
    const graph = getGraph();
    if (!graph || graph.ctx.state !== 'running') return;
    const project = getProject();
    const now = graph.ctx.currentTime;
    if (t.playing) {
      // After a stall (backgrounded tab) skip ahead instead of firing a burst.
      // Likewise if the AudioContext was rebuilt and its clock restarted.
      if (t.nextTime < now - 0.2 || t.nextTime > now + 1) t.nextTime = now + 0.02;
      while (t.nextTime < now + AHEAD) scheduleStep(graph, project);
    }
    for (const r of repeats.values()) {
      if (r.next < now - 0.2 || r.next > now + 2) r.next = now + 0.02;
      while (r.next < now + AHEAD) {
        const sound = resolve(project, r.bank, r.key, 44100, r.tune);
        if (sound) startVoice(graph, project, sound, { when: r.next, vel: r.vel, hold: sound.settings.mode === 'oneshot' ? undefined : r.interval * 0.8 });
        if (t.playing && t.recording) record(r.bank, r.key, r.vel, r.interval / stepSeconds(project.tempo), r.next, r.tune);
        r.next += r.interval;
      }
    }
  }
  worker.onmessage = tick;
  const ticking = () => worker.postMessage(t.playing || repeats.size ? 'start' : 'stop');

  /** Position (pattern + fractional step) at an audio-clock time. */
  function positionAt(time) {
    const project = getProject();
    const sec = stepSeconds(project.tempo);
    let entry = null;
    for (const h of t.history) if (h.time <= time) entry = h;
    entry ??= t.history[0];
    if (!entry) return null;
    return { pattern: entry.pattern, songPos: entry.songPos, step: entry.step + (time - entry.time) / sec };
  }

  /** Write a live hit into the playing pattern. Returns the note. */
  function record(bank, key, vel, len, at, tune = 0) {
    const graph = getGraph();
    const project = getProject();
    const latency = graph.ctx.outputLatency || graph.ctx.baseLatency || 0;
    const time = at ?? graph.ctx.currentTime - latency;
    // A hit just before the downbeat of the count-in still counts.
    if (t.countIn > 0 && t.nextTime + t.countIn * stepSeconds(project.tempo) - time > 0.2) return null;
    const pos = positionAt(time) ?? { pattern: t.pattern, step: 0 };
    const pattern = project.patterns[pos.pattern];
    const step = quantizeStep(Math.max(0, pos.step), t.quantize, pattern.length);
    const hit = { step, bank, key, vel, len: Math.max(0.25, Math.min(len ?? 1, pattern.length)) };
    const note = addRecorded(pattern, tune ? { ...hit, tune } : hit);
    // If that step has not been scheduled yet, don't play it a second time now.
    const ahead = (Math.floor(step) - t.step + pattern.length) % pattern.length;
    if (pos.pattern === t.pattern && ahead <= 2) skip.add(note);
    onRecorded(note);
    return note;
  }

  t.start = () => {
    const graph = getGraph();
    const project = getProject();
    const song = order();
    t.playing = true;
    t.history = [];
    t.step = 0;
    t.songPos = song ? Math.min(t.songPos, song.length - 1) : 0;
    if (song) t.pattern = song[t.songPos];
    t.countIn = t.recording ? 16 : 0;
    t.nextTime = graph.ctx.currentTime + 0.06;
    ticking();
    tick();
    return project;
  };

  t.stop = () => {
    t.playing = false;
    t.recording = false;
    t.queued = null;
    t.countIn = 0;
    t.songPos = 0;
    t.history = [];
    const graph = getGraph();
    graph?.voices.forEach((v) => {
      // Cancel notes already scheduled for the future, fade the ringing ones.
      if (v.startAt > graph.ctx.currentTime) return v.cancel();
      v.stopAt = Infinity;
      v.stop(graph.ctx.currentTime, 0.04);
    });
    ticking();
    onStop();
  };

  t.select = (index) => {
    if (t.playing && !t.songMode) t.queued = index === t.pattern ? null : index;
    else { t.pattern = index; t.queued = null; }
  };

  t.startRepeat = (id, bank, key, vel, division, tune = 0) => {
    const graph = getGraph();
    const interval = division * stepSeconds(getProject().tempo);
    let next = graph.ctx.currentTime + 0.005;
    const grid = t.history.at(-1);
    if (t.playing && grid) {
      const n = Math.ceil((next - grid.time) / interval);
      next = grid.time + n * interval;
    }
    repeats.set(id, { bank, key, vel, next, interval, tune });
    ticking();
    tick();
  };
  t.stopRepeat = (id) => { if (repeats.delete(id)) ticking(); };

  t.positionAt = positionAt;
  t.record = record;
  return t;
}
