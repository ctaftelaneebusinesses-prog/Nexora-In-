import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Prisma, Project, CallSheet } from '@prisma/client';
import { z } from 'zod';
import { callSheetDataSchema, CallSheetData, formatDate, formatTime } from '@nexora/shared';
import { db } from '../db';
import { env } from '../env';
import { parse, badRequest, notFound, param } from '../lib/http';
import { randomToken } from '../lib/auth';
import { requireExport } from '../lib/access';
import { logActivity, notify } from '../lib/notify';
import { sendMail } from '../lib/mail';
import { emitProject } from '../lib/realtime';
import { ensureRefs } from '../lib/refs';
import { buildCallSheet } from '../lib/callsheet';
import { callSheetPdf } from '../pdf/production';
import { sendDownload } from '../pdf/render';
import { scoped } from './projects';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const dataOf = (v: unknown) => v as CallSheetData;

async function find(projectId: string, id: string) {
  const sheet = await db.callSheet.findFirst({
    where: { id, projectId },
    include: { recipients: { orderBy: { name: 'asc' } } },
  });
  if (!sheet) throw notFound('Call sheet not found.');
  return sheet;
}

const shareUrl = (token: string) => `${env.appUrl}/cs/${token}`;

scoped.get('/call-sheets', async (req, res) => {
  const sheets = await db.callSheet.findMany({
    where: { projectId: req.project!.id },
    include: { recipients: { select: { status: true } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json(
    sheets.map(({ dataJson, sentDataJson: _sent, recipients, ...s }) => ({
      ...s,
      production: dataOf(dataJson).production,
      crewCall: dataOf(dataJson).times.crewCall,
      recipients: recipients.length,
      confirmed: recipients.filter((r) => r.status === 'CONFIRMED').length,
      declined: recipients.filter((r) => r.status === 'DECLINED').length,
    })),
  );
});

scoped.post('/call-sheets', async (req, res) => {
  const { shootDayId } = parse(z.object({ shootDayId: z.string().nullable().default(null) }), req.body);
  const project = req.project!;
  await ensureRefs(project.id, { shootDayId });
  const { workspace: _ws, ...row } = project;
  const sheet = await db.callSheet.create({
    data: {
      projectId: project.id,
      shootDayId,
      dataJson: json(await buildCallSheet(row as Project, shootDayId)),
      createdById: req.user!.id,
    },
  });
  await db.callSheet.update({ where: { id: sheet.id }, data: { seriesId: sheet.id } });
  await logActivity(project.id, req.user!.id, 'created a call sheet', 'callSheet', sheet.id);
  res.status(201).json({ id: sheet.id });
});

scoped.get('/call-sheets/:id', async (req, res) => {
  const { recipients, sentDataJson, ...sheet } = await find(req.project!.id, param(req, 'id'));
  res.json({
    ...sheet,
    editedSinceSent: !!sentDataJson && JSON.stringify(sentDataJson) !== JSON.stringify(sheet.dataJson),
    // Response links are capabilities that act as the recipient, so only editors receive them.
    recipients: recipients.map(({ token, ...r }) => ({ ...r, url: req.access!.canEdit ? shareUrl(token) : null })),
  });
});

scoped.put('/call-sheets/:id', async (req, res) => {
  const { data } = parse(z.object({ data: callSheetDataSchema }), req.body);
  const sheet = await find(req.project!.id, param(req, 'id'));
  await db.callSheet.update({ where: { id: sheet.id }, data: { dataJson: json(data) } });
  await logActivity(req.project!.id, req.user!.id, 'edited a call sheet', 'callSheet', sheet.id);
  res.json({ ok: true });
});

scoped.delete('/call-sheets/:id', async (req, res) => {
  const sheet = await find(req.project!.id, param(req, 'id'));
  await db.callSheet.delete({ where: { id: sheet.id } });
  await logActivity(req.project!.id, req.user!.id, 'deleted a call sheet', 'callSheet', sheet.id);
  res.json({ ok: true });
});

scoped.post('/call-sheets/:id/duplicate', async (req, res) => {
  const { mode } = parse(z.object({ mode: z.enum(['copy', 'version']).default('copy') }), req.body);
  const sheet = await find(req.project!.id, param(req, 'id'));
  let version = 1;
  if (mode === 'version') {
    const latest = await db.callSheet.aggregate({ where: { seriesId: sheet.seriesId }, _max: { version: true } });
    version = (latest._max.version ?? sheet.version) + 1;
  }
  const copy = await db.callSheet.create({
    data: {
      projectId: sheet.projectId,
      shootDayId: sheet.shootDayId,
      seriesId: mode === 'version' ? sheet.seriesId : null,
      dataJson: json(sheet.dataJson),
      version,
      createdById: req.user!.id,
    },
  });
  if (mode === 'copy') await db.callSheet.update({ where: { id: copy.id }, data: { seriesId: copy.id } });
  res.status(201).json({ id: copy.id });
});

scoped.get('/weather', async (req, res) => {
  const q = parse(
    z.object({
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    req.query,
  );
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(q.lat),
    longitude: String(q.lng),
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
    timezone: req.project!.workspace.timezone,
    start_date: q.date,
    end_date: q.date,
  }).toString();
  let daily: Record<string, (string | number | null)[]> | undefined;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    daily = response.ok ? ((await response.json()) as { daily?: typeof daily }).daily : undefined;
  } catch {
    throw badRequest('The weather service could not be reached. Try again shortly.');
  }
  if (daily?.temperature_2m_max?.[0] == null) {
    throw badRequest('No forecast for that date yet. Forecasts open about 16 days ahead.');
  }
  res.json({
    tempMin: Number(daily.temperature_2m_min[0]),
    tempMax: Number(daily.temperature_2m_max[0]),
    rain: Number(daily.precipitation_probability_max[0] ?? 0),
    sunrise: String(daily.sunrise[0]).slice(11, 16),
    sunset: String(daily.sunset[0]).slice(11, 16),
  });
});

function people(data: CallSheetData) {
  return [
    ...data.cast.map((c) => ({
      key: c.id,
      userId: c.userId,
      name: c.actor || c.character,
      email: c.email,
      phone: c.phone,
      callTime: c.pickup || c.makeup || c.wardrobe || c.onSet || data.times.crewCall,
    })),
    ...data.crew.map((c) => ({
      key: c.id,
      userId: c.userId,
      name: c.name,
      email: c.email,
      phone: c.phone,
      callTime: c.callTime || data.times.crewCall,
    })),
  ];
}

const safePdf = (data: CallSheetData, sheet: CallSheet) =>
  callSheetPdf(data, sheet.version).catch((err) => {
    console.error('Call sheet PDF failed:', err.message);
    return null;
  });

scoped.post('/call-sheets/:id/send', async (req, res) => {
  const body = parse(
    z.object({ keys: z.array(z.string()).min(1, 'Choose at least one person').max(500), message: z.string().max(500).default('') }),
    req.body,
  );
  const sheet = await find(req.project!.id, param(req, 'id'));
  const data = callSheetDataSchema.parse(sheet.dataJson);
  const chosen = people(data).filter((p, i, all) => body.keys.includes(p.key) && all.findIndex((x) => x.key === p.key) === i);
  if (!chosen.length) throw badRequest('Save the call sheet first, then choose recipients.');

  // userId arrives inside editor-supplied data, so only notify real members of this workspace.
  const members = await db.workspaceMember.findMany({
    where: { workspaceId: req.project!.workspaceId, status: { not: 'DISABLED' } },
    include: { user: true },
  });
  await db.callSheet.update({
    where: { id: sheet.id },
    data: { sentDataJson: json(sheet.dataJson), sentAt: new Date(), status: 'SENT' },
  });

  const pdf = await safePdf(data, sheet);
  const date = formatDate(data.production.date) || 'the shoot';
  let emailed = 0;
  for (const person of chosen) {
    const member = members.find((m) => m.userId === person.userId);
    const email = person.email || member?.user.email || '';
    const fields = {
      userId: member?.userId ?? null,
      name: person.name,
      email,
      phone: person.phone,
      callTime: person.callTime,
      status: 'SENT' as const,
      sentAt: new Date(),
      viewedAt: null,
      respondedAt: null,
    };
    const recipient = await db.callSheetRecipient.upsert({
      where: { callSheetId_key: { callSheetId: sheet.id, key: person.key } },
      create: { ...fields, callSheetId: sheet.id, key: person.key, token: randomToken() },
      update: fields,
    });
    const subject = `Call sheet: ${data.production.title}, ${date} (your call ${formatTime(person.callTime)})`;
    if (member) {
      await notify(member.userId, 'callsheet', { title: subject, body: body.message, link: `/cs/${recipient.token}` });
    }
    if (email) {
      const ok = await sendMail({
        to: email,
        subject,
        heading: `${data.production.title}: Day ${data.production.dayNumber}`,
        lines: [
          `Hi ${person.name},`,
          `Your call time is ${formatTime(person.callTime)} on ${date}.`,
          ...(body.message ? [body.message] : []),
          'Please open the call sheet and confirm.',
        ],
        action: { label: 'Open call sheet', url: shareUrl(recipient.token) },
        attachments: pdf ? [{ filename: 'call-sheet.pdf', content: pdf }] : undefined,
      });
      if (ok) emailed++;
    }
  }
  await logActivity(req.project!.id, req.user!.id, `sent a call sheet to ${chosen.length} people`, 'callSheet', sheet.id);
  res.json({ sent: chosen.length, emailed });
});

scoped.get('/call-sheets/:id/export', requireExport, async (req, res) => {
  const sheet = await find(req.project!.id, param(req, 'id'));
  const data = callSheetDataSchema.parse(sheet.dataJson);
  sendDownload(res, `call-sheet-day-${data.production.dayNumber}-v${sheet.version}.pdf`, await callSheetPdf(data, sheet.version));
});

// ---- Recipient pages: the unguessable token is the credential ---------------

export const publicCallSheets = Router();
publicCallSheets.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));

async function recipient(token: string) {
  const row = await db.callSheetRecipient.findUnique({
    where: { token },
    include: { callSheet: { include: { project: true } } },
  });
  if (!row?.callSheet.sentDataJson) throw notFound('This call sheet link is no longer valid.');
  // Removing or deactivating a team member also kills the links they were sent.
  if (row.userId) {
    const member = await db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: row.callSheet.project.workspaceId, userId: row.userId } },
    });
    if (!member || member.status === 'DISABLED') throw notFound('This call sheet link is no longer valid.');
  }
  return row;
}

