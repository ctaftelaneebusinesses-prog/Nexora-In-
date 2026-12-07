import { Router } from 'express';
import { projectSchema, patchOf, characterSchema } from '@nexora/shared';
import { db } from '../db';
import { parse, notFound, badRequest, param } from '../lib/http';
import { requireAuth } from '../lib/auth';
import { projectAccess, projectGuard, requireManage } from '../lib/access';
import { logActivity } from '../lib/notify';
import { upload, saveImage, removeStored } from '../lib/storage';
import { applyShares, memberList } from '../lib/shares';
import { ownedWorkspace } from './team';

export const projects = Router();
projects.use(requireAuth);

const person = { select: { id: true, name: true, email: true } } as const;

projects.get('/', async (req, res) => {
  const userId = req.user!.id;
  const owned = await db.project.findMany({
    where: { workspace: { ownerId: userId } },
    include: { shares: { include: { user: person } } },
    orderBy: { updatedAt: 'desc' },
  });
  const activeMember = { some: { userId, status: 'ACTIVE' as const } };
  const shared = await db.project.findMany({
    where: { workspace: { ownerId: { not: userId }, members: activeMember }, shares: { some: { userId } } },
    include: { shares: { include: { user: person } }, workspace: true },
    orderBy: { updatedAt: 'desc' },
  });
  const documents = await db.documentShare.findMany({
    where: { userId, document: { project: { workspace: { members: activeMember } } } },
    include: { document: { include: { project: true } } },
  });
  res.json({
    owned: owned.map(({ shares, ...p }) => ({ ...p, permission: 'OWNER', people: shares.map((s) => s.user) })),
    shared: shared.map(({ shares, workspace, ...p }) => ({
      ...p,
      permission: shares.find((s) => s.userId === userId)!.permission,
      workspaceName: workspace.name,
      people: shares.map((s) => s.user),
    })),
    sharedDocuments: documents.map((d) => ({
      id: d.document.id,
      title: d.document.title,
      kind: d.document.kind,
      permission: d.permission,
      projectId: d.document.projectId,
      projectTitle: d.document.project.title,
    })),
  });
});

projects.post('/', async (req, res) => {
  const ws = await ownedWorkspace(req);
  const body = parse(projectSchema, req.body);
  const project = await db.project.create({
    data: { ...body, director: body.director || req.user!.name, workspaceId: ws.id, createdById: req.user!.id },
  });
  await logActivity(project.id, req.user!.id, 'created the project', 'project', project.id);
  res.status(201).json(project);
});

/** Project shell: also readable by someone who was only given individual documents. */
projects.get('/:projectId', async (req, res) => {
  const userId = req.user!.id;
  const found = await projectAccess(userId, param(req, 'projectId'));
  if (!found) throw notFound('Project not found, or it has not been shared with you.');
  const { project, access, member } = found;
  const docShares =
    member?.status === 'ACTIVE'
      ? await db.documentShare.findMany({ where: { userId, document: { projectId: project.id } } })
      : [];
  if (!access && !docShares.length) throw notFound('Project not found, or it has not been shared with you.');
  const documents = await db.document.findMany({
    where: { projectId: project.id, ...(access ? {} : { id: { in: docShares.map((d) => d.documentId) } }) },
    select: { id: true, title: true, kind: true, updatedAt: true },
    orderBy: { createdAt: 'asc' },
  });
  const shares = access
    ? await db.projectShare.findMany({ where: { projectId: project.id }, include: { user: person } })
    : [];
  const owner = await db.user.findUniqueOrThrow({ where: { id: project.workspace.ownerId }, ...person });
  const { workspace, ...data } = project;
  res.json({
    ...data,
    timezone: workspace.timezone,
    access,
    documents,
    people: access
      ? [{ ...owner, permission: 'OWNER' }, ...shares.map((s) => ({ ...s.user, permission: s.permission }))]
      : [],
  });
});

/** Everything below is guarded: GET needs view access, any write needs edit access. */
export const scoped = Router({ mergeParams: true });
scoped.use(projectGuard);
projects.use('/:projectId', scoped);

scoped.patch('/', async (req, res) => {
  const body = parse(patchOf(projectSchema), req.body);
  const project = await db.project.update({ where: { id: req.project!.id }, data: body });
  await logActivity(project.id, req.user!.id, 'updated project details', 'project', project.id);
  res.json(project);
});

