// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { addProject, createStore, deleteColumn, moveTask, putColumn, putTask, randomColor, replay } from './board.js';

const board = () => ({
  columns: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
  projects: [{ id: 'p', name: 'P', color: '#1d5fa8' }, { id: 'q', name: 'Q', color: '#237a36' }],
  tasks: [{ id: '1', title: 'un', columnId: 'a' }, { id: '2', title: 'deux', columnId: 'b' }],
});

// Fake GitHub: refuses a save made from a stale sha, like the real API.
function fakeRemote() {
  const remote = { board: board(), sha: 0 };
  return {
    remote,
    load: async () => structuredClone(remote),
    save: async (next, sha) => {
      if (sha !== remote.sha) throw Object.assign(new Error('conflict'), { status: 409 });
      remote.board = structuredClone(next);
      return ++remote.sha;
    },
  };
}
const noWait = async () => {};

test('moves a task before another one, or to the end', () => {
  assert.deepEqual(replay(board(), [moveTask('2', 'a', '1')]).tasks.map(t => t.id + t.columnId), ['2a', '1a']);
  assert.deepEqual(replay(board(), [moveTask('1', 'b')]).tasks.map(t => t.id + t.columnId), ['2b', '1b']);
});

test('renames and repositions a column', () => {
  assert.deepEqual(replay(board(), [putColumn({ id: 'a', name: 'Z' }, 1)]).columns.map(c => c.name), ['B', 'Z']);
});

test('keeps a column that still holds tasks', () => {
  assert.equal(replay(board(), [deleteColumn('a')]).columns.length, 2);
  assert.equal(replay(board(), [moveTask('1', 'b'), deleteColumn('a')]).columns.length, 1);
});

test('a task sent to a deleted column falls back to the first one', () => {
  assert.equal(replay(board(), [moveTask('1', 'gone')]).tasks.at(-1).columnId, 'a');
});

test('a task without a known project goes to the first one, others keep theirs', () => {
  const next = replay(board(), [putTask({ id: '1' }, { projectId: 'q' })]);
  assert.deepEqual(next.tasks.map(t => t.projectId), ['q', 'p']);
});

test('adding a project twice (retry) keeps one', () => {
  const add = addProject({ id: 'r', name: 'R', color: '#000000' });
  assert.equal(replay(board(), [add, add]).projects.length, 3);
});

test('a new project gets an unused color while there is one', () => {
  const projects = [];
  for (let i = 0; i < 10; i++) projects.push({ color: randomColor(projects) });
  assert.equal(new Set(projects.map(p => p.color)).size, 10);
  assert.ok(randomColor(projects));
});

test('two people editing at once lose nothing', async () => {
  const api = fakeRemote();
  const alice = createStore(api, () => {}, noWait);
  const bob = createStore(api, () => {}, noWait);
  await alice.sync();
  await bob.sync();
  await alice.change(moveTask('1', 'b'));
  await bob.change(putTask({ id: '1' }, { title: 'renommée' }));
  await bob.change(putTask({ id: '3', title: 'trois', columnId: 'a' }));
  const saved = Object.fromEntries(api.remote.board.tasks.map(t => [t.id, t]));
  assert.equal(saved[1].columnId, 'b');
  assert.equal(saved[1].title, 'renommée');
  assert.equal(saved[3].title, 'trois');
});

test('a failed save keeps the change and sends it on the next sync', async () => {
  const api = fakeRemote();
  const { save } = api;
  let state;
  const store = createStore(api, s => { state = s; }, noWait);
  await store.sync();
  api.save = async () => { throw new Error('offline'); };
  await store.change(moveTask('1', 'b'));
  assert.equal(state.unsaved, true);
  assert.equal(state.error.message, 'offline');
  api.save = save;
  await store.sync();
  assert.equal(state.unsaved, false);
  assert.equal(api.remote.board.tasks.find(t => t.id === '1').columnId, 'b');
});
