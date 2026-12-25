// A "here is what will happen, are you sure?" dialog.
import { $, el } from './dom.js';

/**
 * Resolves with the chosen value, or null if cancelled.
 * choices: [{ value, label, primary }]
 */
export function ask({ title, lines, choices }) {
  const dialog = $('#confirm');
  $('#confirmTitle').textContent = title;
  $('#confirmText').replaceChildren(...lines.map((text) => el('p', { textContent: text })));
  return new Promise((resolve) => {
    const finish = (value) => {
      dialog.onclose = null;
      if (dialog.open) dialog.close();
      resolve(value);
    };
    $('#confirmChoices').replaceChildren(
      el('button', { class: 'chip', textContent: 'Cancel', onclick: () => finish(null), autofocus: true }),
      ...choices.map((c) => el('button', {
        class: `chip${c.primary ? ' primary' : ''}`, textContent: c.label, onclick: () => finish(c.value),
      })),
    );
    dialog.onclose = () => finish(null); // Escape
    dialog.showModal();
  });
}
