// Offline mixdown of the sequencer to PCM, for WAV export and lock-screen play.
import { createGraph, startNote } from './engine.js';
import { timeline } from './timing.js';
import { encodeWav } from './wav.js';

const RATE = 44100;
const TAIL = 3;

/**
 * Render `order` (pattern indexes). With `loop`, the reverb/delay tail is folded
 * back onto the start so the file repeats seamlessly.
 */
export async function renderWav(project, order, { loop = false, minSeconds = 0 } = {}) {
  const one = timeline(project, order);
  const repeats = Math.max(1, Math.ceil(minSeconds / one.duration));
  const length = one.duration * repeats;
  if (length > 600) throw new Error('That is over ten minutes long. Shorten the song first.');
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Offline(2, Math.ceil((length + TAIL) * RATE), RATE);
  const graph = createGraph(ctx, project);
  for (let r = 0; r < repeats; r++) {
    for (const e of one.events) startNote(graph, project, e, r * one.duration + e.time);
  }
  const buffer = await ctx.startRendering();
  const channels = [0, 1].map((c) => buffer.getChannelData(c).slice());
  const frames = Math.round(length * RATE);
  if (loop) {
    for (const data of channels) {
      for (let i = frames; i < data.length; i++) data[i - frames] += data[i];
    }
  }
  const out = loop ? channels.map((d) => d.subarray(0, frames)) : channels;
  return new Blob([encodeWav(out, RATE)], { type: 'audio/wav' });
}
