import { expect, it } from 'vitest';
import { db } from '../src/config/database.ts';
import { browser, signedIn } from './helpers.ts';

it('stores one consented subscriber per email and honours unsubscribe', async () => {
  const b = browser();
  await b.post('/subscribers', { email: 'a@example.test' }).expect(400);
  for (const email of ['a@example.test', 'A@example.test']) await b.post('/subscribers', { email, consent: true }).expect(202);
  const [subscriber, ...others] = await db.subscriber.findMany();
  expect(others).toEqual([]);
  const owner = await signedIn('Owner', 'OWNER');
  expect((await owner.get('/admin/subscribers/export').expect(200)).text).toContain(`/unsubscribe?token=${subscriber?.unsubscribeToken}`);
  await b.post('/subscribers/unsubscribe', { token: subscriber?.unsubscribeToken }).expect(200);
  expect((await db.subscriber.findFirstOrThrow()).unsubscribedAt).not.toBeNull();
});

it('stores contact messages and silently drops spam', async () => {
  const message = { fullName: 'Person', email: 'p@example.test', subject: 'Hello', message: 'Question' };
  await browser().post('/contact', { ...message, website: 'http://spam.example' }).expect(202);
  expect(await db.contactMessage.count()).toBe(0);
  await browser().post('/contact', message).expect(202);
  expect(await db.contactMessage.findFirstOrThrow()).toMatchObject(message);
});
