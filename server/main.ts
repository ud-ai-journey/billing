// Command-line start: the online edition (with DATABASE_URL) or a local run.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { portFree, start } from './start.ts';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const env = process.env;
const port = Number(env.PORT || 4173);
const host = env.HOST || '127.0.0.1'; // only this computer unless told otherwise
const url = `http://localhost:${port}`;
const openBrowser = () => {
  if (env.OPEN_BROWSER && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url]);
};

// Two copies of the app on one local database could damage it, so check before opening it.
if (!(await portFree(port, host))) {
  console.log(`Boutique Billing is already running at ${url}`);
  openBrowser();
  process.exit(0);
}

const app = await start({
  port,
  host,
  database: env.DATABASE_URL || env.DATA_DIR || 'data/db',
  webDir: 'dist',
  copyDir: env.COPY_DIR || 'shop-data',
  backupDir: env.BACKUP_DIR,
  backupPassword: env.BACKUP_PASSWORD,
  edition: env.EDITION === 'online' || env.EDITION === 'offline' ? env.EDITION : undefined,
});
console.log(`Boutique Billing running at ${url}`);
openBrowser();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.stop().finally(() => process.exit(0)));
}
