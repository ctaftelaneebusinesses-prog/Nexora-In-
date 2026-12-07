import request from 'supertest';
import { createApp } from '../src/app';
import { outbox } from '../src/lib/mail';

export const app = createApp();
export type Agent = ReturnType<typeof request.agent>;

export const client = () => request.agent(app).set('x-requested-with', 'nexora') as unknown as Agent;

export async function signup(name: string, email: string) {
  const agent = client();
  const res = await agent.post('/api/auth/signup').send({ name, email, password: 'password123' }).expect(201);
  return { agent, user: res.body.user as { id: string } };
}

export const lastLink = (to: string) => {
  const mail = [...outbox].reverse().find((m) => m.to === to && m.action);
  if (!mail) throw new Error(`no mail for ${to}`);
  return mail.action!.url.split('/').pop()!;
};

/** Invite a teammate and accept the invitation, returning their logged-in agent. */
export async function joinTeam(owner: Agent, name: string, email: string) {
  const invited = await owner.post('/api/team').send({ name, email, department: 'Writer' }).expect(201);
  const agent = client();
  await agent.post(`/api/auth/invite/${lastLink(email)}`).send({ password: 'password123' }).expect(200);
  return { agent, userId: invited.body.userId as string, memberId: invited.body.id as string };
}
