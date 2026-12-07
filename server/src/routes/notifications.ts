import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { parse } from '../lib/http';
import { requireAuth } from '../lib/auth';

export const notifications = Router();
notifications.use(requireAuth);

notifications.get('/', async (req, res) => {
  const userId = req.user!.id;
  const [items, unread] = await Promise.all([
    db.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 40 }),
    db.notification.count({ where: { userId, readAt: null } }),
  ]);
  res.json({ items, unread });
});

notifications.post('/read', async (req, res) => {
  const { id } = parse(z.object({ id: z.string().optional() }), req.body);
  await db.notification.updateMany({ where: { userId: req.user!.id, readAt: null, id }, data: { readAt: new Date() } });
  res.json({ ok: true });
});
