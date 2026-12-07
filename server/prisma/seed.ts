/** Demo short film for trying out every module. Safe to run repeatedly: it does nothing if the demo exists. */
import bcrypt from 'bcryptjs';
import sharp from 'sharp';
import type { Prisma } from '@prisma/client';
import { Block, ElementType, docFromBlocks, documentSettingsSchema, addDays, todayIn } from '@nexora/shared';
import { db } from '../src/db';
import { env } from '../src/env';
import { saveImage } from '../src/lib/storage';
import { syncScenes, listScenes } from '../src/lib/scenes';
import { buildCallSheet } from '../src/lib/callsheet';
import { randomToken } from '../src/lib/auth';

const PASSWORD = 'Nexora@123';
const OWNER = 'director@demo.nexora.test';
const json = (v: unknown) => v as Prisma.InputJsonValue;

/** Simple flat artwork, drawn in code so the demo needs no image files. */
function art(sky: string, ground: string, subject: 'busstop' | 'room' | 'bus' | 'shop' | 'face') {
  const rain = Array.from({ length: 70 }, (_, i) => {
    const x = (i * 97) % 1600;
    const y = (i * 53) % 760;
    return `<line x1="${x}" y1="${y}" x2="${x - 12}" y2="${y + 48}" stroke="#cbd5e1" stroke-width="2" opacity="0.35"/>`;
  }).join('');
  const person = (x: number, s: number) =>
    `<circle cx="${x}" cy="${620 - 190 * s}" r="${34 * s}" fill="#0b1220"/><path d="M${x - 55 * s} 760 Q${x} ${470 - 40 * s} ${x + 55 * s} 760Z" fill="#0b1220"/>`;
  const subjects = {
    busstop: `<rect x="880" y="330" width="460" height="30" fill="#9c5f36"/><rect x="900" y="360" width="16" height="400" fill="#7d4b2a"/><rect x="1300" y="360" width="16" height="400" fill="#7d4b2a"/>${person(1040, 1)}`,
    room: `<rect x="260" y="170" width="380" height="300" fill="#fde68a" opacity="0.85"/><path d="M450 170v300M260 320h380" stroke="#7d4b2a" stroke-width="14"/>${person(1000, 1.2)}`,
    bus: `<rect x="350" y="300" width="900" height="340" rx="40" fill="#b23a48"/>${[0, 1, 2, 3].map((i) => `<rect x="${410 + i * 200}" y="350" width="150" height="120" fill="#fde68a"/>`).join('')}<circle cx="520" cy="660" r="62" fill="#111"/><circle cx="1080" cy="660" r="62" fill="#111"/>`,
    shop: `<rect x="500" y="300" width="620" height="420" fill="#475569"/><path d="M470 300h680l-40 80H510Z" fill="#cf8d5c"/><rect x="620" y="440" width="380" height="220" fill="#fcd34d" opacity="0.8"/>${person(360, 0.9)}`,
    face: `<ellipse cx="800" cy="450" rx="250" ry="320" fill="#a9714b"/><ellipse cx="705" cy="400" rx="38" ry="20" fill="#111"/><ellipse cx="895" cy="400" rx="38" ry="20" fill="#111"/><path d="M720 600q80 46 160 0" stroke="#111" stroke-width="12" fill="none"/><path d="M540 340q40-260 260-250 230 0 262 270-130-140-262-120-150-20-260 100Z" fill="#111827"/>`,
  };
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="${sky}"/><rect y="720" width="1600" height="180" fill="${ground}"/>${subjects[subject]}${rain}</svg>`,
    ),
  )
    .png()
    .toBuffer();
}

const script: [ElementType, string][] = [
  ['transition', 'FADE IN:'],
  ['scene', 'EXT. VILLAGE BUS STOP - EVENING'],
  ['action', 'Monsoon clouds hang low. MEERA (24), a cloth bag over her shoulder, watches the empty road. A rusted board reads SEETHAMPETA.'],
  ['character', 'MEERA'],
  ['parenthetical', '(into phone)'],
  ['dialogue', 'అమ్మా, బస్సు ఇంకా రాలేదు. నువ్వు పడుకో.'],
  ['action', 'The call drops. She stares at the screen.'],
  ['character', 'MEERA'],
  ['dialogue', 'Great. Just great.'],
  ['scene', "INT. RAVI'S TEA STALL - EVENING"],
  ['action', 'Kettle steam. RAVI (50s) wipes a glass that is already clean. Meera ducks in out of the first drops.'],
  ['character', 'RAVI'],
  ['dialogue', 'Last bus to town? You missed it, amma. Ten minutes back.'],
  ['character', 'MEERA'],
  ['dialogue', 'It was supposed to come at seven.'],
  ['character', 'RAVI'],
  ['dialogue', 'And I was supposed to be a film hero.'],
  ['action', 'He slides a glass of tea across the counter.'],
  ['scene', 'EXT. VILLAGE BUS STOP - NIGHT'],
  ['action', 'Full rain now. Headlights crawl round the bend. Meera steps into the road and waves with both arms.'],
  ['character', 'MEERA'],
  ['dialogue', 'ఆగండి! ఆగండి!'],
  ['shot', 'CLOSE ON THE WINDSCREEN WIPERS'],
  ['scene', 'INT. BUS - NIGHT'],
  ['action', 'Empty seats. KUMAR (30s), the conductor, counts coins without looking up.'],
  ['character', 'KUMAR'],
  ['dialogue', 'This one goes to the depot. Not to town.'],
  ['character', 'MEERA'],
  ['dialogue', 'Is the depot closer to town than here?'],
  ['action', 'Kumar considers this for a long moment.'],
  ['character', 'KUMAR'],
  ['dialogue', 'Sit.'],
  ['transition', 'CUT TO:'],
  ['scene', "INT. RAVI'S TEA STALL - NIGHT"],
  ['action', "Ravi pulls the shutter halfway down. On the counter sits Meera's cloth bag."],
  ['character', 'RAVI'],
  ['parenthetical', '(to himself)'],
  ['dialogue', 'అయ్యో.'],
  ['transition', 'FADE OUT.'],
];

async function main() {
  if (env.isProd && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
    throw new Error('The demo seed creates accounts with a published password. Set SEED_ALLOW_PRODUCTION=true to force it.');
  }
  if (await db.user.findUnique({ where: { email: OWNER } })) {
    console.log(`Demo already present. Log in as ${OWNER} / ${PASSWORD}`);
    return;
  }
  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const owner = await db.user.create({ data: { name: 'Anita Rao', email: OWNER, passwordHash, phone: '+91 90000 10001' } });
  const workspace = await db.workspace.create({
    data: { name: 'Nexora Demo Studio', ownerId: owner.id, members: { create: { userId: owner.id, role: 'OWNER', status: 'ACTIVE', department: 'Direction' } } },
  });
  const member = async (name: string, handle: string, department: string, phone: string) => {
    const user = await db.user.create({ data: { name, email: `${handle}@demo.nexora.test`, passwordHash, phone } });
    await db.workspaceMember.create({ data: { workspaceId: workspace.id, userId: user.id, department, phone, status: 'ACTIVE' } });
    return user;
  };
  const writer = await member('Sameer Khan', 'writer', 'Writer', '+91 90000 10002');
  const dop = await member('Priya Nair', 'dop', 'DOP', '+91 90000 10003');
  const actor = await member('Divya Reddy', 'actor', 'Actor', '+91 90000 10004');

  const project = await db.project.create({
    data: {
      workspaceId: workspace.id,
      title: 'The Last Bus',
      type: 'SHORT',
      genre: 'Drama',
      language: 'Telugu / English',
      logline: 'Stranded after missing the last bus, a young woman finds that help in a small village keeps its own timetable.',
      director: owner.name,
      producer: 'Venkat Iyer',
      status: 'PRE_PRODUCTION',
      createdById: owner.id,
    },
  });
  const cover = await saveImage(project.id, await art('#1b2a3d', '#16222f', 'busstop'));
  await db.project.update({ where: { id: project.id }, data: { coverUrl: cover.url } });

  for (const [user, permission] of [[writer, 'EDIT'], [dop, 'VIEW'], [actor, 'VIEW']] as const) {
    await db.projectShare.create({ data: { projectId: project.id, userId: user.id, permission, sharedById: owner.id } });
  }

  const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const doc = (kind: 'STORY' | 'SYNOPSIS' | 'SCREENPLAY', title: string, contentJson: object, settings: object) =>
    db.document.create({
      data: { projectId: project.id, kind, title, contentJson: json(contentJson), settings: json(documentSettingsSchema.parse(settings)), revision: 1, createdById: owner.id, updatedById: owner.id },
    });
  await doc('STORY', 'Story', {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'The Last Bus' }] },
      para('Meera has one job interview, one clean shirt and one bus that can get her there in time.'),
      para('The bus has other plans. Over one rainy evening at a village tea stall she learns that the people who seem least helpful are keeping the closest watch.'),
      para('వర్షం ఆగదు. కానీ దారి దొరుకుతుంది.'),
    ],
  }, { pageSize: 'A4' });
  await doc('SYNOPSIS', 'Synopsis', { type: 'doc', content: [para('A missed bus, a talkative tea-seller and a conductor of very few words.')] }, { pageSize: 'A4' });

  const blocks: Block[] = script.map(([el, text], i) => ({ id: `demo${i}`, el, text }));
  const screenplay = await doc('SCREENPLAY', 'Screenplay', docFromBlocks(blocks), {
    pageSize: 'LETTER',
    titlePage: { title: 'The Last Bus', writtenBy: 'Sameer Khan', contact: 'Nexora Demo Studio\nHyderabad', draftDate: 'First draft' },
  });

  const location = async (name: string, data: Partial<Prisma.LocationUncheckedCreateInput>, images: Buffer[]) => {
    const row = await db.location.create({ data: { ...data, name, projectId: project.id } });
    for (const [order, image] of images.entries()) {
      await db.locationPhoto.create({ data: { ...(await saveImage(project.id, image)), locationId: row.id, order } });
    }
    return row;
  };
  const hospital = { name: 'Community Health Centre', address: 'Main Road, Shamirpet', phone: '108' };
  const busStop = await location('VILLAGE BUS STOP', { type: 'EXT', address: 'Highway junction, Shamirpet, Hyderabad', lat: 17.5936, lng: 78.5701, permitStatus: 'APPROVED', contactName: 'Gram panchayat office', contactPhone: '+91 90000 20001', parking: 'Open ground 100 m north', power: 'Generator needed', hospital }, [await art('#334155', '#3f3a34', 'busstop'), await art('#1e293b', '#27241f', 'bus')]);
  const stall = await location("RAVI'S TEA STALL", { type: 'INT', address: 'Market lane, Shamirpet', lat: 17.5952, lng: 78.5688, permitStatus: 'PENDING', contactName: 'Ravi', contactPhone: '+91 90000 20002', rent: '₹4,000 per day', parking: 'Two vehicles only', power: 'Single phase, 15 A', hospital }, [await art('#44403c', '#292524', 'shop')]);
  const bus = await location('BUS', { type: 'INT', address: 'Depot yard, Medchal', lat: 17.6297, lng: 78.4814, permitStatus: 'APPROVED', rent: '₹12,000 per night', parking: 'Inside depot', power: 'Battery lights', hospital }, [await art('#0f172a', '#1f2937', 'bus')]);

  await syncScenes(screenplay.id, project.id, screenplay.contentJson, 'LETTER');
  const scenes = await listScenes(project.id);

  const actors: Record<string, { actorName: string; actorUserId?: string; phone: string; email: string }> = {
    MEERA: { actorName: actor.name, actorUserId: actor.id, phone: actor.phone, email: actor.email },
    RAVI: { actorName: 'Gopal Sharma', phone: '+91 90000 30001', email: 'gopal@demo.nexora.test' },
    KUMAR: { actorName: 'Imran Ali', phone: '+91 90000 30002', email: 'imran@demo.nexora.test' },
  };
  for (const [name, data] of Object.entries(actors)) {
    const contact = await db.contact.create({
      data: { projectId: project.id, category: 'CAST', department: name === 'MEERA' ? 'Principal' : 'Actor', name: data.actorName, userId: data.actorUserId, phone: data.phone, email: data.email },
    });
    await db.character.updateMany({ where: { projectId: project.id, name }, data: { ...data, contactId: contact.id } });
  }
  const cast = await db.character.findMany({ where: { projectId: project.id } });
  const idsFor = (names: string[]) => cast.filter((c) => names.includes(c.name)).map((c) => c.id);

  // Beats: three are already scenes, two are still only ideas.
  const beats: [string, string, string, number | null, number | null][] = [
    ['Meera misses the last bus', 'The interview is tomorrow morning and the road is empty.', 'copper', 1, 0],
    ['The tea stall', 'Ravi offers tea and no hope.', 'blue', 1, 1],
    ['A bus after all', 'Headlights in the rain.', 'green', 1, 2],
    ['Ravi finds the bag', 'Her certificates are still on his counter.', 'red', 2, null],
    ['Morning at the interview', 'Possible closing image.', 'purple', null, null],
  ];
  for (const [order, [title, description, color, page, scene]] of beats.entries()) {
    const linked = scene === null ? {} : { documentId: screenplay.id, blockId: scenes[scene].blockId };
    await db.beat.create({ data: { projectId: project.id, title, description, color, page, order, ...linked } });
  }

  await db.contact.createMany({
    data: [
      { projectId: project.id, category: 'VENDOR', name: 'Sri Cine Rentals', department: 'Equipment', role: 'Camera and rain machine', phone: '+91 90000 50001' },
      { projectId: project.id, userId: dop.id, name: dop.name, department: 'Camera', role: 'Director of Photography', phone: dop.phone, email: dop.email },
      { projectId: project.id, name: 'Harish Babu', department: 'AD', role: '1st AD', phone: '+91 90000 40001', email: 'harish@demo.nexora.test' },
      { projectId: project.id, name: 'Lakshmi Devi', department: 'Costume', role: 'Costume designer', phone: '+91 90000 40002', email: 'lakshmi@demo.nexora.test' },
      { projectId: project.id, name: 'Joseph Mathew', department: 'Sound', role: 'Sync sound', phone: '+91 90000 40003', email: 'joseph@demo.nexora.test' },
    ],
  });

  const today = todayIn(workspace.timezone);
  const day = async (dayNumber: number, offset: number, locationId: string, unitCall: string, plan: { index: number; start: string; end: string }[]) => {
    const row = await db.shootDay.create({
      data: { projectId: project.id, dayNumber, date: addDays(today, offset), locationId, unitCall, shootStart: plan[0].start, lunch: dayNumber === 1 ? '14:00' : '22:00', wrap: plan[plan.length - 1].end },
    });
    for (const [order, p] of plan.entries()) {
      const scene = scenes[p.index];
      await db.shootDayScene.create({ data: { shootDayId: row.id, sceneId: scene.id, order, startTime: p.start, endTime: p.end, castIds: idsFor(scene.characters) } });
    }
    return row;
  };
  const day1 = await day(1, 5, busStop.id, '15:00', [
    { index: 0, start: '16:30', end: '18:30' },
    { index: 2, start: '19:00', end: '22:00' },
  ]);
  await day(2, 6, stall.id, '16:00', [
    { index: 1, start: '17:00', end: '19:00' },
    { index: 4, start: '19:30', end: '20:30' },
  ]);
  const meera = cast.find((c) => c.name === 'MEERA')!;
  await db.shootDayCast.create({ data: { shootDayId: day1.id, characterId: meera.id, pickup: '14:00', makeup: '15:00', onSet: '16:00' } });
  void bus; // scene 4 (inside the bus) is intentionally left unscheduled.

  const frameArt = [
    ['#334155', '#3f3a34', 'busstop', 0, 'Wide: Meera alone at the stop under heavy clouds.', '', 'EWS', 'Static', 4],
    ['#475569', '#292524', 'face', 0, 'Close on Meera as the call drops.', 'Great. Just great.', 'CU', 'Static', 3],
    ['#44403c', '#292524', 'shop', 1, 'Meera ducks into the tea stall out of the rain.', 'Last bus to town? You missed it, amma.', 'WS', 'Pan', 5],
    ['#0f172a', '#111827', 'bus', 2, 'Headlights round the bend; the bus ploughs through water.', 'ఆగండి!', 'FS', 'Track', 4],
  ] as const;
  const shotRows = [
    [0, 'EWS', 'Eye level', 'Static', '24mm', 'Establish the stop and the empty road', 45],
    [0, 'CU', 'Eye level', 'Static', '85mm', 'Meera, the call drops', 20],
    [1, 'WS', 'Low', 'Pan', '35mm', 'Meera enters the stall', 40],
    [1, 'OTS', 'Eye level', 'Static', '50mm', 'Over Meera to Ravi, tea slides across', 25],
    [2, 'FS', 'Low', 'Track', '35mm', 'Bus arrives through the rain', 60],
    [2, 'Insert', 'Eye level', 'Static', '100mm', 'Windscreen wipers', 15],
  ] as const;
  const shotIds: string[] = [];
  const letters: Record<number, number> = {};
  for (const [order, [index, size, angle, movement, lens, description, estMinutes]] of shotRows.entries()) {
    const scene = scenes[index];
    const n = (letters[index] = (letters[index] ?? -1) + 1);
    const shot = await db.shot.create({
      data: { projectId: project.id, sceneId: scene.id, shootDayId: index === 1 ? null : day1.id, shotNumber: `${scene.number}${'ABCD'[n]}`, size, angle, movement, lens, description, estMinutes, equipment: 'Sony FX6', order },
    });
    shotIds.push(shot.id);
  }
  const frameShots = [shotIds[0], shotIds[1], shotIds[2], shotIds[4]];
  for (const [order, [sky, ground, subject, index, description, dialogue, cameraSize, cameraMovement, durationSec]] of frameArt.entries()) {
    const saved = await saveImage(project.id, await art(sky, ground, subject));
    await db.storyboardFrame.create({
      data: { projectId: project.id, sceneId: scenes[index].id, shotId: frameShots[order], imageUrl: saved.url, thumbUrl: saved.thumbUrl, order, description, dialogue, cameraSize, cameraMovement, durationSec, soundCue: 'Rain, distant thunder' },
    });
  }

  const data = await buildCallSheet(project, day1.id);
  data.requirements = { props: 'Cloth bag, old phone, tea glasses', costumes: 'Meera: yellow kurta (2 copies for rain)', equipment: 'Rain machine, rain covers', vehicles: 'Picture bus, unit van', catering: 'Evening snacks and dinner for 25' };
  data.safetyNotes = 'Road traffic control required. Keep all power connections off the wet ground.';
  const sheet = await db.callSheet.create({
    data: { projectId: project.id, shootDayId: day1.id, dataJson: json(data), sentDataJson: json(data), sentAt: new Date(), status: 'SENT', createdById: owner.id },
  });
  await db.callSheet.update({ where: { id: sheet.id }, data: { seriesId: sheet.id } });
  const recipient = (key: string, name: string, email: string, userId: string | null, callTime: string, status: 'SENT' | 'CONFIRMED') =>
    db.callSheetRecipient.create({ data: { callSheetId: sheet.id, key, name, email, userId, callTime, status, token: randomToken(), respondedAt: status === 'CONFIRMED' ? new Date() : null } });
  await recipient(meera.id, actor.name, actor.email, actor.id, '14:00', 'CONFIRMED');
  const dopContact = data.crew.find((c) => c.userId === dop.id)!;
  await recipient(dopContact.id, dop.name, dop.email, dop.id, '15:00', 'SENT');

  await db.notification.create({
    data: { userId: writer.id, type: 'share', payloadJson: { title: `${owner.name} shared "The Last Bus" with you`, body: 'You can edit it.', link: `/projects/${project.id}` } },
  });
  await db.activityLog.create({ data: { projectId: project.id, userId: owner.id, action: 'created the project', entityType: 'project', entityId: project.id } });

  console.log(`Demo created. Password for every demo account: ${PASSWORD}
  Owner         ${OWNER}
  Writer (edit) ${writer.email}
  DOP (view)    ${dop.email}
  Actor (view)  ${actor.email}`);
}

await main().finally(() => db.$disconnect());
