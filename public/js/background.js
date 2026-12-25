// Lock-screen / background playback.
//
// iOS suspends Web Audio when Safari is hidden or the screen locks, but keeps a
// playing <audio> element going. So we render the loop to a WAV file and hand it
// to a media element, with lock-screen controls through Media Session.
import { setSessionType, silentWavUrl } from './audio-session.js';
import { renderWav } from './render.js';

export function createBackgroundPlayer({ onChange }) {
  const audio = new Audio();
  audio.loop = true;
  audio.preload = 'auto';
  audio.setAttribute('playsinline', '');
  let url = null;
  let active = false;
  let generation = 0;

  const release = () => { if (url) URL.revokeObjectURL(url); url = null; };

  function stop() {
    generation += 1;
    active = false;
    audio.pause();
    audio.removeAttribute('src');
    release();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
    onChange(false);
  }

  async function start(project, order) {
    const mine = ++generation;
    setSessionType('playback');
    // play() has to happen inside the tap, before the slow render, to unlock
    // the element.
    const silence = silentWavUrl(0.3);
    audio.src = silence;
    audio.play().catch(() => {});
    active = true;
    onChange(true, 'rendering');
    try {
      // Long renders make the (tiny) gap at the loop point rare.
      const blob = await renderWav(project, order, { loop: true, minSeconds: 60 });
      if (mine !== generation) return;
      release();
      url = URL.createObjectURL(blob);
      audio.src = url;
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: project.name, artist: 'MixPad', artwork: [{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
        });
        navigator.mediaSession.setActionHandler('play', () => audio.play());
        navigator.mediaSession.setActionHandler('pause', () => audio.pause());
        navigator.mediaSession.setActionHandler('stop', stop);
      }
      await audio.play().then(
        () => onChange(true, 'playing'),
        () => onChange(true, 'blocked'),
      );
    } catch (error) {
      stop();
      throw error;
    } finally {
      URL.revokeObjectURL(silence);
    }
  }

  return { start, stop, resume: () => audio.play(), get active() { return active; } };
}
