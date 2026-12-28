import { addProject, canDeleteColumn, createStore, deleteColumn, deleteTask, moveTask, putColumn, putTask, randomColor } from './board.js';

const OWNER = 'Navial';
const DATA_REPO = 'Kanban-Axis-DB';
const REPO_PATH = `/repos/${OWNER}/${DATA_REPO}`;
const FILE_PATH = `${REPO_PATH}/contents/board.json`;
const TOKEN_KEY = 'kanban-axis-token';
const HIDDEN_KEY = 'kanban-axis-hidden-projects';
const REFRESH_MS = 30_000;

const $ = selector => document.querySelector(selector);

let token = localStorage.getItem(TOKEN_KEY);
let me = null;
let people = [];
// Hidden rather than shown, so a project added by a colleague appears by itself.
let hidden = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
let board = null;
let unsaved = false;
let dragId = null;
let rendered = '';

// --- GitHub ---

async function github(path, options = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...options,
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw Object.assign(new Error(`GitHub ${response.status}`), { status: response.status });
  return response.json();
}

const encode = text => btoa(Array.from(new TextEncoder().encode(text), b => String.fromCharCode(b)).join(''));
const decode = base64 => new TextDecoder().decode(Uint8Array.from(atob(base64), c => c.charCodeAt(0)));

const store = createStore({
  // shortcut: GitHub returns no content above 1 MB (thousands of tasks), then archive old tasks or read the raw blob.
  async load() {
    const file = await github(FILE_PATH);
    return { board: JSON.parse(decode(file.content)), sha: file.sha };
  },
  async save(next, sha) {
    const body = JSON.stringify({ message: 'Mise à jour du tableau', content: encode(JSON.stringify(next, null, 2)), sha });
    return (await github(FILE_PATH, { method: 'PUT', body })).content.sha;
  },
}, update);

function explain(error) {
  if (error.status === 401) return 'Jeton refusé ou expiré.';
  if (error.status === 403) return 'GitHub refuse l’accès : droits du jeton insuffisants ou limite de requêtes atteinte.';
  if (error.status === 404) return `Dépôt ${DATA_REPO} inaccessible : vérifie ton invitation et les droits du jeton.`;
  if (error.status) return `Erreur GitHub ${error.status}.`;
  return 'GitHub est injoignable.';
}

// --- Rendering ---

