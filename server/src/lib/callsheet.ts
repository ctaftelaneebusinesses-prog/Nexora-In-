import type { Project } from '@prisma/client';
import { CallSheetData, emptyCallSheet, formatEighths } from '@nexora/shared';
import { db } from '../db';
import { listScenes } from './scenes';

/** Pre-fill a call sheet from a shoot day, or just the production details when starting from scratch. */
export async function buildCallSheet(project: Project, shootDayId: string | null): Promise<CallSheetData> {
  const data = emptyCallSheet();
  const days = await db.shootDay.findMany({ where: { projectId: project.id } });
  data.production = {
    title: project.title,
    director: project.director,
    producer: project.producer,
    dayNumber: 1,
    totalDays: Math.max(1, days.length),
    date: '',
  };
  // Cast come from the characters in the day's scenes; vendors are not on the crew list.
  const contacts = await db.contact.findMany({
    where: { projectId: project.id, category: 'CREW' },
    orderBy: [{ department: 'asc' }, { name: 'asc' }],
  });
  const day = shootDayId
    ? await db.shootDay.findFirst({
        where: { id: shootDayId, projectId: project.id },
        include: {
          location: true,
          cast: true,
          scenes: { where: { scene: { removed: false } }, orderBy: { order: 'asc' }, include: { scene: { include: { location: true } } } },
          shots: { where: { status: { not: 'DROPPED' } }, orderBy: { order: 'asc' }, include: { scene: true } },
        },
      })
    : null;

  if (day) {
    data.production.dayNumber = day.dayNumber;
    data.production.date = day.date;
    data.times = {
      crewCall: day.unitCall || data.times.crewCall,
      shootingCall: day.shootStart || data.times.shootingCall,
      lunch: day.lunch || data.times.lunch,
      wrap: day.wrap || data.times.wrap,
    };
    data.notes = day.notes;
  }

  data.crew = contacts.map((c) => ({
    id: c.id,
    userId: c.userId,
    name: c.name,
    department: c.department,
    role: c.role,
    callTime: data.times.crewCall,
    phone: c.phone,
    email: c.email,
  }));
  if (!day) return data;

  // Cast numbers follow order of first appearance in the script, so they stay the same on every sheet.
  const characters = await db.character.findMany({ where: { projectId: project.id } });
  const appearance = [...new Set((await listScenes(project.id)).flatMap((s) => s.characters))];
  const rank = (name: string) => (appearance.indexOf(name) + 1 || appearance.length + 1);
  characters.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  const castNumber = new Map(characters.map((c, i) => [c.id, String(i + 1)]));

  const needed = new Set([...day.scenes.flatMap((s) => s.castIds), ...day.cast.map((c) => c.characterId)]);
  const users = await db.user.findMany({
    where: { id: { in: characters.map((c) => c.actorUserId).filter((id): id is string => !!id) } },
  });
  data.cast = characters
    .filter((c) => needed.has(c.id))
    .map((c) => {
      const user = users.find((u) => u.id === c.actorUserId);
      const times = day.cast.find((x) => x.characterId === c.id);
      const firstScene = day.scenes.find((s) => s.castIds.includes(c.id) && s.startTime);
      return {
        id: c.id,
        userId: c.actorUserId,
        number: castNumber.get(c.id)!,
        actor: c.actorName || user?.name || '',
        character: c.name,
        email: c.email || user?.email || '',
        phone: c.phone || user?.phone || '',
        pickup: times?.pickup ?? '',
        makeup: times?.makeup ?? '',
        wardrobe: '',
        onSet: times?.onSet || firstScene?.startTime || data.times.shootingCall,
        remarks: times?.notes ?? '',
      };
    });

  data.scenes = day.scenes.map((s) => ({
    number: String(s.scene.number),
    intExt: s.scene.intExt === 'INT_EXT' ? 'INT/EXT' : s.scene.intExt,
    location: s.scene.location?.name ?? s.scene.locationText,
    dayNight: s.scene.timeOfDay,
    description: (s.notes || s.scene.synopsis).slice(0, 500),
    pages: formatEighths(s.scene.pageLength),
    cast: s.castIds.map((id) => castNumber.get(id)).filter(Boolean).sort((a, b) => Number(a) - Number(b)).join(', '),
  }));

  const places = [day.location, ...day.scenes.map((s) => s.scene.location)].filter(
    (l, i, all): l is NonNullable<typeof l> => !!l && all.findIndex((x) => x?.id === l.id) === i,
  );
  data.locations = places.slice(0, 20).map((l) => {
    const hospital = (l.hospital ?? {}) as { name?: string; address?: string; phone?: string };
    return {
      name: l.name,
      address: l.address,
      mapUrl: l.mapUrl || (l.lat != null && l.lng != null ? `https://www.google.com/maps?q=${l.lat},${l.lng}` : ''),
      parking: l.parking,
      lat: l.lat,
      lng: l.lng,
      hospital: { name: hospital.name ?? '', address: hospital.address ?? '', phone: hospital.phone ?? '' },
    };
  });
  data.emergencyContacts = [{ name: 'Emergency (all services)', phone: '112' }];
  data.shots = day.shots.map((s) => ({
    scene: s.scene ? String(s.scene.number) : '',
    shot: s.shotNumber,
    size: s.size,
    description: s.description.slice(0, 500),
  }));
  return data;
}
