import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db/db.ts';
import { hashPassword } from '../server/modules/auth.ts';

test('online edition: administrator creates, limits and pauses shops', async () => {
  const db = await openDb();
  const app = createApp(db, { edition: 'online' });
  await db.query('insert into platform_admin (username, password_hash) values ($1,$2)', ['boss', hashPassword('demo-admin-pass-1')]);
  const jar: Record<string, string> = {};
  const call = async (who: string, path: string, body?: unknown) => {
    const response = await app.request(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: jar[who] ?? '', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = response.headers.get('set-cookie');
    if (set) jar[who] = set.split(';')[0];
    return { status: response.status, data: (await response.json()) as any, response };
  };

  assert.deepEqual((await call('x', '/status')).data, { edition: 'online', needsSetup: false });
  assert.equal((await call('x', '/setup', {})).status, 403, 'nobody can create a shop from outside');
  assert.equal((await call('x', '/admin/shops')).status, 401);
  assert.equal((await call('boss', '/admin/sign-in', { username: 'boss', password: 'wrong' })).status, 401);
  assert.equal((await call('boss', '/admin/sign-in', { username: 'boss', password: 'demo-admin-pass-1' })).status, 200);
  for (const [shop, user] of [['One', 'owner-one'], ['Two', 'owner-two']]) {
    const made = await call('boss', '/admin/shops', { shopName: shop, ownerName: shop, username: user, password: 'demo-owner-123' });
    assert.ok(made.data.recoveryCode);
    assert.equal((await call(user, '/sign-in', { username: user, password: 'demo-owner-123' })).status, 200);
  }
  assert.equal((await call('owner-one', '/admin/shops')).status, 401, 'a shop owner is not an administrator');
  assert.equal((await call('owner-one', '/backup', { password: 'x'.repeat(12) })).status, 403, 'no whole-database download online');
  assert.equal((await call('owner-one', '/me')).data.shop.name, 'One');
  assert.equal((await call('owner-two', '/users')).data.length, 1);

  const shops = (await call('boss', '/admin/shops')).data;
  const one = shops.find((s: any) => s.name === 'One');
  await call('boss', `/admin/shops/${one.id}`, { modules: ['labels'] });
  assert.equal((await call('owner-one', '/stitching', { customer: { mobile: '9876543210', name: 'a' }, garmentType: 'Blouse', charge: 1 })).status, 403);
  await call('boss', `/admin/shops/${one.id}`, { active: false });
  assert.equal((await call('owner-one', '/me')).status, 401, 'paused shops are signed out');
  assert.equal((await call('owner-two', '/me')).status, 200);
  const page = await app.request('/api/health');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  await db.close();
});
