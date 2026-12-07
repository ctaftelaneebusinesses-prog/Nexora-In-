import { z } from 'zod';
import { frameSchema, patchOf } from '@nexora/shared';
import { db } from '../db';
import { parse, badRequest, notFound, param } from '../lib/http';
import { requireExport } from '../lib/access';
import { logActivity } from '../lib/notify';
import { upload, saveImage, removeStored } from '../lib/storage';
import { ensureRefs } from '../lib/refs';
import { storyboardPdf } from '../pdf/production';
import { sendDownload } from '../pdf/render';
import { scoped } from './projects';

const include = {
  scene: { select: { id: true, number: true, heading: true } },
  shot: { select: { id: true, shotNumber: true } },
};

const frames = (projectId: string, sceneId?: string) =>
  db.storyboardFrame.findMany({ where: { projectId, sceneId }, include, orderBy: { order: 'asc' } });

scoped.get('/frames', async (req, res) => {
  res.json(await frames(req.project!.id));
});

async function find(projectId: string, id: string) {
  const frame = await db.storyboardFrame.findFirst({ where: { id, projectId } });
  if (!frame) throw notFound('Frame not found.');
  return frame;
}

const nextOrder = async (projectId: string) =>
  ((await db.storyboardFrame.aggregate({ where: { projectId }, _max: { order: true } }))._max.order ?? -1) + 1;

/** Duplicated frames share image files, so only delete a file once nothing points at it. */
async function releaseImage(imageUrl: string, thumbUrl: string) {
  if (!(await db.storyboardFrame.count({ where: { imageUrl } }))) await removeStored(imageUrl, thumbUrl);
}

scoped.post('/frames', upload.array('images', 20), async (req, res) => {
  const projectId = req.project!.id;
  const { sceneId } = parse(z.object({ sceneId: z.string().optional() }), req.body);
  await ensureRefs(projectId, { sceneId });
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw badRequest('Choose at least one image.');
  let order = await nextOrder(projectId);
  const created = [];
  for (const file of files) {
    const { url, thumbUrl } = await saveImage(projectId, file.buffer);
    created.push(
      await db.storyboardFrame.create({
        data: { projectId, sceneId: sceneId || null, imageUrl: url, thumbUrl, order: order++ },
        include,
      }),
    );
  }
  await logActivity(projectId, req.user!.id, 'added storyboard frames', 'project', projectId);
  res.status(201).json(created);
});

scoped.put('/frames/order', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(z.string()).max(5000) }), req.body);
  const rows = await db.storyboardFrame.findMany({
    where: { projectId: req.project!.id, id: { in: ids } },
    select: { id: true, order: true },
  });
  const slots = rows.map((r) => r.order).sort((a, b) => a - b);
  const known = ids.filter((id) => rows.some((r) => r.id === id));
  await db.$transaction(known.map((id, i) => db.storyboardFrame.update({ where: { id }, data: { order: slots[i] } })));
  res.json({ ok: true });
});

scoped.patch('/frames/:id', async (req, res) => {
  const body = parse(patchOf(frameSchema), req.body);
  const projectId = req.project!.id;
  await ensureRefs(projectId, body);
  const frame = await find(projectId, param(req, 'id'));
  await db.storyboardFrame.update({ where: { id: frame.id }, data: body });
  await logActivity(projectId, req.user!.id, 'edited the storyboard', 'project', projectId);
  res.json({ ok: true });
});

scoped.post('/frames/:id/replace', upload.single('image'), async (req, res) => {
  const frame = await find(req.project!.id, param(req, 'id'));
  if (!req.file) throw badRequest('Choose an image.');
  const { url, thumbUrl } = await saveImage(req.project!.id, req.file.buffer);
  await db.storyboardFrame.update({ where: { id: frame.id }, data: { imageUrl: url, thumbUrl } });
  await releaseImage(frame.imageUrl, frame.thumbUrl);
  res.json({ imageUrl: url, thumbUrl });
});

scoped.post('/frames/:id/duplicate', async (req, res) => {
  const { id, order, ...rest } = await find(req.project!.id, param(req, 'id'));
  await db.storyboardFrame.updateMany({
    where: { projectId: rest.projectId, order: { gt: order } },
    data: { order: { increment: 1 } },
  });
  res.status(201).json(await db.storyboardFrame.create({ data: { ...rest, order: order + 1 }, include }));
});

scoped.delete('/frames/:id', async (req, res) => {
  const frame = await find(req.project!.id, param(req, 'id'));
  await db.storyboardFrame.delete({ where: { id: frame.id } });
  await releaseImage(frame.imageUrl, frame.thumbUrl);
  res.json({ ok: true });
});

scoped.get('/frames/export', requireExport, async (req, res) => {
  const { perPage, sceneId } = parse(
    z.object({ perPage: z.enum(['3', '6']).default('6'), sceneId: z.string().optional() }),
    req.query,
  );
  const rows = await frames(req.project!.id, sceneId);
  sendDownload(res, 'storyboard.pdf', await storyboardPdf(req.project!.title, rows, Number(perPage) as 3 | 6));
});
