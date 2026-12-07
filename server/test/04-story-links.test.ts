import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { docFromBlocks } from '@nexora/shared';
import { Agent, signup, joinTeam } from './helpers';
import { closeBrowser } from '../src/pdf/render';

let owner: Agent;
let viewer: Awaited<ReturnType<typeof joinTeam>>;
let editor: Awaited<ReturnType<typeof joinTeam>>;
let projectId: string;
let scriptId: string;
const p = () => `/api/projects/${projectId}`;

beforeAll(async () => {
  owner = (await signup('Story Owner', 'story-owner@example.com')).agent;
  viewer = await joinTeam(owner, 'Story Viewer', 'story-viewer@example.com');
  editor = await joinTeam(owner, 'Story Editor', 'story-editor@example.com');
  projectId = (await owner.post('/api/projects').send({ title: 'Linked', type: 'SHORT' }).expect(201)).body.id;
  await owner
    .put(`${p()}/shares`)
    .send({ shares: [{ userId: viewer.userId, permission: 'VIEW' }, { userId: editor.userId, permission: 'EDIT' }] })
    .expect(200);
  scriptId = (await owner.post(`${p()}/documents`).send({ kind: 'SCREENPLAY', title: 'Script' }).expect(201)).body.id;
  await owner
    .put(`/api/documents/${scriptId}`)
    .send({
      baseRevision: 0,
      contentJson: docFromBlocks([
        { id: 'act1', el: 'act', text: 'ACT ONE' },
        { id: 's1', el: 'scene', text: 'INT. HOUSE - DAY' },
        { id: 'a1', el: 'action', text: 'A very quiet room.', styles: [{ type: 'b', from: 2, to: 6 }] },
        { id: 'c1', el: 'character', text: 'ASHA' },
        { id: 'd1', el: 'dialogue', text: 'Hello.' },
      ]),
    })
    .expect(200);
});
afterAll(closeBrowser);

describe('beat sheet', () => {
  let beatId: string;

  it('starts with three acts sized for a short film', async () => {
    const { body } = await owner.get(`${p()}/beatsheet`).expect(200);
    expect(body.acts.map((a: { endPage: number }) => a.endPage)).toEqual([3, 9, 12]);
    expect(body.scenes).toMatchObject([{ number: 1, page: 1 }]);
    await owner.put(`${p()}/beatsheet/acts`).send({ acts: [{ name: 'One', endPage: 5 }, { name: 'Two', endPage: 4 }] }).expect(400);
    await owner.put(`${p()}/beatsheet/acts`).send({ acts: [{ name: 'One', endPage: 5 }] }).expect(200);
  });

  it('turns a beat into a scene that stays linked to it', async () => {
    const beat = await owner.post(`${p()}/beats`).send({ title: 'The knock', description: 'Someone is outside.', page: 1 }).expect(201);
    beatId = beat.body.id;
    const sent = await owner.post(`${p()}/beats/${beatId}/to-script`).send({ documentId: scriptId }).expect(200);
    const doc = await owner.get(`/api/documents/${scriptId}`).expect(200);
    const texts = doc.body.contentJson.content.map((n: { content?: { text: string }[] }) => n.content?.map((c) => c.text).join('') ?? '');
    expect(texts).toContain('INT. THE KNOCK');
    expect(texts).toContain('Someone is outside.');
    const sheet = await owner.get(`${p()}/beatsheet`).expect(200);
    expect(sheet.body.beats[0].scene).toMatchObject({ blockId: sent.body.blockId, number: 2 });
    await owner.post(`${p()}/beats/${beatId}/to-script`).send({ documentId: scriptId }).expect(400);
  });

  it('is read only for viewers, and respects a view-only share on the script', async () => {
    await viewer.agent.get(`${p()}/beatsheet`).expect(200);
    await viewer.agent.post(`${p()}/beats`).send({ title: 'No' }).expect(403);
    await viewer.agent.patch(`${p()}/beats/${beatId}`).send({ page: 2 }).expect(403);
    await owner.put(`/api/documents/${scriptId}/shares`).send({ shares: [{ userId: editor.userId, permission: 'VIEW' }] }).expect(200);
    const beat = await editor.agent.post(`${p()}/beats`).send({ title: 'Another' }).expect(201);
    await editor.agent.post(`${p()}/beats/${beat.body.id}/to-script`).send({ documentId: scriptId }).expect(403);
    await owner.put(`/api/documents/${scriptId}/shares`).send({ shares: [] }).expect(200);
  });
});

