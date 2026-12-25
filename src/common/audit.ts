import type { Request } from 'express';
import type { Tx } from '../config/database.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { currentUser } from '../modules/auth/session.ts';

export const audit = (tx: Tx, req: Request, action: string, entity: string, entityId: string, before?: unknown, after?: unknown) =>
  tx.auditLog.create({
    data: {
      actorId: currentUser(req).id, action, entity, entityId, requestId: String(req.id),
      ...(before ? { before: before as Prisma.InputJsonValue } : {}), ...(after ? { after: after as Prisma.InputJsonValue } : {}),
    },
  });
