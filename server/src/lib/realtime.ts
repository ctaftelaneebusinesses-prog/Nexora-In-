import type { Server as HttpServer } from 'node:http';
import { Server, Socket } from 'socket.io';
import { db } from '../db';
import { userIdFromCookieHeader } from './auth';
import { documentAccess, projectAccess } from './access';
import { env } from '../env';

let io: Server | null = null;

interface Presence {
  userId: string;
  name: string;
  editing: boolean;
}

async function canJoin(userId: string, room: string) {
  const [kind, id] = room.split(':');
  const found = kind === 'doc' ? await documentAccess(userId, id) : await projectAccess(userId, id);
  return found?.access ?? null;
}

async function publishPresence(room: string) {
  if (!io) return;
  const sockets = await io.in(room).fetchSockets();
  const people = new Map<string, Presence>();
  for (const s of sockets) {
    const p = (s.data.rooms as Record<string, Presence> | undefined)?.[room];
    if (p) people.set(p.userId, { ...p, editing: p.editing || !!people.get(p.userId)?.editing });
  }
  io.to(room).emit('presence', { room, people: [...people.values()] });
}

export function initRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: env.appUrl, credentials: true } });
  io.use(async (socket, next) => {
    const userId = userIdFromCookieHeader(socket.handshake.headers.cookie);
    const user = userId ? await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true } }) : null;
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = user;
    socket.data.rooms = {};
    next();
  });
  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as { id: string; name: string };
    socket.join(`user:${user.id}`);
    socket.on('join', async (room: unknown) => {
      if (typeof room !== 'string' || !/^(doc|project):[a-z0-9]+$/i.test(room)) return;
      const access = await canJoin(user.id, room);
      if (!access) return;
      socket.data.rooms[room] = { userId: user.id, name: user.name, editing: false };
      await socket.join(room);
      await publishPresence(room);
    });
    socket.on('leave', async (room: string) => {
      delete socket.data.rooms[room];
      await socket.leave(room);
      await publishPresence(room);
    });
    socket.on('editing', async (msg: { room: string; editing: boolean }) => {
      const p = socket.data.rooms[msg?.room];
      if (!p || p.editing === !!msg.editing) return;
      p.editing = !!msg.editing;
      await publishPresence(msg.room);
    });
    socket.on('disconnect', async () => {
      for (const room of Object.keys(socket.data.rooms)) await publishPresence(room);
    });
  });
  return io;
}

export const emitProject = (projectId: string, payload: object) =>
  io?.to(`project:${projectId}`).emit('changed', { projectId, ...payload });
export const emitDocument = (documentId: string, payload: object) =>
  io?.to(`doc:${documentId}`).emit('doc-changed', { documentId, ...payload });
export const emitUser = (userId: string, event: string, payload: object) => io?.to(`user:${userId}`).emit(event, payload);

/** After a share or membership change, drop the user from rooms they may no longer see. */
export async function revalidateUser(userId: string) {
  if (!io) return;
  for (const socket of await io.in(`user:${userId}`).fetchSockets()) {
    for (const room of Object.keys(socket.data.rooms ?? {})) {
      if (!(await canJoin(userId, room))) {
        delete socket.data.rooms[room];
        socket.leave(room);
        await publishPresence(room);
      }
    }
  }
  emitUser(userId, 'access-changed', {});
}
