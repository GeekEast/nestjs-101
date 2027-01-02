import { TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Lab } from '@careflow/api';
import request from 'supertest';
import { api, isolatedDatabase } from './support';

export async function clinic(
  t: TestContext,
  lab: Lab,
  profile?: 'authorization-lab',
  clinicalFiles = false,
) {
  const context = await isolatedDatabase(t, lab, profile);
  context.config.clinicalFiles = clinicalFiles;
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

type User = { id: string; headers: Record<string, string> };
export async function startConsultation(
  context: Awaited<ReturnType<typeof clinic>>,
  doctor: User,
  p: User,
  time: string,
) {
  const { http, slot } = context;
  const slotId = await slot(doctor, time);
  const {
    body: { id },
  } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ slotId, patientId: p.id })
    .expect(201);
  const base = '/appointments/' + id;
  const arrival = (
    await http
      .post(base + '/check-in')
      .set(p.headers)
      .send({ expectedVersion: 1 })
      .expect(201)
  ).body;
  await http
    .post(base + '/call')
    .set(doctor.headers)
    .send(arrival)
    .expect(201);
  await http
    .post(base + '/start')
    .set(doctor.headers)
    .expect(201);
  const complete = async () => {
    await http
      .post(base + '/notes')
      .set(doctor.headers)
      .send({
        notes: 'Internal only',
        summary: 'Shared text',
        followUp: 'Review',
        expectedRevision: 0,
      })
      .expect(201);
    await http
      .post(base + '/complete')
      .set(doctor.headers)
      .query({ expectedRevision: 1 })
      .expect(201);
  };
  return { id: id as string, complete, base };
}
