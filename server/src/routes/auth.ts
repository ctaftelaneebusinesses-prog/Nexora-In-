import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { signupSchema, loginSchema, emailStr, passwordStr } from '@nexora/shared';
import { db } from '../db';
import { env } from '../env';
import { parse, HttpError, badRequest, notFound, param } from '../lib/http';
import { startSession, refreshSession, endSession, requireAuth, randomToken, sha256 } from '../lib/auth';
import { sendMail } from '../lib/mail';

export const auth = Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.isTest ? 1000 : 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});

async function me(userId: string) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, name: true, email: true, phone: true },
  });
  const workspace = await db.workspace.findFirst({ where: { ownerId: userId } });
  return { user, workspace };
}

auth.post('/signup', limiter, async (req, res) => {
  const body = parse(signupSchema, req.body);
  const existing = await db.user.findUnique({ where: { email: body.email } });
  if (existing) {
    throw new HttpError(
      409,
      existing.passwordHash
        ? 'An account with this email already exists.'
        : 'This email has a pending invitation. Open the invite email, or use "Forgot password".',
    );
  }
  const user = await db.user.create({
    data: { name: body.name, email: body.email, passwordHash: await bcrypt.hash(body.password, 12) },
  });
  await db.workspace.create({
    data: {
      name: body.workspaceName || `${body.name}'s Studio`,
      ownerId: user.id,
      members: { create: { userId: user.id, role: 'OWNER', status: 'ACTIVE', department: 'Direction' } },
    },
  });
  await startSession(res, user.id);
  res.status(201).json(await me(user.id));
});

// Compared against when the account does not exist, so response time does not reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

auth.post('/login', limiter, async (req, res) => {
  const body = parse(loginSchema, req.body);
  const user = await db.user.findUnique({ where: { email: body.email } });
  const ok = await bcrypt.compare(body.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user?.passwordHash || !ok) throw new HttpError(401, 'Wrong email or password.');
  await startSession(res, user.id);
  res.json(await me(user.id));
});

auth.post('/refresh', async (req, res) => {
  await refreshSession(req, res);
  res.json({ ok: true });
});

auth.post('/logout', async (req, res) => {
  await endSession(req, res);
  res.json({ ok: true });
});

auth.get('/me', requireAuth, async (req, res) => {
  res.json(await me(req.user!.id));
});

const timezone = z
  .string()
  .max(60)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown timezone');

auth.patch('/me', requireAuth, limiter, async (req, res) => {
  const body = parse(
    z.object({
      name: z.string().trim().min(1).max(80).optional(),
      phone: z.string().trim().max(30).optional(),
      currentPassword: z.string().max(200).optional(),
      newPassword: passwordStr.optional(),
      workspaceName: z.string().trim().min(1).max(80).optional(),
      timezone: timezone.optional(),
    }),
    req.body,
  );
  const data: { name?: string; phone?: string; passwordHash?: string } = { name: body.name, phone: body.phone };
  if (body.newPassword) {
    const user = await db.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!(await bcrypt.compare(body.currentPassword ?? '', user.passwordHash ?? DUMMY_HASH))) {
      throw badRequest('Current password is wrong.');
    }
    data.passwordHash = await bcrypt.hash(body.newPassword, 12);
    await db.refreshToken.deleteMany({ where: { userId: req.user!.id } });
    await startSession(res, req.user!.id);
  }
  await db.user.update({ where: { id: req.user!.id }, data });
  if (body.workspaceName || body.timezone) {
    await db.workspace.updateMany({
      where: { ownerId: req.user!.id },
      data: { name: body.workspaceName, timezone: body.timezone },
    });
  }
  res.json(await me(req.user!.id));
});

auth.post('/forgot-password', limiter, async (req, res) => {
  const { email } = parse(z.object({ email: emailStr }), req.body);
  const user = await db.user.findUnique({ where: { email } });
  if (user) {
    const token = randomToken();
    await db.passwordReset.deleteMany({ where: { userId: user.id } });
    await db.passwordReset.create({
      data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    await sendMail({
      to: email,
      subject: `Reset your ${env.appName} password`,
      heading: 'Reset your password',
      lines: [`Hi ${user.name}, use the button below to set a new password. The link works for one hour.`],
      action: { label: 'Set new password', url: `${env.appUrl}/reset-password/${token}` },
    });
  }
  // Same answer either way.
  res.json({ ok: true });
});

auth.post('/reset-password', limiter, async (req, res) => {
  const body = parse(z.object({ token: z.string().min(10).max(100), password: passwordStr }), req.body);
  const row = await db.passwordReset.findUnique({ where: { tokenHash: sha256(body.token) } });
  if (!row || row.expiresAt < new Date()) throw badRequest('This reset link is invalid or has expired.');
  await db.$transaction([
    db.user.update({ where: { id: row.userId }, data: { passwordHash: await bcrypt.hash(body.password, 12) } }),
    db.passwordReset.deleteMany({ where: { userId: row.userId } }),
    db.refreshToken.deleteMany({ where: { userId: row.userId } }),
  ]);
  res.json({ ok: true });
});

async function invitation(token: string) {
  const invite = await db.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { workspace: true } });
  if (!invite || invite.expiresAt < new Date()) throw notFound('This invitation is invalid or has expired.');
  const user = await db.user.findUniqueOrThrow({ where: { email: invite.email } });
  return { invite, user };
}

auth.get('/invite/:token', limiter, async (req, res) => {
  const { invite, user } = await invitation(param(req, 'token'));
  res.json({ email: invite.email, name: user.name, workspaceName: invite.workspace.name, hasAccount: !!user.passwordHash });
});

auth.post('/invite/:token', limiter, async (req, res) => {
  const body = parse(z.object({ password: z.string().min(1).max(72), name: z.string().trim().max(80).optional() }), req.body);
  const { invite, user } = await invitation(param(req, 'token'));
  if (user.passwordHash) {
    if (!(await bcrypt.compare(body.password, user.passwordHash))) throw new HttpError(401, 'Wrong password.');
  } else {
    parse(passwordStr, body.password);
    await db.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(body.password, 12), name: body.name || user.name },
    });
  }
  await db.$transaction([
    db.workspaceMember.updateMany({
      where: { workspaceId: invite.workspaceId, userId: user.id, status: 'INVITED' },
      data: { status: 'ACTIVE' },
    }),
    db.invitation.delete({ where: { id: invite.id } }),
  ]);
  await startSession(res, user.id);
  res.json(await me(user.id));
});
