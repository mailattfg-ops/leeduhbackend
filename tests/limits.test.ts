import express, { type ErrorRequestHandler } from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.ts';
import { limiter } from '../src/middleware/security.ts';

afterEach(() => void vi.restoreAllMocks());

const shop = (failuresOnly: boolean) => {
  vi.spyOn(env, 'NODE_ENV', 'get').mockReturnValue('development');
  const app = express();
  app.post('/:status', limiter(2, 15, failuresOnly), (req, res) => void res.sendStatus(Number(req.params['status'])));
  app.use(((err: { status: number }, _req, res, _next) => void res.sendStatus(err.status)) as ErrorRequestHandler);
  return async (...sent: number[]) => { const got: number[] = []; for (const s of sent) got.push((await request(app).post(`/${s}`)).status); return got; };
};

it('sign-in limits count failures only, so successful steps never lock anyone out', async () => {
  expect(await shop(true)(200, 200, 200, 401, 200, 401, 401, 200)).toEqual([200, 200, 200, 401, 200, 401, 429, 429]);
});

it('requests that send email all count', async () => {
  expect(await shop(false)(200, 200, 200)).toEqual([200, 200, 429]);
});
