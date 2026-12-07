import { z } from 'zod';
import { locationSchema, patchOf } from '@nexora/shared';
import { db } from '../db';
import { parse, badRequest, notFound, param } from '../lib/http';
import { logActivity } from '../lib/notify';
import { upload, saveImage, removeStored } from '../lib/storage';
import { listScenes } from '../lib/scenes';
import { scoped } from './projects';

const withPhotos = { photos: { orderBy: { order: 'asc' as const } } };

scoped.get('/scenes', async (req, res) => {
  res.json(await listScenes(req.project!.id));
});

scoped.get('/locations', async (req, res) => {
  res.json(
    await db.location.findMany({
      where: { projectId: req.project!.id },
      include: { ...withPhotos, scenes: { where: { removed: false }, select: { id: true, number: true }, orderBy: { number: 'asc' } } },
      orderBy: { name: 'asc' },
    }),
  );
});

/** Scene-heading locations that do not have a location record yet. */
scoped.get('/locations/suggestions', async (req, res) => {
  const scenes = await listScenes(req.project!.id);
  const known = new Set(
    (await db.location.findMany({ where: { projectId: req.project!.id }, select: { name: true } })).map((l) =>
      l.name.trim().toUpperCase(),
    ),
  );
  const suggestions = new Map<string, number>();
  for (const s of scenes) {
    if (s.locationText && !s.locationId && !known.has(s.locationText)) {
      suggestions.set(s.locationText, (suggestions.get(s.locationText) ?? 0) + 1);
    }
  }
  res.json([...suggestions].map(([name, sceneCount]) => ({ name, sceneCount })));
});

async function find(projectId: string, id: string) {
  const location = await db.location.findFirst({ where: { id, projectId }, include: withPhotos });
  if (!location) throw notFound('Location not found.');
  return location;
}

scoped.get('/locations/:id', async (req, res) => {
  const location = await find(req.project!.id, param(req, 'id'));
  const scenes = await db.scene.findMany({ where: { locationId: location.id, removed: false }, orderBy: { number: 'asc' } });
  res.json({ ...location, scenes });
});

scoped.post('/locations', async (req, res) => {
  const body = parse(locationSchema, req.body);
  const projectId = req.project!.id;
  const location = await db.location.create({ data: { ...body, projectId } });
  await db.scene.updateMany({
    where: { projectId, locationId: null, locationText: body.name.trim().toUpperCase() },
    data: { locationId: location.id },
  });
  await logActivity(projectId, req.user!.id, `added location "${location.name}"`, 'location', location.id);
  res.status(201).json(location);
});

scoped.patch('/locations/:id', async (req, res) => {
  const body = parse(patchOf(locationSchema), req.body);
  const location = await find(req.project!.id, param(req, 'id'));
  await db.location.update({ where: { id: location.id }, data: body });
  await logActivity(req.project!.id, req.user!.id, `updated location "${location.name}"`, 'location', location.id);
  res.json({ ok: true });
});

scoped.delete('/locations/:id', async (req, res) => {
  const location = await find(req.project!.id, param(req, 'id'));
  await db.location.delete({ where: { id: location.id } });
  await removeStored(...location.photos.flatMap((p) => [p.url, p.thumbUrl]));
  await logActivity(req.project!.id, req.user!.id, `deleted location "${location.name}"`, 'location', location.id);
  res.json({ ok: true });
});

scoped.put('/locations/:id/scenes', async (req, res) => {
  const { sceneIds } = parse(z.object({ sceneIds: z.array(z.string()).max(1000) }), req.body);
  const location = await find(req.project!.id, param(req, 'id'));
  await db.$transaction([
    db.scene.updateMany({ where: { locationId: location.id, id: { notIn: sceneIds } }, data: { locationId: null } }),
    db.scene.updateMany({ where: { projectId: req.project!.id, id: { in: sceneIds } }, data: { locationId: location.id } }),
  ]);
  res.json({ ok: true });
});

scoped.post('/locations/:id/photos', upload.array('images', 20), async (req, res) => {
  const location = await find(req.project!.id, param(req, 'id'));
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw badRequest('Choose at least one image.');
  let order = Math.max(-1, ...location.photos.map((p) => p.order));
  for (const file of files) {
    const saved = await saveImage(req.project!.id, file.buffer);
    await db.locationPhoto.create({ data: { ...saved, locationId: location.id, order: ++order } });
  }
  res.status(201).json({ added: files.length });
});

scoped.put('/locations/:id/photos/order', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(z.string()).max(500) }), req.body);
  const location = await find(req.project!.id, param(req, 'id'));
  await db.$transaction(
    ids.map((id, order) => db.locationPhoto.updateMany({ where: { id, locationId: location.id }, data: { order } })),
  );
  res.json({ ok: true });
});

scoped.delete('/locations/:id/photos/:photoId', async (req, res) => {
  const location = await find(req.project!.id, param(req, 'id'));
  const photo = location.photos.find((p) => p.id === param(req, 'photoId'));
  if (!photo) throw notFound('Photo not found.');
  await db.locationPhoto.delete({ where: { id: photo.id } });
  await removeStored(photo.url, photo.thumbUrl);
  res.json({ ok: true });
});
