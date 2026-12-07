import type { Request } from 'express';
import { shareSchema } from '@nexora/shared';
import { db } from '../db';
import { env } from '../env';
import { parse, badRequest } from './http';
import { notify } from './notify';
import { sendMail } from './mail';
import { revalidateUser } from './realtime';

async function shareableMembers(workspaceId: string) {
  return db.workspaceMember.findMany({
    where: { workspaceId, role: 'MEMBER', status: { not: 'DISABLED' } },
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

/** Every team member with their current permission, for the share dialog. */
export async function memberList(workspaceId: string, shares: ShareRow[]) {
  return (await shareableMembers(workspaceId)).map((m) => {
    const share = shares.find((s) => s.userId === m.userId);
    return {
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      department: m.department,
      status: m.status,
      permission: share?.permission ?? null,
      canExport: share?.canExport ?? true,
    };
  });
}

export interface ShareRow {
  userId: string;
  permission: 'VIEW' | 'EDIT';
  canExport: boolean;
}

/** Applies the full desired share list and notifies people whose access is new or changed. */
export async function applyShares(
  req: Request,
  current: ShareRow[],
  target: {
    label: string;
    link: string;
    upsert: (s: ShareRow) => Promise<unknown>;
    remove: (ids: string[]) => Promise<unknown>;
  },
) {
  const { shares } = parse(shareSchema, req.body);
  const allowed = new Set((await shareableMembers(req.project!.workspaceId)).map((m) => m.userId));
  if (shares.some((s) => !allowed.has(s.userId))) throw badRequest('You can only share with members of your team.');

  const removed = current.filter((c) => !shares.some((s) => s.userId === c.userId)).map((c) => c.userId);
  if (removed.length) await target.remove(removed);
  for (const s of shares) {
    const before = current.find((c) => c.userId === s.userId);
    if (before && before.permission === s.permission && before.canExport === s.canExport) continue;
    await target.upsert(s);
    if (before?.permission === s.permission) continue;
    const user = await db.user.findUniqueOrThrow({ where: { id: s.userId } });
    const verb = s.permission === 'EDIT' ? 'edit' : 'view';
    await notify(s.userId, 'share', {
      title: `${req.user!.name} shared ${target.label} with you`,
      body: `You can ${verb} it.`,
      link: target.link,
    });
    await sendMail({
      to: user.email,
      subject: `${req.user!.name} shared ${target.label} with you`,
      heading: 'Something was shared with you',
      lines: [`Hi ${user.name}, you can now ${verb} ${target.label}.`],
      action: { label: 'Open', url: `${env.appUrl}${target.link}` },
    });
  }
  for (const id of new Set([...removed, ...shares.map((s) => s.userId)])) await revalidateUser(id);
}
