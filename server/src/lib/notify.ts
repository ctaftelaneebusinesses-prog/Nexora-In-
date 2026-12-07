import { db } from '../db';
import { emitUser } from './realtime';

export async function notify(userId: string, type: string, payload: { title: string; body?: string; link: string }) {
  const row = await db.notification.create({ data: { userId, type, payloadJson: payload } });
  emitUser(userId, 'notification', { id: row.id, ...payload });
}

const COALESCE_MS = 10 * 60 * 1000;

/** Autosaves would flood the log, so repeats of the same action within 10 minutes are merged. */
export async function logActivity(projectId: string, userId: string, action: string, entityType: string, entityId: string) {
  const recent = await db.activityLog.findFirst({
    where: { projectId, userId, action, entityType, entityId, createdAt: { gt: new Date(Date.now() - COALESCE_MS) } },
  });
  if (recent) await db.activityLog.update({ where: { id: recent.id }, data: { createdAt: new Date() } });
  else await db.activityLog.create({ data: { projectId, userId, action, entityType, entityId } });
}
