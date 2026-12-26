// A list of every instrument, one tap from the pads.
import { $, el, pressed, toast } from './dom.js';
import { INSTRUMENTS } from '../dsp.js';
import { homeBank } from '../kits.js';

// Natural instruments first: they are what people look for by name.
const GROUPS = ['Keys', 'Strings', 'Winds', 'Guitar', 'Pluck', 'Mallet', 'Bass', 'Synth', 'Pads'];

export function createInstrumentPicker(app) {
  const dialog = $('#instruments');
  const search = $('#instrumentSearch');

  function choose(id) {
    const { name, group } = INSTRUMENTS[id];
    const index = app.project.banks.findIndex((b) => b.id === homeBank(id, group));
    const bank = app.project.banks[index];
    dialog.close();
    app.showBank(index);
    if (bank.instrument !== id) {
      bank.instrument = id;
      app.changed(`Load ${name} on ${bank.name}`);
      app.showBank(index);
    }
    app.audition();
    toast(`${name} is on the ${bank.name} pads`);
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const loaded = new Set(app.project.banks.map((b) => b.instrument && `${b.id}:${b.instrument}`));
    const sections = GROUPS.flatMap((group) => {
      const buttons = Object.entries(INSTRUMENTS)
        .filter(([, i]) => i.group === group && `${i.name} ${group}`.toLowerCase().includes(query))
        .map(([id, i]) => {
          const button = el('button', { class: 'chip', textContent: i.name, onclick: () => choose(id) });
          pressed(button, loaded.has(`${homeBank(id, group)}:${id}`));
          return button;
        });
      return buttons.length ? [el('h3', { textContent: group }), el('div', { class: 'row' }, ...buttons)] : [];
    });
    $('#instrumentList').replaceChildren(...(sections.length ? sections : [el('p', { class: 'muted', textContent: 'No instrument by that name.' })]));
  }
  search.addEventListener('input', render);

  return {
    open() {
      search.value = '';
      render();
      dialog.showModal();
      dialog.scrollTop = 0;
    },
  };
}
