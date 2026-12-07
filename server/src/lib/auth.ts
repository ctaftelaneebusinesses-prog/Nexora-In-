import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { db } from '../db';
import { env } from '../env';
import { HttpError } from './http';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const ACCESS_COOKIE = 'nx_at';
const REFRESH_COOKIE = 'nx_rt';
const ACCESS_TTL = 15 * 60;
const REFRESH_TTL = 30 * 24 * 60 * 60;

export const randomToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

const cookie = (maxAge: number, path: string) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: env.secureCookies,
  maxAge: maxAge * 1000,
  path,
});

export async function startSession(res: Response, userId: string) {
  const refresh = randomToken();
  await db.refreshToken.create({
    data: { userId, tokenHash: sha256(refresh), expiresAt: new Date(Date.now() + REFRESH_TTL * 1000) },
  });
  res.cookie(ACCESS_COOKIE, jwt.sign({ sub: userId }, env.jwtSecret, { expiresIn: ACCESS_TTL }), cookie(ACCESS_TTL, '/'));
  res.cookie(REFRESH_COOKIE, refresh, cookie(REFRESH_TTL, '/api/auth'));
}

export async function refreshSession(req: Request, res: Response) {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  const row = token ? await db.refreshToken.findUnique({ where: { tokenHash: sha256(token) } }) : null;
  if (!row || row.expiresAt < new Date()) throw new HttpError(401, 'Session expired. Please log in again.');
  // Rotate: a refresh token works exactly once.
  const { count } = await db.refreshToken.deleteMany({ where: { id: row.id } });
  if (!count) throw new HttpError(401, 'Session expired. Please log in again.');
  await startSession(res, row.userId);
  return row.userId;
}

export async function endSession(req: Request, res: Response) {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE];
  if (token) await db.refreshToken.deleteMany({ where: { tokenHash: sha256(token) } });
  res.clearCookie(ACCESS_COOKIE, { path: '/' });
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
}

export function userIdFromCookieHeader(header: string | undefined): string | null {
  const token = header?.match(new RegExp(`(?:^|;\\s*)${ACCESS_COOKIE}=([^;]+)`))?.[1];
  return token ? verifyAccess(decodeURIComponent(token)) : null;
}

function verifyAccess(token: string): string | null {
  try {
    return String((jwt.verify(token, env.jwtSecret) as jwt.JwtPayload).sub);
  } catch {
    return null;
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token: string | undefined = req.cookies?.[ACCESS_COOKIE];
  const userId = token ? verifyAccess(token) : null;
  const user = userId
    ? await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, phone: true } })
    : null;
  if (!user) throw new HttpError(401, 'Please log in.');
  req.user = user;
  next();
}
