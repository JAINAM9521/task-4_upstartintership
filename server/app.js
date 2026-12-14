import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';

const sessionAge = 7 * 24 * 60 * 60 * 1000;
const hashToken = token => createHash('sha256').update(token).digest('hex');
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);
const output = 'id, title, description, priority, due_date::text AS due_date, completed, created_at';

function credentials(body, signup) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (signup && (!name || name.length > 80)) return { error: 'Use a name of 1–80 characters.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { error: 'Enter a valid email address.' };
  if (!password || Buffer.byteLength(password) > 72 || (signup && [...password].length < 10)) {
    return { error: 'Use at least 10 characters and no more than 72 UTF-8 bytes for your password.' };
  }
  return { name, email, password };
}
function taskFields(body) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const priority = body?.priority ?? 'medium';
  const date = (body?.due_date === '' ? null : body?.due_date) ?? null;
  if (!title || title.length > 120) return { error: 'Use a title of 1–120 characters.' };
  if ((body.description !== undefined && typeof body.description !== 'string') || description.length > 1000) {
    return { error: 'Description must be text of up to 1,000 characters.' };
  }
  if (![ 'low', 'medium', 'high' ].includes(priority)) return { error: 'Choose low, medium or high priority.' };
  if (date !== null) {
    const formatted = typeof date === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date);
    const parsed = formatted ? new Date(date + 'T00:00:00Z') : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return { error: 'Enter a valid due date.' };
  }
  return { values: [title, description, priority, date] };
}
function taskId(value) {
  if (!/^\d{1,10}$/.test(value)) return null;
  const id = Number(value);
  return id > 0 && id <= 2147483647 ? id : null;
}

export function createApp(db, { secure = false, proxyHops = 0, authLimit = 25 } = {}) {
  const app = express();
  const cookieName = secure ? '__Host-taskflow' : 'taskflow';
  const cookie = { httpOnly: true, sameSite: 'lax', secure, path: '/' };
  app.disable('x-powered-by');
  if (proxyHops) app.set('trust proxy', proxyHops);
  app.use(helmet({
    strictTransportSecurity: secure ? undefined : false,
    contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': secure ? [] : null } }
  }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD'].includes(req.method) && (req.get('X-TaskFlow') !== '1' || req.get('Sec-Fetch-Site') === 'cross-site')) {
      return res.status(403).json({ error: 'Request not allowed.' });
    }
    next();
  }, express.json({ limit: '12kb' }));
  const throttle = rateLimit({ windowMs: 15 * 60 * 1000, limit: authLimit, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many attempts. Try again in 15 minutes.' } });
  function incomingToken(req) {
    const match = (req.get('cookie') ?? '').split(';').map(v => v.trim()).find(v => v.startsWith(cookieName + '='));
    const token = match?.slice(cookieName.length + 1) ?? '';
    return /^[a-f0-9]{64}$/.test(token) ? hashToken(token) : null;
  }
  async function newSession(req, res, userId) {
    const raw = randomBytes(32).toString('hex');
    const previous = incomingToken(req);
    if (previous) await db.query('DELETE FROM sessions WHERE token_hash = $1', [previous]);
    await db.query('DELETE FROM sessions WHERE expires_at <= NOW()');
    await db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)', [hashToken(raw), userId, new Date(Date.now() + sessionAge).toISOString()]);
    res.cookie(cookieName, raw, { ...cookie, maxAge: sessionAge });
  }
  async function requireUser(req, res, next) {
    const token = incomingToken(req);
    if (token) {
      const { rows: [user] } = await db.query(
        'SELECT u.id,u.name,u.email FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.token_hash = $1 AND s.expires_at > NOW()', [token]);
      if (user) { req.user = user; return next(); }
    }
    return res.status(401).json({ error: 'Sign in to continue.' });
  }
  app.get('/api/health', async (_req, res) => {
    try { await db.query('SELECT 1'); return res.json({ ok: true }); }
    catch { return res.status(503).json({ ok: false }); }
  });
  app.post('/api/auth/register', throttle, async (req, res) => {
    const { name, email, password, error } = credentials(req.body, true);
    if (error) return res.status(400).json({ error });
    const passwordHash = await bcrypt.hash(password, 12);
    const { rows: [user] } = await db.query(
      'INSERT INTO users (name,email,password_hash) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id,name,email',
      [name, email, passwordHash]);
    if (!user) return res.status(409).json({ error: 'An account already exists for this email.' });
    await newSession(req, res, user.id);
    res.status(201).json({ user });
  });
  app.post('/api/auth/login', throttle, async (req, res) => {
    const { email, password, error } = credentials(req.body, false);
    if (error) return res.status(400).json({ error });
    const { rows: [user] } = await db.query('SELECT id,name,email,password_hash FROM users WHERE email = $1', [email]);
    const valid = await bcrypt.compare(password, user?.password_hash ?? dummyHash);
    if (!user || !valid) return res.status(401).json({ error: 'Incorrect email or password.' });
    await newSession(req, res, user.id);
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  });
  app.post('/api/auth/logout', async (req, res) => {
    const token = incomingToken(req);
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [token]);
    res.clearCookie(cookieName, cookie).status(204).end();
  });
  app.get('/api/auth/me', requireUser, (req, res) => res.json({ user: req.user }));
  app.get('/api/tasks', requireUser, async (req, res) => {
    const { rows } = await db.query('SELECT ' + output + ' FROM tasks WHERE user_id=$1 ORDER BY created_at DESC, id DESC', [req.user.id]);
    res.json({ tasks: rows });
  });
  app.post('/api/tasks', requireUser, async (req, res) => {
    const { values, error } = taskFields(req.body);
    if (error) return res.status(400).json({ error });
    const { rows: [task] } = await db.query('INSERT INTO tasks (title,description,priority,due_date,user_id) VALUES ($1,$2,$3,$4,$5) RETURNING ' + output, [...values, req.user.id]);
    res.status(201).json({ task });
  });
  const missing = res => res.status(404).json({ error: 'Task not found.' });
  app.put('/api/tasks/:id', requireUser, async (req, res) => {
    const id = taskId(req.params.id);
    if (!id) return missing(res);
    const { values, error } = taskFields(req.body);
    if (error) return res.status(400).json({ error });
    const { rows: [task] } = await db.query('UPDATE tasks SET title=$1,description=$2,priority=$3,due_date=$4 WHERE id=$5 AND user_id=$6 RETURNING ' + output, [...values, id, req.user.id]);
    if (!task) return missing(res);
    res.json({ task });
  });
  app.patch('/api/tasks/:id', requireUser, async (req, res) => {
    const id = taskId(req.params.id);
    if (!id) return missing(res);
    if (typeof req.body?.completed !== 'boolean') return res.status(400).json({ error: 'completed must be true or false.' });
    const { rows: [task] } = await db.query('UPDATE tasks SET completed=$1 WHERE id=$2 AND user_id=$3 RETURNING ' + output, [req.body.completed, id, req.user.id]);
    if (!task) return missing(res);
    res.json({ task });
  });
  app.delete('/api/tasks/:id', requireUser, async (req, res) => {
    const id = taskId(req.params.id);
    if (!id) return missing(res);
    const { rows } = await db.query('DELETE FROM tasks WHERE id=$1 AND user_id=$2 RETURNING id', [id, req.user.id]);
    if (!rows.length) return missing(res);
    res.status(204).end();
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    console.error('Request failed:', err.code ?? err.name);
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  });
  return app;
}
