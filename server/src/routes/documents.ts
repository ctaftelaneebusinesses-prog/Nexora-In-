import { Router, Request } from 'express';
import { Prisma, Document } from '@prisma/client';
import { z } from 'zod';
import sanitizeHtml from 'sanitize-html';
import mammoth from 'mammoth';
import {
  DOC_KINDS,
  DOC_KIND_LABELS,
  documentSettingsSchema,
  saveDocumentSchema,
  commentSchema,
  docFromBlocks,
  newBlockId,
  fromFountain,
  fromFdx,
  blocksFromDoc,
  toFountain,
} from '@nexora/shared';
import { db } from '../db';
import { parse, HttpError, badRequest, forbidden, notFound, param } from '../lib/http';
import { requireAuth } from '../lib/auth';
import { documentGuard, projectAccess, requireExport, requireManage } from '../lib/access';
import { logActivity } from '../lib/notify';
import { upload } from '../lib/storage';
import { applyShares, memberList } from '../lib/shares';
import { syncScenes } from '../lib/scenes';
import { escapeHtml } from '../lib/mail';
import { scoped as projectScoped } from './projects';
import { documentPdf } from '../pdf/document';
import { documentDocx } from '../pdf/docx';
import { sendDownload } from '../pdf/render';

const json = (v: unknown) => v as Prisma.InputJsonValue;
export const settingsOf = (doc: Document) => documentSettingsSchema.parse(doc.settings ?? {});

// ---- Create (under a project) --------------------------------------------

projectScoped.post('/documents', async (req, res) => {
  const body = parse(
    z.object({ kind: z.enum(DOC_KINDS), title: z.string().trim().max(160).optional() }),
    req.body,
  );
  const screenplay = body.kind === 'SCREENPLAY';
  const doc = await db.document.create({
    data: {
      projectId: req.project!.id,
      kind: body.kind,
      title: body.title || DOC_KIND_LABELS[body.kind],
      contentJson: json(
        screenplay
          ? docFromBlocks([{ id: newBlockId(), el: 'scene', text: '' }])
          : { type: 'doc', content: [{ type: 'paragraph' }] },
      ),
      settings: json(
        documentSettingsSchema.parse({
          pageSize: screenplay ? 'LETTER' : 'A4',
          titlePage: screenplay ? { title: req.project!.title, writtenBy: req.user!.name } : {},
        }),
      ),
      createdById: req.user!.id,
      updatedById: req.user!.id,
    },
  });
  await logActivity(doc.projectId, req.user!.id, `created "${doc.title}"`, 'document', doc.id);
  res.status(201).json(doc);
});

// ---- Single document ------------------------------------------------------

export const documents = Router();
documents.use(requireAuth);
const one = Router({ mergeParams: true });
one.use(documentGuard);
documents.use('/:documentId', one);

const names = async (ids: string[]) =>
  new Map(
    (await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]),
  );

one.get('/', async (req, res) => {
  const doc = req.doc!;
  const users = await names([doc.updatedById]);
  res.json({
    ...doc,
    settings: settingsOf(doc),
    access: req.access,
    projectTitle: req.project!.title,
    updatedByName: users.get(doc.updatedById) ?? '',
  });
});

const VERSION_GAP_MS = 10 * 60 * 1000;
const MAX_AUTO_VERSIONS = 200;

/** Snapshot the content that is about to be replaced, at most every 10 minutes per author. */
async function snapshot(doc: Document, nextAuthor: string) {
  if (!doc.revision) return;
  const last = await db.documentVersion.findFirst({ where: { documentId: doc.id }, orderBy: { createdAt: 'desc' } });
  const due = !last || Date.now() - last.createdAt.getTime() > VERSION_GAP_MS || doc.updatedById !== nextAuthor;
  if (!due) return;
  await db.documentVersion.create({
    data: { documentId: doc.id, contentJson: json(doc.contentJson), authorId: doc.updatedById },
  });
  const stale = await db.documentVersion.findMany({
    where: { documentId: doc.id, label: '' },
    orderBy: { createdAt: 'desc' },
    skip: MAX_AUTO_VERSIONS,
    select: { id: true },
  });
  if (stale.length) await db.documentVersion.deleteMany({ where: { id: { in: stale.map((v) => v.id) } } });
}

