const $ = id => document.getElementById(id);
const auth = $('auth-form');
const form = $('task-form');
const list = $('task-list');
let signup = false;
let tasks = [];
let editing = null;
let visible = false;
let viewVersion = 0;

function notice(message = '', error = false) {
  $('notice').textContent = message;
  $('notice').toggleAttribute('data-error', error);
}
async function api(path, { method = 'GET', data } = {}) {
  const headers = method === 'GET' ? {} : { 'X-TaskFlow': '1', 'Content-Type': 'application/json' };
  const res = await fetch('/api' + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
  if (res.status === 204) return null;
  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(result.error ?? 'Something went wrong. Try again.');
    error.status = res.status;
    throw error;
  }
  return result;
}
function switchAuth(next) {
  signup = next;
  $('auth-title').textContent = signup ? 'Create an account' : 'Sign in';
  $('auth-submit').textContent = signup ? 'Create account' : 'Sign in';
  $('switch-auth').textContent = signup ? 'Already registered? Sign in' : 'New here? Create an account';
  $('name-row').hidden = !signup;
  $('password-hint').hidden = !signup;
  auth.elements.name.required = signup;
  auth.elements.password.autocomplete = signup ? 'new-password' : 'current-password';
  auth.elements.password.value = '';
}
function showAuth() {
  viewVersion++;
  visible = false;
  tasks = [];
  list.replaceChildren();
  resetTask();
  $('search').value = '';
  $('filter').value = 'all';
  $('greeting').textContent = 'Your workspace';
  $('dashboard').hidden = true;
  $('logout').hidden = true;
  $('auth').hidden = false;
  auth.reset();
  switchAuth(false);
}
async function showDashboard(user) {
  viewVersion++;
  visible = true;
  $('auth').hidden = true;
  $('dashboard').hidden = false;
  $('logout').hidden = false;
  $('greeting').textContent = 'Hi, ' + user.name + '.';
  await refresh();
}
function handle(error) {
  if (visible && error.status === 401) {
    showAuth();
    notice('Your session expired. Sign in again.', true);
  } else {
    notice(error.message, true);
  }
}
async function refresh() {
  const version = viewVersion;
  const result = await api('/tasks');
  if (version !== viewVersion || !visible) return;
  tasks = result.tasks;
  render();
}
function render() {
  const query = $('search').value.trim().toLowerCase();
  const filter = $('filter').value;
  const done = tasks.filter(t => t.completed).length;
  $('total').textContent = tasks.length;
  $('pending').textContent = tasks.length - done;
  $('complete').textContent = done;
  const shown = tasks.filter(t => (t.title + ' ' + t.description).toLowerCase().includes(query) &&
    (filter === 'all' || t.completed === (filter === 'done')));
  $('empty').hidden = shown.length > 0;
  $('empty').textContent = tasks.length ? 'No tasks match your filters.' : 'No tasks yet. Add your first task to get started.';
  list.replaceChildren(...shown.map(task => {
    const node = $('task-template').content.firstElementChild.cloneNode(true);
    node.dataset.completed = String(task.completed);
    node.querySelector('h3').textContent = task.title;
    const description = node.querySelector('.description');
    description.textContent = task.description;
    description.hidden = !task.description;
    const badge = node.querySelector('.badge');
    badge.textContent = task.priority[0].toUpperCase() + task.priority.slice(1);
    badge.dataset.priority = task.priority;
    const due = node.querySelector('.due');
    due.textContent = task.due_date ? 'Due ' + new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(task.due_date + 'T00:00:00Z')) : '';
    const toggle = node.querySelector('.toggle');
    toggle.textContent = task.completed ? 'Reopen' : 'Complete';
    const actions = [[toggle, toggle.textContent], [node.querySelector('.edit'), 'Edit'], [node.querySelector('.delete'), 'Delete']];
    for (const [button, label] of actions) button.setAttribute('aria-label', label + ' ' + task.title);
    toggle.onclick = () => mutate(toggle, task, 'PATCH', { completed: !task.completed });
    node.querySelector('.delete').onclick = event => {
      if (window.confirm('Delete this task?')) mutate(event.currentTarget, task, 'DELETE');
    };
    node.querySelector('.edit').onclick = () => {
      editing = task.id;
      for (const name of ['title', 'description', 'priority', 'due_date']) form.elements[name].value = task[name] ?? '';
      $('task-title').textContent = 'Edit task';
      $('task-submit').textContent = 'Save changes';
      $('cancel-edit').hidden = false;
      form.elements.title.focus();
    };
    return node;
  }));
}
async function mutate(button, task, method, data) {
  const version = viewVersion;
  button.disabled = true;
  try {
    await api('/tasks/' + task.id, { method, data });
    if (version !== viewVersion) return;
    if (method === 'DELETE' && editing === task.id) resetTask();
    await refresh();
    if (version === viewVersion) notice(method === 'DELETE' ? 'Task deleted.' : 'Task updated.');
  } catch (error) { if (version === viewVersion) handle(error); }
  finally { button.disabled = false; }
}
function resetTask() {
  editing = null;
  form.reset();
  $('task-title').textContent = 'New task';
  $('task-submit').textContent = 'Add task';
  $('cancel-edit').hidden = true;
}
auth.addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('auth-submit');
  $('switch-auth').disabled = button.disabled = true;
  notice();
  try {
    const data = Object.fromEntries(new FormData(auth));
    if (signup && [...data.password].length < 10) throw new Error('Use at least 10 characters for your password.');
    const { user } = await api('/auth/' + (signup ? 'register' : 'login'), { method: 'POST', data });
    auth.reset();
    await showDashboard(user);
  } catch (error) { handle(error); }
  finally { $('switch-auth').disabled = button.disabled = false; }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('task-submit');
  const update = editing;
  const version = viewVersion;
  button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form));
    if (!data.title.trim()) throw new Error('Enter a task title.');
    await api('/tasks' + (update ? '/' + update : ''), { method: update ? 'PUT' : 'POST', data });
    if (version !== viewVersion) return;
    if (update === editing) resetTask();
    await refresh();
    if (version === viewVersion) notice(update ? 'Changes saved.' : 'Task added.');
  } catch (error) { if (version === viewVersion) handle(error); }
  finally { button.disabled = false; }
});
$('switch-auth').onclick = () => { switchAuth(!signup); notice(); (signup ? auth.elements.name : auth.elements.email).focus(); };
$('logout').onclick = async () => {
  $('logout').disabled = true;
  try {
    await api('/auth/logout', { method: 'POST' });
    showAuth();
    notice('Signed out.');
    auth.elements.email.focus();
  } catch (error) { handle(error); }
  finally { $('logout').disabled = false; }
};
$('cancel-edit').onclick = resetTask;
$('search').addEventListener('input', render);
$('filter').addEventListener('change', render);
try {
  const { user } = await api('/auth/me');
  notice();
  await showDashboard(user);
} catch (error) {
  if (!visible) showAuth();
  if (error.status === 401 && !visible) notice();
  else handle(error);
}
