// Sequencer timing maths. Positions are measured in 16th-note steps.

export const stepSeconds = (tempo) => 60 / tempo / 4;

/** Swing delays every off-beat 16th by a fraction of a step. */
export function swungPosition(step, swing) {
  const whole = Math.floor(step);
  const frac = step - whole;
  const at = (s) => s + (s % 2 === 1 ? swing * 0.66 : 0);
  return at(whole) + frac * (at(whole + 1) - at(whole));
}

/**
 * Flatten a play order into a timeline: notes with absolute times in seconds.
 * `order` is a list of pattern indexes.
 */
export function timeline(project, order) {
  const sec = stepSeconds(project.tempo);
  const events = [];
  let offset = 0;
  for (const index of order) {
    const pattern = project.patterns[index];
    for (const n of pattern.notes) {
      events.push({
        ...n,
        time: (offset + swungPosition(n.step, project.swing)) * sec,
        duration: n.len * sec,
      });
    }
    offset += pattern.length;
  }
  events.sort((a, b) => a.time - b.time);
  return { events, duration: offset * sec };
}