/** Writes new content only if nobody else saved in between (optimistic concurrency). */
async function write(req: Request, baseRevision: number, data: Prisma.DocumentUpdateInput) {
  const { count } = await db.document.updateMany({
    where: { id: req.doc!.id, revision: baseRevision },
    data: { ...(data as Prisma.DocumentUpdateManyMutationInput), revision: { increment: 1 }, updatedById: req.user!.id },
  });
  if (!count) {
    const current = await db.document.findUniqueOrThrow({ where: { id: req.doc!.id } });
    const users = await names([current.updatedById]);
    throw new HttpError(409, `${users.get(current.updatedById) ?? 'Someone'} saved a newer version of this document.`, {
      revision: current.revision,
    });
  }
  const doc = await db.document.findUniqueOrThrow({ where: { id: req.doc!.id } });
  if (doc.kind === 'SCREENPLAY') await syncScenes(doc.id, doc.projectId, doc.contentJson, settingsOf(doc).pageSize);
  await db.project.update({ where: { id: doc.projectId }, data: { updatedAt: new Date() } });
  await logActivity(doc.projectId, req.user!.id, `edited "${doc.title}"`, 'document', doc.id);
  return doc;
}

one.put('/', async (req, res) => {
  const body = parse(saveDocumentSchema, req.body);
  if (body.contentJson) await snapshot(req.doc!, req.user!.id);
  const doc = await write(req, body.baseRevision, {
    title: body.title,
    contentJson: body.contentJson ? json(body.contentJson) : undefined,
    settings: body.settings ? json(body.settings) : undefined,
  });
  res.json({ revision: doc.revision, updatedAt: doc.updatedAt });
});

one.delete('/', async (req, res) => {
  const project = await projectAccess(req.user!.id, req.doc!.projectId);
  if (!project?.access?.canEdit) throw forbidden('Only people who can edit the project can delete documents.');
  await db.document.delete({ where: { id: req.doc!.id } });
  await logActivity(req.doc!.projectId, req.user!.id, `deleted "${req.doc!.title}"`, 'document', req.doc!.id);
  res.json({ ok: true });
});

// ---- Version history -------------------------------------------------------

one.get('/versions', async (req, res) => {
  const rows = await db.documentVersion.findMany({
    where: { documentId: req.doc!.id },
    orderBy: { createdAt: 'desc' },
    select: { id: true, label: true, createdAt: true, authorId: true },
  });
  const users = await names(rows.map((r) => r.authorId));
  res.json(rows.map((r) => ({ ...r, authorName: users.get(r.authorId) ?? 'Someone' })));
});

async function version(req: Request) {
  const v = await db.documentVersion.findFirst({ where: { id: param(req, 'versionId'), documentId: req.doc!.id } });
  if (!v) throw notFound('Version not found.');
  return v;
}

one.get('/versions/:versionId', async (req, res) => {
  res.json(await version(req));
});

one.post('/versions', async (req, res) => {
  const { label } = parse(z.object({ label: z.string().trim().min(1).max(100) }), req.body);
  const v = await db.documentVersion.create({
    data: { documentId: req.doc!.id, contentJson: json(req.doc!.contentJson), authorId: req.user!.id, label },
  });
  res.status(201).json({ id: v.id });
});

one.post('/versions/:versionId/restore', async (req, res) => {
  const v = await version(req);
  await db.documentVersion.create({
    data: { documentId: req.doc!.id, contentJson: json(req.doc!.contentJson), authorId: req.user!.id, label: 'Before restore' },
  });
  const doc = await write(req, req.doc!.revision, { contentJson: json(v.contentJson) });
  res.json({ revision: doc.revision });
});

// ---- Comments ---------------------------------------------------------------

one.get('/comments', async (req, res) => {
  const rows = await db.comment.findMany({ where: { documentId: req.doc!.id }, orderBy: { createdAt: 'asc' } });
  const users = await names(rows.map((r) => r.authorId));
  res.json(rows.map((r) => ({ ...r, authorName: users.get(r.authorId) ?? 'Someone' })));
});

one.post('/comments', async (req, res) => {
  const body = parse(commentSchema, req.body);
  if (body.parentId) {
    const parent = await db.comment.findFirst({ where: { id: body.parentId, documentId: req.doc!.id, parentId: null } });
    if (!parent) throw badRequest('That comment no longer exists.');
  }
  const row = await db.comment.create({ data: { ...body, documentId: req.doc!.id, authorId: req.user!.id } });
  await logActivity(req.doc!.projectId, req.user!.id, `commented on "${req.doc!.title}"`, 'comment', req.doc!.id);
  res.status(201).json(row);
});

