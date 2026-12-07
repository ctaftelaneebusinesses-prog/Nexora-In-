import { blocksFromDoc, extractScenes, PageSize } from '@nexora/shared';
import { db } from '../db';

/**
 * Keeps the structured Scene rows in step with a screenplay. Scenes are matched by the heading's block id,
 * so schedules, shots and storyboard frames stay attached through renames and reordering. A deleted heading
 * only marks its scene as removed; undoing the delete brings the links back.
 */
export async function syncScenes(documentId: string, projectId: string, contentJson: unknown, pageSize: PageSize) {
  const seen = new Set<string>();
  const extracted = extractScenes(blocksFromDoc(contentJson), pageSize).filter((s) => {
    if (seen.has(s.blockId)) return false;
    seen.add(s.blockId);
    return true;
  });
  const locations = await db.location.findMany({ where: { projectId }, select: { id: true, name: true } });
  const locationByName = new Map(locations.map((l) => [l.name.trim().toUpperCase(), l.id]));
  const existing = await db.scene.findMany({ where: { documentId } });
  const byBlock = new Map(existing.map((s) => [s.blockId, s]));

  const writes = extracted.flatMap((scene, order) => {
    const current = byBlock.get(scene.blockId);
    const data = {
      number: scene.number,
      heading: scene.heading,
      intExt: scene.intExt,
      locationText: scene.location,
      timeOfDay: scene.timeOfDay,
      synopsis: scene.synopsis,
      pageLength: scene.eighths,
      characters: scene.characters,
      order,
      removed: false,
    };
    // Re-link by name only when the heading's location changed or nothing is linked yet.
    const relink = !current?.locationId || current.locationText !== scene.location;
    const locationId = relink ? (locationByName.get(scene.location) ?? null) : current.locationId;
    // Most saves change one scene or none, and every write is a round trip to the database.
    const fields = Object.keys(data) as (keyof typeof data)[];
    if (current && current.locationId === locationId && fields.every((k) => String(current[k]) === String(data[k]))) return [];
    return db.scene.upsert({
      where: { documentId_blockId: { documentId, blockId: scene.blockId } },
      create: { ...data, locationId, projectId, documentId, blockId: scene.blockId },
      update: { ...data, locationId },
    });
  });

  const names = [...new Set(extracted.flatMap((s) => s.characters))];
  await db.$transaction([
    db.scene.updateMany({ where: { documentId, blockId: { notIn: [...seen] } }, data: { removed: true } }),
    ...writes,
    db.character.createMany({ data: names.map((name) => ({ projectId, name })), skipDuplicates: true }),
  ]);
}

/** Live scenes of a project in script order. */
export const listScenes = (projectId: string) =>
  db.scene.findMany({
    where: { projectId, removed: false },
    orderBy: [{ document: { createdAt: 'asc' } }, { order: 'asc' }],
    include: { location: { select: { id: true, name: true } }, document: { select: { title: true } } },
  });
