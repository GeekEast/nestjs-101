import { TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Lab } from '../src/settings';
import request from 'supertest';
import { api, isolatedDatabase } from './support';

export async function clinic(t: TestContext, lab: Lab) {
  const context = await isolatedDatabase(t, lab);
  const app = await api(context.config);
  context.cleanups.push(() => app.close());
  const http = request(app.getHttpServer());
  const login = async (handle: string, password: string, site = 'north') => {
    const { body } = await http
      .post('/auth/token')
      .set('x-clinic', site)
      .send({ handle, password })
      .expect(201);
    return {
      id: body.actor.id as string,
      headers: { Authorization: 'Bearer ' + body.token, 'x-clinic': site },
    };
  };
  const staff = (handle: keyof typeof context.config.passwords, site = 'north') =>
    login(handle, context.config.passwords[handle], site);
  const register = async (site = 'north') => {
    const input = {
      handle: 'p_' + randomUUID().slice(0, 8),
      password: randomUUID(),
      name: 'Test',
      allergies: 'synthetic',
      history: 'private',
    };
    const { body } = await http.post('/patients').set('x-clinic', site).send(input).expect(201);
    return { ...input, id: body.id as string };
  };
  const patient = async (site = 'north') => {
    const p = await register(site);
    return login(p.handle, p.password, site);
  };
  const slot = async (
    doctor: { id: string; headers: Record<string, string> },
    time = '2099-01-01T09:00:00Z',
  ) =>
    (
      await http
        .post('/slots')
        .set(doctor.headers)
        .send({ doctorId: doctor.id, startsAt: time })
        .expect(201)
    ).body.id as string;
  return { ...context, app, http, staff, patient, register, slot };
}
