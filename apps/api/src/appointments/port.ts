import type { ReturnWindow, LinkRequest } from '../follow-ups/domain';
import type { Fact } from '@careflow/contracts';
import type { Actor, Appointment } from './domain';

export type Conditional = { key?: string; match?: string };
export type Change = Conditional &
  (
    | {
        kind: 'booked';
        patientId: string;
        slotId: string;
        ticketId?: string;
        offerId?: string;
        followUp?: LinkRequest;
        optionId?: string;
        quote?: string;
      }
    | {
        kind: 'rescheduled';
        id: string;
        slotId: string;
        expectedVersion?: number;
        reason?: string;
      }
    | { kind: 'cancelled'; id: string; expectedVersion?: number; reason?: string }
    | { kind: 'started'; id: string; arrivalId?: string }
    | {
        kind: 'completed';
        id: string;
        cents: number;
        expectedRevision?: number;
        plan?: ReturnWindow;
      }
  );

export abstract class Appointments {
  abstract commit(actor: Actor, change: Change): Promise<Appointment>;
  abstract stream(actor: Actor, id: string): Promise<Fact[]>;
  abstract list(
    actor: Actor,
    filter: { status?: string; limit: number; offset: number },
  ): Promise<Appointment[]>;
}
