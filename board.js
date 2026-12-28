// Every change is a function replayed on the latest saved board, so a colleague's
// concurrent edits survive. Changes must be idempotent: a retry may replay them.

export const putTask = (task, changes = {}) => board => {
  const found = board.tasks.find(t => t.id === task.id);
  if (found) Object.assign(found, changes);
  else board.tasks.push({ ...task, ...changes });
};

export const moveTask = (id, columnId, beforeId) => board => {
  const from = board.tasks.findIndex(t => t.id === id);
  if (from < 0) return;
  const [task] = board.tasks.splice(from, 1);
  const before = board.tasks.findIndex(t => t.id === beforeId);
  board.tasks.splice(before < 0 ? board.tasks.length : before, 0, { ...task, columnId });
};

export const deleteTask = id => board => {
  board.tasks = board.tasks.filter(t => t.id !== id);
};

export const putColumn = (column, index) => board => {
  const from = board.columns.findIndex(c => c.id === column.id);
  if (from >= 0) board.columns.splice(from, 1);
  board.columns.splice(index, 0, column);
};

// Rechecked on replay: a colleague may have just added a task to the column.
export const canDeleteColumn = (board, id) =>
  board.columns.length > 1 && !board.tasks.some(t => t.columnId === id);

export const deleteColumn = id => board => {
  if (canDeleteColumn(board, id)) board.columns = board.columns.filter(c => c.id !== id);
};

// Dark enough for white text, and none close to the orange of "my tasks".
const COLORS = ['#1d5fa8', '#237a36', '#7a32b8', '#b82672', '#0b7285', '#66700f', '#7a4a21', '#3f3fa8', '#4a5a68', '#8a1c3b'];

// shortcut: past 10 projects colors repeat, extend COLORS if that gets confusing.
export function randomColor(projects) {
  const unused = COLORS.filter(color => !projects.some(p => p.color === color));
  const choices = unused.length ? unused : COLORS;
  return choices[Math.floor(Math.random() * choices.length)];
}

export const addProject = project => board => {
  if (!board.projects.some(p => p.id === project.id)) board.projects.push(project);
};

export function replay(board, changes) {
  const next = structuredClone(board);
  for (const change of changes) change(next);
  // A task whose column was deleted by someone else must stay visible.
  for (const task of next.tasks) {
    if (!next.columns.some(c => c.id === task.columnId)) task.columnId = next.columns[0].id;
    // Tasks created before projects existed have none.
    if (!next.projects.some(p => p.id === task.projectId)) task.projectId = next.projects[0].id;
  }
  return next;
}

// api.load() -> { board, sha }; api.save(board, sha) -> new sha, rejects with status 409 if sha is stale.
export function createStore(api, onUpdate, wait = ms => new Promise(r => setTimeout(r, ms))) {
  let remote = null;
  let busy = false;
  let error = null;
  const pending = [];

  const notify = () => onUpdate({
    board: remote && replay(remote.board, pending),
    unsaved: pending.length > 0,
    error,
  });

  async function sync() {
    if (busy) return;
    busy = true;
    error = null;
    try {
      if (!remote || !pending.length) remote = await api.load();
      let conflicts = 0;
      while (pending.length) {
        const count = pending.length;
        const board = replay(remote.board, pending);
        try {
          remote = { board, sha: await api.save(board, remote.sha) };
          pending.splice(0, count);
          conflicts = 0;
        } catch (e) {
          if (e.status !== 409 || ++conflicts > 5) throw e;
          await wait(300 * conflicts);
          remote = await api.load();
        }
      }
    } catch (e) {
      error = e;
    }
    busy = false;
    notify();
  }

  return {
    sync,
    change(op) {
      pending.push(op);
      notify();
      return sync();
    },
  };
}
