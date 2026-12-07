import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { scheduleBackups } from './backup.ts';
import { lastCopy, scheduleCopies } from './copies.ts';
import { openDb } from './db/db.ts';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { DATABASE_URL, DATA_DIR, BACKUP_DIR, BACKUP_PASSWORD, OPEN_BROWSER } = process.env;
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1'; // only this computer unless told otherwise
const copyDir = process.env.COPY_DIR || 'shop-data';

function openBrowser() {
  if (OPEN_BROWSER && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', `http://localhost:${port}`]);
}

// Two copies of the app on one local database could damage it, so check before opening it.
const free = await new Promise<boolean>((resolve) => {
  const probe = createServer()
    .once('error', () => resolve(false))
    .once('listening', () => probe.close(() => resolve(true)))
    .listen(port, host);
});
if (!free) {
  console.log(`Boutique Billing is already running at http://localhost:${port}`);
  openBrowser();
  process.exit(0);
}

if (!DATABASE_URL) mkdirSync('data', { recursive: true });
const db = await openDb(DATABASE_URL || DATA_DIR || 'data/db');

const copies = scheduleCopies(db, copyDir);
if (BACKUP_DIR && BACKUP_PASSWORD) scheduleBackups(db, BACKUP_DIR, BACKUP_PASSWORD);

const app = createApp(db, async () => ({ on: true, last: await lastCopy(copyDir) }));
app.use('/*', serveStatic({ root: './dist' }));

const server = serve({
  port,
  hostname: host,
  fetch: (request, env) => {
    if (request.method === 'POST') copies.markChanged();
    return app.fetch(request, env);
  },
});
console.log(`Boutique Billing running at http://localhost:${port}`);
console.log('Keep this window open while billing.');
openBrowser();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close();
    db.close().finally(() => process.exit(0));
  });
}