one.patch('/comments/:commentId', async (req, res) => {
  const { resolved } = parse(z.object({ resolved: z.boolean() }), req.body);
  const { count } = await db.comment.updateMany({
    where: { id: param(req, 'commentId'), documentId: req.doc!.id },
    data: { resolved },
  });
  if (!count) throw notFound();
  res.json({ ok: true });
});

one.delete('/comments/:commentId', async (req, res) => {
  const row = await db.comment.findFirst({ where: { id: param(req, 'commentId'), documentId: req.doc!.id } });
  if (!row) throw notFound();
  if (row.authorId !== req.user!.id && !req.access!.canManage) throw forbidden('You can only delete your own comments.');
  await db.comment.delete({ where: { id: row.id } });
  res.json({ ok: true });
});

// ---- Per-document sharing ---------------------------------------------------

one.get('/shares', requireManage, async (req, res) => {
  const shares = await db.documentShare.findMany({ where: { documentId: req.doc!.id } });
  res.json(await memberList(req.project!.workspaceId, shares));
});

one.put('/shares', requireManage, async (req, res) => {
  const documentId = req.doc!.id;
  await applyShares(req, await db.documentShare.findMany({ where: { documentId } }), {
    label: `the document "${req.doc!.title}" (${req.project!.title})`,
    link: `/projects/${req.doc!.projectId}/documents/${documentId}`,
    upsert: (s) =>
      db.documentShare.upsert({
        where: { documentId_userId: { documentId, userId: s.userId } },
        create: { documentId, ...s },
        update: { permission: s.permission, canExport: s.canExport },
      }),
    remove: (ids) => db.documentShare.deleteMany({ where: { documentId, userId: { in: ids } } }),
  });
  await logActivity(req.doc!.projectId, req.user!.id, `changed sharing of "${req.doc!.title}"`, 'document', documentId);
  res.json({ ok: true });
});

// ---- Import / export --------------------------------------------------------

one.post('/import', upload.single('file'), async (req, res) => {
  const file = req.file;
  if (!file) throw badRequest('Choose a file.');
  const ext = file.originalname.split('.').pop()?.toLowerCase();

  if (req.doc!.kind === 'SCREENPLAY') {
    const text = file.buffer.toString('utf8').replace(/^﻿/, '');
    if (ext === 'fountain' || ext === 'txt') return void res.json(fromFountain(text));
    if (ext === 'fdx') return void res.json({ blocks: fromFdx(text), titlePage: {} });
    throw badRequest('Import a .fountain or Final Draft .fdx file.');
  }

  let html: string;
  if (ext === 'docx') {
    try {
      html = (await mammoth.convertToHtml({ buffer: file.buffer })).value;
    } catch {
      throw badRequest('That .docx file could not be read.');
    }
  } else if (ext === 'txt') {
    html = file.buffer
      .toString('utf8')
      .replace(/^﻿/, '')
      .split(/\r?\n/)
      .map((l) => `<p>${escapeHtml(l)}</p>`)
      .join('');
  } else {
    throw badRequest('Import a .docx or .txt file.');
  }
  res.json({
    html: sanitizeHtml(html, {
      allowedTags: ['h1', 'h2', 'h3', 'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'blockquote'],
      allowedAttributes: {},
    }),
  });
});

const safeName = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'document';

one.get('/export', requireExport, async (req, res) => {
  const { format } = parse(z.object({ format: z.enum(['pdf', 'docx', 'fountain']) }), req.query);
  const doc = req.doc!;
  const settings = settingsOf(doc);
  const name = safeName(`${req.project!.title} - ${doc.title}`);
  if (format === 'pdf') return sendDownload(res, `${name}.pdf`, await documentPdf(doc, settings));
  if (format === 'fountain') {
    if (doc.kind !== 'SCREENPLAY') throw badRequest('Fountain export is for screenplays.');
    return sendDownload(res, `${name}.fountain`, Buffer.from(toFountain(blocksFromDoc(doc.contentJson), settings.titlePage)));
  }
  if (doc.kind === 'SCREENPLAY') throw badRequest('Screenplays export to PDF or Fountain.');
  sendDownload(res, `${name}.docx`, await documentDocx(doc, settings.pageSize));
});
