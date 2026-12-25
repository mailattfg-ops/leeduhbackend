import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../common/errors.ts';
import { Prisma } from '../generated/prisma/client.ts';

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found'));

function normalise(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return new AppError(400, 'VALIDATION_ERROR', 'Please check the highlighted fields', details);
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return new AppError(409, 'DUPLICATE', 'That value is already in use');
    if (err.code === 'P2025') return new AppError(404, 'NOT_FOUND', 'Resource not found');
    if (err.code === 'P2003') return new AppError(409, 'IN_USE', 'This record is linked to other data');
  }
  // body-parser errors carry a 4xx status.
  const status = (err as { status?: number } | null)?.status;
  if (status && status >= 400 && status < 500) return new AppError(status, 'BAD_REQUEST', 'The request could not be read');
  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const e = normalise(err);
  if (e.status >= 500) req.log.error({ err }, 'request failed');
  res.status(e.status).json({
    success: false,
    error: { code: e.code, message: e.message, requestId: String(req.id), ...(e.details ? { details: e.details } : {}) },
  });
};
