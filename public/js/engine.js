// Web Audio graph and voices. The same graph code drives live playback and
// offline rendering, so an exported file sounds like what you heard.
import { synthDrum, synthNote, rootFor, INSTRUMENTS } from './dsp.js';
import { noteName } from './kits.js';
import { isAudible, clamp } from './project.js';
import { stepSeconds } from './timing.js';

const cache = new Map(); // `${key}@${sampleRate}` -> Float32Array

export const userSamples = new Map(); // id -> { id, name, rate, data: Float32Array }

function pcm(key, rate, make) {
  const id = `${key}@${rate}`;
  if (!cache.has(id)) cache.set(id, make());
  return cache.get(id);
}

/** What should be heard when `key` of `bankId` is triggered. */
export function resolve(project, bankId, key, rate = 44100, tune = 0) {
  const bank = project.banks.find((b) => b.id === bankId);
  if (!bank) return null;
  if (bank.kind === 'melodic') {
    const root = rootFor(key);
    return {
      bank, key, settings: bank.settings,
      name: noteName(key),
      label: INSTRUMENTS[bank.instrument].name,
      id: `${bank.instrument}:${root}`,
      rate, semis: key - root,
      data: pcm(`${bank.instrument}:${root}`, rate, () => synthNote(bank.instrument, root, rate)),
    };
  }
  const pad = bank.pads[key];
  if (!pad?.sound) return null;
  const base = { bank, key, settings: pad, name: pad.name, label: pad.name, id: pad.sound, semis: bank.transpose + tune };
  if (pad.sound.startsWith('sample:')) {
    const sample = userSamples.get(pad.sound.slice(7));
    return sample ? { ...base, rate: sample.rate, data: sample.data } : null;
  }
  return { ...base, rate, data: pcm(pad.sound, rate, () => synthDrum(pad.sound, rate)) };
}

const buffers = new WeakMap(); // ctx -> WeakMap(Float32Array -> {fwd, rev})

function toBuffer(ctx, data, rate, reverse) {
  if (!buffers.has(ctx)) buffers.set(ctx, new WeakMap());
  const perCtx = buffers.get(ctx);
  if (!perCtx.has(data)) perCtx.set(data, {});
  const slot = perCtx.get(data);
  const which = reverse ? 'rev' : 'fwd';
  if (!slot[which]) {
    const buf = ctx.createBuffer(1, Math.max(1, data.length), rate);
    buf.getChannelData(0).set(reverse ? data.slice().reverse() : data);
    slot[which] = buf;
  }
  return slot[which];
}

function impulse(ctx, size) {
  const seconds = 0.4 + size * 3;
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    let seed = 1234 + c * 999;
    for (let i = 0; i < len; i++) {
      seed = (seed * 16807) % 2147483647;
      data[i] = ((seed / 2147483647) * 2 - 1) * (1 - i / len) ** 3;
    }
  }
  return buf;
}

export function createGraph(ctx, project) {
  const master = ctx.createGain();
  const perf = ctx.createBiquadFilter();
  perf.type = 'allpass';
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.15;
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.75;

  const mix = ctx.createGain();
  mix.connect(perf).connect(limiter).connect(master).connect(analyser).connect(ctx.destination);

  const reverbIn = ctx.createGain();
  const reverb = ctx.createConvolver();
  const reverbOut = ctx.createGain();
  reverbOut.gain.value = 0.6;
  reverbIn.connect(reverb).connect(reverbOut).connect(mix);

  const delayIn = ctx.createGain();
  const delay = ctx.createDelay(4);
  const feedback = ctx.createGain();
  const damp = ctx.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.value = 3500;
  delayIn.connect(delay);
  delay.connect(damp).connect(feedback).connect(delay);
  delay.connect(mix);

  const graph = {
    ctx, mix, perf, master, analyser, reverbIn, reverb, delayIn, delay, feedback,
    channels: new Map(), chokes: new Map(), voices: new Set(), reverbSize: null,
  };
  updateGraph(graph, project);
  return graph;
}

export function updateGraph(graph, project) {
  const now = graph.ctx.currentTime;
  graph.master.gain.setValueAtTime(project.master, now);
  if (graph.reverbSize !== project.fx.reverbSize) {
    graph.reverbSize = project.fx.reverbSize;
    graph.reverb.buffer = impulse(graph.ctx, graph.reverbSize);
  }
  graph.delay.delayTime.setValueAtTime(Math.min(3.9, project.fx.delayDivision * stepSeconds(project.tempo)), now);
  graph.feedback.gain.setValueAtTime(project.fx.delayFeedback, now);
  for (const channel of graph.channels.values()) gate(graph, project, channel);
}

function gate(graph, project, { nodes, bankId, key }) {
  const level = isAudible(project, bankId, key) ? 1 : 0;
  for (const node of nodes) node.gain.setValueAtTime(level, graph.ctx.currentTime);
}

/**
 * Mute and solo switches for one channel: the dry path and both effect sends,
 * so silencing a channel also silences what it feeds into reverb and echo.
 */
function channelFor(graph, project, bank, key) {
  // Melodic instruments are one channel; each drum pad is its own.
  const id = bank.kind === 'drum' ? `${bank.id}:${key}` : bank.id;
  if (!graph.channels.has(id)) {
    const nodes = [graph.mix, graph.reverbIn, graph.delayIn].map((bus) => {
      const node = graph.ctx.createGain();
      node.connect(bus);
      return node;
    });
    const channel = { nodes, bankId: bank.id, key: bank.kind === 'drum' ? key : undefined };
    gate(graph, project, channel);
    graph.channels.set(id, channel);
  }
  return graph.channels.get(id);
}

