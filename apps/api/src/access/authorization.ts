import { Module, ServiceUnavailableException, SetMetadata } from '@nestjs/common';
import type { Clinic } from '@careflow/contracts';
import {
  canReadChart,
  canSee,
  type Actor,
  type Appointment,
  type Claim,
  type Role,
} from '../appointments/domain';
import { AccountDirectory } from './accounts';

const grants: Record<Role, readonly Claim[]> = {
  patient: ['schedule'],
  practitioner: ['consult'],
  receptionist: ['schedule'],
  admin: ['audit', 'finance', 'schedule'],
};
export function claimsFor(role: Role): Claim[] {
  return [...grants[role]];
}

// null means the Support membership alone is sufficient. A named claim
// must be present in both the role's grants and the current session.
const staffOperations = {
  'schedule.read': null,
  'patient.search': null,
  'patient.read_summary': null,
  'invoice.list': null,
  'activity.read': null,
  'staff.read': null,
  'staff.manage': null,
  'invoice.request_review': null,
  'notification.retry': null,
  'appointment.create.on_behalf': 'schedule',
  'appointment.reschedule.on_behalf': 'schedule',
  'appointment.cancel.on_behalf': 'schedule',
  'appointment.check_in.on_behalf': 'schedule',
  'invoice.resolve_review': 'finance',
  'invoice.refund': 'finance',
} as const;
export type StaffOperation = keyof typeof staffOperations;
export const Requires = (operation: StaffOperation) => SetMetadata('operation', operation);

export type PermissionCheck =
  | { permission: StaffOperation; clinic: Clinic }
  | { permission: 'appointment.read' | 'chart.read' | 'record.treat'; visit: Appointment }
  | {
      permission: 'record.read_shared';
      visit: Appointment;
      account: string;
      source: { clinic: Clinic; patientId: string; account: string; sharing: boolean };
    };

export interface AuthorizationPort {
  check(actor: Actor, request: PermissionCheck): boolean | Promise<boolean>;
}

export class Authorization implements AuthorizationPort {
  constructor(private readonly graph?: AuthorizationPort) {}

  get enforcing() {
    return this.graph !== undefined;
  }

  // The graph can veto a local grant. A provider failure never selects local-only mode.
  async permits(
    actor: Actor,
    request: Extract<
      PermissionCheck,
      { clinic: Clinic } | { permission: 'record.read_shared' }
    >,
  ) {
    if (!this.check(actor, request)) return false;
    if (this.graph === undefined) return true;
    try {
      return (await this.graph.check(actor, request)) === true;
    } catch {
      throw new ServiceUnavailableException();
    }
  }

  allowsRoute(
    actor: Actor,
    clinic: Clinic,
    roles?: Role[],
    claim?: Claim,
    operation?: StaffOperation,
  ) {
    return (
      Object.hasOwn(grants, actor.role) &&
      actor.clinic === clinic &&
      (!roles || roles.includes(actor.role)) &&
      (!claim || (grants[actor.role]?.includes(claim) && actor.claims.includes(claim))) &&
      (!operation || this.check(actor, { permission: operation, clinic }))
    );
  }

  check(actor: Actor, request: PermissionCheck): boolean {
    if ('visit' in request) {
      const v = request.visit;
      switch (request.permission) {
        case 'appointment.read':
          return canSee(actor, v);
        case 'chart.read':
          return canReadChart(actor, v);
        case 'record.treat':
          return (
            actor.role === 'practitioner' && canSee(actor, v) && v.status === 'in_progress'
          );
        case 'record.read_shared':
          return (
            this.check(actor, { permission: 'record.treat', visit: v }) &&
            ((request.source.clinic === 'south' && v.clinic === 'north') ||
              (request.source.clinic === 'north' && v.clinic === 'south')) &&
            request.source.patientId !== v.patientId &&
            request.account !== '' &&
            request.source.account === request.account &&
            request.source.sharing === true
          );
        default:
          return false;
      }
    }
    if (
      actor.clinic !== request.clinic ||
      (actor.role !== 'receptionist' && actor.role !== 'admin') ||
      !Object.hasOwn(staffOperations, request.permission)
    )
      return false;
    if (
      (request.permission === 'staff.read' || request.permission === 'staff.manage') &&
      actor.role !== 'admin'
    )
      return false;
    const claim = staffOperations[request.permission];
    return (
      claim === null || (grants[actor.role].includes(claim) && actor.claims.includes(claim))
    );
  }
}

@Module({})
export class AuthorizationModule {
  static register(graph?: AuthorizationPort) {
    return {
      module: AuthorizationModule,
      providers: [
        AccountDirectory,
        { provide: Authorization, useValue: new Authorization(graph) },
      ],
      exports: [AccountDirectory, Authorization],
    };
  }
}
