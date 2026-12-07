import type { Request } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { shotSchema, patchOf, formatMinutes } from '@nexora/shared';
import { db } from '../db';
import { parse, notFound, param } from '../lib/http';
import { requireExport } from '../lib/access';
import { logActivity } from '../lib/notify';
import { ensureRefs } from '../lib/refs';
import { shotListPdf } from '../pdf/production';
import { sendDownload } from '../pdf/render';
import { scoped } from './projects';

const include = {
  scene: { select: { id: true, number: true, heading: true } },
  shootDay: { select: { id: true, dayNumber: true } },
  frames: { select: { id: true, thumbUrl: true }, orderBy: { order: 'asc' as const } },
};

const filterSchema = z.object({
  sceneId: z.string().optional(),
  shootDayId: z.string().optional(),
  status: z.enum(['PLANNED', 'SHOT', 'DROPPED']).optional(),
});

const list = (req: Request) =>
  db.shot.findMany({
    where: { projectId: req.project!.id, ...filterSchema.parse(req.query) },
    include,
    orderBy: { order: 'asc' },
  });

scoped.get('/shots', async (req, res) => {
  res.json(await list(req));
});

/** 1A, 1B ... 1Z, 1AA */
export function shotLabel(sceneNumber: number | undefined, taken: string[]): string {
  const letters = (n: number): string => (n >= 26 ? letters(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
  for (let i = 0; ; i++) {
    const label = `${sceneNumber ?? ''}${letters(i)}`;
    if (!taken.includes(label)) return label;
  }
}

scoped.post('/shots', async (req, res) => {
  const body = parse(shotSchema, req.body);
  const projectId = req.project!.id;
  await ensureRefs(projectId, body);
  const scene = body.sceneId ? await db.scene.findUnique({ where: { id: body.sceneId } }) : null;
  const siblings = await db.shot.findMany({ where: { projectId, sceneId: body.sceneId }, select: { shotNumber: true } });
  const last = await db.shot.aggregate({ where: { projectId }, _max: { order: true } });
  const shot = await db.shot.create({
    data: {
      ...body,
      shotNumber: body.shotNumber || shotLabel(scene?.number, siblings.map((s) => s.shotNumber)),
      projectId,
      order: (last._max.order ?? -1) + 1,
    },
    include,
  });
  await logActivity(projectId, req.user!.id, 'added shots', 'project', projectId);
  res.status(201).json(shot);
});

scoped.put('/shots/order', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(z.string()).max(5000) }), req.body);
  const rows = await db.shot.findMany({ where: { projectId: req.project!.id, id: { in: ids } }, select: { id: true, order: true } });
  // Reorder within the positions these shots already occupy, so a filtered view does not disturb the rest.
  const slots = rows.map((r) => r.order).sort((a, b) => a - b);
  const known = ids.filter((id) => rows.some((r) => r.id === id));
  await db.$transaction(known.map((id, i) => db.shot.update({ where: { id }, data: { order: slots[i] } })));
  res.json({ ok: true });
});

scoped.patch('/shots/:id', async (req, res) => {
  const body = parse(patchOf(shotSchema), req.body);
  const projectId = req.project!.id;
  await ensureRefs(projectId, body);
  const { count } = await db.shot.updateMany({ where: { id: param(req, 'id'), projectId }, data: body });
  if (!count) throw notFound('Shot not found.');
  await logActivity(projectId, req.user!.id, 'edited the shot list', 'project', projectId);
  res.json({ ok: true });
});

scoped.delete('/shots/:id', async (req, res) => {
  await db.shot.deleteMany({ where: { id: param(req, 'id'), projectId: req.project!.id } });
  res.json({ ok: true });
});

const COLUMNS = [
  'Scene', 'Shot', 'Size', 'Angle', 'Movement', 'Lens', 'Camera / equipment', 'FPS',
  'Description', 'Sound', 'Est. min', 'Status', 'Shoot day',
];

/** Cells beginning with = + - @ would run as formulas when opened in a spreadsheet. */
const safeCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

scoped.get('/shots/export', requireExport, async (req, res) => {
  const { format } = parse(z.object({ format: z.enum(['pdf', 'csv', 'xlsx']) }), req.query);
  const query = { ...req.query };
  delete query.format;
  const shots = await db.shot.findMany({
    where: { projectId: req.project!.id, ...filterSchema.parse(query) },
    include,
    orderBy: { order: 'asc' },
  });
  const total = formatMinutes(shots.filter((s) => s.status !== 'DROPPED').reduce((n, s) => n + s.estMinutes, 0));
  if (format === 'pdf') return sendDownload(res, 'shot-list.pdf', await shotListPdf(req.project!.title, shots, total));

  const rows = shots.map((s) => [
    s.scene ? String(s.scene.number) : '', s.shotNumber, s.size, s.angle, s.movement, s.lens, s.equipment, s.frameRate,
    s.description, s.sound, s.estMinutes, s.status.toLowerCase(), s.shootDay ? `Day ${s.shootDay.dayNumber}` : '',
  ].map((v) => (typeof v === 'string' ? safeCell(v) : v)));

  if (format === 'csv') {
    const csv = [COLUMNS, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    // BOM so Excel reads Telugu text as UTF-8.
    return sendDownload(res, 'shot-list.csv', Buffer.from('﻿' + csv));
  }
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Shot list', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRow(COLUMNS).font = { bold: true };
  sheet.addRows(rows);
  sheet.columns.forEach((c, i) => (c.width = i === 8 ? 50 : i === 6 ? 22 : 12));
  sendDownload(res, 'shot-list.xlsx', Buffer.from(await book.xlsx.writeBuffer()));
});
