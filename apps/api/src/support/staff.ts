import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import type { Actor } from '../appointments/domain';
import { audit } from '../db/audit';

const roles = ['receptionist', 'admin', 'practitioner'] as const;
const states = ['invited', 'active', 'suspended', 'removed'] as const;
const actions = [
  'suspend',
  'restore',
  'remove',
  'withdraw',
  'make_manager',
  'make_reception',
] as const;
export class InviteStaffInput {
  @ApiProperty()
  @IsString()
  @Length(2, 72)
  @Matches(/^[\p{L}][\p{L}\p{M} .'-]*[\p{L}\p{M}]$/u)
  name!: string;
  @ApiProperty({ enum: roles }) @IsIn(roles) role!: (typeof roles)[number];
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') requestId!: string;
}
export class ChangeAccessInput {
  @ApiProperty({ enum: actions }) @IsIn(actions) action!: (typeof actions)[number];
  @ApiProperty() @IsInt() @Min(1) expectedRevision!: number;
}
export class StaffMember {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() handle!: string;
  @ApiProperty({ enum: roles }) role!: (typeof roles)[number];
  @ApiProperty({ enum: states }) state!: (typeof states)[number];
  @ApiProperty() revision!: number;
  @ApiProperty() protected!: boolean;
  @ApiProperty() openVisits!: number;
}
class AccessEvent {
  @ApiProperty() action!: string;
  @ApiProperty() at!: Date;
  @ApiProperty() operator!: string;
  @ApiProperty({ format: 'uuid' }) target!: string;
  @ApiProperty() role!: string;
}
export class StaffRoster {
  @ApiProperty({ type: [StaffMember] }) members!: StaffMember[];
  @ApiProperty({ type: [AccessEvent] }) changes!: AccessEvent[];
}

const directory = `SELECT m.id,m.name,m.handle,m.role,m.access_state AS state,m.access_revision AS revision,
 EXISTS(SELECT FROM oidc_members o WHERE o.clinic=m.clinic AND o.member_id=m.id AND o.subject LIKE 'dev-e2e:%') AS protected,
 (SELECT count(*)::int FROM appointments a WHERE a.clinic=m.clinic AND a."doctorId"=m.id
 AND (a.status='in_progress' OR (a.status='scheduled' AND a."startsAt">now()))) AS "openVisits"
 FROM members m WHERE m.clinic=$1 AND m.role IN ('practitioner','receptionist','admin')`;

@Injectable()
export class StaffAccess {
  constructor(private readonly db: DataSource) {}
  private async manager(tx: EntityManager, actor: Actor, write: boolean) {
    if (actor.role !== 'admin') throw new ForbiddenException();
    // Two managers cannot remove each other in concurrent transactions.
    if (write)
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,28))', [actor.clinic]);
    const [current] = await tx.query(
      "SELECT 1 FROM members WHERE id=$1 AND clinic=$2 AND role='admin' AND access_state='active' FOR SHARE",
      [actor.id, actor.clinic],
    );
    if (!current) throw new ForbiddenException();
  }
  roster(actor: Actor): Promise<StaffRoster> {
    return this.db.transaction('REPEATABLE READ', async (tx) => {
      await this.manager(tx, actor, false);
      const members = await tx.query(directory + ' ORDER BY m.name,m.id', [actor.clinic]);
      const changes = await tx.query(
        `SELECT l.at,l.target,l.action,l.reason AS role,
     COALESCE(o.handle,'Identity administrator') AS operator FROM audit l LEFT JOIN members o ON o.id=l.actor_id AND o.clinic=l.clinic
     WHERE l.clinic=$1 AND l.action LIKE 'staff.%' ORDER BY l.seq DESC LIMIT 100`,
        [actor.clinic],
      );
      return { members, changes };
    });
  }
  invite(actor: Actor, input: InviteStaffInput) {
    return this.db.transaction(async (tx) => {
      await this.manager(tx, actor, true);
      // A display name is never used to locate an identity. No password or provider
      // binding is issued. Only the trusted operator can activate this membership.
      const handle = 'staff_' + input.requestId.toLowerCase().replaceAll('-', '');
      const [prior] = await tx.query(
        'SELECT id,name,role,access_state FROM members WHERE clinic=$1 AND handle=$2',
        [actor.clinic, handle],
      );
      if (prior) {
        if (
          prior.name !== input.name ||
          prior.role !== input.role ||
          prior.access_state !== 'invited'
        )
          throw new ConflictException();
        return;
      }
      const id = randomUUID();
      await tx.query(
        `INSERT INTO members(clinic,id,name,handle,role,password,access_state)
      VALUES ($1,$2,$3,$4,$5,'','invited')`,
        [actor.clinic, id, input.name, handle, input.role],
      );
      await audit(tx, actor, 'staff.invited', id, input.role);
    });
  }
  change(actor: Actor, id: string, input: ChangeAccessInput) {
    return this.db.transaction(async (tx) => {
      await this.manager(tx, actor, true);
      if (id === actor.id) throw new ForbiddenException();
      const [member]: StaffMember[] = await tx.query(
        directory + ' AND m.id=$2 FOR UPDATE OF m',
        [actor.clinic, id],
      );
      if (!member) throw new NotFoundException();
      if (member.id === actor.id || member.protected) throw new ForbiddenException();
      if (member.revision !== input.expectedRevision || member.state === 'removed')
        throw new ConflictException();
      const { action } = input;
      let { role } = member;
      let state: StaffMember['state'] = member.state;
      if (action === 'withdraw' && state === 'invited') state = 'removed';
      else if (action === 'suspend' && state === 'active') state = 'suspended';
      else if (action === 'restore' && state === 'suspended') state = 'active';
      else if (action === 'remove' && state === 'suspended') {
        const [visit] = await tx.query(
          `SELECT 1 FROM appointments WHERE clinic=$1 AND "doctorId"=$2
        AND (status='in_progress' OR (status='scheduled' AND "startsAt">now())) LIMIT 1`,
          [actor.clinic, id],
        );
        if (visit) throw new ConflictException();
        state = 'removed';
      } else if (action === 'make_manager' && state === 'active' && role === 'receptionist')
        role = 'admin';
      else if (action === 'make_reception' && state === 'active' && role === 'admin')
        role = 'receptionist';
      else throw new BadRequestException();
      await tx.query('UPDATE members SET role=$3,access_state=$4 WHERE clinic=$1 AND id=$2', [
        actor.clinic,
        id,
        role,
        state,
      ]);
      await audit(tx, actor, 'staff.' + action, id, role);
    });
  }
}
