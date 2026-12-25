import type { Request } from 'express';
import { db, type Tx } from '../config/database.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { currentUser } from '../modules/auth/session.ts';

export const staffNames = async (ids: (string | null)[]) =>
  new Map((await db.userProfile.findMany({ where: { id: { in: ids.filter((id) => id !== null) } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));

export const audit = (tx: Tx, req: Request, action: string, entity: string, entityId: string, before?: unknown, after?: unknown) =>
  tx.auditLog.create({
    data: {
      actorId: currentUser(req).id, action, entity, entityId, requestId: String(req.id),
      ...(before ? { before: before as Prisma.InputJsonValue } : {}), ...(after ? { after: after as Prisma.InputJsonValue } : {}),
    },
  });
