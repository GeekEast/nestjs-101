import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { DataSource } from 'typeorm';
import { Authorization } from '../src/access/authorization';
import { AccessGuard, Identity, Needs, Roles } from '../src/access/access';
import { Page, SlotInput } from '../src/dto';
import { settings } from '../src/settings';

test('only the local patient lab and disposable previews opt in to sample slots', () => {
  const env = {
    DATABASE_URL: 'postgres://127.0.0.1/lab',
    JWT_SECRET: randomUUID(),
    DOCTOR_PASSWORD: randomUUID(),
    SECOND_PASSWORD: randomUUID(),
    DESK_PASSWORD: randomUUID(),
    ADMIN_PASSWORD: randomUUID(),
  };
  const flag = ['--sample-schedule'];
  assert.equal(settings('clinics', env, []).sampleSchedule, false);
  assert.equal(settings('clinics', env, flag).sampleSchedule, true);
  assert.equal(settings('care', env, flag).sampleSchedule, true);
  assert.equal(settings('cloud', env, flag).sampleSchedule, false);
  const preview = { ...env, PREVIEW_ROLE: 'api' };
  assert.equal(settings('cloud', preview, []).sampleSchedule, true);
  const remote = { ...preview, DATABASE_URL: 'postgres://db.example.test/lab' };
  assert.equal(settings('cloud', remote, []).sampleSchedule, false);
  assert.equal(settings('clinics', remote, flag).sampleSchedule, false);
  assert.equal(settings('care', remote, flag).sampleSchedule, false);
});

test('page DTO transforms decimal digits and enforces bounds, slots use the UTC grid', () => {
  const page = plainToInstance(Page, { limit: '100', offset: '0' });
  assert.equal(page.limit, 100);
  assert.equal(page.offset, 0);
  assert.deepEqual(validateSync(page), []);
  for (const limit of ['0', '101', '1.5', '1e1', ' 2', '']) {
    assert.ok(validateSync(plainToInstance(Page, { limit })).length);
  }
  for (const [startsAt, valid] of [
    ['2035-01-01T09:30:00Z', true],
    ['2035-01-01T09:15:00Z', false],
    ['2035-02-30T09:00:00Z', false],
    ['2035-01-01T09:00:00+00:00', false],
  ] as const) {
    assert.equal(
      validateSync(plainToInstance(SlotInput, { doctorId: randomUUID(), startsAt })).length ===
        0,
      valid,
    );
  }
});

test('[IAM-001] JWT guard requires a valid token, matching clinic, role and claim together', async (t) => {
  class Route {
    @Roles('admin')
    @Needs('finance')
    pay() {}
  }
  const config = settings('clinics', {
    DATABASE_URL: 'unused',
    JWT_SECRET: randomUUID(),
    DOCTOR_PASSWORD: 'd',
    SECOND_PASSWORD: 's',
    DESK_PASSWORD: 'r',
    ADMIN_PASSWORD: 'a',
  });
  const jwt = new JwtService({ secret: config.jwtSecret });
  const db = new DataSource({ type: 'postgres' });
  // This unit test isolates the route guard. Membership revocation uses real PostgreSQL.
  t.mock.method(db, 'query', async () => [{}]);
  const identity = new Identity(db, jwt, config);
  const actor = { id: randomUUID(), clinic: 'north', role: 'admin', claims: ['finance'] };
  function check(token: string, site = 'north') {
    const headers: Record<string, string> = {
      authorization: 'Bearer ' + token,
      'x-clinic': site,
    };
    const request = { header: (key: string) => headers[key] } as ConstructorParameters<
      typeof AccessGuard
    >[0];
    const context = new ExecutionContextHost([request], Route, Route.prototype.pay);
    return new AccessGuard(
      request,
      config,
      identity,
      new Reflector(),
      new Authorization(),
    ).canActivate(context);
  }
  assert.equal(await check(jwt.sign(actor)), true);
  await assert.rejects(check(jwt.sign(actor, { expiresIn: -1 })), UnauthorizedException);
  await assert.rejects(check(jwt.sign(actor), 'south'), ForbiddenException);
  await assert.rejects(check(jwt.sign({ ...actor, claims: [] })), ForbiddenException);
  await assert.rejects(check(jwt.sign({ ...actor, role: 'patient' })), ForbiddenException);
});

test('[IAM-012] Support cannot elevate a claim or act outside its clinic', () => {
  const auth = new Authorization();
  const desk = {
    id: randomUUID(),
    clinic: 'north',
    role: 'receptionist',
    claims: ['schedule', 'finance'],
  } as const;
  const actor = { ...desk, claims: [...desk.claims] };
  assert.equal(auth.check(actor, { permission: 'invoice.refund', clinic: 'north' }), false);
  assert.equal(
    auth.check(actor, { permission: 'invoice.request_review', clinic: 'north' }),
    true,
  );
  assert.equal(
    auth.check(actor, { permission: 'invoice.request_review', clinic: 'south' }),
    false,
  );
  assert.equal(
    auth.check(
      { ...actor, role: 'admin', claims: [] },
      { permission: 'invoice.refund', clinic: 'north' },
    ),
    false,
  );
  assert.equal(
    auth.check(
      { ...actor, role: 'patient' },
      { permission: 'appointment.create.on_behalf', clinic: 'north' },
    ),
    false,
  );
});
