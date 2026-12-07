/** Beat sheet, cast and crew, and the links between a script and the rest of the production. */
import { z } from 'zod';
import type { Prisma, Contact } from '@prisma/client';
import {
  actsSchema, Act, beatSchema, contactSchema, patchOf, blocksFromDoc, docFromBlocks, newBlockId, paginate, parseSceneHeading,
  Block, PageSize,
} from '@nexora/shared';
import { db } from '../db';
import { parse, notFound, badRequest, forbidden, param } from '../lib/http';
import { documentAccess } from '../lib/access';
import { ensureRefs } from '../lib/refs';
import { listScenes, syncScenes } from '../lib/scenes';
import { logActivity } from '../lib/notify';
import { emitDocument } from '../lib/realtime';
import { scoped } from './projects';

const settingsOf = (settings: unknown) => ({ pageSize: ((settings as { pageSize?: PageSize })?.pageSize ?? 'A4') as PageSize });

// ---- Beat sheet ------------------------------------------------------------

function defaultActs(type: string): Act[] {
  const [one, two, three] = type === 'FEATURE' || type === 'WEB_SERIES' ? [30, 90, 120] : [3, 9, 12];
  return [
    { name: 'Act 1', summary: 'Setup', endPage: one },
    { name: 'Act 2', summary: 'Confrontation', endPage: two },
    { name: 'Act 3', summary: 'Resolution', endPage: three },
  ];
}

/** The page each scene heading starts on, per screenplay. */
async function scenePages(projectId: string) {
  const documents = await db.document.findMany({
    where: { projectId, kind: 'SCREENPLAY' },
    orderBy: { createdAt: 'asc' },
    select: { id: true, title: true, contentJson: true, settings: true },
  });
  const pages = new Map<string, number>();
  for (const doc of documents) {
    for (const page of paginate(blocksFromDoc(doc.contentJson), settingsOf(doc.settings).pageSize).pages) {
      for (const line of page.lines) {
        const key = `${doc.id}:${line.blockId}`;
        if (line.blockId && !pages.has(key)) pages.set(key, page.number);
      }
    }
  }
  return { documents, pages };
}

