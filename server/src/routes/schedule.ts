import { z } from 'zod';
import { shootDaySchema, shootDaySceneSchema, shootDayCastSchema, arrangeSchema, patchOf } from '@nexora/shared';
import { db } from '../db';
import { parse, badRequest, notFound, param, HttpError } from '../lib/http';
import { requireExport } from '../lib/access';
import { logActivity } from '../lib/notify';
import { ensureRefs } from '../lib/refs';
import { listScenes } from '../lib/scenes';
import { schedulePdf } from '../pdf/production';
import { sendDownload } from '../pdf/render';
import { scoped } from './projects';

export async function loadSchedule(projectId: string) {
  const [days, scenes, characters, locations] = await Promise.all([
    db.shootDay.findMany({
      where: { projectId },
      include: {
        location: true,
        cast: true,
        scenes: { where: { scene: { removed: false } }, orderBy: { order: 'asc' }, include: { scene: true } },
      },
      orderBy: [{ dayNumber: 'asc' }, { date: 'asc' }],
    }),
    listScenes(projectId),
    db.character.findMany({ where: { projectId } }),
    db.location.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
  ]);
  return { days, scenes, characters, locations };
}

scoped.get('/schedule', async (req, res) => {
  res.json(await loadSchedule(req.project!.id));
});

scoped.get('/schedule/export', requireExport, async (req, res) => {
  sendDownload(res, 'shooting-schedule.pdf', await schedulePdf(req.project!.title, await loadSchedule(req.project!.id)));
});

async function findDay(projectId: string, id: string) {
  const day = await db.shootDay.findFirst({ where: { id, projectId }, include: { scenes: true } });
  if (!day) throw notFound('Shoot day not found.');
  return day;
}

scoped.post('/shoot-days', async (req, res) => {
  const body = parse(shootDaySchema, req.body);
  const projectId = req.project!.id;
  await ensureRefs(projectId, { locationId: body.locationId });
  const day = await db.shootDay.create({ data: { ...body, projectId } });
  await logActivity(projectId, req.user!.id, `added shoot day ${day.dayNumber}`, 'shootDay', day.id);
  res.status(201).json(day);
});

scoped.patch('/shoot-days/:dayId', async (req, res) => {
  const body = parse(patchOf(shootDaySchema), req.body);
  const day = await findDay(req.project!.id, param(req, 'dayId'));
  await ensureRefs(req.project!.id, { locationId: body.locationId });
  await db.shootDay.update({ where: { id: day.id }, data: body });
  await logActivity(req.project!.id, req.user!.id, `updated shoot day ${day.dayNumber}`, 'shootDay', day.id);
  res.json({ ok: true });
});

scoped.delete('/shoot-days/:dayId', async (req, res) => {
  const day = await findDay(req.project!.id, param(req, 'dayId'));
  await db.shootDay.delete({ where: { id: day.id } });
  await logActivity(req.project!.id, req.user!.id, `deleted shoot day ${day.dayNumber}`, 'shootDay', day.id);
  res.json({ ok: true });
});

/** Cast is pre-filled from the characters speaking in the scene. */
async function castFor(projectId: string, characterNames: string[]) {
  const rows = await db.character.findMany({ where: { projectId, name: { in: characterNames } }, select: { id: true } });
  return rows.map((r) => r.id);
}

scoped.post('/shoot-days/:dayId/scenes', async (req, res) => {
  const { sceneId } = parse(z.object({ sceneId: z.string() }), req.body);
  const projectId = req.project!.id;
  const day = await findDay(projectId, param(req, 'dayId'));
  const scene = await db.scene.findFirst({ where: { id: sceneId, projectId, removed: false } });
  if (!scene) throw badRequest('That scene is not in this project.');
  if (day.scenes.some((s) => s.sceneId === sceneId)) throw new HttpError(409, 'That scene is already on this day.');
  const entry = await db.shootDayScene.create({
    data: {
      shootDayId: day.id,
      sceneId,
      order: Math.max(-1, ...day.scenes.map((s) => s.order)) + 1,
      castIds: await castFor(projectId, scene.characters),
    },
  });
  await logActivity(projectId, req.user!.id, `scheduled scene ${scene.number} on day ${day.dayNumber}`, 'shootDay', day.id);
  res.status(201).json(entry);
});

