import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, client, signup, lastLink } from './helpers';

describe('stage 1: auth, team, invitations', () => {
  it('signs up an owner with httpOnly cookies and a workspace', async () => {
    const agent = client();
    const res = await agent.post('/api/auth/signup').send({ name: 'Dir', email: 'Dir@Example.com', password: 'password123' }).expect(201);
    expect(res.body.user.email).toBe('dir@example.com');
    expect(res.body.workspace.timezone).toBe('Asia/Kolkata');
    expect((res.headers['set-cookie'] as unknown as string[]).every((c) => /HttpOnly/i.test(c))).toBe(true);
    await agent.get('/api/auth/me').expect(200);
    await agent.post('/api/auth/refresh').expect(200);
    await agent.post('/api/auth/logout').expect(200);
    await agent.get('/api/auth/me').expect(401);
  });

  it('validates input, rejects duplicates, bad passwords and a missing CSRF header', async () => {
    await client().post('/api/auth/signup').send({ name: 'x', email: 'nope', password: '1' }).expect(400);
    await client().post('/api/auth/signup').send({ name: 'x', email: 'dir@example.com', password: 'password123' }).expect(409);
    await client().post('/api/auth/login').send({ email: 'dir@example.com', password: 'wrong-pass' }).expect(401);
    await request(app).post('/api/auth/login').send({ email: 'dir@example.com', password: 'password123' }).expect(403);
  });

  it('resets a forgotten password and does not reveal unknown emails', async () => {
    await client().post('/api/auth/forgot-password').send({ email: 'ghost@example.com' }).expect(200);
    await client().post('/api/auth/forgot-password').send({ email: 'dir@example.com' }).expect(200);
    const token = lastLink('dir@example.com');
    await client().post('/api/auth/reset-password').send({ token, password: 'newpassword1' }).expect(200);
    await client().post('/api/auth/reset-password').send({ token, password: 'another-one1' }).expect(400);
    await client().post('/api/auth/login').send({ email: 'dir@example.com', password: 'newpassword1' }).expect(200);
  });

  it('invites, accepts, deactivates and removes a team member', async () => {
    const { agent: owner } = await signup('Owner One', 'o1@example.com');
    const invited = await owner.post('/api/team').send({ name: 'Asha', email: 'asha@example.com', department: 'DOP' }).expect(201);
    await owner.post('/api/team').send({ name: 'Asha', email: 'asha@example.com' }).expect(409);
    // An invited address cannot be claimed through sign-up.
    await client().post('/api/auth/signup').send({ name: 'Evil', email: 'asha@example.com', password: 'password123' }).expect(409);
    const token = lastLink('asha@example.com');
    const info = await client().get(`/api/auth/invite/${token}`).expect(200);
    expect(info.body).toMatchObject({ email: 'asha@example.com', hasAccount: false });
    const member = client();
    await member.post(`/api/auth/invite/${token}`).send({ password: 'short' }).expect(400);
    await member.post(`/api/auth/invite/${token}`).send({ password: 'password123' }).expect(200);
    await member.get(`/api/auth/invite/${token}`).expect(404);
    await member.get('/api/team').expect(403);
    await member.post('/api/projects').send({ title: 'Nope', type: 'SHORT' }).expect(403);

    await owner.patch(`/api/team/${invited.body.id}`).send({ active: false }).expect(200);
    let list = await owner.get('/api/team').expect(200);
    expect(list.body.find((m: { email: string }) => m.email === 'asha@example.com').status).toBe('DISABLED');
    await owner.delete(`/api/team/${invited.body.id}`).expect(200);
    list = await owner.get('/api/team').expect(200);
    expect(list.body).toHaveLength(1);
  });
});