describe('cast, crew and the links between them', () => {
  let characterId: string;
  let contactId: string;

  it('assigning a cast member to a character feeds the schedule and call sheet', async () => {
    characterId = (await owner.get(`${p()}/cast-crew`).expect(200)).body.characters[0].id;
    contactId = (
      await owner.post(`${p()}/contacts`).send({ category: 'CAST', department: 'Principal', name: 'Divya', phone: '123', characterIds: [characterId] }).expect(201)
    ).body.id;
    await owner.post(`${p()}/contacts`).send({ category: 'CREW', name: 'Gaffer', department: 'Lighting' }).expect(201);
    await owner.post(`${p()}/contacts`).send({ category: 'VENDOR', name: 'Caterer', department: 'Catering' }).expect(201);
    await viewer.agent.post(`${p()}/contacts`).send({ name: 'Nope' }).expect(403);

    await owner.patch(`${p()}/contacts/${contactId}`).send({ name: 'Divya Reddy' }).expect(200);
    const sceneId = (await owner.get(`${p()}/scene-links`).expect(200)).body[0].sceneId;
    const day = await owner.post(`${p()}/shoot-days`).send({ dayNumber: 1, date: '2026-12-20' }).expect(201);
    await owner.post(`${p()}/shoot-days/${day.body.id}/scenes`).send({ sceneId }).expect(201);
    await owner.post(`${p()}/shots`).send({ sceneId, size: 'WS', description: 'Wide' }).expect(201);
    const sheet = await owner.post(`${p()}/call-sheets`).send({ shootDayId: day.body.id }).expect(201);
    const data = (await owner.get(`${p()}/call-sheets/${sheet.body.id}`).expect(200)).body.dataJson;
    expect(data.cast).toMatchObject([{ actor: 'Divya Reddy', character: 'ASHA' }]);
    expect(data.crew.map((c: { name: string }) => c.name)).toEqual(['Gaffer']);

    const links = (await owner.get(`${p()}/scene-links`).expect(200)).body[0];
    expect(links).toMatchObject({ cast: [{ character: 'ASHA', actor: 'Divya Reddy' }], days: [{ dayNumber: 1 }], shots: [{ size: 'WS' }] });
    expect(links.days[0].callSheets).toHaveLength(1);
    const castCrew = (await owner.get(`${p()}/cast-crew`).expect(200)).body;
    expect(castCrew.characters[0]).toMatchObject({ contactId, scenes: [{ number: 1 }], days: [{ dayNumber: 1 }] });
  });

  it('removing the person frees the character', async () => {
    await owner.delete(`${p()}/contacts/${contactId}`).expect(200);
    const links = (await owner.get(`${p()}/scene-links`).expect(200)).body[0];
    expect(links.cast).toEqual([{ character: 'ASHA', actor: '' }]);
  });

  it('exports a script with acts, styling and a title page', async () => {
    const doc = await owner.get(`/api/documents/${scriptId}`).expect(200);
    await owner
      .put(`/api/documents/${scriptId}`)
      .send({ baseRevision: doc.body.revision, settings: { titlePage: { title: 'Linked', byLine: 'A film by', writtenBy: 'S. Owner' } } })
      .expect(200);
    const fountain = await owner.get(`/api/documents/${scriptId}/export?format=fountain`).expect(200);
    expect(fountain.text).toContain('Credit: A film by');
    expect(fountain.text).toContain('> **ACT ONE** <');
    expect(fountain.text).toContain('A **very** quiet room.');
    await owner.get(`/api/documents/${scriptId}/export?format=pdf`).expect(200);
  });
});
