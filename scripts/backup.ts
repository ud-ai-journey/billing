// npm run backup                  back up the Postgres server now
// npm run backup:check -- <file>  restore into a temporary database to prove the file works
// npm run restore -- <file>       load a backup into an EMPTY Postgres server
import { backup, restore } from '../server/backup.ts';
import { openDb } from '../server/db/db.ts';

const [command, file] = process.argv.slice(2);
const { DATABASE_URL, BACKUP_DIR, BACKUP_PASSWORD } = process.env;

function need(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Set ${name} in .env`);
  return value;
}

const password = need(BACKUP_PASSWORD, 'BACKUP_PASSWORD');
if (command !== 'now' && !file) throw new Error('Give the backup file path');

// "check" never touches the real database.
const db = await openDb(command === 'check' ? undefined : need(DATABASE_URL, 'DATABASE_URL'));
try {
  if (command === 'now') console.log(`Saved ${await backup(db, need(BACKUP_DIR, 'BACKUP_DIR'), password)}`);
  else if (command === 'check' || command === 'restore') {
    const counts = await restore(db, file, password);
    console.table(counts);
    console.log(command === 'check' ? 'This backup restores correctly.' : 'Restore complete.');
  } else throw new Error('Use: now, check <file> or restore <file>');
} finally {
  await db.close();
}
