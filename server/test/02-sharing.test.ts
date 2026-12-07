import { describe, it, expect, beforeAll } from 'vitest';
import { docFromBlocks } from '@nexora/shared';
import { Agent, signup, joinTeam } from './helpers';
import { outbox } from '../src/lib/mail';

let owner: Agent;
let writer: Awaited<ReturnType<typeof joinTeam>>;
let viewer: Awaited<ReturnType<typeof joinTeam>>;
let stranger: Agent;
let projectId: string;
let storyId: string;
let scriptId: string;

const script = (heading: string) =>
  docFromBlocks([
    { id: 'h1', el: 'scene', text: heading },
    { id: 'a1', el: 'action', text: 'Rain on the tin roof.' },
    { id: 'c1', el: 'character', text: 'RAVI' },
    { id: 'd1', el: 'dialogue', text: 'అమ్మా, నేను వచ్చేశాను.' },
  ]);

beforeAll(async () => {
  owner = (await signup('Share Owner', 'share-owner@example.com')).agent;
  stranger = (await signup('Stranger', 'stranger@example.com')).agent;
  writer = await joinTeam(owner, 'Writer', 'writer@example.com');
  viewer = await joinTeam(owner, 'Viewer', 'viewer@example.com');
  projectId = (await owner.post('/api/projects').send({ title: 'Monsoon', type: 'SHORT' }).expect(201)).body.id;
  storyId = (await owner.post(`/api/projects/${projectId}/documents`).send({ kind: 'STORY' }).expect(201)).body.id;
  scriptId = (await owner.post(`/api/projects/${projectId}/documents`).send({ kind: 'SCREENPLAY' }).expect(201)).body.id;
});

describe('stage 2: projects and sharing (share -> view/edit smoke test)', () => {
  it('hides unshared projects from members and outsiders', async () => {
    for (const agent of [writer.agent, viewer.agent, stranger]) {
      await agent.get(`/api/projects/${projectId}`).expect(404);
      await agent.get(`/api/documents/${storyId}`).expect(404);
      await agent.patch(`/api/projects/${projectId}`).send({ title: 'x' }).expect(404);
    }
  });

  it('shares with VIEW and EDIT, notifying by app and email', async () => {
    outbox.length = 0;
    await owner
      .put(`/api/projects/${projectId}/shares`)
      .send({ shares: [{ userId: writer.userId, permission: 'EDIT' }, { userId: viewer.userId, permission: 'VIEW', canExport: false }] })
      .expect(200);
    expect(outbox.map((m) => m.to).sort()).toEqual(['viewer@example.com', 'writer@example.com']);
    const notes = await viewer.agent.get('/api/notifications').expect(200);
    expect(notes.body.unread).toBe(1);
    const mine = await viewer.agent.get('/api/projects').expect(200);
    expect(mine.body.shared.map((p: { id: string }) => p.id)).toEqual([projectId]);
  });

  it('cannot share with someone outside the team', async () => {
    const outsider = await stranger.get('/api/auth/me');
    await owner.put(`/api/projects/${projectId}/shares`).send({ shares: [{ userId: outsider.body.user.id, permission: 'EDIT' }] }).expect(400);
  });

  it('viewer can read but gets 403 on every write', async () => {
    const v = viewer.agent;
    const p = `/api/projects/${projectId}`;
    await v.get(p).expect(200);
    await v.get(`/api/documents/${storyId}`).expect(200);
    const writes = [
      v.patch(p).send({ title: 'x' }),
      v.delete(p),
      v.post(`${p}/documents`).send({ kind: 'STORY' }),
      v.post(`${p}/characters`).send({ name: 'X' }),
      v.post(`${p}/contacts`).send({ name: 'X' }),
      v.post(`${p}/locations`).send({ name: 'X' }),
      v.post(`${p}/shoot-days`).send({ dayNumber: 1 }),
      v.post(`${p}/call-sheets`).send({}),
      v.post(`${p}/shots`).send({}),
      v.post(`${p}/frames`),
      v.put(`/api/documents/${storyId}`).send({ baseRevision: 0, title: 'x' }),
      v.delete(`/api/documents/${storyId}`),
      v.post(`/api/documents/${storyId}/comments`).send({ body: 'hi' }),
      v.post(`/api/documents/${storyId}/versions`).send({ label: 'x' }),
      v.put(`/api/documents/${storyId}/shares`).send({ shares: [] }),
      v.put(`${p}/shares`).send({ shares: [] }),
    ];
    for (const write of writes) await write.expect(403);
    await v.get(`/api/documents/${storyId}/export?format=pdf`).expect(403);
    await v.get(`${p}/shares`).expect(403);
  });

  it('editor can edit but not manage sharing or delete the project', async () => {
    const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Once upon a monsoon.' }] }] };
    await writer.agent.put(`/api/documents/${storyId}`).send({ baseRevision: 0, contentJson: content }).expect(200);
    await writer.agent.put(`/api/projects/${projectId}/shares`).send({ shares: [] }).expect(403);
    await writer.agent.delete(`/api/projects/${projectId}`).expect(403);
  });

  it('rejects a stale save instead of overwriting', async () => {
    const res = await owner.put(`/api/documents/${storyId}`).send({ baseRevision: 0, title: 'Stale' }).expect(409);
    expect(res.body.revision).toBe(1);
  });

  it('per-document share overrides the project permission', async () => {
    await owner.put(`/api/documents/${storyId}/shares`).send({ shares: [{ userId: viewer.userId, permission: 'EDIT' }] }).expect(200);
    await viewer.agent.put(`/api/documents/${storyId}`).send({ baseRevision: 1, title: 'Story v2' }).expect(200);
    await viewer.agent.put(`/api/documents/${scriptId}`).send({ baseRevision: 0, title: 'x' }).expect(403);
    await owner.put(`/api/documents/${storyId}/shares`).send({ shares: [] }).expect(200);
    await viewer.agent.put(`/api/documents/${storyId}`).send({ baseRevision: 2, title: 'x' }).expect(403);
  });

  it('revoking and deactivating take effect immediately', async () => {
    await owner.put(`/api/projects/${projectId}/shares`).send({ shares: [{ userId: writer.userId, permission: 'VIEW' }] }).expect(200);
    await viewer.agent.get(`/api/projects/${projectId}`).expect(404);
    await writer.agent.put(`/api/documents/${storyId}`).send({ baseRevision: 2, title: 'x' }).expect(403);
    await owner.patch(`/api/team/${writer.memberId}`).send({ active: false }).expect(200);
    await writer.agent.get(`/api/documents/${storyId}`).expect(404);
    await owner.patch(`/api/team/${writer.memberId}`).send({ active: true }).expect(200);
    await writer.agent.get(`/api/documents/${storyId}`).expect(200);
  });

  it('records activity', async () => {
    const log = await owner.get(`/api/projects/${projectId}/activity`).expect(200);
    expect(log.body.map((r: { action: string }) => r.action)).toContain('changed sharing');
  });
});

