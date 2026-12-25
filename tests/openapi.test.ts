import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Router } from 'express';
import { expect, it } from 'vitest';
import { adminRoutes } from '../src/modules/admin/admin.routes.ts';
import { accountRoutes } from '../src/modules/auth/account.routes.ts';
import { authRoutes } from '../src/modules/auth/auth.routes.ts';
import { catalogRoutes } from '../src/modules/catalog/catalog.routes.ts';
import { contentRoutes } from '../src/modules/content/content.routes.ts';
import { publicRoutes } from '../src/modules/marketing/public.routes.ts';
import { reviewRoutes } from '../src/modules/reviews/reviews.routes.ts';
import { shopperRoutes } from '../src/modules/shopper/shopper.routes.ts';
import { openApiDocument, operations } from '../src/openapi/document.ts';
import { models, type ModelName } from '../src/openapi/schemas.ts';
import { address, browser, makeProduct, placeOrder, setZone, signedIn } from './helpers.ts';

const routesOf = (router: Router, prefix = ''): string[] =>
  router.stack.flatMap((layer) => {
    if (layer.route) {
      const { path, methods } = layer.route as unknown as { path: string; methods: Record<string, boolean> };
      return Object.keys(methods).map((m) => `${m.toUpperCase()} ${prefix}${path === '/' ? '' : path}`);
    }
    const nested = layer.handle as unknown as Router;
    return Array.isArray((nested as { stack?: unknown }).stack) ? routesOf(nested, prefix) : [];
  });

it('documents exactly the routes that exist', () => {
  const real = [
    ...routesOf(authRoutes, '/auth'), ...routesOf(accountRoutes, '/account'), ...routesOf(adminRoutes, '/admin'),
    ...[contentRoutes, reviewRoutes, catalogRoutes, shopperRoutes, publicRoutes].flatMap((r) => routesOf(r)),
  ];
  expect(Object.keys(operations).sort()).toEqual(real.sort());
});

it('keeps the committed openapi.json up to date', () => {
  expect(JSON.parse(readFileSync('openapi.json', 'utf8'))).toEqual(JSON.parse(JSON.stringify(openApiDocument())));
});

it('refuses guests and customers on every admin route', async () => {
  const [guest, customer] = [browser(), await signedIn('Customer')];
  const id = randomUUID();
  const admin = Object.keys(operations).filter((k) => k.includes(' /admin/')).map((k) => k.split(' ') as [string, string]);
  expect(admin.length).toBeGreaterThan(60);
  for (const [method, path] of admin) {
    const call = method.toLowerCase() as 'get';
    const url = path.replaceAll(/:\w+/g, id);
    expect([method, path, (await guest[call](url)).status, (await customer[call](url)).status]).toEqual([method, path, 401, 403]);
  }
});

it('answers with the documented shapes', async () => {
  await setZone();
  const { product, variant } = await makeProduct();
  const c = await signedIn('Customer');
  await c.post('/account/addresses', address).expect(201);
  await c.put(`/account/reminders/${variant.id}`, { days: 30 }).expect(200);
  await c.put(`/wishlist/${product.id}`).expect(200);
  const order = await placeOrder(c, variant.id);
  await c.post('/cart/items', { variantId: variant.id }).expect(200);
  const check = async (path: string, model: ModelName, list = false) => {
    const { data } = (await c.get(path).expect(200)).body as { data: unknown };
    const schema = list ? models[model].array().min(1) : models[model];
    const result = schema.safeParse(data);
    expect([path, result.error?.issues ?? []]).toEqual([path, []]);
  };
  await check('/products', 'Product', true);
  await check(`/products/${product.slug}`, 'Product');
  await check(`/products/${product.id}/reviews`, 'Reviews');
  await check(`/products/${product.id}/reviews/mine`, 'MyReview');
  await check('/categories', 'Group', true);
  await check('/settings', 'Settings');
  await check('/cart?emirate=DUBAI', 'Cart');
  await check('/wishlist', 'Product', true);
  await check('/auth/me', 'User');
  await check('/account/addresses', 'Address', true);
  await check('/account/reminders', 'Reminder', true);
  await check('/account/orders', 'Order', true);
  await check(`/orders/${order.reference}`, 'Order');
});