function update(state) {
  board = state.board;
  unsaved = state.unsaved;
  const status = $('#status');
  status.classList.toggle('error', Boolean(state.error));
  status.textContent = state.error
    ? `${unsaved ? 'Modifications non enregistrées. ' : ''}${explain(state.error)}`
    : unsaved ? 'Enregistrement…' : 'Enregistré';
  $('#retry').hidden = !state.error;
  if (state.error?.status === 401) showLogin(explain(state.error));
  render();
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function render() {
  // Rebuilding the cards would cancel a drag in progress; dragend renders again.
  if (!board || dragId) return;
  const snapshot = JSON.stringify([board, hidden]);
  if (snapshot === rendered) return;
  rendered = snapshot;

  const focusedId = document.activeElement?.dataset.id;
  const scroll = Object.fromEntries([...document.querySelectorAll('.lane')].map(l => [l.dataset.column, l.querySelector('.cards').scrollTop]));
  renderProjects();
  const addColumn = el('button', { id: 'addColumn', textContent: '+ Ajouter une catégorie', onclick: () => openColumn() });
  $('#board').replaceChildren(...board.columns.map(renderColumn), addColumn);
  for (const lane of document.querySelectorAll('.lane')) lane.querySelector('.cards').scrollTop = scroll[lane.dataset.column] ?? 0;
  if (focusedId) document.querySelector(`[data-id="${CSS.escape(focusedId)}"]`)?.focus();
}

function projectPill(project) {
  const pill = el('span', { className: 'project', textContent: project.name, title: project.name });
  pill.style.backgroundColor = project.color;
  return pill;
}

function renderProjects() {
  const shown = board.projects.filter(p => !hidden.includes(p.id));
  $('#projectButton').textContent = `Projets : ${shown.length === board.projects.length ? 'tous' : shown.map(p => p.name).join(', ') || 'aucun'}`;
  $('#projectList').replaceChildren(...board.projects.map(project => {
    const box = el('input', { type: 'checkbox', checked: shown.includes(project), onchange: () => showProject(project.id, box.checked) });
    box.dataset.id = project.id;
    return el('label', {}, box, projectPill(project));
  }));
}

function showProject(id, visible) {
  hidden = hidden.filter(h => h !== id);
  if (!visible) hidden.push(id);
  localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
  render();
}

function renderColumn(column) {
  const tasks = board.tasks.filter(t => t.columnId === column.id && !hidden.includes(t.projectId));
  const lane = el('section', { className: 'lane', ariaLabel: column.name },
    el('h2', {}, el('button', { title: 'Modifier la catégorie', onclick: () => openColumn(column) },
      column.name, el('span', { className: 'count', textContent: tasks.length }))),
    el('div', { className: 'cards' }, ...tasks.map(renderCard)),
    el('button', { textContent: '+ Ajouter une tâche', onclick: () => openTask(null, column.id) }));
  lane.dataset.column = column.id;

  lane.ondragover = event => {
    if (!dragId) return;
    event.preventDefault();
    clearDropMarks();
    const before = cardBelow(lane, event.clientY);
    (before ?? lane).classList.add(before ? 'drop-before' : 'drop-end');
  };
  lane.ondrop = event => {
    if (!dragId) return;
    event.preventDefault();
    const id = dragId;
    dragId = null;
    clearDropMarks();
    store.change(moveTask(id, column.id, cardBelow(lane, event.clientY)?.dataset.id));
  };
  return lane;
}

function renderCard(task) {
  const mine = task.assignee === me;
  const card = el('div', { className: mine ? 'card mine' : 'card', role: 'button', tabIndex: 0, draggable: true },
    el('div', { className: 'top' },
      el('div', { className: 'title', textContent: task.title }),
      projectPill(board.projects.find(p => p.id === task.projectId))),
    el('div', { className: 'description', textContent: task.description }),
    el('div', { className: 'assignee', textContent: mine ? `${task.assignee} (moi)` : task.assignee }));
  card.dataset.id = task.id;
  card.onclick = () => openTask(task);
  card.onkeydown = event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    openTask(task);
  };
  card.ondragstart = event => {
    dragId = task.id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', task.title);
    card.classList.add('dragging');
  };
  card.ondragend = () => {
    dragId = null;
    card.classList.remove('dragging');
    clearDropMarks();
    render();
  };
  return card;
}

const cardBelow = (lane, y) => [...lane.querySelectorAll('.card:not(.dragging)')].find(card => {
  const box = card.getBoundingClientRect();
  return y < box.top + box.height / 2;
});

function clearDropMarks() {
  for (const node of document.querySelectorAll('.drop-before, .drop-end')) node.classList.remove('drop-before', 'drop-end');
}

// --- Dialogs ---

function openDialog(dialog, onSave, onDelete) {
  const form = dialog.querySelector('form');
  form.onsubmit = event => {
    event.preventDefault();
    if (onSave(Object.fromEntries(new FormData(form))) !== false) dialog.close();
  };
  dialog.querySelector('.cancel').onclick = () => dialog.close();
  const remove = dialog.querySelector('.delete');
  remove.hidden = !onDelete;
  remove.onclick = () => {
    if (!confirm('Supprimer définitivement ?')) return;
    onDelete();
    dialog.close();
  };
  dialog.showModal();
}

// A title made of spaces passes the "required" check.
function rejectBlank(input) {
  input.setCustomValidity(input.value.trim() ? '' : 'Ce champ est obligatoire.');
  input.oninput = () => input.setCustomValidity('');
  return !input.reportValidity();
}

