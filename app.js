import express from 'express';
import { createApp } from './server/app.js';
import { openDatabase } from './server/db.js';

const app = express();
app.disable('x-powered-by');
let handler;

async function getHandler() {
  if (!handler) {
    handler = (async () => {
      const url = process.env.DATABASE_URL?.trim();
      if (!url) throw new Error('DATABASE_URL is required on Vercel.');
      const db = await openDatabase({ url });
      return createApp(db, { secure: true, proxyHops: 1 });
    })().catch(error => {
      handler = undefined;
      throw error;
    });
  }
  return handler;
}

app.use(async (req, res, next) => {
  try {
    const handle = await getHandler();
    handle(req, res, next);
  } catch {
    if (res.headersSent) return next();
    res.set('Cache-Control', 'no-store').status(503).json({
      ok: false,
      error: 'The database is not ready. Try again shortly.'
    });
  }
});

export default app;
