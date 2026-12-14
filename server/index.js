import 'dotenv/config';
import { openDatabase } from './db.js';
import { createApp } from './app.js';

const production = process.env.NODE_ENV === 'production';
const url = process.env.DATABASE_URL?.trim();
const port = Number(process.env.PORT ?? 5000);
const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be 1–65535');
if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 5) throw new Error('TRUST_PROXY_HOPS must be 0–5');
if (production && !url) throw new Error('Production requires DATABASE_URL for persistent storage.');

const db = await openDatabase({ url });
const app = createApp(db, { secure: production, proxyHops });
const server = app.listen(port, process.env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'), () => {
  console.log(production ? 'TaskFlow Pro is ready.' : 'TaskFlow Pro: http://127.0.0.1:' + port);
});
server.on('error', async (err) => {
  console.error('Could not start server:', err.code ?? err.message);
  await db.close();
  process.exitCode = 1;
});
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  server.close(async () => {
    try { await db.close(); } catch (err) { console.error('Database shutdown failed:', err.name); process.exitCode = 1; }
  });
});
