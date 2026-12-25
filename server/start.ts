// Starts the app. Used by the command line (main.ts) and by the desktop app.
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { relative } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { scheduleBackups } from './backup.ts';
import { lastCopy, scheduleCopies, writeCopy } from './copies.ts';
import { openDb } from './db/db.ts';

export type StartOptions = {
  port: number;
  host: string;
  database: string; // postgres:// URL or a local folder
  webDir: string;
  copyDir: string;
  backupDir?: string;
  backupPassword?: string;
  edition?: 'offline' | 'online'; // normally decided by the database
};

export const portFree = (port: number, host: string) =>
  new Promise<boolean>((resolve) => {
    const probe = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => probe.close(() => resolve(true)))
      .listen(port, host);
  });

export async function start(options: StartOptions) {
  const hosted = /^postgres(ql)?:/.test(options.database);
  const online = options.edition ? options.edition === 'online' : hosted;
  if (!hosted) mkdirSync(options.database, { recursive: true });
  const db = await openDb(options.database);
  // JSON copies belong to the offline app; online data is protected by database and encrypted backups.
  const copies = online ? null : scheduleCopies(db, options.copyDir);
  if (options.backupDir && options.backupPassword) scheduleBackups(db, options.backupDir, options.backupPassword);

  const app = createApp(db, {
    edition: online ? 'online' : 'offline',
    copies: copies ? async () => ({ last: await lastCopy(options.copyDir), folder: options.copyDir }) : undefined,
  });
  app.use('/*', serveStatic({ root: relative(process.cwd(), options.webDir) || '.' }));

  const server = serve({
    port: options.port,
    hostname: options.host,
    fetch: (request, env) => {
      if (request.method === 'POST') copies?.markChanged();
      return app.fetch(request, env);
    },
  });

  return {
    async stop() {
      server.close();
      if (copies) await writeCopy(db, options.copyDir).catch((e) => console.error('COPY FAILED:', e.message));
      await db.close();
    },
  };
}
