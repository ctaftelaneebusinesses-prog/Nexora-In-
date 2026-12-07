import { db } from '../db';
import { badRequest } from './http';

/** Every id a client sends must belong to the same project, or rows could be linked across workspaces. */
export async function ensureRefs(
  projectId: string,
  refs: {
    sceneId?: string | null;
    shootDayId?: string | null;
    shotId?: string | null;
    locationId?: string | null;
    characterIds?: string[];
  },
) {
  const where = (id: string) => ({ where: { id, projectId } });
  const checks: [unknown, () => Promise<number>, number][] = [
    [refs.sceneId, () => db.scene.count(where(refs.sceneId!)), 1],
    [refs.shootDayId, () => db.shootDay.count(where(refs.shootDayId!)), 1],
    [refs.shotId, () => db.shot.count(where(refs.shotId!)), 1],
    [refs.locationId, () => db.location.count(where(refs.locationId!)), 1],
    [
      refs.characterIds?.length,
      () => db.character.count({ where: { projectId, id: { in: refs.characterIds! } } }),
      new Set(refs.characterIds).size,
    ],
  ];
  for (const [present, count, expected] of checks) {
    if (present && (await count()) !== expected) throw badRequest('That item does not belong to this project.');
  }
}