/** Seconds of audio a sound plays for after trimming and pitching. */
export function playLength(sound) {
  const s = sound.settings;
  const rate = 2 ** ((sound.semis + s.pitch + s.fine / 100) / 12);
  const frac = Math.max(0.005, s.end - s.start);
  return (sound.data.length / sound.rate) * frac / rate;
}

/**
 * Start a sound. `hold` (seconds) releases it after that long; omit it to let
 * the sample run to its end. Returns a handle with stop(time).
 */
export function startVoice(graph, project, sound, { when, vel = 1, hold, loop = false } = {}) {
  const { ctx } = graph;
  const s = sound.settings;
  const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);

  const src = ctx.createBufferSource();
  src.buffer = toBuffer(ctx, sound.data, sound.rate, s.reverse);
  src.playbackRate.value = 2 ** ((sound.semis + s.pitch + s.fine / 100) / 12);

  const dur = src.buffer.duration;
  const end = Math.max(s.end, s.start + 0.005);
  // Trim points refer to the forward waveform, so mirror them when reversed.
  const from = (s.reverse ? 1 - end : s.start) * dur;
  const to = (s.reverse ? 1 - s.start : end) * dur;

  const filter = ctx.createBiquadFilter();
  filter.type = s.filterType;
  filter.frequency.value = clamp(s.cutoff, 40, ctx.sampleRate * 0.49);
  filter.Q.value = s.reso;

  const attack = ctx.createGain();
  const level = s.gain * vel * vel;
  if (s.attack > 0.001) {
    attack.gain.setValueAtTime(0, t);
    attack.gain.linearRampToValueAtTime(level, t + s.attack);
  } else {
    attack.gain.setValueAtTime(level, t);
  }
  const rel = ctx.createGain();
  const pan = ctx.createStereoPanner();
  pan.pan.value = s.pan;

  src.connect(filter).connect(attack).connect(rel).connect(pan);
  const [dry, reverbGate, delayGate] = channelFor(graph, project, sound.bank, sound.key).nodes;
  pan.connect(dry);
  const sends = [];
  for (const [amount, bus] of [[s.reverb, reverbGate], [s.delay, delayGate]]) {
    if (amount <= 0) continue;
    const send = ctx.createGain();
    send.gain.value = amount;
    pan.connect(send).connect(bus);
    sends.push(send);
  }

  const voice = {
    stopAt: Infinity,
    startAt: t,
    bankId: sound.bank.id,
    stop(at = ctx.currentTime, release = s.release) {
      const when = Math.max(at, t + 0.004);
      if (when >= this.stopAt) return;
      this.stopAt = when;
      rel.gain.setValueAtTime(1, when);
      rel.gain.setTargetAtTime(0, when, Math.max(0.002, release / 4));
      src.stop(when + release + 0.02);
    },
    /** Drop a sound that was scheduled but has not started yet. */
    cancel() {
      this.stopAt = 0;
      rel.gain.setValueAtTime(0, 0);
      src.stop(0);
    },
  };

  if (loop) {
    src.loop = true;
    src.loopStart = from;
    src.loopEnd = to;
    src.start(t, from);
  } else {
    src.start(t, from, to - from);
  }
  src.onended = () => {
    graph.voices.delete(voice);
    for (const node of [src, filter, attack, rel, pan, ...sends]) node.disconnect();
  };

  if (s.choke) {
    const group = `${sound.bank.id}:${s.choke}`;
    graph.chokes.get(group)?.stop(t, 0.015);
    graph.chokes.set(group, voice);
  }
  if (hold !== undefined) voice.stop(t + hold);
  graph.voices.add(voice);
  return voice;
}

/** Sequenced notes: gate and loop sounds last as long as the note. */
export function startNote(graph, project, event, when) {
  const sound = resolve(project, event.bank, event.key, 44100, event.tune);
  if (!sound) return null;
  const mode = sound.settings.mode;
  return startVoice(graph, project, sound, {
    when,
    vel: event.vel,
    hold: mode === 'oneshot' ? undefined : event.duration,
    loop: mode === 'loop',
  });
}

export function click(graph, when, accent) {
  const { ctx } = graph;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = accent ? 1760 : 1175;
  gain.gain.setValueAtTime(accent ? 0.35 : 0.22, when);
  gain.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
  // Straight to the output: the metronome never ends up in the mix bus.
  osc.connect(gain).connect(ctx.destination);
  osc.start(when);
  osc.stop(when + 0.06);
}

/** x: -1..1 (low pass to the left, high pass to the right), y: resonance 0..1. */
export function setPerfFilter(graph, x, y) {
  const { perf, ctx } = graph;
  const now = ctx.currentTime;
  if (Math.abs(x) < 0.08) {
    perf.type = 'allpass';
    perf.frequency.setTargetAtTime(350, now, 0.02);
    perf.Q.setTargetAtTime(0.5, now, 0.02);
    return;
  }
  const amount = (Math.abs(x) - 0.08) / 0.92;
  perf.type = x < 0 ? 'lowpass' : 'highpass';
  const hz = x < 0 ? 18000 * (120 / 18000) ** amount : 30 * (6000 / 30) ** amount;
  perf.frequency.setTargetAtTime(hz, now, 0.02);
  perf.Q.setTargetAtTime(0.7 + y * 14, now, 0.02);
}
