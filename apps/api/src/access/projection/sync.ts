import type { DataSource, EntityManager } from 'typeorm';
import type { Actor, Appointment } from '../../appointments/domain';
import { ref, tuple, type Relationship, type SpiceDB } from './graph';
import { assertLabDatabase, assertDevDatabase } from './schema';

type Binding = Pick<Actor, 'id' | 'clinic' | 'role'>;
type Encounter = Pick<Appointment, 'id' | 'clinic' | 'patientId' | 'doctorId' | 'status'>;
type Link = {
  origin: string;
  patient: string;
  destination: string;
  recipient: string;
  sharing: boolean;
};

async function desired(tx: EntityManager, activeOnly: boolean) {
  const roles = {
    patient: 'patient',
    practitioner: 'practitioner',
    receptionist: 'receptionist',
    admin: 'manager',
  } as const;
  const rows: Relationship[] = [];
  const members: Binding[] = await tx.query(
    "SELECT id,clinic,role FROM members WHERE access_state='active' AND clinic IN ('north','south')",
  );
  for (const m of members) {
    rows.push(
      tuple(ref('organization', m.clinic), roles[m.role], ref('member', m.clinic + '_' + m.id)),
    );
  }
  // The join establishes the link without exporting a cross-clinic account ID.
  const links: Link[] = await tx.query(`
    SELECT s.clinic AS origin,s.patient_id AS patient,s.sharing,
           d.clinic AS destination,d.patient_id AS recipient
    FROM medical_records s JOIN medical_records d ON d.account_id=s.account_id AND d.clinic<>s.clinic
    WHERE s.clinic IN ('north','south') AND d.clinic IN ('north','south')`);
  const byRecipient = new Map(links.map((l) => [l.destination + '_' + l.recipient, l]));
  for (const link of links) {
    if (link.sharing)
      rows.push(
        tuple(
          ref('source_record', link.origin + '_' + link.patient),
          'shared_with',
          ref('organization', link.destination),
        ),
      );
  }
  const visits: Encounter[] = await tx.query(
    `
    SELECT id,clinic,"patientId","doctorId",status FROM appointments WHERE clinic IN ('north','south')
      AND (NOT $1::boolean OR status='in_progress')`,
    [activeOnly],
  );
  for (const v of visits) {
    const visit = ref('encounter', v.clinic + '_' + v.id);
    const patient = ref('member', v.clinic + '_' + v.patientId);
    const doctor = ref('member', v.clinic + '_' + v.doctorId);
    rows.push(
      tuple(visit, 'clinic', ref('organization', v.clinic)),
      tuple(visit, 'patient', patient),
      tuple(visit, 'assigned', doctor),
    );
    if (v.status !== 'in_progress') continue;
    rows.push(tuple(visit, 'active', doctor));
    const link = byRecipient.get(patient.objectId);
    if (link) {
      const source = ref('source_record', link.origin + '_' + link.patient);
      const disclosure = ref(
        'disclosure',
        [visit.objectId, source.objectId, v.patientId].join('_'),
      );
      rows.push(tuple(disclosure, 'source', source), tuple(disclosure, 'visit', visit));
    }
  }
  return rows;
}

type Destination = Pick<SpiceDB, 'generation' | 'replace'>;

// One application database owns one graph. A transaction ID is an opaque
// receipt. Comparing sequence numbers would lose late commits.
export class AuthorizationProjection {
  lastSuccess = 0;
  constructor(
    private readonly db: DataSource,
    private readonly graph: Destination,
    private readonly mode: 'lab' | 'dev' = 'lab',
  ) {
    const url = (db.options as { url: string }).url;
    if (mode === 'dev') assertDevDatabase(url, 'projection');
    else assertLabDatabase(url);
  }

  async requestRebuild() {
    await this.db.query('INSERT INTO authorization_outbox DEFAULT VALUES');
  }

  async current() {
    const marker = await this.graph.generation();
    const [row] = await this.db.query(
      `SELECT generation=$1 AND NOT EXISTS(SELECT 1 FROM authorization_outbox) AS ready
     FROM authorization_checkpoint`,
      [marker],
    );
    return row?.ready === true;
  }

  async sync() {
    // Obtain the write precondition BEFORE the snapshot. A delayed worker must
    // never rebase old SQL facts onto a newer graph, even after a timeout.
    const base = await this.graph.generation();
    const snapshot = await this.db.transaction('REPEATABLE READ', async (tx) => {
      const [{ generation }]: { generation: string | null }[] = await tx.query(
        'SELECT generation FROM authorization_checkpoint',
      );
      const dirty: { change_id: string }[] = await tx.query(
        'SELECT change_id FROM authorization_outbox',
      );
      if (!dirty.length && base && base === generation) return;
      return {
        generation,
        ids: dirty.map((d) => d.change_id),
        rows: await desired(tx, this.mode === 'dev'),
      };
    });
    if (!snapshot) {
      this.lastSuccess = Date.now();
      return;
    }
    // Never keep a SQL transaction open across the network.
    const next = await this.graph.replace(base, snapshot.rows);
    await this.db.transaction(async (tx) => {
      const [ack] = await tx.query(
        `WITH advanced AS (
       UPDATE authorization_checkpoint SET generation=$1 WHERE generation IS NOT DISTINCT FROM $2::uuid RETURNING singleton
     ) SELECT singleton FROM advanced`,
        [next, snapshot.generation],
      );
      if (!ack) throw new Error('Authorization checkpoint superseded');
      await tx.query('DELETE FROM authorization_outbox WHERE change_id=ANY($1::bigint[])', [
        snapshot.ids,
      ]);
    });
    this.lastSuccess = Date.now();
  }
}
