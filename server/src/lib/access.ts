import type { Request, Response, NextFunction } from 'express';
import type { Project, Document, Workspace } from '@prisma/client';
import { Access, resolveAccess } from '@nexora/shared';
import { db } from '../db';
import { forbidden, notFound, param } from './http';
import { emitDocument, emitProject } from './realtime';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      project?: Project & { workspace: Workspace };
      doc?: Document;
      access?: Access;
    }
  }
}

async function context(userId: string, workspaceId: string) {
  return db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
}

export async function projectAccess(userId: string, projectId: string) {
  const project = await db.project.findUnique({ where: { id: projectId }, include: { workspace: true } });
  if (!project) return null;
  const member = await context(userId, project.workspaceId);
  const projectShare = await db.projectShare.findUnique({ where: { projectId_userId: { projectId, userId } } });
  const access = resolveAccess({
    isOwner: project.workspace.ownerId === userId,
    memberStatus: member?.status ?? null,
    projectShare,
  });
  return { project, access, member };
}

export async function documentAccess(userId: string, documentId: string) {
  const doc = await db.document.findUnique({
    where: { id: documentId },
    include: { project: { include: { workspace: true } } },
  });
  if (!doc) return null;
  const member = await context(userId, doc.project.workspaceId);
  const projectShare = await db.projectShare.findUnique({
    where: { projectId_userId: { projectId: doc.projectId, userId } },
  });
  const documentShare = await db.documentShare.findUnique({ where: { documentId_userId: { documentId, userId } } });
  const access = resolveAccess({
    isOwner: doc.project.workspace.ownerId === userId,
    memberStatus: member?.status ?? null,
    projectShare,
    documentShare,
  });
  const { project, ...rest } = doc;
  return { doc: rest as Document, project, access, projectShare };
}

const isRead = (req: Request) => req.method === 'GET' || req.method === 'HEAD';

/**
 * Guards every route under /projects/:projectId. Reads need VIEW, any other method needs EDIT,
 * so a viewer gets 403 on every write without each handler having to remember to check.
 */
export async function projectGuard(req: Request, res: Response, next: NextFunction) {
  const found = await projectAccess(req.user!.id, param(req, 'projectId'));
  if (!found?.access) throw notFound('Project not found, or it has not been shared with you.');
  if (!isRead(req) && !found.access.canEdit) throw forbidden('You have view-only access to this project.');
  req.project = found.project;
  req.access = found.access;
  if (!isRead(req)) {
    const resource = req.path.split('/')[1] || 'project';
    res.on('finish', () => {
      if (res.statusCode < 300) emitProject(found.project.id, { resource, by: req.user!.id });
    });
  }
  next();
}

export async function documentGuard(req: Request, res: Response, next: NextFunction) {
  const found = await documentAccess(req.user!.id, param(req, 'documentId'));
  if (!found?.access) throw notFound('Document not found, or it has not been shared with you.');
  if (!isRead(req) && !found.access.canEdit) throw forbidden('You have view-only access to this document.');
  req.doc = found.doc;
  req.project = found.project;
  req.access = found.access;
  if (!isRead(req)) {
    res.on('finish', () => {
      if (res.statusCode < 300) {
        emitDocument(found.doc.id, { by: req.user!.id, path: req.path });
        emitProject(found.doc.projectId, { resource: 'documents', by: req.user!.id });
      }
    });
  }
  next();
}

export function requireManage(req: Request, _res: Response, next: NextFunction) {
  if (!req.access?.canManage) throw forbidden('Only the workspace owner can do that.');
  next();
}

export function requireExport(req: Request, _res: Response, next: NextFunction) {
  if (!req.access?.canExport) throw forbidden('Export is not enabled for your access.');
  next();
}
