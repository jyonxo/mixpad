// A list of every instrument, one tap from the pads.
import { $, el, pressed, toast } from './dom.js';
import { INSTRUMENTS } from '../dsp.js';
import { homeBank, bankTitle, EXTRA_TABS } from '../kits.js';
import { addTab, countNotes } from '../project.js';
import { ask } from './ask.js';

// Natural instruments first: they are what people look for by name.
const GROUPS = ['Keys', 'Strings', 'Winds', 'Guitar', 'Pluck', 'Mallet', 'Bass', 'Synth', 'Pads'];

export function createInstrumentPicker(app) {
  const dialog = $('#instruments');
  const search = $('#instrumentSearch');

  const tabOf = (id) => {
    const holds = (b) => b.kind === 'melodic' && b.instrument === id;
    return holds(app.bank()) ? app.bank() : app.project.banks.find(holds);
  };

  function show(bank) {
    app.showBank(app.project.banks.findIndex((b) => b.id === bank.id));
    app.audition();
    toast(`${bankTitle(bank)} is on your tabs`);
  }

  async function choose(id) {
    const { name, group } = INSTRUMENTS[id];
    dialog.close();
    const existing = tabOf(id);
    if (existing) return show(existing);

    const home = app.project.banks.find((b) => b.id === homeBank(id, group));
    const current = bankTitle(home);
    const notes = countNotes(app.project, home.id);
    const room = app.project.banks.filter((b) => b.extra).length < EXTRA_TABS;
    const choice = await ask({
      title: `Where should ${name} go?`,
      lines: [
        room ? `New tab adds ${name} and keeps ${current} where it is.` : `You already have ${EXTRA_TABS} added tabs, which is the most.`,
        `Replace puts ${name} on the ${current} tab instead.${notes ? ` Its ${notes} recorded ${notes === 1 ? 'note' : 'notes'} will play as ${name}.` : ''}`,
      ],
      choices: [
        { value: 'replace', label: `Replace ${current}`, primary: !room },
        ...(room ? [{ value: 'new', label: 'New tab', primary: true }] : []),
      ],
    });
    if (!choice) return;
    let bank = home;
    if (choice === 'new') bank = addTab(app.project, id);
    else bank.instrument = id;
    app.changed(choice === 'new' ? `Add a ${name} tab` : `Replace ${current} with ${name}`);
    show(bank);
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const sections = GROUPS.flatMap((group) => {
      const buttons = Object.entries(INSTRUMENTS)
        .filter(([, i]) => i.group === group && `${i.name} ${group}`.toLowerCase().includes(query))
        .map(([id, i]) => {
          const button = el('button', { class: 'chip', textContent: i.name, onclick: () => choose(id) });
          pressed(button, Boolean(tabOf(id)));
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
