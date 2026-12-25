import type { Request, Response } from 'express';
import { z } from 'zod';

export const ok = (res: Response, data: unknown, message?: string, status = 200) =>
  res.status(status).json({ success: true, data, ...(message ? { message } : {}) });

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const paginated = (res: Response, data: unknown[], total: number, { page, limit }: z.infer<typeof pageQuery>) =>
  res.json({ success: true, data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });

export const idParam = (req: Request, name = 'id') => z.uuid().parse(req.params[name]);
