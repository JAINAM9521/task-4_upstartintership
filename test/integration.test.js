import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/db.js';

test('TaskFlow through HTTP with a real local database', async t => {
  const root = await mkdtemp(join(tmpdir(), 'taskflow-'));
  const directory = join(root, 'db');
  let db, server, origin;
  async function start() {
    db = await openDatabase({ directory });
    server = createApp(db).listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  async function stop() {
    if (server) {
      const current = server; server = null;
      await new Promise((resolve, reject) => current.close(err => err ? reject(err) : resolve()));
    }
    if (db) { const current = db; db = null; await current.close(); }
  }
  t.after(async () => { await stop(); await rm(root, { recursive: true, force: true }); });
  await start();
  async function request(path, { method = 'GET', body, cookie, checkHeader = true } = {}) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (checkHeader && method !== 'GET') headers['X-TaskFlow'] = '1';
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(origin + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const payload = res.headers.get('content-type')?.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, payload, cookie: res.headers.get('set-cookie'), cache: res.headers.get('cache-control') };
  }
  const password = 'winter-jasmine-42';
  const register = (name, email) => request('/api/auth/register', { method: 'POST', body: { name, email, password } });
  const login = (email, entered) => request('/api/auth/login', { method: 'POST', body: { email, password: entered } });
  const cookie = r => r.cookie.split(';')[0];
  let a, b, task;
  await t.test('entry page, health and access for signed-out visitors', async () => {
    const home = await request('/');
    assert.equal(home.status, 200);
    assert.match(home.payload, /TaskFlow Pro/);
    assert.equal((await request('/app.js')).status, 200);
    assert.equal((await request('/api/health')).payload.ok, true);
    assert.equal((await request('/api/tasks')).status, 401);
    assert.equal((await request('/api/auth/logout', { method: 'POST', checkHeader: false })).status, 403);
  });
  await t.test('registration, hashed password and session handling', async () => {
    const aa = await register('Ada', 'ADA@example.test');
    assert.equal(aa.status, 201);
    assert.equal(aa.payload.user.email, 'ada@example.test');
    assert.equal(aa.payload.user.password_hash, undefined);
    assert.match(aa.cookie, /HttpOnly/);
    assert.match(aa.cookie, /SameSite=Lax/);
    a = cookie(aa);
    const bb = await register('Ben', 'ben@example.test');
    assert.equal(bb.status, 201);
    b = cookie(bb);
    assert.equal((await register('Ada', 'ada@example.test')).status, 409);
    assert.equal((await login('ada@example.test', 'not-correct')).status, 401);
    const dbUser = (await db.query('SELECT password_hash FROM users WHERE email=$1', ['ada@example.test'])).rows[0];
    assert.notEqual(dbUser.password_hash, password);
    assert.equal(await bcrypt.compare(password, dbUser.password_hash), true);
  });
  await t.test('validated tasks, editing, completion, and independent accounts', async () => {
    const create = body => request('/api/tasks', { method: 'POST', body, cookie: a });
    assert.equal((await create({ title: '' })).status, 400);
    assert.equal((await create({ title: 'Impossible date', due_date: '2027-02-30' })).status, 400);
    const result = await create({ title: 'Plan review', description: 'Ada only', priority: 'high', due_date: '2027-01-25' });
    assert.equal(result.status, 201);
    task = '/api/tasks/' + result.payload.task.id;
    assert.equal(result.payload.task.due_date, '2027-01-25');
    const benList = await request('/api/tasks', { cookie: b });
    assert.deepEqual(benList.payload.tasks, []);
    assert.equal(benList.cache, 'no-store');
    for (const [method, body] of [['PUT', { title: 'Not yours' }], ['PATCH', { completed: true }], ['DELETE', undefined]]) {
      assert.equal((await request(task, { method, body, cookie: b })).status, 404);
    }
    assert.equal((await request(task, { method: 'PUT', body: { title: 'Review README' }, cookie: a })).payload.task.title, 'Review README');
    assert.equal((await request(task, { method: 'PATCH', body: { completed: true }, cookie: a })).payload.task.completed, true);
  });
  await t.test('restart persists data, login works, logout revokes the token', async () => {
    await stop();
    await start();
    const r = await login('ada@example.test', password);
    assert.equal(r.status, 200);
    const a2 = cookie(r);
    const saved = await request('/api/tasks', { cookie: a2 });
    assert.equal(saved.status, 200);
    assert.equal(saved.payload.tasks[0].title, 'Review README');
    assert.equal(saved.payload.tasks[0].completed, true);
    assert.equal((await request(task, { method: 'DELETE', cookie: a2 })).status, 204);
    assert.deepEqual((await request('/api/tasks', { cookie: a2 })).payload.tasks, []);
    assert.equal((await request('/api/auth/logout', { method: 'POST', cookie: a2 })).status, 204);
    assert.equal((await request('/api/auth/me', { cookie: a2 })).status, 401);
  });
});
