import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import sharp from 'sharp';
import { createServer } from 'node:http';
import { io as connect, Socket } from 'socket.io-client';
import { docFromBlocks } from '@nexora/shared';
import { Agent, app, client, signup, joinTeam } from './helpers';
import { outbox } from '../src/lib/mail';
import { closeBrowser } from '../src/pdf/render';
import { initRealtime } from '../src/lib/realtime';

let owner: Agent;
let viewer: Awaited<ReturnType<typeof joinTeam>>;
let projectId: string;
let scriptId: string;
let storyId: string;
let sceneIds: string[];
let locationId: string;
let dayIds: string[];
let sheetId: string;
let shotId: string;
let frameId: string;
let image: Buffer;
const p = () => `/api/projects/${projectId}`;

/** supertest: collect a binary download. */
const binary = (res: NodeJS.ReadableStream, done: (e: Error | null, b: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};
const download = async (agent: Agent, url: string, magic: string) => {
  const res = await agent.get(url).buffer(true).parse(binary as never).expect(200);
  expect((res.body as Buffer).subarray(0, magic.length).toString()).toBe(magic);
  return res.body as Buffer;
};

beforeAll(async () => {
  image = await sharp({ create: { width: 2400, height: 1350, channels: 3, background: '#335577' } }).png().toBuffer();
  owner = (await signup('Prod Owner', 'prod-owner@example.com')).agent;
  viewer = await joinTeam(owner, 'Prod Viewer', 'prod-viewer@example.com');
  projectId = (await owner.post('/api/projects').send({ title: 'Last Bus', type: 'SHORT', producer: 'Latha' }).expect(201)).body.id;
  scriptId = (await owner.post(`${p()}/documents`).send({ kind: 'SCREENPLAY' }).expect(201)).body.id;
  storyId = (await owner.post(`${p()}/documents`).send({ kind: 'STORY' }).expect(201)).body.id;
  const content = docFromBlocks([
    { id: 's1', el: 'scene', text: 'EXT. BUS STOP - NIGHT' },
    { id: 'a1', el: 'action', text: 'Meera waits. వర్షం పడుతోంది.' },
    { id: 'c1', el: 'character', text: 'MEERA' },
    { id: 'd1', el: 'dialogue', text: 'బస్సు ఇంకా రాలేదు.' },
    { id: 's2', el: 'scene', text: 'INT. BUS - NIGHT' },
    { id: 'c2', el: 'character', text: 'RAVI' },
    { id: 'd2', el: 'dialogue', text: 'Ticket?' },
    { id: 'c3', el: 'character', text: 'MEERA' },
    { id: 'd3', el: 'dialogue', text: 'One.' },
  ]);
  await owner.put(`/api/documents/${scriptId}`).send({ baseRevision: 0, contentJson: content }).expect(200);
  sceneIds = (await owner.get(`${p()}/scenes`)).body.map((s: { id: string }) => s.id);
  await owner.put(`${p()}/shares`).send({ shares: [{ userId: viewer.userId, permission: 'VIEW' }] }).expect(200);
});

afterAll(closeBrowser);

describe('stage 5: locations', () => {
  it('suggests from scene headings, links scenes and stores photos', async () => {
    const suggestions = await owner.get(`${p()}/locations/suggestions`).expect(200);
    expect(suggestions.body.map((s: { name: string }) => s.name).sort()).toEqual(['BUS', 'BUS STOP']);
    locationId = (
      await owner
        .post(`${p()}/locations`)
        .send({ name: 'Bus Stop', lat: 17.4, lng: 78.5, availability: [{ from: '2026-12-20', to: '2026-12-21' }], hospital: { name: 'City Care', address: 'Main Rd', phone: '040-1234' } })
        .expect(201)
    ).body.id;
    const detail = await owner.get(`${p()}/locations/${locationId}`).expect(200);
    expect(detail.body.scenes).toHaveLength(1);
    await owner.post(`${p()}/locations/${locationId}/photos`).attach('images', image, 'a.png').expect(201);
    await owner.post(`${p()}/locations/${locationId}/photos`).attach('images', Buffer.from('<svg/>'), 'evil.png').expect(400);
    const photo = (await owner.get(`${p()}/locations/${locationId}`)).body.photos[0];
    const served = await viewer.agent.get(photo.url).expect(200);
    expect((await sharp(served.body).metadata()).width).toBe(1920);
    await client().get(photo.url).expect(401);
    await (await signup('Nosy', 'nosy@example.com')).agent.get(photo.url).expect(404);
  });
});

describe('stage 6: shooting schedule', () => {
  it('schedules scenes with auto cast and moves them between days keeping times', async () => {
    dayIds = [];
    for (const dayNumber of [1, 2]) {
      const day = await owner
        .post(`${p()}/shoot-days`)
        .send({ dayNumber, date: '2026-12-15', locationId, unitCall: '05:30', shootStart: '06:30' })
        .expect(201);
      dayIds.push(day.body.id);
    }
    const entry = await owner.post(`${p()}/shoot-days/${dayIds[0]}/scenes`).send({ sceneId: sceneIds[0] }).expect(201);
    expect(entry.body.castIds).toHaveLength(1);
    await owner.post(`${p()}/shoot-days/${dayIds[0]}/scenes`).send({ sceneId: sceneIds[0] }).expect(409);
    await owner.patch(`${p()}/shoot-days/${dayIds[0]}/scenes/${entry.body.id}`).send({ startTime: '07:00', endTime: '09:00' }).expect(200);
    await owner
      .put(`${p()}/schedule/arrange`)
      .send({ days: [{ id: dayIds[0], sceneIds: [sceneIds[1]] }, { id: dayIds[1], sceneIds: [sceneIds[0]] }] })
      .expect(200);
    const schedule = (await owner.get(`${p()}/schedule`).expect(200)).body;
    expect(schedule.days[1].scenes[0]).toMatchObject({ sceneId: sceneIds[0], startTime: '07:00', endTime: '09:00' });
    expect(schedule.days[0].scenes[0].castIds).toHaveLength(2);
    await download(owner, `${p()}/schedule/export`, '%PDF');
  });

  it('refuses references to another project', async () => {
    const other = (await owner.post('/api/projects').send({ title: 'Other', type: 'AD' })).body.id;
    await owner.post(`/api/projects/${other}/shoot-days`).send({ dayNumber: 1, locationId }).expect(400);
    await owner.post(`/api/projects/${other}/shots`).send({ sceneId: sceneIds[0] }).expect(400);
  });
});

describe('stages 8-9: shot list and storyboard', () => {
  it('numbers shots, reorders and exports CSV, Excel and PDF', async () => {
    const first = await owner.post(`${p()}/shots`).send({ sceneId: sceneIds[1], shootDayId: dayIds[0], size: 'WS', description: '=HYPERLINK("x")' }).expect(201);
    const second = await owner.post(`${p()}/shots`).send({ sceneId: sceneIds[1], shootDayId: dayIds[0], size: 'CU' }).expect(201);
    expect([first.body.shotNumber, second.body.shotNumber]).toEqual(['2A', '2B']);
    shotId = first.body.id;
    await owner.put(`${p()}/shots/order`).send({ ids: [second.body.id, first.body.id] }).expect(200);
    await owner.patch(`${p()}/shots/${shotId}`).send({ lens: '35mm' }).expect(200);
    const rows = (await owner.get(`${p()}/shots`)).body;
    expect(rows.map((r: { shotNumber: string }) => r.shotNumber)).toEqual(['2B', '2A']);
    expect(rows[1]).toMatchObject({ lens: '35mm', size: 'WS' });
    const csv = (await owner.get(`${p()}/shots/export?format=csv`).expect(200)).text;
    expect(csv).toContain(`"'=HYPERLINK`);
    await download(owner, `${p()}/shots/export?format=xlsx`, 'PK');
    await download(owner, `${p()}/shots/export?format=pdf`, '%PDF');
  });

  it('uploads, edits, duplicates and exports frames without orphaning shared images', async () => {
    const up = await owner.post(`${p()}/frames`).field('sceneId', sceneIds[1]).attach('images', image, '1.png').attach('images', image, '2.png').expect(201);
    expect(up.body).toHaveLength(2);
    frameId = up.body[0].id;
    await owner.patch(`${p()}/frames/${frameId}`).send({ shotId, description: 'Bus arrives', durationSec: 4 }).expect(200);
    const copy = await owner.post(`${p()}/frames/${frameId}/duplicate`).expect(201);
    await owner.delete(`${p()}/frames/${copy.body.id}`).expect(200);
    await owner.get(up.body[0].imageUrl).expect(200);
    const shots = (await owner.get(`${p()}/shots`)).body;
    expect(shots.find((s: { id: string }) => s.id === shotId).frames).toHaveLength(1);
    await download(owner, `${p()}/frames/export?perPage=3`, '%PDF');
    await download(owner, `${p()}/frames/export?perPage=6`, '%PDF');
  });
});

describe('stage 7: call sheets', () => {
  let token: string;

  it('pre-fills from the shoot day', async () => {
    const cast = (await owner.get(`${p()}/characters`)).body;
    const meera = cast.find((c: { name: string }) => c.name === 'MEERA');
    await owner.patch(`${p()}/characters/${meera.id}`).send({ actorUserId: viewer.userId, actorName: 'Prod Viewer' }).expect(200);
    await owner.post(`${p()}/contacts`).send({ name: 'Kiran', department: 'Camera', role: 'Focus puller', email: 'kiran@example.com', phone: '+91 90000 00000' }).expect(201);
    sheetId = (await owner.post(`${p()}/call-sheets`).send({ shootDayId: dayIds[0] }).expect(201)).body.id;
    const sheet = (await owner.get(`${p()}/call-sheets/${sheetId}`)).body;
    expect(sheet.dataJson.production).toMatchObject({ title: 'Last Bus', producer: 'Latha', dayNumber: 1, totalDays: 2, date: '2026-12-15' });
    expect(sheet.dataJson.times.crewCall).toBe('05:30');
    expect(sheet.dataJson.cast.map((c: { character: string }) => c.character)).toEqual(['MEERA', 'RAVI']);
    expect(sheet.dataJson.scenes[0].cast).toBe('1, 2');
    expect(sheet.dataJson.locations[0].hospital.name).toBe('City Care');
    expect(sheet.dataJson.shots).toHaveLength(2);
    await owner.put(`${p()}/call-sheets/${sheetId}`).send({ data: sheet.dataJson }).expect(200);
  });

  it('sends to chosen people and tracks viewed / confirmed / declined', async () => {
    const sheet = (await owner.get(`${p()}/call-sheets/${sheetId}`)).body;
    outbox.length = 0;
    const keys = [sheet.dataJson.cast[0].id, sheet.dataJson.crew[0].id];
    const sent = await owner.post(`${p()}/call-sheets/${sheetId}/send`).send({ keys }).expect(200);
    expect(sent.body).toEqual({ sent: 2, emailed: 2 });
    expect(outbox.find((m) => m.to === 'kiran@example.com')!.attachments![0].content.subarray(0, 4).toString()).toBe('%PDF');
    const after = (await owner.get(`${p()}/call-sheets/${sheetId}`)).body;
    expect(after.recipients.map((r: { status: string }) => r.status)).toEqual(['SENT', 'SENT']);
    token = after.recipients.find((r: { name: string }) => r.name === 'Kiran').url.split('/').pop();

    // Viewers see statuses but never other people's response links.
    const asViewer = (await viewer.agent.get(`${p()}/call-sheets/${sheetId}`).expect(200)).body;
    expect(asViewer.recipients.every((r: { url: null; token?: string }) => r.url === null && !r.token)).toBe(true);

    const crew = client();
    const view = await crew.get(`/api/cs/${token}`).expect(200);
    expect(view.body.me).toMatchObject({ name: 'Kiran', callTime: '05:30', status: 'SENT' });
    await crew.post(`/api/cs/${token}/view`).expect(200);
    await crew.post(`/api/cs/${token}/respond`).send({ status: 'DECLINED' }).expect(200);
    await download(crew, `/api/cs/${token}/pdf`, '%PDF');
    const done = (await owner.get(`${p()}/call-sheets/${sheetId}`)).body;
    expect(done.recipients.find((r: { name: string }) => r.name === 'Kiran')).toMatchObject({ status: 'DECLINED' });
    expect((await owner.get('/api/notifications')).body.items[0].payloadJson.title).toContain("can't make it");
    await client().get('/api/cs/not-a-token').expect(404);
  });

  it('shows recipients only what was sent, and versions sheets', async () => {
    const sheet = (await owner.get(`${p()}/call-sheets/${sheetId}`)).body;
    await owner.put(`${p()}/call-sheets/${sheetId}`).send({ data: { ...sheet.dataJson, notes: 'DRAFT CHANGE' } }).expect(200);
    expect((await owner.get(`${p()}/call-sheets/${sheetId}`)).body.editedSinceSent).toBe(true);
    expect((await client().get(`/api/cs/${token}`)).body.data.notes).not.toBe('DRAFT CHANGE');
    const v2 = (await owner.post(`${p()}/call-sheets/${sheetId}/duplicate`).send({ mode: 'version' }).expect(201)).body.id;
    expect((await owner.get(`${p()}/call-sheets/${v2}`)).body.version).toBe(2);
    await download(owner, `${p()}/call-sheets/${sheetId}/export`, '%PDF');
  });
});

describe('stage 10: document exports', () => {
  it('exports screenplay PDF / Fountain and story PDF / DOCX', async () => {
    await download(owner, `/api/documents/${scriptId}/export?format=pdf`, '%PDF');
    const fountain = await owner.get(`/api/documents/${scriptId}/export?format=fountain`).expect(200);
    expect(fountain.text).toContain('EXT. BUS STOP - NIGHT');
    await download(owner, `/api/documents/${storyId}/export?format=pdf`, '%PDF');
    const docx = await download(owner, `/api/documents/${storyId}/export?format=docx`, 'PK');
    await owner.post(`/api/documents/${storyId}/import`).attach('file', docx, 'story.docx').expect(200);
  });
});

describe('realtime presence', () => {
  it('lists who is in a document and refuses people without access', async () => {
    const server = createServer(app);
    const io = initRealtime(server);
    await new Promise<void>((done) => server.listen(0, done));
    const url = `http://localhost:${(server.address() as { port: number }).port}`;
    const cookieFor = async (email: string) => {
      const res = await client().post('/api/auth/login').send({ email, password: 'password123' });
      return (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
    };
    const sockets: Socket[] = [];
    const open = async (email: string) => {
      const s = connect(url, { extraHeaders: { cookie: await cookieFor(email) }, transports: ['websocket'] });
      sockets.push(s);
      await new Promise<void>((done) => s.on('connect', () => done()));
      return s;
    };
    const names = (s: Socket) =>
      new Promise<string[]>((done) => s.once('presence', (m) => done(m.people.map((x: { name: string }) => x.name).sort())));

    const a = await open('prod-owner@example.com');
    let next = names(a);
    a.emit('join', `doc:${scriptId}`);
    expect(await next).toEqual(['Prod Owner']);
    const b = await open('prod-viewer@example.com');
    next = names(a);
    b.emit('join', `doc:${scriptId}`);
    expect(await next).toEqual(['Prod Owner', 'Prod Viewer']);

    // Revoking access removes them from the room straight away.
    next = names(a);
    await owner.put(`${p()}/shares`).send({ shares: [] }).expect(200);
    expect(await next).toEqual(['Prod Owner']);

    sockets.forEach((s) => s.disconnect());
    await new Promise<void>((done) => io.close(() => done()));
  });
});
