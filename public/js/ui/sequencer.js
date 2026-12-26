// Step grid, pattern slots and song chain.
import { $, el, pressed, toast } from './dom.js';
import { ask } from './ask.js';
import { noteName, bankTitle } from '../kits.js';
import { toggleNote, setLength, mergePattern, isAudible, PATTERN_NAMES } from '../project.js';

export function createSequencer(app) {
  let page = 0;
  let clipboard = null;
  let cells = []; // cells[step on page] -> elements in that column
  const { transport } = app;
  const pattern = () => app.project.patterns[transport.pattern];
  const compact = matchMedia('(max-width: 520px), (max-height: 520px) and (orientation: landscape)');
  const perPage = () => (compact.matches ? 8 : 16);

  function voices() {
    const seen = new Map();
    const add = (bankId, key) => {
      const bank = app.project.banks.find((b) => b.id === bankId);
      seen.set(`${bankId}:${key}`, { bank, key });
    };
    for (const n of pattern().notes) add(n.bank, n.key);
    const selected = app.selectedVoice();
    add(selected.bank, selected.key);
    const bankOrder = app.project.banks.map((b) => b.id);
    return [...seen.values()].sort((a, b) =>
      bankOrder.indexOf(a.bank.id) - bankOrder.indexOf(b.bank.id) || (a.bank.kind === 'drum' ? a.key - b.key : b.key - a.key));
  }

  function renderPatterns() {
    $('#patterns').replaceChildren(...app.project.patterns.map((p, i) => {
      const button = el('button', {
        textContent: PATTERN_NAMES[i],
        class: [p.notes.length ? 'has' : '', transport.queued === i ? 'queued' : ''].join(' '),
        onclick: () => { transport.select(i); page = 0; render(); },
      });
      pressed(button, i === transport.pattern);
      return button;
    }));
  }

  function channelButton(list, id, text, label) {
    const button = el('button', {
      class: `${list === 'solos' ? 'solo' : 'mute'}`, textContent: text, 'aria-label': label,
      onclick: () => app.toggleChannel(list, id),
    });
    pressed(button, app.project[list].includes(id));
    return button;
  }

  /** Heading that solos or mutes a whole instrument. */
  function heading(bank) {
    const silent = app.project.mutes.includes(bank.id)
      || (app.project.solos.length && !app.project.solos.some((id) => id.split(':')[0] === bank.id));
    return el('div', { class: `group${silent ? ' silent' : ''}`, style: `--c:${bank.color}` },
      el('b', { textContent: bankTitle(bank) }),
      channelButton('solos', bank.id, 'Solo', `Solo ${bankTitle(bank)}`),
      channelButton('mutes', bank.id, 'Mute', `Mute ${bankTitle(bank)}`));
  }

  function renderGrid() {
    const p = pattern();
    const size = perPage();
    const pages = p.length / size;
    page = Math.min(page, pages - 1);
    $('#pages').replaceChildren(...(pages > 1 ? Array.from({ length: pages }, (_, i) => {
      // A page is a whole bar, or half of one on small screens.
      const name = size === 16 ? `Bar ${i + 1}` : `${Math.floor(i / 2) + 1}${i % 2 ? 'b' : 'a'}`;
      const button = el('button', { textContent: name, 'aria-label': `Steps ${i * size + 1} to ${(i + 1) * size}`, onclick: () => { page = i; renderGrid(); } });
      pressed(button, i === page);
      return button;
    }) : []));

    cells = Array.from({ length: size }, () => []);
    const selected = app.selectedVoice();
    let group = null;
    const rows = voices().flatMap(({ bank, key }) => {
      const label = bank.kind === 'drum' ? bank.pads[key].name : `${bankTitle(bank)} ${noteName(key)}`;
      const name = el('div', { class: 'name' }, el('span', { textContent: label, onclick: () => app.playVoice(bank.id, key) }));
      // Drum sounds are channels of their own; a melody's notes share one.
      if (bank.kind === 'drum') {
        name.append(
          channelButton('solos', `${bank.id}:${key}`, 'S', `Solo ${label}`),
          channelButton('mutes', `${bank.id}:${key}`, 'M', `Mute ${label}`));
      }
      const row = el('div', {
        class: `track${selected.bank === bank.id && selected.key === key ? ' selected' : ''}${isAudible(app.project, bank.id, key) ? '' : ' silent'}`,
        style: `--c:${bank.color}`,
      }, name);
      const notes = p.notes.filter((n) => n.bank === bank.id && n.key === key);
      for (let i = 0; i < size; i++) {
        const step = page * size + i;
        const note = notes.find((n) => Math.floor(n.step + 1e-6) === step);
        const tail = !note && notes.some((n) => step > n.step && step < n.step + n.len);
        const cell = el('button', {
          class: `cell${i % 4 === 0 ? ' beat' : ''}${note ? ' on' : ''}${tail ? ' tail' : ''}`,
          'aria-label': `${label} step ${step + 1}`,
          onclick: () => toggle(bank.id, key, step),
        });
        if (note) cell.style.setProperty('--v', (0.25 + note.vel * 0.75).toFixed(2));
        if (note?.tune) cell.textContent = `${note.tune > 0 ? '+' : ''}${note.tune}`;
        pressed(cell, Boolean(note));
        cells[i].push(cell);
        row.append(cell);
      }
      if (group === bank.id) return [row];
      group = bank.id;
      return [heading(bank), row];
    });
    // Beat ruler: shows which bar and beat is playing, even when scrolled down.
    const bar = Math.floor((page * size) / 16) + 1;
    const ruler = el('div', { class: 'ruler' }, el('span', { textContent: `Bar ${bar} of ${p.length / 16}` }));
    for (let i = 0; i < size; i++) {
      const step = page * size + i;
      const tick = el('i', { class: step % 4 === 0 ? 'beat' : '', textContent: step % 4 === 0 ? `${((step % 16) / 4) + 1}` : '·' });
      cells[i].push(tick);
      ruler.append(tick);
    }
    $('#grid').replaceChildren(ruler, ...rows);
    lastColumn = null; // the new cells pick up the playhead on the next frame
  }

  function toggle(bank, key, step) {
    const added = toggleNote(pattern(), bank, key, step, Number($('#brushVel').value));
    if (added) {
      added.len = Number($('#brushLen').value);
      if (!transport.playing) app.playVoice(bank, key, added.vel);
    }
    app.changed(added ? 'Add note' : 'Remove note');
    render();
  }

  function render() {
    renderPatterns();
    $('#length').value = pattern().length;
    $('#pasteBtn').disabled = !clipboard;
    $('#pasteBtn').textContent = clipboard ? `Paste ${PATTERN_NAMES[clipboard.from]}` : 'Paste';
    renderGrid();
  }

  function renderSong() {
    const { song } = app.project;
    pressed($('#songModeBtn'), transport.songMode);
    $('#songAdd').replaceChildren(...[...PATTERN_NAMES].map((name, i) => el('button', {
      class: 'chip', textContent: `+ ${name}`,
      onclick: () => { song.push(i); app.changed(`Add ${name} to song`); renderSong(); },
    })));
    const move = (from, to) => {
      if (to < 0 || to >= song.length) return;
      song.splice(to, 0, ...song.splice(from, 1));
      app.changed('Reorder song');
      renderSong();
    };
    $('#songList').replaceChildren(...song.map((index, i) => el('li', {},
      el('button', { textContent: '‹', 'aria-label': 'Move earlier', onclick: () => move(i, i - 1) }),
      el('b', { textContent: PATTERN_NAMES[index] }),
      el('button', { textContent: '›', 'aria-label': 'Move later', onclick: () => move(i, i + 1) }),
      el('button', { textContent: '✕', 'aria-label': 'Remove', onclick: () => { song.splice(i, 1); app.changed(`Remove ${PATTERN_NAMES[index]} from song`); renderSong(); } }),
    )));
  }

  /** Highlight the playhead. `position` is null when stopped. */
  let shown = null;
  let lastPattern = transport.pattern;
  let lastColumn = null;
  function frame(position) {
    if (transport.pattern !== lastPattern) {
      lastPattern = transport.pattern;
      page = 0;
      render();
    }
    const step = position ? Math.floor(position.step) : null;
    const here = position && position.pattern === transport.pattern && step < pattern().length;
    if (here && Math.floor(step / perPage()) !== page) {
      page = Math.floor(step / perPage());
      renderGrid();
    }
    const column = here ? cells[step % perPage()] : null;
    const playingPage = here ? Math.floor(step / perPage()) : null;
    [...$('#pages').children].forEach((b, i) => b.classList.toggle('playing', i === playingPage));
    if (column !== lastColumn) {
      lastColumn?.forEach((c) => c.classList.remove('now'));
      column?.forEach((c) => c.classList.add('now'));
      lastColumn = column;
    }
    const songAt = position && transport.songMode ? position.songPos : null;
    if (songAt !== shown) {
      $('#songList').children[shown]?.classList.remove('now');
      $('#songList').children[songAt]?.classList.add('now');
      shown = songAt;
    }
  }

  compact.addEventListener('change', () => { page = 0; renderGrid(); });
  // Anything that removes notes says what it will do and asks first. The target
  // is captured before asking: song mode can move on while the dialog is open.
  const count = (notes) => `${notes} ${notes === 1 ? 'note' : 'notes'}`;
  const bars = (length) => `${length / 16} ${length === 16 ? 'bar' : 'bars'}`;
  const UNDO_HINT = 'You can undo this with ↶.';

  function apply(label) {
    app.changed(label);
    render();
    toast(`${label}. ↶ undoes it.`);
  }

  $('#length').addEventListener('change', async (e) => {
    const target = pattern();
    const name = PATTERN_NAMES[transport.pattern];
    const length = Number(e.target.value);
    const lost = target.notes.filter((n) => n.step >= length).length;
    if (lost && !await ask({
      title: `Shorten pattern ${name}?`,
      lines: [`It goes from ${bars(target.length)} to ${bars(length)}, which removes ${count(lost)} from the end.`, UNDO_HINT],
      choices: [{ value: true, label: 'Shorten', primary: true }],
    })) return render();
    setLength(target, length);
    apply(`Set ${name} to ${bars(length)}`);
  });

  $('#copyBtn').addEventListener('click', () => {
    if (!pattern().notes.length) return toast('This pattern is empty, so there is nothing to copy.');
    clipboard = { from: transport.pattern, length: pattern().length, notes: structuredClone(pattern().notes) };
    render();
    toast(`Copied ${PATTERN_NAMES[clipboard.from]}. Pick another pattern, then press Paste.`);
  });

  $('#pasteBtn').addEventListener('click', async () => {
    const source = structuredClone(clipboard);
    const index = transport.pattern;
    const target = app.project.patterns[index];
    const from = PATTERN_NAMES[source.from];
    const to = PATTERN_NAMES[index];
    const has = target.notes.length;
    const longest = Math.max(source.length, target.length);
    const lines = [`Copied pattern ${from} has ${count(source.notes.length)} over ${bars(source.length)}.`];
    if (has) {
      lines.push(`Pattern ${to} already has ${count(has)} over ${bars(target.length)}.`,
        `Add keeps everything in ${to} and layers ${from} on top.${source.length !== target.length ? ` The shorter one repeats to fill ${bars(longest)}.` : ''}`,
        `Replace deletes what is in ${to} and puts ${from} there instead.`);
    } else {
      lines.push(`Pattern ${to} is empty, so it becomes a copy of ${from}.`);
    }
    const choice = await ask({
      title: `Paste ${from} into ${to}?`,
      lines: [...lines, UNDO_HINT],
      choices: has
        ? [{ value: 'replace', label: `Replace ${to}` }, { value: 'add', label: `Add to ${to}`, primary: true }]
        : [{ value: 'replace', label: 'Paste', primary: true }],
    });
    if (!choice) return;
    if (choice === 'add') {
      mergePattern(target, source);
      apply(`Add ${from} to ${to}`);
    } else {
      Object.assign(target, { length: source.length, notes: source.notes });
      apply(has ? `Replace ${to} with ${from}` : `Paste ${from} into ${to}`);
    }
  });

  $('#clearBtn').addEventListener('click', async () => {
    const target = pattern();
    const name = PATTERN_NAMES[transport.pattern];
    if (!target.notes.length) return toast(`Pattern ${name} is already empty.`);
    if (!await ask({
      title: `Clear pattern ${name}?`,
      lines: [`This removes all ${count(target.notes.length)} in it. Other patterns stay as they are.`, UNDO_HINT],
      choices: [{ value: true, label: `Clear ${name}`, primary: true }],
    })) return;
    target.notes = [];
    apply(`Clear ${name}`);
  });

  $('#clearRowBtn').addEventListener('click', async () => {
    const target = pattern();
    const name = PATTERN_NAMES[transport.pattern];
    const { bank: bankId, key } = app.selectedVoice();
    const bank = app.project.banks.find((b) => b.id === bankId);
    const row = bank.kind === 'drum' ? bank.pads[key].name : `${bankTitle(bank)} ${noteName(key)}`;
    const mine = (n) => n.bank === bankId && n.key === key;
    const lost = target.notes.filter(mine).length;
    if (!lost) return toast(`${row} has no notes in pattern ${name}.`);
    if (!await ask({
      title: `Clear the ${row} row?`,
      lines: [`This removes ${count(lost)} of ${row} from pattern ${name}. Other rows stay.`, UNDO_HINT],
      choices: [{ value: true, label: 'Clear row', primary: true }],
    })) return;
    target.notes = target.notes.filter((n) => !mine(n));
    apply(`Clear ${row} in ${name}`);
  });

  $('#songModeBtn').addEventListener('click', () => {
    if (!transport.songMode && !app.project.song.length) return toast('Add some patterns to the song first.');
    const was = transport.playing;
    if (was) transport.stop();
    transport.songMode = !transport.songMode;
    renderSong();
    if (was) app.play();
  });
  $('#songClearBtn').addEventListener('click', async () => {
    const { length } = app.project.song;
    if (!length) return toast('The song is already empty.');
    if (!await ask({
      title: 'Clear the song?',
      lines: [`This empties the chain of ${length} patterns. The patterns themselves are not touched.`, UNDO_HINT],
      choices: [{ value: true, label: 'Clear song', primary: true }],
    })) return;
    app.project.song = [];
    transport.songMode = false;
    app.changed('Clear song');
    renderSong();
  });

  return { render, renderSong, frame };
}
