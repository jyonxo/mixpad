// Mix & FX panel.
import { $, el, pressed } from './dom.js';
import { setPerfFilter } from '../engine.js';

export function createFxPanel(app) {
  const xy = $('#xy');
  const dot = $('#xyDot');
  let held = false;
  let active = false;

  function place(x, y) {
    dot.style.left = `${(x + 1) * 50}%`;
    dot.style.top = `${(1 - y) * 100}%`;
    if (app.graph()) setPerfFilter(app.graph(), x, y);
  }
  const move = (e) => {
    const box = xy.getBoundingClientRect();
    const clamp = (v) => Math.min(1, Math.max(0, v));
    place(clamp((e.clientX - box.left) / box.width) * 2 - 1, 1 - clamp((e.clientY - box.top) / box.height));
  };
  xy.addEventListener('pointerdown', (e) => { active = true; xy.setPointerCapture(e.pointerId); move(e); });
  xy.addEventListener('pointermove', (e) => active && move(e));
  for (const type of ['pointerup', 'pointercancel']) {
    xy.addEventListener(type, () => { active = false; if (!held) place(0, 0); });
  }
  $('#xyHold').addEventListener('click', () => {
    held = !held;
    pressed($('#xyHold'), held);
    if (!held) place(0, 0);
  });

  function render() {
    const { fx } = app.project;
    const slider = (label, prop, min, max, step, format) => {
      const output = el('output', { textContent: format(fx[prop]) });
      const input = el('input', {
        type: 'range', min, max, step, 'aria-label': label,
        oninput: (e) => { fx[prop] = Number(e.target.value); output.textContent = format(fx[prop]); app.changed(); },
      });
      input.value = fx[prop];
      return el('label', { class: 'control' }, label, output, input);
    };
    // Swing and volume are hidden from the header on small screens.
    const header = (label, id) => {
      const source = $(id);
      const output = el('output', { textContent: `${Math.round(source.value * 100)}%` });
      const input = el('input', {
        type: 'range', min: source.min, max: source.max, step: source.step, 'aria-label': label,
        oninput: (e) => {
          source.value = e.target.value;
          source.dispatchEvent(new Event('input'));
          output.textContent = `${Math.round(e.target.value * 100)}%`;
        },
      });
      input.value = source.value;
      return el('label', { class: 'control narrow-only' }, label, output, input);
    };
    $('#fxControls').replaceChildren(
      header('Swing', '#swing'),
      header('Master volume', '#master'),
      slider('Room size', 'reverbSize', 0.05, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
      slider('Echo time', 'delayDivision', 1, 8, 1, (v) => `${v}/16`),
      slider('Echo feedback', 'delayFeedback', 0, 0.85, 0.01, (v) => `${Math.round(v * 100)}%`),
    );
    $('#mixer').replaceChildren(...app.project.banks.map((bank) => {
      const toggle = (list, text) => {
        const button = el('button', {
          class: 'chip', textContent: text,
          onclick: () => {
            const ids = app.project[list];
            const i = ids.indexOf(bank.id);
            if (i >= 0) ids.splice(i, 1);
            else ids.push(bank.id);
            app.changed();
            render();
          },
        });
        pressed(button, app.project[list].includes(bank.id));
        return button;
      };
      return el('div', { class: 'strip', style: `--c:${bank.color}` },
        el('span', { textContent: bank.name }), toggle('mutes', 'Mute'), toggle('solos', 'Solo'));
    }));
  }

  return { render };
}
