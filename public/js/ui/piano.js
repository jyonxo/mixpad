// Piano view: two octaves stacked, the lower one nearest your thumbs.
import { el } from './dom.js';
import { noteName } from '../kits.js';

const WHITE = [0, 2, 4, 5, 7, 9, 11, 12];
// [semitone, the white-key boundary it sits on]
const BLACK = [[1, 1], [3, 2], [6, 4], [8, 5], [10, 6]];

// Computer keys, one row of the piano per row of letters.
const LOWER = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma'];
const UPPER = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI'];
const HINT = (code) => (code === 'Comma' ? ',' : code.replace(/Key|Digit/, ''));

/** Semitones above the lowest key for a computer key, or null. */
export function pianoOffset(code) {
  if (LOWER.includes(code)) return LOWER.indexOf(code);
  if (UPPER.includes(code)) return 12 + UPPER.indexOf(code);
  return null;
}

export const lowestNote = (bank) => 12 * (bank.octave + 1);

/**
 * `onPress(pointerId, midi, depth)` and `onRelease(pointerId)`; `depth` is how
 * far down the key the finger is, 0 to 1. Sliding across keys plays each one.
 */
export function createPiano(root, { onPress, onRelease }) {
  let keys = new Map(); // midi -> elements (the middle C of the pair appears twice)
  const pointers = new Map(); // pointerId -> key element

  const keyAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest('.key');
  const depth = (e, key) => {
    const box = key.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientY - box.top) / box.height));
  };

  function move(e) {
    if (!pointers.has(e.pointerId)) return;
    const key = keyAt(e);
    const last = pointers.get(e.pointerId);
    if (key === last || (key && !root.contains(key))) return;
    onRelease(e.pointerId);
    pointers.set(e.pointerId, key);
    if (key) onPress(e.pointerId, Number(key.dataset.midi), depth(e, key), key);
  }
  function up(e) {
    if (pointers.delete(e.pointerId)) onRelease(e.pointerId);
  }
  root.addEventListener('pointerdown', (e) => {
    const key = e.target.closest('.key');
    if (!key || e.button > 0) return;
    e.preventDefault();
    // Touch pointers stick to the first key unless released; we want slides.
    if (key.hasPointerCapture(e.pointerId)) key.releasePointerCapture(e.pointerId);
    pointers.set(e.pointerId, key);
    onPress(e.pointerId, Number(key.dataset.midi), depth(e, key), key);
  });
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  root.addEventListener('contextmenu', (e) => e.preventDefault());

  function keyButton(midi, code, props) {
    const node = el('button', { ...props, 'aria-label': noteName(midi) },
      el('kbd', { textContent: HINT(code) }),
      el('span', { textContent: midi % 12 === 0 ? noteName(midi) : '' }));
    node.dataset.midi = midi;
    // Enter on a focused key, for keyboard and screen reader users.
    node.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.repeat) return;
      onPress('enter', midi, 0.7, node);
      onRelease('enter');
    });
    if (!keys.has(midi)) keys.set(midi, []);
    keys.get(midi).push(node);
    return node;
  }

  function octave(low, codes, position) {
    const row = el('div', { class: `octave ${position}` });
    for (const semi of WHITE) row.append(keyButton(low + semi, codes[semi], { class: 'key white' }));
    for (const [semi, boundary] of BLACK) {
      row.append(keyButton(low + semi, codes[semi], { class: 'key black', style: `--at:${boundary}` }));
    }
    return row;
  }

  return {
    render(bank) {
      pointers.clear();
      keys = new Map();
      const low = lowestNote(bank);
      root.style.setProperty('--c', bank.color);
      root.replaceChildren(octave(low + 12, UPPER, 'upper'), octave(low, LOWER, 'lower'));
    },
    /** Light a key while it is held, or briefly when the sequencer plays it. */
    light(midi, on) {
      keys.get(midi)?.forEach((k) => k.classList.toggle('down', on));
    },
    flash(midi) {
      this.light(midi, true);
      setTimeout(() => this.light(midi, false), 130);
    },
  };
}
