import { describe, expect, it } from 'vitest';
import { db } from '../src/config/database.ts';
import { localTokens } from '../src/modules/auth/identity.local.ts';
import { address, browser, makeProduct, PASSWORD, placeOrder, setZone, signedIn } from './helpers.ts';

describe('authentication', () => {
  it('answers the same for new and existing emails and never reveals which part of a login was wrong', async () => {
    const user = await signedIn();
    const again = await browser().post('/auth/register', { email: user.email, password: PASSWORD, fullName: 'X' });
    const fresh = await browser().post('/auth/register', { email: 'fresh@example.test', password: PASSWORD, fullName: 'X' });
    expect([again.status, again.body]).toEqual([fresh.status, fresh.body]);
    const wrong = await browser().post('/auth/login', { email: user.email, password: 'nope' }).expect(401);
    const unknown = await browser().post('/auth/login', { email: 'nobody@example.test', password: 'nope' }).expect(401);
    expect(wrong.body.error.code).toBe(unknown.body.error.code);
  });

  it('ends sessions on logout, on expiry and for disabled accounts', async () => {
    const a = await signedIn();
    expect((await a.get('/auth/me')).body.data.email).toBe(a.email);
    await a.post('/auth/logout').expect(200);
    expect((await a.get('/auth/me')).body.data).toBeNull();
    const b = await signedIn();
    await db.session.updateMany({ where: { userId: b.id }, data: { expiresAt: new Date(0) } });
    await b.get('/account/orders').expect(401);
    const c = await signedIn();
    await db.userProfile.update({ where: { id: c.id }, data: { disabledAt: new Date() } });
    await c.get('/account/orders').expect(401);
  });

  it('resets a password once per link and signs out other devices', async () => {
    const user = await signedIn();
    await browser().post('/auth/forgot-password', { email: user.email }).expect(202);
    const tokenHash = [...localTokens].find(([, id]) => id === user.id)?.[0];
    await browser().post('/auth/reset-password', { tokenHash, password: 'a-brand-new-password' }).expect(200);
    await user.get('/account/orders').expect(401);
    await browser().post('/auth/reset-password', { tokenHash, password: 'another-password-1' }).expect(400);
    await browser().post('/auth/login', { email: user.email, password: PASSWORD }).expect(401);
    await browser().post('/auth/login', { email: user.email, password: 'a-brand-new-password' }).expect(200);
  });

  it('sets a cookie scripts cannot read and refuses writes from other sites', async () => {
    const user = await signedIn();
    const login = await browser().post('/auth/login', { email: user.email, password: PASSWORD });
    expect(String(login.headers['set-cookie'])).toMatch(/ld_session=.*HttpOnly; SameSite=Lax/);
    await user.patch('/account', { fullName: 'Hacked' }, { Origin: 'https://evil.example' }).expect(403);
  });
});

describe('authorisation', () => {
  it('keeps customers out of every admin route', async () => {
    const customer = await signedIn();
    for (const path of ['/admin/orders', '/admin/products', '/admin/settings/tax', '/admin/shipping-zones']) {
      await customer.get(path).expect(403);
      await browser().get(path).expect(401);
    }
  });

  it('limits staff to their role', async () => {
    const { variant } = await makeProduct();
    const productManager = await signedIn('PM', 'PRODUCT_MANAGER');
    await productManager.patch(`/admin/variants/${variant.id}`, { priceFils: 30_000 }).expect(200);
    await productManager.post(`/admin/variants/${variant.id}/stock-adjustments`, { delta: 5, reason: 'Count' }).expect(403);
    await productManager.get('/admin/orders').expect(403);
  });

  it('ignores attempts to self-assign roles', async () => {
    const user = await signedIn();
    await user.patch('/account', { roles: ['OWNER'] }).expect(400);
    expect((await user.get('/auth/me')).body.data.roles).toEqual([]);
  });

  it("hides other customers' orders and addresses", async () => {
    await setZone();
    const { variant } = await makeProduct();
    const [owner, other] = [await signedIn('Owner'), await signedIn('Other')];
    const order = await placeOrder(owner, variant.id);
    const saved = await owner.post('/account/addresses', address).expect(201);
    const id = saved.body.data[0].id;
    await owner.get(`/orders/${order.reference}`).expect(200);
    await other.get(`/orders/${order.reference}`).expect(404);
    await browser().get(`/orders/${order.reference}`).expect(404);
    await other.put(`/account/addresses/${id}`, address).expect(404);
    await other.delete(`/account/addresses/${id}`).expect(404);
    expect((await other.get('/account/orders')).body.meta.total).toBe(0);
  });

  it('saves the profile name and never exposes cost prices publicly', async () => {
    const user = await signedIn();
    await user.patch('/account', { fullName: 'New Name', phone: '+971 50 111 2222' }).expect(200);
    expect((await user.get('/auth/me')).body.data).toMatchObject({ fullName: 'New Name', phone: '+971 50 111 2222' });
    const { product } = await makeProduct();
    const res = await browser().get(`/products/${product.slug}`).expect(200);
    expect(JSON.stringify(res.body)).not.toMatch(/cost|onHand|reserved/i);
  });
});