function openTask(task, columnId = task?.columnId) {
  const dialog = $('#taskDialog');
  const fields = dialog.querySelector('form').elements;
  const current = task ?? { title: '', description: '', assignee: me, columnId, projectId: (board.projects.find(p => !hidden.includes(p.id)) ?? board.projects[0]).id };
  // A former colleague stays selectable on the tasks they still own.
  const names = [...new Set([...people, current.assignee])];
  $('#taskHeading').textContent = task ? 'Modifier la tâche' : 'Nouvelle tâche';
  fields.assignee.replaceChildren(...names.map(name => new Option(name === me ? `${name} (moi)` : name, name)));
  fields.columnId.replaceChildren(...board.columns.map(c => new Option(c.name, c.id)));
  fields.projectId.replaceChildren(...board.projects.map(p => new Option(p.name, p.id)));
  for (const name of ['title', 'description', 'projectId', 'assignee', 'columnId']) fields[name].value = current[name];

  openDialog(dialog, values => {
    if (rejectBlank(fields.title)) return false;
    values.title = values.title.trim();
    // Otherwise a task saved into a hidden project would seem to vanish.
    if (values.projectId !== task?.projectId) showProject(values.projectId, true);
    if (!task) return void store.change(putTask({ id: crypto.randomUUID(), ...values }));
    // Send only what changed, so a colleague's edit of another field is kept.
    const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== task[key]));
    if (Object.keys(changes).length) store.change(putTask(task, changes));
  }, task && (() => store.change(deleteTask(task.id))));
}

function openColumn(column) {
  const dialog = $('#columnDialog');
  const fields = dialog.querySelector('form').elements;
  const index = column ? board.columns.findIndex(c => c.id === column.id) : board.columns.length;
  $('#columnHeading').textContent = column ? 'Modifier la catégorie' : 'Nouvelle catégorie';
  fields.name.value = column?.name ?? '';
  fields.position.max = board.columns.length + (column ? 0 : 1);
  fields.position.value = index + 1;

  openDialog(dialog, values => {
    if (rejectBlank(fields.name)) return false;
    store.change(putColumn({ id: column?.id ?? crypto.randomUUID(), name: values.name.trim() }, values.position - 1));
  }, column && (() => store.change(deleteColumn(column.id))));

  const deletable = !column || canDeleteColumn(board, column.id);
  dialog.querySelector('.delete').disabled = !deletable;
  dialog.querySelector('.hint').hidden = deletable;
}

$('#projectForm').onsubmit = event => {
  event.preventDefault();
  const input = event.target.elements.name;
  if (rejectBlank(input)) return;
  const name = input.value.trim();
  if (board.projects.some(p => p.name.toLowerCase() === name.toLowerCase())) {
    input.setCustomValidity('Ce projet existe déjà.');
    input.reportValidity();
    return;
  }
  store.change(addProject({ id: crypto.randomUUID(), name, color: randomColor(board.projects) }));
  input.value = '';
};

// --- Session ---

function showLogin(message = '') {
  $('#login').hidden = false;
  $('#board').hidden = true;
  $('#account').hidden = true;
  $('#projectButton').hidden = true;
  $('#login .error').textContent = message;
}

async function start() {
  try {
    const [user, collaborators] = await Promise.all([
      github('/user'),
      // shortcut: first 100 collaborators, paginate if the team outgrows it.
      github(`${REPO_PATH}/collaborators?per_page=100`),
    ]);
    me = user.login;
    people = collaborators.map(c => c.login).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    showLogin(explain(error));
    return;
  }
  localStorage.setItem(TOKEN_KEY, token);
  $('#me').textContent = me;
  $('#account').hidden = false;
  $('#projectButton').hidden = false;
  $('#login').hidden = true;
  $('#board').hidden = false;
  rendered = '';
  await store.sync();
}

const refresh = () => { if (me && !document.hidden && $('#login').hidden) store.sync(); };

$('#ownerToken').href = `https://github.com/settings/personal-access-tokens/new?name=Kanban+Axis&target_name=${OWNER}&expires_in=365&contents=write`;
for (const node of document.querySelectorAll('.repo')) node.textContent = DATA_REPO;
$('#loginForm').onsubmit = async event => {
  event.preventDefault();
  const input = event.target.elements.token;
  token = input.value.trim();
  await start();
  if ($('#login').hidden) input.value = '';
};
$('#logout').onclick = () => {
  if (unsaved && !confirm('Des modifications ne sont pas enregistrées. Se déconnecter quand même ?')) return;
  unsaved = false;
  localStorage.removeItem(TOKEN_KEY);
  location.reload();
};
$('#retry').onclick = () => store.sync();
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, REFRESH_MS);
window.addEventListener('beforeunload', event => { if (unsaved) event.preventDefault(); });

if (token) start(); else showLogin();
