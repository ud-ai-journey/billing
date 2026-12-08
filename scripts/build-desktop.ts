// Assembles the desktop app into desktop-build/. Run "npm run desktop" or "npm run dist:windows".
import { execSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const out = 'desktop-build';
rmSync(out, { recursive: true, force: true });
execSync('npm run build', { stdio: 'inherit' });
await build({
  entryPoints: ['desktop/main.ts'],
  outfile: `${out}/main.js`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // PGlite ships its own data files, so it is installed rather than bundled.
  external: ['electron', '@electric-sql/pglite', 'pg-native'],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
});
cpSync('dist', `${out}/web`, { recursive: true });
cpSync('server/db/migrations', `${out}/migrations`, { recursive: true });

const root = JSON.parse(readFileSync('package.json', 'utf8'));
writeFileSync(`${out}/package.json`, JSON.stringify({
  name: 'boutique-billing',
  productName: 'Boutique Billing',
  version: root.version,
  description: 'Billing and stock for boutiques',
  author: 'Boutique Billing',
  type: 'module',
  main: 'main.js',
  dependencies: { '@electric-sql/pglite': root.dependencies['@electric-sql/pglite'] },
}, null, 2));
execSync('npm install --omit=dev --no-audit --no-fund --silent', { cwd: out, stdio: 'inherit' });
