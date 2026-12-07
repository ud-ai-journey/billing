// HTTP routes only. Rules live in server/modules.
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { inBoutique, type Db, type Tx } from './db/db.ts';
import { createUser, sessionUser, signIn, signOut } from './modules/auth.ts';
import { cancelBill, completeBill, getBill, listBills, quote } from './modules/billing.ts';
import { changePrice, createProduct, deactivateVariant, listCategories, listVariants, receiveStock } from './modules/catalog.ts';
import { AppError, type User } from './modules/common.ts';
import { customerBills, searchCustomers, updateCustomer } from './modules/customers.ts';
import { summary } from './modules/reports.ts';
import { addTaxRule, deleteTaxRule, getSettings, updateSettings } from './modules/settings.ts';

type BackupStatus = { on: boolean; last: Date | null };

export function createApp(db: Db, backupStatus: () => Promise<BackupStatus> = async () => ({ on: false, last: null })) {
  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof AppError) return c.json({ error: error.message }, error.status);
    console.error(error);
    return c.json({ error: 'Something went wrong. Nothing was saved.' }, 500);
  });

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

  const run = async (c: Context, work: (tx: Tx, user: User) => Promise<unknown>) => {
    const user = await sessionUser(db, getCookie(c, 'session'));
    const result = await inBoutique(db, user.boutiqueId, (tx) => work(tx, user));
    return c.json(result ?? { ok: true });
  };

  app.post('/api/sign-in', async (c) => {
    const { username, password } = await body(c);
    setCookie(c, 'session', await signIn(db, username, password), {
      httpOnly: true,
      sameSite: 'Strict',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 12 * 3600,
    });
    return c.json({ ok: true });
  });
  app.post('/api/sign-out', async (c) => {
    await signOut(db, getCookie(c, 'session'));
    deleteCookie(c, 'session', { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/api/me', (c) =>
    run(c, async (tx, user) => ({ user, ...(await getSettings(tx, user)), backup: await backupStatus() })),
  );

  app.get('/api/summary', (c) => run(c, (tx, user) => summary(tx, user, c.req.query('period'))));

  app.get('/api/variants', (c) => run(c, (tx) =>
    listVariants(tx, c.req.query('q'), c.req.query('category'), Number(c.req.query('offset')))));
  app.get('/api/categories', (c) => run(c, (tx) => listCategories(tx)));
  app.post('/api/products', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => createProduct(tx, user, input));
  });
  app.post('/api/variants/:id/price', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => changePrice(tx, user, c.req.param('id'), input.price));
  });
  app.post('/api/variants/:id/remove', (c) =>
    run(c, (tx, user) => deactivateVariant(tx, user, c.req.param('id'))),
  );
  app.post('/api/stock', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => receiveStock(tx, user, input));
  });

  app.get('/api/customers', (c) => run(c, (tx) => searchCustomers(tx, c.req.query('mobile') ?? '')));
  app.get('/api/customers/:id/bills', (c) => run(c, (tx) => customerBills(tx, c.req.param('id'))));
  app.post('/api/customers/:id', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => updateCustomer(tx, user, c.req.param('id'), input));
  });

  app.post('/api/quote', async (c) => {
    const input = await body(c);
    return run(c, async (tx, user) => {
      const { lines, totals } = await quote(tx, user, input, input.stateCode || undefined);
      return { lines, totals };
    });
  });
  app.post('/api/bills', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => completeBill(tx, user, input));
  });
  app.get('/api/bills', (c) => run(c, (tx) => listBills(tx, c.req.query('q'), Number(c.req.query('offset')))));
  app.get('/api/bills/:id', (c) => run(c, (tx) => getBill(tx, c.req.param('id'))));
  app.post('/api/bills/:id/cancel', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => cancelBill(tx, user, c.req.param('id'), input.reason));
  });

  app.post('/api/settings', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => updateSettings(tx, user, input));
  });
  app.post('/api/tax-rules', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => addTaxRule(tx, user, input));
  });
  app.post('/api/tax-rules/:id/delete', (c) =>
    run(c, (tx, user) => deleteTaxRule(tx, user, c.req.param('id'))),
  );
  app.post('/api/users', async (c) => {
    const input = await body(c);
    return run(c, (tx, user) => createUser(tx, user, input));
  });

  return app;
}