describe('stages 3-4: documents, versions, comments, scene extraction', () => {
  it('keeps versions and restores them', async () => {
    await owner.post(`/api/documents/${storyId}/versions`).send({ label: 'Draft 1' }).expect(201);
    await owner.put(`/api/documents/${storyId}`).send({ baseRevision: 2, contentJson: { type: 'doc', content: [] } }).expect(200);
    const versions = await owner.get(`/api/documents/${storyId}/versions`).expect(200);
    const draft = versions.body.find((v: { label: string }) => v.label === 'Draft 1');
    await owner.post(`/api/documents/${storyId}/versions/${draft.id}/restore`).expect(200);
    const doc = await owner.get(`/api/documents/${storyId}`).expect(200);
    expect(JSON.stringify(doc.body.contentJson)).toContain('monsoon');
  });

  it('threads and resolves comments', async () => {
    const c = await owner.post(`/api/documents/${storyId}/comments`).send({ body: 'Tighten this', markId: 'm1', quote: 'Once' }).expect(201);
    await owner.post(`/api/documents/${storyId}/comments`).send({ body: 'Done', parentId: c.body.id }).expect(201);
    await owner.patch(`/api/documents/${storyId}/comments/${c.body.id}`).send({ resolved: true }).expect(200);
    const list = await owner.get(`/api/documents/${storyId}/comments`).expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body[0].resolved).toBe(true);
  });

  it('stores structured scenes and keeps their identity across edits', async () => {
    await owner.put(`/api/documents/${scriptId}`).send({ baseRevision: 0, contentJson: script("INT. RAVI'S HOUSE - NIGHT") }).expect(200);
    const first = (await owner.get(`/api/projects/${projectId}/scenes`).expect(200)).body;
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ number: 1, intExt: 'INT', locationText: "RAVI'S HOUSE", timeOfDay: 'NIGHT', characters: ['RAVI'] });
    await owner.put(`/api/documents/${scriptId}`).send({ baseRevision: 1, contentJson: script("EXT. RAVI'S HOUSE - DAY") }).expect(200);
    const second = (await owner.get(`/api/projects/${projectId}/scenes`).expect(200)).body;
    expect(second[0].id).toBe(first[0].id);
    expect(second[0].intExt).toBe('EXT');
    const cast = await owner.get(`/api/projects/${projectId}/characters`).expect(200);
    expect(cast.body.map((c: { name: string }) => c.name)).toEqual(['RAVI']);
  });

  it('imports Fountain and TXT', async () => {
    const f = await owner.post(`/api/documents/${scriptId}/import`).attach('file', Buffer.from('INT. A - DAY\n\nRAVI\nHello.\n'), 'x.fountain').expect(200);
    expect(f.body.blocks.map((b: { el: string }) => b.el)).toEqual(['scene', 'character', 'dialogue']);
    const t = await owner.post(`/api/documents/${storyId}/import`).attach('file', Buffer.from('<script>x</script>\nline'), 'x.txt').expect(200);
    expect(t.body.html).not.toContain('<script>');
  });
});
