// Undo and redo over whole-project snapshots (JSON strings). Every change goes
// through record(), so nothing can be edited without being undoable.

const GROUP_MS = 1000;

export function createHistory(limit = 100, now = () => Date.now()) {
  let past = [];
  let future = [];
  let current = null;
  let group = null;
  let groupAt = 0;

  return {
    reset(state) {
      past = [];
      future = [];
      current = state;
      group = null;
    },
    /**
     * `label` describes the edit. Edits sharing a `key` in quick succession (a
     * slider drag) undo as one step; a "take:" key groups however long it lasts.
     */
    record(state, label, key = null) {
      if (state === current) return;
      const merge = key !== null && key === group && !future.length
        && (key.startsWith('take:') || now() - groupAt < GROUP_MS);
      if (!merge) {
        past.push({ state: current, label });
        if (past.length > limit) past.shift();
        future = [];
      }
      current = state;
      group = key;
      groupAt = now();
    },
    /** Both return { state, label }, or null when there is nothing to do. */
    undo() {
      const step = past.pop();
      if (!step) return null;
      future.push({ state: current, label: step.label });
      current = step.state;
      group = null;
      return step;
    },
    redo() {
      const step = future.pop();
      if (!step) return null;
      past.push({ state: current, label: step.label });
      current = step.state;
      group = null;
      return step;
    },
    get undoLabel() { return past.at(-1)?.label ?? null; },
    get redoLabel() { return future.at(-1)?.label ?? null; },
  };
}
