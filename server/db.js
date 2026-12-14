import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

export async function openDatabase({ url, directory = './data/postgres' } = {}) {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  if (!url) await mkdir(dirname(directory), { recursive: true });
  const db = url ? new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 7000 }) : new PGlite(directory);
  if (url) db.on('error', err => console.error('Inactive database connection:', err.code ?? err.name));
  const query = (statement, params) => db.query(statement, params);
  const close = () => url ? db.end() : db.close();
  try {
    if (url) await db.query(schema);
    else await db.exec(schema);
    return { query, close };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
