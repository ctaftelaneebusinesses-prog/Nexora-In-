import { Router, Request } from 'express';
import { z } from 'zod';
import { inviteSchema } from '@nexora/shared';
import { db } from '../db';
import { env } from '../env';
import { parse, HttpError, forbidden, notFound, param } from '../lib/http';
import { requireAuth, randomToken, sha256 } from '../lib/auth';
import { sendMail, mailConfigured } from '../lib/mail';
import { revalidateUser } from '../lib/realtime';

export const team = Router();
team.use(requireAuth);

export async function ownedWorkspace(req: Request) {
  const ws = await db.workspace.findFirst({ where: { ownerId: req.user!.id } });
  if (!ws) throw forbidden('Only a workspace owner can do that.');
  return ws;
}

async function sendInvite(workspace: { id: string; name: string }, email: string, name: string, inviter: string) {
  const token = randomToken();
  await db.invitation.deleteMany({ where: { workspaceId: workspace.id, email } });
  await db.invitation.create({
    data: { workspaceId: workspace.id, email, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 7 * 86400_000) },
  });
  const url = `${env.appUrl}/invite/${token}`;
  const delivered = await sendMail({
    to: email,
    subject: `${inviter} invited you to ${workspace.name}`,
    heading: `Join ${workspace.name}`,
    lines: [`Hi ${name}, ${inviter} added you to their team on ${env.appName}.`, 'The invitation is valid for 7 days.'],
    action: { label: 'Accept invitation', url },
  });
  // Only expose the link when there is no real mail server (local development).
  return { delivered, devInviteUrl: !env.isProd && !mailConfigured() ? url : undefined };
}

team.get('/', async (req, res) => {
  const ws = await ownedWorkspace(req);
  const members = await db.workspaceMember.findMany({
    where: { workspaceId: ws.id },
    include: { user: { select: { id: true, name: true, email: true, phone: true } } },
    orderBy: { createdAt: 'asc' },
  });
  res.json(
    members.map((m) => ({
      id: m.id,
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      phone: m.phone || m.user.phone,
      department: m.department,
      role: m.role,
      status: m.status,
    })),
  );
});

team.post('/', async (req, res) => {
  const ws = await ownedWorkspace(req);
  const body = parse(inviteSchema, req.body);
  let user = await db.user.findUnique({ where: { email: body.email } });
  user ??= await db.user.create({ data: { name: body.name, email: body.email, phone: body.phone } });
  const existing = await db.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: ws.id, userId: user.id } },
  });
  if (existing) throw new HttpError(409, 'That person is already on your team.');
  const member = await db.workspaceMember.create({
    data: { workspaceId: ws.id, userId: user.id, department: body.department, phone: body.phone },
  });
  const mail = await sendInvite(ws, body.email, body.name, req.user!.name);
  res.status(201).json({ id: member.id, userId: user.id, ...mail });
});

async function memberOf(req: Request) {
  const ws = await ownedWorkspace(req);
  const member = await db.workspaceMember.findFirst({
    where: { id: param(req, 'memberId'), workspaceId: ws.id },
    include: { user: true },
  });
  if (!member) throw notFound('Team member not found.');
  if (member.role === 'OWNER') throw forbidden('The workspace owner cannot be changed here.');
  return { ws, member };
}

team.post('/:memberId/resend', async (req, res) => {
  const { ws, member } = await memberOf(req);
  if (member.status !== 'INVITED') throw new HttpError(409, 'This person has already joined.');
  res.json(await sendInvite(ws, member.user.email, member.user.name, req.user!.name));
});

team.patch('/:memberId', async (req, res) => {
  const { member } = await memberOf(req);
  const body = parse(
    z.object({
      department: z.string().trim().max(60).optional(),
      phone: z.string().trim().max(30).optional(),
      active: z.boolean().optional(),
    }),
    req.body,
  );
  let status: 'ACTIVE' | 'DISABLED' | 'INVITED' | undefined;
  if (body.active === false) status = 'DISABLED';
  // Re-activating someone who never accepted returns them to "invited".
  if (body.active === true && member.status === 'DISABLED') status = member.user.passwordHash ? 'ACTIVE' : 'INVITED';
  await db.workspaceMember.update({
    where: { id: member.id },
    data: { department: body.department, phone: body.phone, status },
  });
  if (status) await revalidateUser(member.userId);
  res.json({ ok: true });
});

team.delete('/:memberId', async (req, res) => {
  const { ws, member } = await memberOf(req);
  await db.$transaction([
    db.projectShare.deleteMany({ where: { userId: member.userId, project: { workspaceId: ws.id } } }),
    db.documentShare.deleteMany({ where: { userId: member.userId, document: { project: { workspaceId: ws.id } } } }),
    db.invitation.deleteMany({ where: { workspaceId: ws.id, email: member.user.email } }),
    db.workspaceMember.delete({ where: { id: member.id } }),
  ]);
  await revalidateUser(member.userId);
  res.json({ ok: true });
});
