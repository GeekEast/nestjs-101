import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Authorization,
  claimsFor,
  type Actor,
  type Appointment,
  type PermissionCheck,
} from '@careflow/api';
import { member, ref, startLab, tuple } from './spicedb';

function actor(id: string, role: Actor['role'], clinic: Actor['clinic'] = 'north'): Actor {
  return { id, role, clinic, claims: claimsFor(role) };
}

test('[IAM-012] compare authorization with self-hosted SpiceDB on synthetic relationships', async (t) => {
  const local = new Authorization();
  const lab = await startLab(t);
  let graph = lab.graph;
  const doctor = actor('d1', 'practitioner'),
    colleague = actor('d2', 'practitioner');
  const patient = actor('p1', 'patient'),
    stranger = actor('p2', 'patient');
  const desk = actor('s1', 'receptionist'),
    manager = actor('s2', 'admin');
  const southDoctor = actor('d1', 'practitioner', 'south'),
    southManager = actor('s1', 'admin', 'south');
  const visit: Appointment = {
    clinic: 'north',
    id: 'v1',
    patientId: patient.id,
    doctorId: doctor.id,
    slotId: 'slot',
    startsAt: new Date(0),
    version: 2,
    status: 'in_progress',
  };
  const source = { clinic: 'south' as const, patientId: 's3', account: 'one', sharing: false };
  const shared: PermissionCheck = {
    permission: 'record.read_shared',
    visit,
    account: 'one',
    source,
  };
  const treat: PermissionCheck = { permission: 'record.treat', visit };
  const north = ref('organization', 'north'),
    south = ref('organization', 'south');
  const encounter = ref('encounter', 'north_v1'),
    record = ref('source_record', 'south_s3');
  const disclosure = ref('disclosure', 'north_v1_south_s3_p1');
  const assigned = tuple(encounter, 'assigned', member(doctor));
  const active = tuple(encounter, 'active', member(doctor));
  const link = tuple(disclosure, 'source', record);
  const consent = tuple(record, 'shared_with', north);
  const finance = tuple(north, 'manager', member(manager));
  // Deliberately separate fixture relations from the API grants and decisions.
  await graph.update(
    'TOUCH',
    tuple(north, 'practitioner', member(doctor)),
    tuple(north, 'practitioner', member(colleague)),
    tuple(north, 'patient', member(patient)),
    tuple(north, 'patient', member(stranger)),
    tuple(north, 'receptionist', member(desk)),
    finance,
    tuple(south, 'practitioner', member(southDoctor)),
    tuple(south, 'manager', member(southManager)),
    tuple(encounter, 'clinic', north),
    tuple(encounter, 'patient', member(patient)),
    assigned,
    active,
    tuple(disclosure, 'visit', encounter),
    link,
  );
  let comparisons = 0;
  async function verify(actor: Actor, request: PermissionCheck, expected: boolean) {
    const label = [actor.clinic, actor.id, request.permission].join(' ');
    const actual = local.check(actor, request);
    const candidate = await graph.check(actor, request);
    assert.equal(actual, expected, 'API ' + label);
    assert.equal(candidate, actual, 'SpiceDB ' + label);
    comparisons++;
  }
  await t.test('scheduling and finance are scoped to the acting membership', async () => {
    for (const permission of [
      'schedule.read',
      'patient.search',
      'patient.read_summary',
      'invoice.list',
      'activity.read',
      'invoice.request_review',
      'notification.retry',
      'appointment.create.on_behalf',
      'appointment.cancel.on_behalf',
      'appointment.check_in.on_behalf',
      'appointment.reschedule.on_behalf',
      'invoice.resolve_review',
      'invoice.refund',
    ] as const) {
      const request = { permission, clinic: 'north' as const };
      await verify(manager, request, true);
      await verify(
        desk,
        request,
        permission !== 'invoice.refund' && permission !== 'invoice.resolve_review',
      );
      await verify(patient, request, false);
      await verify(doctor, request, false);
      await verify(southManager, request, false);
      await verify(southManager, { permission, clinic: 'south' }, true);
    }
  });
  await t.test(
    'visit visibility, chart access and current treatment are distinct',
    async () => {
      for (const [who, see, chart, treating] of [
        [patient, true, true, false],
        [stranger, false, false, false],
        [doctor, true, true, true],
        [colleague, false, false, false],
        [desk, true, false, false],
        [manager, true, false, false],
        [southDoctor, false, false, false],
      ] as const) {
        await verify(who, { permission: 'appointment.read', visit }, see);
        await verify(who, { permission: 'chart.read', visit }, chart);
        await verify(who, treat, treating);
      }
    },
  );
  await t.test(
    'directional sharing requires the exact patient link and a current grant',
    async () => {
      await verify(doctor, shared, false);
      await graph.update('TOUCH', tuple(record, 'shared_with', south));
      await verify(doctor, shared, false);
      await graph.update('TOUCH', consent);
      source.sharing = true;
      await verify(doctor, shared, true);
      for (const who of [colleague, southDoctor, patient, desk, manager])
        await verify(who, shared, false);
      await graph.update('DELETE', link);
      await verify(doctor, { ...shared, source: { ...source, account: 'different' } }, false);
      await graph.update('TOUCH', link);
      await verify(doctor, shared, true);
      await verify(doctor, { ...shared, source: { ...source, clinic: 'north' } }, false);
      await verify(doctor, { ...shared, source: { ...source, patientId: patient.id } }, false);
    },
  );
  await t.test(
    'a delayed revocation is detected even with fully consistent graph reads',
    async () => {
      source.sharing = false;
      // The source of truth changed. The relationship has deliberately not caught up.
      await assert.rejects(verify(doctor, shared, false), {
        name: 'AssertionError',
        message: /SpiceDB north d1 record\.read_shared/,
        actual: true,
        expected: false,
      });
      await graph.update('DELETE', consent);
      await verify(doctor, shared, false);
    },
  );
  await t.test(
    'withdrawal of a role and visit completion take effect on the next read',
    async () => {
      await graph.update('DELETE', finance);
      await graph.update('TOUCH', tuple(north, 'receptionist', member(manager)), consent);
      const demoted = actor(manager.id, 'receptionist');
      await verify(demoted, { permission: 'invoice.refund', clinic: 'north' }, false);
      await verify(
        demoted,
        { permission: 'appointment.create.on_behalf', clinic: 'north' },
        true,
      );
      source.sharing = true;
      await verify(doctor, shared, true);
      await graph.update('DELETE', active);
      visit.status = 'completed';
      await verify(doctor, shared, false);
      await verify(doctor, treat, false);
      await verify(doctor, { permission: 'chart.read', visit }, true);
    },
  );
  await t.test(
    'an unavailable graph cannot produce an allow or interrupt the API policy',
    async () => {
      lab.stop();
      const chart: PermissionCheck = { permission: 'chart.read', visit };
      await assert.rejects(graph.check(doctor, chart));
      assert.equal(local.check(doctor, chart), true);
      assert.equal(local.check(desk, chart), false);
      graph = await lab.restart();
      await verify(doctor, chart, true);
      await verify(doctor, shared, false);
      await verify(
        actor(manager.id, 'receptionist'),
        { permission: 'invoice.refund', clinic: 'north' },
        false,
      );
    },
  );
  t.diagnostic(comparisons + ' expected decisions compared');
});
