// Project menu: saved projects, import and export.
import { $, el, toast } from './dom.js';
import { userSamples } from '../engine.js';
import { createProject, normalizeProject, usedSamples, PATTERN_NAMES } from '../project.js';
import { demoProject } from '../demo.js';
import { listProjects, deleteProject, saveSample, newId } from '../storage.js';
import { encodeWav, decodeWav, toBase64, fromBase64 } from '../wav.js';
import { renderWav } from '../render.js';
import { toMidi } from '../midifile.js';

const fileName = (name) => name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'mixpad';

export function createFiles(app) {
  const dialog = $('#menu');
  const download = $('#download');
  let ready = null;

  // Saving needs its own tap: iOS only opens the share sheet from a gesture,
  // and rendering takes long enough to lose the original one.
  function offer(blob, name) {
    ready = new File([blob], name, { type: blob.type });
    download.querySelector('span').textContent = `${name} · ${(blob.size / 1024).toFixed(0)} KB`;
    download.hidden = false;
    download.scrollIntoView({ block: 'nearest' });
  }
  download.querySelector('button').addEventListener('click', async () => {
    const touch = matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare?.({ files: [ready] })) {
      try {
        await navigator.share({ files: [ready] });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(ready);
    const link = el('a', { href: url, download: ready.name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });

  async function renderList() {
    const records = await listProjects().catch(() => []);
    $('#projectList').replaceChildren(...records.map((r) => el('li', { class: r.id === app.projectId ? 'current' : '' },
      el('button', { textContent: r.data.name, onclick: async () => { await app.open(r.data, r.id); renderList(); } }),
      el('small', { class: 'muted', textContent: new Date(r.updated).toLocaleDateString() }),
      el('button', {
        class: 'chip', textContent: 'Delete', disabled: r.id === app.projectId,
        onclick: async () => {
          if (!confirm(`Delete "${r.data.name}"? This cannot be undone.`)) return;
          await deleteProject(r.id);
          renderList();
        },
      }),
    )));
    $('#nameInput').value = app.project.name;
  }

  function exportProject() {
    const samples = usedSamples(app.project).flatMap((id) => {
      const s = userSamples.get(id);
      return s ? [{ id, name: s.name, wav: toBase64(encodeWav([s.data], s.rate)) }] : [];
    });
    const json = JSON.stringify({ ...app.project, samples });
    offer(new Blob([json], { type: 'application/json' }), `${fileName(app.project.name)}.mixpad.json`);
  }

  async function importProject(file) {
    if (file.size > 60 * 1024 * 1024) throw new Error('That file is too large to be a MixPad project.');
    let raw;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      throw new Error('That file is not a MixPad project.');
    }
    const project = normalizeProject(raw);
    for (const s of Array.isArray(raw.samples) ? raw.samples.slice(0, 64) : []) {
      if (!/^[\w-]+$/.test(s?.id)) continue;
      const sample = { id: s.id, name: String(s.name).slice(0, 60), ...decodeWav(fromBase64(s.wav)) };
      userSamples.set(sample.id, sample);
      await saveSample(sample);
    }
    await app.open(project, newId());
  }

  const order = (song) => {
    if (!song) return [app.transport.pattern];
    if (!app.project.song.length) throw new Error('The song is empty. Add patterns on the Song tab.');
    return app.project.song;
  };

  async function exportWav(song) {
    const list = order(song);
    if (!list.some((i) => app.project.patterns[i].notes.length)) throw new Error('There are no notes to export yet.');
    toast('Rendering audio…');
    const blob = await renderWav(app.project, list);
    const suffix = song ? 'song' : PATTERN_NAMES[app.transport.pattern];
    offer(blob, `${fileName(app.project.name)}-${suffix}.wav`);
  }

  function exportMidi() {
    const list = app.project.song.length && app.transport.songMode ? app.project.song : [app.transport.pattern];
    offer(new Blob([toMidi(app.project, list)], { type: 'audio/midi' }), `${fileName(app.project.name)}.mid`);
  }

  const actions = {
    new: () => app.open(createProject('New Beat'), newId()),
    demo: () => app.open(demoProject(), newId()),
    duplicate: () => app.open({ ...structuredClone(app.project), name: `${app.project.name} copy`.slice(0, 60) }, newId()),
    import: () => $('#projectFile').click(),
    export: exportProject,
    'wav-pattern': () => exportWav(false),
    'wav-song': () => exportWav(true),
    midi: exportMidi,
    'midi-in': () => app.connectMidi(),
  };
  dialog.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    try {
      await actions[act]();
      if (['new', 'demo', 'duplicate'].includes(act)) await renderList();
    } catch (error) {
      toast(error.message, 4000);
    }
  });
  $('#projectFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      await importProject(file);
      await renderList();
      toast('Project imported');
    } catch (error) {
      toast(error.message, 4000);
    }
  });
  $('#nameInput').addEventListener('change', async (e) => {
    app.project.name = e.target.value.trim() || 'Untitled';
    app.changed('Rename project');
    await app.save();
    renderList();
  });

  return {
    open() {
      download.hidden = true;
      dialog.showModal();
      app.save().then(renderList);
    },
  };
}
