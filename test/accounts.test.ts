import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccountDirectory, Authorization, claimsFor, PlatformAccount } from '@careflow/api';
import { clinic } from './clinic';

test('[IAM-011] one verified identity can hold distinct roles without combining clinic permissions', async (t) => {
  const { app, db, staff } = await clinic(t, 'care');
  const accounts = app.get(AccountDirectory);
  const auth = app.get(Authorization);
  const north = await staff('doctor');
  const south = await staff('desk', 'south');
  const issuer = 'https://identity.example.invalid/';
  const subject = 'staff-1';
  // Remove the explicit demo link. A matching reserved username is insufficient.
  await db.query('DELETE FROM staff_workplaces WHERE account_id=$1', [north.id]);
  const local = await accounts.local(north.id);
  assert.equal(local?.memberships.length, 1);
  assert.equal(local?.at('south'), undefined);
  await db.query(
    `INSERT INTO oidc_members(issuer,subject,clinic,member_id)
   VALUES($1,$2,'north',$3),($1,$2,'south',$4)`,
    [issuer, subject, north.id, south.id],
  );
  const account = await accounts.hosted(issuer, subject);
  assert.equal(account.memberships.length, 2);
  assert.deepEqual(account.at('north'), {
    id: north.id,
    clinic: 'north',
    role: 'practitioner',
  });
  assert.deepEqual(account.at('south'), {
    id: south.id,
    clinic: 'south',
    role: 'receptionist',
  });
  assert.equal((await accounts.hosted(issuer + 'other/', subject)).memberships.length, 0);
  assert.equal((await accounts.hosted(issuer, 'another')).memberships.length, 0);
  const desk = { ...account.at('south')!, claims: claimsFor('receptionist') };
  assert.equal(auth.allowsRoute(desk, 'south', undefined, 'schedule'), true);
  assert.equal(auth.allowsRoute(desk, 'north', undefined, 'schedule'), false);
  assert.equal(auth.allowsRoute(desk, 'south', undefined, 'consult'), false);
  const duplicate = new PlatformAccount(account.identity, [...account.memberships, desk]);
  assert.equal(duplicate.at('south'), undefined);
  await db.query("DELETE FROM oidc_members WHERE clinic='south'");
  const after = await accounts.hosted(issuer, subject);
  assert.equal(after.at('south'), undefined);
  assert.deepEqual(after.at('north'), account.at('north'));
});

test('[IAM-011] linking local records never manufactures a hosted membership', async (t) => {
  const { app, db, http, patient } = await clinic(t, 'care');
  const accounts = app.get(AccountDirectory);
  const north = await patient();
  await http
    .post('/medical-record/join')
    .set(north.headers)
    .send({ clinic: 'south' })
    .expect(201);
  const account = await accounts.local(north.id);
  assert.equal(account?.at('north')?.id, north.id);
  const south = account?.at('south');
  assert.ok(south);
  assert.notEqual(south.id, north.id);
  assert.deepEqual(await accounts.local(south.id), account);
  const issuer = 'https://identity.example.invalid/';
  await db.query(
    "INSERT INTO oidc_members(issuer,subject,clinic,member_id) VALUES($1,'patient','north',$2)",
    [issuer, north.id],
  );
  const verified = await accounts.hosted(issuer, 'patient');
  assert.equal(verified.at('north')?.id, north.id);
  assert.equal(verified.at('south'), undefined);
});
