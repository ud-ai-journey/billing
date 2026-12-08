// Runs the tests against a real, temporary Postgres server, signed in as a
// non-superuser the way hosted providers work.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const dir = mkdtempSync(join(tmpdir(), 'billing-pg-'));
const port = 54329;
const server = new EmbeddedPostgres({
  databaseDir: join(dir, 'data'), user: 'postgres', password: 'local-test-only', port,
  persistent: false, onLog: () => {},
});

let failed = true;
await server.initialise();
await server.start();
try {
  const admin = server.getPgClient();
  await admin.connect();
  await admin.query(`create role billing_owner login createrole password 'local-test-only'`);
  // The public API roles some providers create; the app must shut them out.
  await admin.query('create role anon nologin');
  await admin.query('create role authenticated nologin');
  for (const name of ['test_main', 'test_restore', 'test_features']) await admin.query(`create database ${name} owner billing_owner`);
  await admin.end();
  // Supabase grants these roles access to every new table by default; reproduce that.
  for (const name of ['test_main', 'test_restore', 'test_features']) {
    const client = server.getPgClient(name);
    await client.connect();
    await client.query(
      'alter default privileges for role billing_owner in schema public grant all on tables to anon, authenticated',
    );
    await client.end();
  }

  const base = `postgres://billing_owner:local-test-only@127.0.0.1:${port}`;
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', 'test/billing.test.ts', 'test/backup.test.ts', 'test/features.test.ts'], {
    stdio: 'inherit',
    env: { ...process.env, TEST_DATABASE_URL: `${base}/test_main`, TEST_RESTORE_URL: `${base}/test_restore`, TEST_FEATURES_URL: `${base}/test_features` },
  });
  failed = result.status !== 0;
} finally {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
