// HTTP routes only. Rules live in server/modules.
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { backupBytes, restoreBytes } from './backup.ts';
import { inBoutique, rows, type Db, type Tx } from './db/db.ts';
import * as admin from './modules/admin.ts';
import * as auth from './modules/auth.ts';
import * as billing from './modules/billing.ts';
import * as catalog from './modules/catalog.ts';
import { AppError, type User } from './modules/common.ts';
import * as customers from './modules/customers.ts';
import * as reports from './modules/reports.ts';
import * as returns from './modules/returns.ts';
import * as settings from './modules/settings.ts';
import { createBoutique } from './modules/setup.ts';
import * as stitching from './modules/stitching.ts';

export type Options = {
  edition?: 'offline' | 'online';
  copies?: () => Promise<{ last: Date | null; folder: string }>;
};

export function createApp(db: Db, options: Options = {}) {
  const edition = options.edition ?? 'offline';
  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof AppError) return c.json({ error: error.message }, error.status);
    console.error(error);
    return c.json({ error: 'Something went wrong. Nothing was saved.' }, 500);
  });

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store');
    if (process.env.NODE_ENV === 'production') c.header('Strict-Transport-Security', 'max-age=31536000');
  });

  app.use('/api/*', bodyLimit({ maxSize: 60 * 1024 * 1024, onError: (c) => c.json({ error: 'That file is too large' }, 413) }));

  // Changes must be JSON, which other websites cannot send with our cookie.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && !c.req.header('content-type')?.startsWith('application/json')) {
      return c.json({ error: 'JSON required' }, 400);
    }
    await next();
  });

  const body = async (c: Context): Promise<any> => {
    const value = await c.req.json().catch(() => null);
    if (!value || typeof value !== 'object') throw new AppError('Invalid request');
    return value;
  };

  const user = (c: Context) => auth.sessionUser(db, getCookie(c, 'session'));

  /** Runs work for the signed-in user inside their boutique. */
  const run = async (c: Context, work: (tx: Tx, user: User) => Promise<unknown>) => {
    const who = await user(c);
    const result = await inBoutique(db, who.boutiqueId, (tx) => work(tx, who));
    return c.json((result ?? { ok: true }) as object);
  };

  type Work = (tx: Tx, user: User, c: Context, input: any) => Promise<unknown>;
  const get = (path: string, work: Work) => app.get(`/api${path}`, (c) => run(c, (tx, u) => work(tx, u, c, null)));
  const post = (path: string, work: Work) =>
    app.post(`/api${path}`, async (c) => {
      const input = await body(c);
      return run(c, (tx, u) => work(tx, u, c, input));
    });

  const cookie = (c: Context, name: string, token: string, hours: number) =>
    setCookie(c, name, token, {
      httpOnly: true, sameSite: 'Strict', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: hours * 3600,
    });

  const hasShop = async () => (await rows(db, 'select 1 from boutique limit 1')).length > 0;

  // ---- Before sign-in ----
  app.get('/api/health', async (c) => {
    await db.query('select 1');
    return c.json({ ok: true });
  });
  app.get('/api/status', async (c) => c.json({ edition, needsSetup: edition === 'offline' && !(await hasShop()) }));

  // First run of the offline app only.
  const firstRunOnly = async () => {
    if (edition !== 'offline' || (await hasShop())) throw new AppError('This shop is already set up', 403);
  };
  app.post('/api/setup', async (c) => {
    const input = await body(c);
    await firstRunOnly();
    const result = await db.transaction(async (tx) => {
      await tx.query('select pg_advisory_xact_lock(727002)');
      if ((await rows(tx, 'select 1 from boutique limit 1')).length) throw new AppError('This shop is already set up', 403);
      return createBoutique(tx, input);
    });
    cookie(c, 'session', await auth.signIn(db, input.username, input.password), 12);
    return c.json({ recoveryCode: result.recoveryCode });
  });
  app.post('/api/setup/restore', async (c) => {
    const input = await body(c);
    await firstRunOnly();
    await restoreBytes(db, Buffer.from(String(input.file ?? ''), 'base64'), String(input.password ?? ''));
    return c.json({ ok: true });
  });

  app.post('/api/sign-in', async (c) => {
    const { username, password } = await body(c);
    cookie(c, 'session', await auth.signIn(db, username, password), 12);
    return c.json({ ok: true });
  });
  app.post('/api/sign-out', async (c) => {
    await auth.signOut(db, getCookie(c, 'session'));
    deleteCookie(c, 'session', { path: '/' });
    return c.json({ ok: true });
  });
  app.post('/api/recover', async (c) => {
    await auth.recover(db, await body(c));
    return c.json({ ok: true });
  });

  // ---- Account and settings ----
  get('/me', async (tx, who) => ({
    user: who,
    edition,
    ...(await settings.getSettings(tx, who)),
    copies: who.role === 'owner' && options.copies ? await options.copies() : null,
  }));
  app.post('/api/password', async (c) => {
    await auth.changePassword(db, await user(c), await body(c));
    return c.json({ ok: true });
  });
  post('/settings', (tx, u, _c, input) => settings.updateSettings(tx, u, input));
  post('/tax-rules', (tx, u, _c, input) => settings.addTaxRule(tx, u, input));
  post('/tax-rules/:id/delete', (tx, u, c) => settings.deleteTaxRule(tx, u, c.req.param('id')!));
  get('/users', (tx, u) => auth.listUsers(tx, u));
  post('/users', (tx, u, _c, input) => auth.createUser(tx, u, input));
  post('/users/:id', (tx, u, c, input) => auth.updateUser(tx, u, c.req.param('id')!, input));

  // Whole-database backup file, for the owner of the offline app.
  app.post('/api/backup', async (c) => {
    const who = await user(c);
    if (edition !== 'offline' || who.role !== 'owner') throw new AppError('Only the owner can do this', 403);
    const { password } = await body(c);
    if (String(password ?? '').length < 12) throw new AppError('The backup password needs at least 12 characters');
    const file = await backupBytes(db, String(password));
    return c.body(new Uint8Array(file), 200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="billing-backup-${reports.today()}.bbk"`,
    });
  });

  // ---- Products and stock ----
  get('/variants', (tx, u, c) =>
    catalog.listVariants(tx, u, c.req.query('q'), c.req.query('category'), Number(c.req.query('offset')), c.req.query('filter')));
  get('/categories', (tx) => catalog.listCategories(tx));
  post('/products', (tx, u, _c, input) => catalog.createProduct(tx, u, input));
  post('/variants/:id', (tx, u, c, input) => catalog.updateVariant(tx, u, c.req.param('id')!, input));
  post('/variants/:id/remove', (tx, u, c) => catalog.deactivateVariant(tx, u, c.req.param('id')!));
  get('/variants/:id/history', (tx, u, c) => catalog.stockHistory(tx, u, c.req.param('id')!));
  post('/stock', (tx, u, _c, input) => catalog.receiveStock(tx, u, input));
  post('/stock/adjust', (tx, u, _c, input) => catalog.adjustStock(tx, u, input));
  post('/import', (tx, u, _c, input) => catalog.importProducts(tx, u, input));
  const xlsx = (c: Context, file: Buffer, name: string) =>
    c.body(new Uint8Array(file), 200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}.xlsx"`,
    });
  app.get('/api/import/template', async (c) => {
    await user(c);
    return xlsx(c, await catalog.importTemplate(), 'products-template');
  });

  // ---- Customers ----
  get('/customers/search', (tx, _u, c) => customers.searchCustomers(tx, c.req.query('mobile') ?? ''));
  get('/customers', (tx, _u, c) => customers.listCustomers(tx, c.req.query('q'), Number(c.req.query('offset'))));
  get('/customers/:id', (tx, _u, c) => customers.customerProfile(tx, c.req.param('id')!));
  get('/customers/:id/credit', (tx, _u, c) => returns.customerCredit(tx, c.req.param('id')!));
  post('/customers/:id', (tx, u, c, input) => customers.updateCustomer(tx, u, c.req.param('id')!, input));

  // ---- Billing and returns ----
  post('/quote', async (tx, u, _c, input) => {
    const { lines, totals } = await billing.quote(tx, u, input, input.stateCode || undefined);
    return { lines, totals };
  });
  post('/bills', (tx, u, _c, input) => billing.completeBill(tx, u, input));
  get('/bills', (tx, _u, c) => billing.listBills(tx, c.req.query('q'), Number(c.req.query('offset'))));
  get('/bills/:id', (tx, _u, c) => billing.getBill(tx, c.req.param('id')!));
  post('/bills/:id/cancel', (tx, u, c, input) => billing.cancelBill(tx, u, c.req.param('id')!, input.reason));
  post('/returns', (tx, u, _c, input) => returns.createReturn(tx, u, input));
  get('/returns', (tx, _u, c) => returns.listReturns(tx, Number(c.req.query('offset'))));
  get('/returns/:id', (tx, _u, c) => returns.getReturn(tx, c.req.param('id')!));

  // ---- Stitching ----
  get('/stitching/templates', (tx) => stitching.listTemplates(tx));
  post('/stitching/templates', (tx, u, _c, input) => stitching.saveTemplate(tx, u, input));
  get('/stitching', (tx, _u, c) => stitching.listOrders(tx, c.req.query('filter'), c.req.query('q')));
  post('/stitching', (tx, u, _c, input) => stitching.createOrder(tx, u, input));
  get('/stitching/:id', (tx, _u, c) => stitching.getOrder(tx, c.req.param('id')!));
  post('/stitching/:id', (tx, u, c, input) => stitching.updateOrder(tx, u, c.req.param('id')!, input));
  post('/stitching/:id/status', (tx, u, c, input) => stitching.setStatus(tx, u, c.req.param('id')!, input.status));
  post('/stitching/:id/advance', (tx, u, c, input) => stitching.takeAdvance(tx, u, c.req.param('id')!, input));
  post('/stitching/:id/cancel', (tx, u, c, input) => stitching.cancelOrder(tx, u, c.req.param('id')!, input));
  get('/stitching/:id/delivery', (tx, u, c) => stitching.deliveryQuote(tx, u, c.req.param('id')!));
  post('/stitching/:id/deliver', (tx, u, c, input) => stitching.deliverOrder(tx, u, c.req.param('id')!, input));

  // ---- Home and reports ----
  get('/summary', (tx, u, c) => reports.summary(tx, u, c.req.query('from'), c.req.query('to')));
  get('/reports/:name', async (tx, u, c) => {
    const report = await reports.runReport(tx, u, c.req.param('name')!, c.req.query('from'), c.req.query('to'));
    return { ...report, count: report.rows.length, rows: report.rows.slice(0, 500) };
  });
  app.get('/api/reports/:name/excel', async (c) => {
    const who = await user(c);
    const { report, shop } = await inBoutique(db, who.boutiqueId, async (tx) => ({
      report: await reports.runReport(tx, who, c.req.param('name'), c.req.query('from'), c.req.query('to')),
      shop: (await settings.getSettings(tx, who)).shop,
    }));
    return xlsx(c, await reports.excel(report, shop.name), `${report.name}-${report.from}-to-${report.to}`);
  });

  // ---- Software administrator (online edition) ----
  const asAdmin = async (c: Context) => {
    if (edition !== 'online') throw new AppError('Not found', 404);
    await admin.requireAdmin(db, getCookie(c, 'admin'));
  };
  app.post('/api/admin/sign-in', async (c) => {
    if (edition !== 'online') throw new AppError('Not found', 404);
    cookie(c, 'admin', await admin.adminSignIn(db, await body(c)), 2);
    return c.json({ ok: true });
  });
  app.get('/api/admin/shops', async (c) => {
    await asAdmin(c);
    return c.json(await admin.listBoutiques(db));
  });
  app.post('/api/admin/shops', async (c) => {
    await asAdmin(c);
    const result = await admin.adminCreateBoutique(db, await body(c));
    return c.json({ recoveryCode: result.recoveryCode });
  });
  app.post('/api/admin/shops/:id', async (c) => {
    await asAdmin(c);
    await admin.adminUpdateBoutique(db, c.req.param('id'), await body(c));
    return c.json({ ok: true });
  });

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));
  return app;
}
