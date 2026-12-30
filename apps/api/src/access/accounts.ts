import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { Actor } from '../appointments/domain';
import type { Clinic } from '@careflow/contracts';

export type OrganizationMembership = Pick<Actor, 'id' | 'clinic' | 'role'>;
export type AccountIdentity =
  { kind: 'hosted'; issuer: string; subject: string } | { kind: 'local'; ownerId: string };

// This internal projection has no profile, aggregate role or browser representation.
export class PlatformAccount {
  constructor(
    readonly identity: AccountIdentity,
    readonly memberships: readonly OrganizationMembership[],
  ) {}

  at(clinic: Clinic) {
    const matches = this.memberships.filter((m) => m.clinic === clinic);
    return matches.length === 1 ? matches[0] : undefined;
  }
}

@Injectable()
export class AccountDirectory {
  constructor(private readonly db: DataSource) {}

  // Only call after OIDC code, issuer, audience and nonce verification. Each
  // membership still requires its own binding, even for linked medical records.
  async hosted(issuer: string, subject: string, tx: EntityManager = this.db.manager) {
    const memberships: OrganizationMembership[] = await tx.query(
      `SELECT m.id,m.clinic,m.role FROM oidc_members o
       JOIN members m ON m.id=o.member_id AND m.clinic=o.clinic
       WHERE m.access_state='active' AND o.issuer=$1 AND o.subject=$2 ORDER BY m.clinic`,
      [issuer, subject],
    );
    return new PlatformAccount({ kind: 'hosted', issuer, subject }, memberships);
  }

  // The local password lab has one existing credential anchor for explicitly
  // linked patients. Staff with equal handles remain independent accounts.
  async local(memberId: string, tx: EntityManager = this.db.manager) {
    const staff: (OrganizationMembership & { owner: string })[] = await tx.query(
      `SELECT m.id,m.clinic,m.role,b.account_id AS owner FROM staff_workplaces a
       JOIN staff_workplaces b USING(account_id)
       JOIN members m ON m.id=b.member_id AND m.clinic=b.clinic
       WHERE a.member_id=$1 AND m.access_state='active' AND m.role<>'patient' ORDER BY m.clinic`,
      [memberId],
    );
    if (staff.some((m) => m.id === memberId))
      return new PlatformAccount(
        { kind: 'local', ownerId: staff[0].owner },
        staff.map(({ id, clinic, role }) => ({ id, clinic, role })),
      );
    const rows: (OrganizationMembership & { owner: string })[] = await tx.query(
      `WITH root AS (
        SELECT m.role,COALESCE(r.account_id,m.id) AS owner
        FROM members m LEFT JOIN medical_records r
          ON m.role='patient' AND r.clinic=m.clinic AND r.patient_id=m.id WHERE m.id=$1
      )
      SELECT m.id,m.clinic,m.role,root.owner FROM root
      JOIN members m ON m.access_state='active' AND m.role=root.role AND (m.id=root.owner OR
        (m.role='patient' AND EXISTS (SELECT 1 FROM medical_records r
         WHERE r.account_id=root.owner AND r.clinic=m.clinic AND r.patient_id=m.id)))
      ORDER BY m.clinic`,
      [memberId],
    );
    if (!rows.some((m) => m.id === memberId)) return undefined;
    return new PlatformAccount(
      { kind: 'local', ownerId: rows[0].owner },
      rows.map(({ id, clinic, role }) => ({ id, clinic, role })),
    );
  }
}