publicCallSheets.get('/:token', async (req, res) => {
  const row = await recipient(param(req, 'token'));
  res.json({
    data: row.callSheet.sentDataJson,
    version: row.callSheet.version,
    me: { key: row.key, name: row.name, callTime: row.callTime, status: row.status, respondedAt: row.respondedAt },
  });
});

publicCallSheets.post('/:token/view', async (req, res) => {
  const row = await recipient(param(req, 'token'));
  if (!row.viewedAt) {
    await db.callSheetRecipient.update({
      where: { id: row.id },
      data: { viewedAt: new Date(), status: row.status === 'SENT' ? 'VIEWED' : row.status },
    });
    emitProject(row.callSheet.projectId, { resource: 'call-sheets' });
  }
  res.json({ ok: true });
});

publicCallSheets.post('/:token/respond', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['CONFIRMED', 'DECLINED']) }), req.body);
  const row = await recipient(param(req, 'token'));
  await db.callSheetRecipient.update({
    where: { id: row.id },
    data: { status, respondedAt: new Date(), viewedAt: row.viewedAt ?? new Date() },
  });
  const project = await db.project.findUniqueOrThrow({
    where: { id: row.callSheet.projectId },
    include: { workspace: true },
  });
  for (const userId of new Set([project.workspace.ownerId, row.callSheet.createdById])) {
    await notify(userId, 'callsheet-response', {
      title: `${row.name} ${status === 'CONFIRMED' ? 'confirmed' : "can't make it"}`,
      body: project.title,
      link: `/projects/${project.id}/call-sheets/${row.callSheetId}`,
    });
  }
  emitProject(project.id, { resource: 'call-sheets' });
  res.json({ ok: true });
});

publicCallSheets.get('/:token/pdf', async (req, res) => {
  const row = await recipient(param(req, 'token'));
  const data = callSheetDataSchema.parse(row.callSheet.sentDataJson);
  sendDownload(res, 'call-sheet.pdf', await callSheetPdf(data, row.callSheet.version, row.key));
});