scoped.get('/beatsheet', async (req, res) => {
  const projectId = req.project!.id;
  const [beats, scenes, { documents, pages }] = await Promise.all([
    db.beat.findMany({ where: { projectId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    listScenes(projectId),
    scenePages(projectId),
  ]);
  const placed = scenes.map((s) => ({
    id: s.id,
    documentId: s.documentId,
    blockId: s.blockId,
    number: s.number,
    heading: s.heading,
    page: pages.get(`${s.documentId}:${s.blockId}`) ?? 1,
  }));
  const stored = req.project!.actsJson as unknown as Act[];
  res.json({
    acts: Array.isArray(stored) && stored.length ? stored : defaultActs(req.project!.type),
    beats: beats.map((b) => ({ ...b, scene: placed.find((s) => s.documentId === b.documentId && s.blockId === b.blockId) ?? null })),
    scenes: placed,
    screenplays: documents.map((d) => ({ id: d.id, title: d.title })),
  });
});

scoped.put('/beatsheet/acts', async (req, res) => {
  const { acts } = parse(actsSchema, req.body);
  await db.project.update({ where: { id: req.project!.id }, data: { actsJson: acts as unknown as Prisma.InputJsonValue } });
  res.json({ ok: true });
});

async function ownBeat(projectId: string, id: string) {
  const beat = await db.beat.findFirst({ where: { id, projectId } });
  if (!beat) throw notFound();
  return beat;
}

scoped.post('/beats', async (req, res) => {
  const body = parse(beatSchema, req.body);
  const projectId = req.project!.id;
  await ensureDocument(projectId, body.documentId);
  const last = await db.beat.aggregate({ where: { projectId }, _max: { order: true } });
  res.status(201).json(await db.beat.create({ data: { ...body, projectId, order: (last._max.order ?? -1) + 1 } }));
  await logActivity(projectId, req.user!.id, 'worked on the beat sheet', 'project', projectId);
});

async function ensureDocument(projectId: string, documentId: string | null | undefined) {
  if (documentId && !(await db.document.count({ where: { id: documentId, projectId, kind: 'SCREENPLAY' } }))) {
    throw badRequest('That screenplay is not part of this project.');
  }
}

scoped.patch('/beats/:id', async (req, res) => {
  const body = parse(patchOf(beatSchema.extend({ order: z.number().int().min(0).default(0) })), req.body);
  const beat = await ownBeat(req.project!.id, param(req, 'id'));
  await ensureDocument(req.project!.id, body.documentId);
  res.json(await db.beat.update({ where: { id: beat.id }, data: body }));
});

scoped.delete('/beats/:id', async (req, res) => {
  await db.beat.deleteMany({ where: { id: param(req, 'id'), projectId: req.project!.id } });
  res.json({ ok: true });
});

/** Turns a beat into a scene in the screenplay: its title becomes the heading, its notes the first action line. */
scoped.post('/beats/:id/to-script', async (req, res) => {
  const projectId = req.project!.id;
  const beat = await ownBeat(projectId, param(req, 'id'));
  const { documentId } = parse(z.object({ documentId: z.string() }), req.body);
  await ensureDocument(projectId, documentId);
  // A per-document share can be narrower than the project share.
  const found = await documentAccess(req.user!.id, documentId);
  if (!found?.access?.canEdit) throw forbidden('You have view-only access to that screenplay.');
  const doc = found.doc;
  const blocks = blocksFromDoc(doc.contentJson);
  if (beat.documentId === doc.id && blocks.some((b) => b.id === beat.blockId)) throw badRequest('This beat is already in the script.');

  const title = beat.title.toUpperCase();
  const heading: Block = {
    id: newBlockId(),
    el: 'scene',
    text: /^(INT|EXT|EST|I\/E)[./ ]/.test(title) ? title : `INT. ${title}`,
  };
  const added: Block[] = [heading];
  if (beat.description.trim()) added.push({ id: newBlockId(), el: 'action', text: beat.description.trim() });

  // Place it before the first scene that starts on a later page than the beat.
  const { pages } = await scenePages(projectId);
  const later = beat.page
    ? blocks.findIndex((b) => b.el === 'scene' && (pages.get(`${doc.id}:${b.id}`) ?? 1) > beat.page!)
    : -1;
  const kept = blocks.length === 1 && !blocks[0].text.trim() ? [] : blocks;
  const at = later < 0 ? kept.length : later;
  const content = docFromBlocks([...kept.slice(0, at), ...added, ...kept.slice(at)]) as unknown as Prisma.InputJsonValue;

  await db.documentVersion.create({
    data: { documentId: doc.id, contentJson: doc.contentJson as Prisma.InputJsonValue, authorId: doc.updatedById, label: 'Before adding a beat' },
  });
  const { count } = await db.document.updateMany({
    where: { id: doc.id, revision: doc.revision },
    data: { contentJson: content, revision: { increment: 1 }, updatedById: req.user!.id },
  });
  if (!count) throw badRequest('The screenplay changed while adding the beat. Try again.');
  await syncScenes(doc.id, projectId, content, settingsOf(doc.settings).pageSize);
  await db.beat.update({ where: { id: beat.id }, data: { documentId: doc.id, blockId: heading.id } });
  await logActivity(projectId, req.user!.id, `added a beat to "${doc.title}"`, 'document', doc.id);
  // Open editors reload, including this person's own other tabs.
  emitDocument(doc.id, { by: '', path: '/' });
  res.json({ documentId: doc.id, blockId: heading.id });
});

// ---- Cast and crew -----------------------------------------------------------

/** Characters carry a copy of their actor's details, which the schedule and call sheets read. */
const actorFields = (c: Contact) => ({ contactId: c.id, actorName: c.name, actorUserId: c.userId, phone: c.phone, email: c.email });
const noActor = { contactId: null, actorName: '', actorUserId: null, phone: '', email: '' };

async function linkCharacters(projectId: string, contact: Contact, characterIds: string[] | undefined) {
  if (contact.category !== 'CAST') {
    await db.character.updateMany({ where: { contactId: contact.id }, data: noActor });
    return;
  }
  if (characterIds) {
    await ensureRefs(projectId, { characterIds });
    await db.character.updateMany({ where: { contactId: contact.id, id: { notIn: characterIds } }, data: noActor });
    await db.character.updateMany({ where: { projectId, id: { in: characterIds } }, data: actorFields(contact) });
  } else {
    await db.character.updateMany({ where: { contactId: contact.id }, data: actorFields(contact) });
  }
}

scoped.post('/contacts', async (req, res) => {
  const { characterIds, ...body } = parse(contactSchema, req.body);
  const projectId = req.project!.id;
  await ensureRefs(projectId, { characterIds });
  const contact = await db.contact.create({ data: { ...body, projectId } });
  await linkCharacters(projectId, contact, characterIds);
  res.status(201).json(contact);
});

scoped.patch('/contacts/:id', async (req, res) => {
  const { characterIds, ...body } = parse(patchOf(contactSchema), req.body);
  const projectId = req.project!.id;
  const existing = await db.contact.findFirst({ where: { id: param(req, 'id'), projectId } });
  if (!existing) throw notFound();
  await ensureRefs(projectId, { characterIds });
  const contact = await db.contact.update({ where: { id: existing.id }, data: body });
  await linkCharacters(projectId, contact, characterIds);
  res.json(contact);
});

scoped.delete('/contacts/:id', async (req, res) => {
  const existing = await db.contact.findFirst({ where: { id: param(req, 'id'), projectId: req.project!.id } });
  if (existing) {
    await db.character.updateMany({ where: { contactId: existing.id }, data: noActor });
    await db.contact.delete({ where: { id: existing.id } });
  }
  res.json({ ok: true });
});

/** Everything the Cast & Crew page shows, including where each character appears and shoots. */
scoped.get('/cast-crew', async (req, res) => {
  const projectId = req.project!.id;
  const [contacts, characters, scenes, days] = await Promise.all([
    db.contact.findMany({ where: { projectId }, orderBy: [{ department: 'asc' }, { name: 'asc' }] }),
    db.character.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
    listScenes(projectId),
    db.shootDay.findMany({ where: { projectId }, orderBy: { dayNumber: 'asc' }, include: { scenes: true, cast: true } }),
  ]);
  res.json({
    contacts,
    characters: characters.map((c) => ({
      id: c.id,
      name: c.name,
      contactId: c.contactId,
      scenes: scenes.filter((s) => s.characters.includes(c.name)).map((s) => ({ number: s.number, heading: s.heading, documentId: s.documentId, blockId: s.blockId })),
      days: days
        .filter((d) => d.scenes.some((s) => s.castIds.includes(c.id)) || d.cast.some((x) => x.characterId === c.id))
        .map((d) => ({ id: d.id, dayNumber: d.dayNumber, date: d.date })),
    })),
  });
});

// ---- What each scene is connected to ------------------------------------------

scoped.get('/scene-links', async (req, res) => {
  const projectId = req.project!.id;
  const [scenes, shots, frames, days, characters, beats] = await Promise.all([
    listScenes(projectId),
    db.shot.findMany({ where: { projectId }, orderBy: { order: 'asc' } }),
    db.storyboardFrame.findMany({ where: { projectId }, orderBy: { order: 'asc' }, select: { id: true, sceneId: true, shotId: true, thumbUrl: true } }),
    db.shootDay.findMany({ where: { projectId }, orderBy: { dayNumber: 'asc' }, include: { scenes: true, callSheets: { select: { id: true, version: true, status: true } } } }),
    db.character.findMany({ where: { projectId } }),
    db.beat.findMany({ where: { projectId } }),
  ]);
  res.json(
    scenes.map((s) => {
      const own = shots.filter((x) => x.sceneId === s.id);
      return {
        sceneId: s.id,
        documentId: s.documentId,
        blockId: s.blockId,
        number: s.number,
        heading: s.heading,
        locationText: parseSceneHeading(s.heading).location,
        location: s.location,
        cast: s.characters.map((name) => ({ character: name, actor: characters.find((c) => c.name === name)?.actorName ?? '' })),
        days: days
          .filter((d) => d.scenes.some((x) => x.sceneId === s.id))
          .map((d) => ({ id: d.id, dayNumber: d.dayNumber, date: d.date, callSheets: d.callSheets })),
        shots: own.map((x) => ({ id: x.id, shotNumber: x.shotNumber, size: x.size, description: x.description, status: x.status })),
        frames: frames.filter((f) => f.sceneId === s.id || own.some((x) => x.id === f.shotId)).map((f) => ({ id: f.id, thumbUrl: f.thumbUrl })),
        beats: beats.filter((b) => b.documentId === s.documentId && b.blockId === s.blockId).map((b) => ({ id: b.id, title: b.title })),
      };
    }),
  );
});
