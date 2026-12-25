// Everything needed to keep sound working in browsers, iOS Safari above all.
//
//  * Audio can only start from a user gesture, so we unlock on the first touch.
//  * The ringer/silent switch mutes Web Audio unless the page declares itself
//    as media playback (audioSession API, or a silent <audio> on older iOS).
//  * Calls, Siri, backgrounding or a route change leave the context
//    "suspended"/"interrupted", so we resume on return and on the next touch.
//  * Occasionally iOS reports "running" while the clock is frozen; the only
//    cure is a fresh AudioContext.
import { encodeWav } from './wav.js';

const ua = navigator.userAgent;
export const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function setSessionType(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = type;
  } catch { /* not supported */ }
}

export function silentWavUrl(seconds = 0.5) {
  const wav = encodeWav([new Float32Array(Math.floor(8000 * seconds))], 8000);
  return URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
}

export function createAudioSession({ onContext, onState }) {
  let ctx = null;
  let keeper = null;
  let checking = false;

  function build() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    ctx = new Ctx({ latencyHint: 'interactive' });
    ctx.onstatechange = () => onState(ctx.state);
    onContext(ctx);
    onState(ctx.state);
  }

  function unlock() {
    setSessionType('playback');
    if (!ctx || ctx.state === 'closed') build();
    if (isIOS && !navigator.audioSession && !keeper) {
      keeper = new Audio(silentWavUrl(1));
      keeper.loop = true;
      keeper.setAttribute('playsinline', '');
      keeper.play().catch(() => { keeper = null; });
    }
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
      const blip = ctx.createBufferSource();
      blip.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      blip.connect(ctx.destination);
      blip.start(0);
    } else if (!checking) {
      checking = true;
      const seen = ctx.currentTime;
      const watched = ctx;
      setTimeout(() => {
        checking = false;
        if (watched === ctx && ctx.state === 'running' && ctx.currentTime === seen) {
          ctx.close().catch(() => {});
          build();
        }
      }, 400);
    }
    return ctx;
  }

  for (const type of ['pointerdown', 'touchend', 'keydown', 'click']) {
    window.addEventListener(type, unlock, { capture: true, passive: true });
  }
  const revive = () => {
    if (document.visibilityState !== 'visible' || !ctx) return;
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    keeper?.play().catch(() => {});
  };
  document.addEventListener('visibilitychange', revive);
  window.addEventListener('pageshow', revive);
  window.addEventListener('focus', revive);

  return { unlock, get ctx() { return ctx; } };
}