scoped.patch('/shoot-days/:dayId/scenes/:entryId', async (req, res) => {
  const body = parse(shootDaySceneSchema, req.body);
  const day = await findDay(req.project!.id, param(req, 'dayId'));
  await ensureRefs(req.project!.id, { characterIds: body.castIds });
  const { count } = await db.shootDayScene.updateMany({ where: { id: param(req, 'entryId'), shootDayId: day.id }, data: body });
  if (!count) throw notFound();
  res.json({ ok: true });
});

scoped.delete('/shoot-days/:dayId/scenes/:entryId', async (req, res) => {
  const day = await findDay(req.project!.id, param(req, 'dayId'));
  await db.shootDayScene.deleteMany({ where: { id: param(req, 'entryId'), shootDayId: day.id } });
  res.json({ ok: true });
});

/**
 * Drag and drop: for each listed day, the given scene ids become that day's scenes in that order.
 * A scene moved between days keeps its times, notes and cast.
 */
scoped.put('/schedule/arrange', async (req, res) => {
  const { days } = parse(arrangeSchema, req.body);
  const projectId = req.project!.id;
  const existing = await db.shootDay.findMany({
    where: { projectId, id: { in: days.map((d) => d.id) } },
    include: { scenes: { include: { scene: true } } },
  });
  if (existing.length !== days.length) throw badRequest('Unknown shoot day.');
  const entries = existing.flatMap((d) => d.scenes);
  const scenes = await db.scene.findMany({ where: { projectId, removed: false } });

  const writes = [];
  for (const day of days) {
    const sceneIds = [...new Set(day.sceneIds)];
    for (const [order, sceneId] of sceneIds.entries()) {
      const scene = scenes.find((s) => s.id === sceneId);
      if (!scene) throw badRequest('Unknown scene.');
      const here = entries.find((e) => e.sceneId === sceneId && e.shootDayId === day.id);
      const moved = here ?? entries.find((e) => e.sceneId === sceneId);
      const keep = {
        startTime: moved?.startTime ?? '',
        endTime: moved?.endTime ?? '',
        notes: moved?.notes ?? '',
        castIds: moved?.castIds ?? (await castFor(projectId, scene.characters)),
      };
      writes.push(
        db.shootDayScene.upsert({
          where: { shootDayId_sceneId: { shootDayId: day.id, sceneId } },
          create: { shootDayId: day.id, sceneId, order, ...keep },
          update: { order },
        }),
      );
    }
    // Entries for scenes removed from the script are hidden, not deleted.
    writes.push(
      db.shootDayScene.deleteMany({ where: { shootDayId: day.id, sceneId: { notIn: sceneIds }, scene: { removed: false } } }),
    );
  }
  await db.$transaction(writes);
  await logActivity(projectId, req.user!.id, 'rearranged the shooting schedule', 'project', projectId);
  res.json({ ok: true });
});

scoped.put('/shoot-days/:dayId/cast', async (req, res) => {
  const { cast } = parse(z.object({ cast: z.array(shootDayCastSchema).max(200) }), req.body);
  const day = await findDay(req.project!.id, param(req, 'dayId'));
  await ensureRefs(req.project!.id, { characterIds: cast.map((c) => c.characterId) });
  await db.$transaction([
    db.shootDayCast.deleteMany({ where: { shootDayId: day.id } }),
    db.shootDayCast.createMany({ data: cast.map((c) => ({ ...c, shootDayId: day.id })), skipDuplicates: true }),
  ]);
  res.json({ ok: true });
});
