// User sounds: imported audio files and microphone recordings.
import { userSamples } from './engine.js';
import { saveSample, newId } from './storage.js';
import { setSessionType } from './audio-session.js';

const MAX_SECONDS = 20;

// Older Safari only supports the callback form.
const decode = (ctx, bytes) => new Promise((resolve, reject) => {
  ctx.decodeAudioData(bytes, resolve, () => reject(new Error('This browser cannot read that audio file.')));
});

async function store(name, buffer, { trimSilence = false } = {}) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const length = Math.min(buffer.length, Math.floor(buffer.sampleRate * MAX_SECONDS));
  let data = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (const c of channels) sum += c[i];
    data[i] = sum / channels.length;
  }
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  if (trimSilence && peak > 0) {
    const floor = peak * 0.04;
    const first = data.findIndex((v) => Math.abs(v) > floor);
    let last = data.length - 1;
    while (last > first && Math.abs(data[last]) <= floor) last -= 1;
    const pad = Math.floor(buffer.sampleRate * 0.01);
    data = data.slice(Math.max(0, first - pad), Math.min(data.length, last + pad * 10));
    for (let i = 0; i < data.length; i++) data[i] *= 0.89 / peak;
  }
  const sample = { id: newId(), name, rate: buffer.sampleRate, data };
  userSamples.set(sample.id, sample);
  await saveSample(sample);
  return sample;
}

export async function loadAudioFile(ctx, file) {
  if (file.size > 30 * 1024 * 1024) throw new Error('That file is over 30 MB. Try a shorter clip.');
  const buffer = await decode(ctx, await file.arrayBuffer());
  return store(file.name.replace(/\.[^.]+$/, ''), buffer);
}

export function createMicRecorder() {
  let recorder = null;
  return {
    get recording() { return Boolean(recorder); },
    stop() {
      if (recorder?.state === 'recording') recorder.stop();
    },
    /** Resolves once recording has begun, with { done }: a promise for the sample. */
    async start(ctx) {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error('Recording is not supported in this browser.');
      }
      setSessionType('play-and-record');
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
        recorder = new MediaRecorder(stream);
      } catch (error) {
        stream?.getTracks().forEach((t) => t.stop());
        setSessionType('playback');
        throw error;
      }
      const chunks = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
      recorder.start();
      const limit = setTimeout(() => this.stop(), MAX_SECONDS * 1000);
      const done = stopped.then(async () => {
        clearTimeout(limit);
        const type = recorder.mimeType;
        stream.getTracks().forEach((t) => t.stop());
        recorder = null;
        setSessionType('playback');
        const buffer = await decode(ctx, await new Blob(chunks, { type }).arrayBuffer());
        return store(`Mic ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, buffer, { trimSilence: true });
      });
      // Wrapped so that `await start()` does not also wait for the recording.
      return { done };
    },
  };
}
