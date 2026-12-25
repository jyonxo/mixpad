// A starter beat so the first press of Play makes music.
import { createProject } from './project.js';

export function demoProject() {
  const p = createProject('Demo Groove');
  p.tempo = 92;
  p.swing = 0.18;
  const add = (pat, bank, key, steps, vel = 0.9, len = 1) => {
    for (const step of steps) p.patterns[pat].notes.push({ step, bank, key, vel, len });
  };

  const beat = (pat) => {
    add(pat, 'drums', 0, [0, 7, 10], 1);
    add(pat, 'drums', 1, [4, 12], 0.9);
    add(pat, 'drums', 2, [0, 2, 4, 6, 8, 10, 12], 0.5);
    add(pat, 'drums', 2, [3, 11, 15], 0.25);
    add(pat, 'drums', 3, [14], 0.45);
  };
  // A: beat and bass
  beat(0);
  add(0, 'bass', 36, [0, 3], 0.9, 2);
  add(0, 'bass', 43, [7], 0.8, 1);
  add(0, 'bass', 39, [10], 0.9, 3);
  add(0, 'bass', 34, [14], 0.8, 2);

  // B: adds keys and a melody over two bars
  p.patterns[1].length = 32;
  beat(1);
  for (const n of [...p.patterns[1].notes]) p.patterns[1].notes.push({ ...n, step: n.step + 16 });
  add(1, 'drums', 12, [0], 0.5);
  add(1, 'bass', 36, [0, 3, 10], 0.9, 2);
  add(1, 'bass', 32, [16, 19, 26], 0.9, 2);
  for (const key of [60, 63, 67, 70]) add(1, 'keys', key, [0], 0.55, 14);
  for (const key of [56, 60, 63, 67]) add(1, 'keys', key, [16], 0.55, 14);
  add(1, 'lead', 79, [6], 0.6, 2);
  add(1, 'lead', 77, [8], 0.5, 2);
  add(1, 'lead', 75, [11], 0.55, 4);
  add(1, 'lead', 72, [22], 0.55, 2);
  add(1, 'lead', 74, [24], 0.5, 2);
  add(1, 'lead', 75, [28], 0.55, 4);

  p.song = [0, 0, 1, 1];
  return p;
}