scoped.delete('/', requireManage, async (req, res) => {
  const id = req.project!.id;
  const photos = await db.locationPhoto.findMany({ where: { location: { projectId: id } } });
  const frames = await db.storyboardFrame.findMany({ where: { projectId: id } });
  await db.project.delete({ where: { id } });
  await removeStored(
    req.project!.coverUrl,
    ...photos.flatMap((p) => [p.url, p.thumbUrl]),
    ...frames.flatMap((f) => [f.imageUrl, f.thumbUrl]),
  );
  res.json({ ok: true });
});

scoped.post('/cover', upload.single('image'), async (req, res) => {
  if (!req.file) throw badRequest('Choose an image.');
  const saved = await saveImage(req.project!.id, req.file.buffer);
  await db.project.update({ where: { id: req.project!.id }, data: { coverUrl: saved.url } });
  await removeStored(req.project!.coverUrl);
  res.json({ coverUrl: saved.url });
});

scoped.get('/activity', async (req, res) => {
  const rows = await db.activityLog.findMany({
    where: { projectId: req.project!.id },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  const users = await db.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, ...person });
  res.json(rows.map((r) => ({ ...r, userName: users.find((u) => u.id === r.userId)?.name ?? 'Someone' })));
});

// ---- Sharing -------------------------------------------------------------

scoped.get('/shares', requireManage, async (req, res) => {
  const shares = await db.projectShare.findMany({ where: { projectId: req.project!.id } });
  res.json(await memberList(req.project!.workspaceId, shares));
});

scoped.put('/shares', requireManage, async (req, res) => {
  const projectId = req.project!.id;
  await applyShares(req, await db.projectShare.findMany({ where: { projectId } }), {
    label: `the project "${req.project!.title}"`,
    link: `/projects/${projectId}`,
    upsert: (s) =>
      db.projectShare.upsert({
        where: { projectId_userId: { projectId, userId: s.userId } },
        create: { projectId, sharedById: req.user!.id, ...s },
        update: { permission: s.permission, canExport: s.canExport },
      }),
    remove: (ids) => db.projectShare.deleteMany({ where: { projectId, userId: { in: ids } } }),
  });
  await logActivity(projectId, req.user!.id, 'changed sharing', 'project', projectId);
  res.json({ ok: true });
});

// ---- Cast (characters) and crew (contacts) -------------------------------

scoped.get('/characters', async (req, res) => {
  res.json(await db.character.findMany({ where: { projectId: req.project!.id }, orderBy: { name: 'asc' } }));
});

scoped.post('/characters', async (req, res) => {
  const body = parse(characterSchema, req.body);
  const name = body.name.toUpperCase();
  const existing = await db.character.findUnique({ where: { projectId_name: { projectId: req.project!.id, name } } });
  if (existing) throw badRequest('That character already exists.');
  res.status(201).json(await db.character.create({ data: { ...body, name, projectId: req.project!.id } }));
});

scoped.patch('/characters/:id', async (req, res) => {
  const body = parse(patchOf(characterSchema), req.body);
  const { count } = await db.character.updateMany({
    where: { id: param(req, 'id'), projectId: req.project!.id },
    data: { ...body, name: body.name?.toUpperCase() },
  });
  if (!count) throw notFound();
  res.json({ ok: true });
});

scoped.delete('/characters/:id', async (req, res) => {
  await db.character.deleteMany({ where: { id: param(req, 'id'), projectId: req.project!.id } });
  res.json({ ok: true });
});

scoped.get('/contacts', async (req, res) => {
  res.json(
    await db.contact.findMany({ where: { projectId: req.project!.id }, orderBy: [{ department: 'asc' }, { name: 'asc' }] }),
  );
});

/** Team members of the workspace, for picking cast and crew. */
scoped.get('/team-directory', async (req, res) => {
  const members = await db.workspaceMember.findMany({
    where: { workspaceId: req.project!.workspaceId, status: { not: 'DISABLED' } },
    include: { user: { select: { id: true, name: true, email: true, phone: true } } },
  });
  res.json(
    members.map((m) => ({
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      phone: m.phone || m.user.phone,
      department: m.department,
    })),
  );
});
