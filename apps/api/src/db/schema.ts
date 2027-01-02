import {
  ClinicalFiles1780000000034,
  FileMaintenance1780000000035,
} from '../clinical-files/schema';
import { LastEntry1780000000032 } from '../continuity/last-entry-schema';
import { CancellationList1780000000033 } from '../waitlist/schema';
import { ClinicalSafety1780000000031 } from '../continuity/safety-schema';
import { Continuity1780000000030 } from '../continuity/schema';
import { FollowUps1780000000029 } from '../follow-ups/schema';
import { StaffAccess1780000000028 } from './staff-access';
import { Workspaces1780000000026 } from './workspaces';
import {
  AuthorizationLab1780000000027,
  assertLabDatabase,
  assertDevDatabase,
} from '../access/projection/schema';
import { Notifications1780000000021 } from '../notifications/schema';
import { MedicalRecords1780000000020 } from './medical-records';
import { Column, Entity, MigrationInterface, PrimaryColumn, QueryRunner } from 'typeorm';
import type { BookingTerms, Clinic } from '@careflow/contracts';
import type { Role, Status, Appointment, Chart } from '../appointments/domain';

@Entity('members')
export class Member {
  @PrimaryColumn('uuid') id!: string;
  @Column('text') clinic!: Clinic;
  @Column('text') role!: Role;
  @Column('text', { name: 'access_state', select: false }) accessState!: string;
  @Column('integer', { name: 'access_revision', select: false }) accessRevision!: number;
  @Column('text') handle!: string;
  @Column('text') name!: string;
  @Column('text') specialty!: string;
  @Column('text') qualification!: string;
  @Column('text', { select: false }) password!: string;
  @Column('jsonb', { select: false }) profile!: { allergies: string; history: string };
}

@Entity('slots')
export class Slot {
  @Column('uuid', { name: 'option_ids', array: true, select: false }) optionIds!: string[];
  @PrimaryColumn('uuid') id!: string;
  @Column('text') clinic!: Clinic;
  @Column('uuid') doctorId!: string;
  @Column('timestamptz') startsAt!: Date;
}

@Entity('appointments')
export class Visit implements Appointment {
  @Column('jsonb', {
    nullable: true,
    transformer: {
      to: (terms?: BookingTerms) => terms,
      from: (terms: BookingTerms | null) => terms ?? undefined,
    },
  })
  terms?: BookingTerms;
  @PrimaryColumn('uuid') id!: string;
  @Column('text') clinic!: Clinic;
  @Column('uuid') patientId!: string;
  @Column('uuid') doctorId!: string;
  @Column('uuid') slotId!: string;
  @Column('timestamptz') startsAt!: Date;
  @Column('integer') version!: number;
  @Column('text') status!: Status;
}

@Entity('charts')
export class ChartRow {
  @PrimaryColumn('uuid') appointmentId!: string;
  @Column('text') clinic!: Clinic;
  @Column('jsonb') chart!: Chart;
}

export class Scheduling1780000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
 CREATE TABLE members (
   id uuid PRIMARY KEY, clinic text NOT NULL, handle text NOT NULL, name text NOT NULL,
   role text NOT NULL CHECK(role IN ('patient','practitioner','receptionist','admin')),
   password text NOT NULL, profile jsonb NOT NULL DEFAULT '{}',
   specialty text NOT NULL DEFAULT '', qualification text NOT NULL DEFAULT '',
   UNIQUE(clinic,id), UNIQUE(clinic,handle)
 );
 CREATE TABLE slots (
   id uuid PRIMARY KEY, clinic text NOT NULL, "doctorId" uuid NOT NULL, "startsAt" timestamptz NOT NULL,
   FOREIGN KEY(clinic,"doctorId") REFERENCES members(clinic,id),
   CHECK (extract(epoch FROM "startsAt") % 1800 = 0),
   UNIQUE(clinic,"doctorId","startsAt"), UNIQUE(clinic,id,"doctorId","startsAt")
 );
 CREATE TABLE appointments (
   id uuid PRIMARY KEY, clinic text NOT NULL, "patientId" uuid NOT NULL, "doctorId" uuid NOT NULL,
   "slotId" uuid NOT NULL, "startsAt" timestamptz NOT NULL,
   version integer NOT NULL CHECK(version>0),
   status text NOT NULL CHECK(status IN ('scheduled','cancelled','in_progress','completed')),
   FOREIGN KEY(clinic,"patientId") REFERENCES members(clinic,id),
   FOREIGN KEY(clinic,"slotId","doctorId","startsAt") REFERENCES slots(clinic,id,"doctorId","startsAt"),
   UNIQUE(clinic,id)
 );
 CREATE UNIQUE INDEX one_per_slot ON appointments(clinic,"slotId") WHERE status <> 'cancelled';
 CREATE UNIQUE INDEX one_per_patient ON appointments(clinic,"patientId","startsAt") WHERE status <> 'cancelled';
 CREATE TABLE facts (
   id uuid PRIMARY KEY, clinic text NOT NULL, appointment_id uuid NOT NULL,
   version int NOT NULL, payload jsonb NOT NULL,
   FOREIGN KEY(clinic,appointment_id) REFERENCES appointments(clinic,id),
   UNIQUE(clinic,appointment_id,version)
 );
 CREATE TABLE outbox (
   seq bigserial PRIMARY KEY, event_id uuid UNIQUE NOT NULL REFERENCES facts(id), sent_at timestamptz
 );
 CREATE INDEX pending ON outbox(seq) WHERE sent_at IS NULL;
 CREATE TABLE audit (
   seq bigserial PRIMARY KEY, clinic text NOT NULL, actor_id uuid NOT NULL, action text NOT NULL,
   target uuid NOT NULL, at timestamptz NOT NULL DEFAULT now()
 );
 `);
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE audit,outbox,facts,appointments,slots,members');
  }
}

export class Consultations1780000000001 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
 CREATE TABLE charts (
   "appointmentId" uuid PRIMARY KEY, clinic text NOT NULL, chart jsonb NOT NULL,
   FOREIGN KEY(clinic,"appointmentId") REFERENCES appointments(clinic,id)
 );
 CREATE TABLE invoices (
   appointment_id uuid PRIMARY KEY, clinic text NOT NULL, cents int NOT NULL CHECK(cents>0),
   status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','refunded')),
   channel text CHECK(channel IN ('card','medicare')),
   FOREIGN KEY(clinic,appointment_id) REFERENCES appointments(clinic,id)
 );
 `);
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE invoices,charts');
  }
}

// Additive so the previous API can keep serving during the migration.
export class CloudRuntime1780000000002 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE sessions (
        digest text PRIMARY KEY, clinic text NOT NULL, member_id uuid NOT NULL,
        expires_at timestamptz NOT NULL,
        FOREIGN KEY(clinic,member_id) REFERENCES members(clinic,id) ON DELETE CASCADE
      );
      CREATE INDEX expired_sessions ON sessions(expires_at);
      CREATE TABLE waiting_tickets (
        seq bigserial PRIMARY KEY, id uuid UNIQUE NOT NULL, clinic text NOT NULL, patient_id uuid NOT NULL,
        UNIQUE(clinic,patient_id), FOREIGN KEY(clinic,patient_id) REFERENCES members(clinic,id)
      );
      ALTER TABLE outbox ADD COLUMN lease uuid, ADD COLUMN leased_until timestamptz;
      CREATE TABLE activity_inbox (
        event_id uuid PRIMARY KEY REFERENCES facts(id), received_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  async down(q: QueryRunner) {
    await q.query(`
      DROP TABLE activity_inbox;
      ALTER TABLE outbox DROP COLUMN lease, DROP COLUMN leased_until;
      DROP TABLE sessions,waiting_tickets;
    `);
  }
}

export class DeliverySignals1780000000003 implements MigrationInterface {
  async up(q: QueryRunner) {
    // Existing intents predate instrumentation. Leave their age unknown.
    await q.query(
      'ALTER TABLE outbox ADD COLUMN traceparent text, ADD COLUMN created_at timestamptz',
    );
    await q.query('ALTER TABLE outbox ALTER COLUMN created_at SET DEFAULT now()');
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE outbox DROP COLUMN traceparent, DROP COLUMN created_at');
  }
}

export class Availability1780000000004 implements MigrationInterface {
  async up(q: QueryRunner) {
    // Existing rows remain published. Cancelled visits keep the original slot FK
    // but no longer require that slot to stay open for booking.
    await q.query(`
      ALTER TABLE slots ADD COLUMN published boolean NOT NULL DEFAULT true,
        ADD CONSTRAINT slot_publication UNIQUE (id, published);
      ALTER TABLE appointments ADD COLUMN requires_publication boolean
        GENERATED ALWAYS AS (CASE WHEN status <> 'cancelled' THEN true END) STORED,
        ADD CONSTRAINT active_visit_requires_publication
        FOREIGN KEY ("slotId", requires_publication) REFERENCES slots(id, published);
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`
      ALTER TABLE appointments DROP CONSTRAINT active_visit_requires_publication,
        DROP COLUMN requires_publication;
      ALTER TABLE slots DROP CONSTRAINT slot_publication, DROP COLUMN published;
    `);
  }
}

export class ConsultationRoom1780000000005 implements MigrationInterface {
  async up(q: QueryRunner) {
    // Keep transient attendance out of the event stream and the public visit entity.
    await q.query(`
      ALTER TABLE appointments ADD COLUMN arrival_id uuid, ADD COLUMN arrived_at timestamptz,
        ADD COLUMN called_at timestamptz,
        ADD CONSTRAINT valid_arrival CHECK (
          (arrival_id IS NULL) = (arrived_at IS NULL) AND
          (called_at IS NULL OR arrival_id IS NOT NULL)
        );
      CREATE UNIQUE INDEX patient_in_room ON appointments(clinic,"patientId") WHERE arrival_id IS NOT NULL;
      CREATE UNIQUE INDEX clinician_on_call ON appointments(clinic,"doctorId") WHERE called_at IS NOT NULL;

      -- Old API replicas can still move or close a visit during a rolling release.
      CREATE FUNCTION release_arrival() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."slotId" IS DISTINCT FROM OLD."slotId" OR NEW.status IN ('cancelled','completed') THEN
          NEW.arrival_id := NULL;
          NEW.arrived_at := NULL;
          NEW.called_at := NULL;
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER release_arrival BEFORE UPDATE OF "slotId",status ON appointments
        FOR EACH ROW EXECUTE FUNCTION release_arrival();
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`
      DROP TRIGGER release_arrival ON appointments;
      DROP FUNCTION release_arrival();
      ALTER TABLE appointments DROP COLUMN arrival_id, DROP COLUMN arrived_at, DROP COLUMN called_at;
    `);
  }
}

export class CompletedVisits1780000000006 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE INDEX completed_by_patient ON appointments(clinic,"patientId") WHERE status='completed';
      CREATE INDEX completed_by_doctor ON appointments(clinic,"doctorId") WHERE status='completed';
    `);
  }
  async down(q: QueryRunner) {
    await q.query('DROP INDEX completed_by_patient, completed_by_doctor');
  }
}

export class VisitIntake1780000000007 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      `ALTER TABLE charts ADD COLUMN intake jsonb NOT NULL DEFAULT '{"revision":0}'`,
    );
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE charts DROP COLUMN intake');
  }
}

export class SandboxCheckout1780000000008 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE invoices
        ADD COLUMN stripe_attempt uuid UNIQUE,
        ADD COLUMN stripe_session text UNIQUE,
        ADD COLUMN stripe_payment text UNIQUE,
        ADD CONSTRAINT checkout_state CHECK (
          (stripe_attempt IS NULL AND stripe_session IS NULL AND stripe_payment IS NULL)
          OR (stripe_attempt IS NOT NULL AND
            ((status='pending' AND stripe_payment IS NULL AND channel IS NULL)
            OR (status='paid' AND channel IS NOT DISTINCT FROM 'card'
              AND stripe_session IS NOT NULL AND stripe_payment IS NOT NULL)))
        );
    `);
  }
  async down(q: QueryRunner) {
    const attempts = await q.query(
      'SELECT 1 FROM invoices WHERE stripe_attempt IS NOT NULL LIMIT 1',
    );
    if (attempts.length) throw new Error('Keep checkout evidence');
    await q.query(
      'ALTER TABLE invoices DROP CONSTRAINT checkout_state, DROP COLUMN stripe_attempt, DROP COLUMN stripe_session, DROP COLUMN stripe_payment',
    );
  }
}

export class CheckoutPolling1780000000009 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE invoices ADD COLUMN stripe_check_after timestamptz;
      CREATE INDEX due_checkouts ON invoices(stripe_check_after NULLS FIRST, appointment_id)
        WHERE stripe_session IS NOT NULL AND status='pending';
    `);
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE invoices DROP COLUMN stripe_check_after');
  }
}

export class HybridCatalogue1780000000010 implements MigrationInterface {
  async up(q: QueryRunner) {
    // Keep the established tenant key. The anonymous sandbox has no catalogue.
    await q.query(`
      CREATE TABLE organizations (
        clinic text PRIMARY KEY CHECK (clinic IN ('north','south')),
        name text NOT NULL CHECK (btrim(name) <> ''),
        default_time_zone text NOT NULL CHECK (btrim(default_time_zone) <> '')
      );
      CREATE TABLE locations (
        clinic text NOT NULL REFERENCES organizations,
        id text NOT NULL,
        name text NOT NULL CHECK (btrim(name) <> ''),
        address text NOT NULL CHECK (btrim(address) <> ''),
        time_zone text NOT NULL CHECK (btrim(time_zone) <> ''),
        active boolean NOT NULL DEFAULT true,
        PRIMARY KEY (clinic,id)
      );
      CREATE TABLE healthcare_services (
        clinic text NOT NULL REFERENCES organizations,
        id text NOT NULL,
        name text NOT NULL CHECK (btrim(name) <> ''),
        duration_minutes integer NOT NULL CHECK (duration_minutes = 30),
        active boolean NOT NULL DEFAULT true,
        PRIMARY KEY (clinic,id)
      );
      CREATE TABLE service_options (
        clinic text NOT NULL,
        service_id text NOT NULL,
        mode text NOT NULL CHECK (mode IN ('video','phone','in_person')),
        location_id text,
        FOREIGN KEY (clinic, service_id) REFERENCES healthcare_services(clinic,id),
        FOREIGN KEY (clinic, location_id) REFERENCES locations(clinic,id),
        CONSTRAINT physical_location_only CHECK ((mode='in_person') = (location_id IS NOT NULL)),
        UNIQUE NULLS NOT DISTINCT (clinic, service_id, mode, location_id)
      );

      INSERT INTO organizations VALUES
        ('north','North clinic','Australia/Sydney'),
        ('south','South clinic','Australia/Sydney');
      INSERT INTO locations (clinic,id,name,address,time_zone) VALUES
        ('north','harbour','Harbour practice','1 Example Quay, Sydney NSW','Australia/Sydney'),
        ('north','park','Park practice','2 Example Park, Sydney NSW','Australia/Sydney'),
        ('south','river','River practice','3 Example Wharf, Sydney NSW','Australia/Sydney');
      INSERT INTO healthcare_services (clinic,id,name,duration_minutes)
        SELECT clinic,'general-consultation','General consultation',30 FROM organizations;
      INSERT INTO service_options (clinic,service_id,mode,location_id)
        SELECT clinic,'general-consultation','video',NULL FROM organizations
        UNION ALL SELECT clinic,'general-consultation','phone',NULL FROM organizations
        UNION ALL SELECT clinic,'general-consultation','in_person',id FROM locations;
    `);
  }

  async down(q: QueryRunner) {
    await q.query('DROP TABLE service_options, healthcare_services, locations, organizations');
  }
}

export class HybridBooking1780000000011 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
ALTER TABLE healthcare_services ADD COLUMN fee_cents integer CHECK (fee_cents>0);
UPDATE healthcare_services SET fee_cents=CASE WHEN clinic='south' THEN 6500 ELSE 8000 END;
ALTER TABLE healthcare_services ALTER COLUMN fee_cents SET NOT NULL;
ALTER TABLE service_options ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE slots ADD COLUMN option_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE appointments ADD COLUMN terms jsonb;

-- Older writers cannot silently turn a hybrid opening into an unspecified visit.
CREATE FUNCTION enforce_slot_option() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE offered uuid[];
BEGIN
 SELECT option_ids INTO offered FROM slots WHERE clinic=NEW.clinic AND id=NEW."slotId" FOR SHARE;
 IF (NEW.terms IS NULL AND cardinality(offered)>0)
 OR (NEW.terms IS NOT NULL AND ((NEW.terms->>'optionId')::uuid=ANY(offered)) IS NOT TRUE)
 OR (TG_OP='UPDATE' AND OLD.terms IS DISTINCT FROM NEW.terms) THEN
 RAISE EXCEPTION 'Incompatible booking' USING ERRCODE='23514',CONSTRAINT='visit_option';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_slot_option BEFORE INSERT OR UPDATE OF "slotId",terms ON appointments
 FOR EACH ROW EXECUTE FUNCTION enforce_slot_option();

CREATE FUNCTION enforce_invoice_fee() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT FROM appointments WHERE clinic=NEW.clinic AND id=NEW.appointment_id
 AND (terms->>'cents')::integer <> NEW.cents) THEN
 RAISE EXCEPTION 'Invoice differs from agreed fee' USING ERRCODE='23514',CONSTRAINT='invoice_fee';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_invoice_fee BEFORE INSERT OR UPDATE OF cents ON invoices
 FOR EACH ROW EXECUTE FUNCTION enforce_invoice_fee();
`);
  }
  async down(q: QueryRunner) {
    await q.query(`
DROP TRIGGER check_invoice_fee ON invoices;
DROP FUNCTION enforce_invoice_fee();
DROP TRIGGER check_slot_option ON appointments;
DROP FUNCTION enforce_slot_option();
ALTER TABLE appointments DROP COLUMN terms;
ALTER TABLE slots DROP COLUMN option_ids;
ALTER TABLE service_options DROP COLUMN id;
ALTER TABLE healthcare_services DROP COLUMN fee_cents;`);
  }
}

export class PracticeDiscovery1780000000012 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE locations
        ADD COLUMN latitude double precision CHECK (latitude BETWEEN -90 AND 90),
        ADD COLUMN longitude double precision CHECK (longitude BETWEEN -180 AND 180),
        ADD COLUMN locality text,
        ADD CONSTRAINT coordinate_pair CHECK ((latitude IS NULL) = (longitude IS NULL));

      -- Fictional practices. Preserve existing addresses and reviewed booking terms.
      UPDATE locations l SET latitude=p.lat, longitude=p.lng, locality=p.area
        FROM (VALUES
          ('north','park',-33.796,151.184,'Chatswood NSW 2067'),
          ('north','harbour',-33.860,151.210,'Sydney NSW 2000'),
          ('south','river',-33.814,151.005,'Parramatta NSW 2150')
        ) AS p(clinic,id,lat,lng,area)
        WHERE l.clinic=p.clinic AND l.id=p.id;
    `);
  }

  async down(q: QueryRunner) {
    await q.query(
      'ALTER TABLE locations DROP COLUMN latitude, DROP COLUMN longitude, DROP COLUMN locality',
    );
  }
}

export class VideoVisit1780000000013 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE sessions ADD COLUMN issued_at timestamptz NOT NULL DEFAULT now();
      ALTER TABLE appointments ADD COLUMN video_id uuid, ADD COLUMN video_started_at timestamptz,
        ADD COLUMN video_ended_at timestamptz, ADD COLUMN video_closed_at timestamptz;
      CREATE UNIQUE INDEX video_room ON appointments(video_id) WHERE video_id IS NOT NULL;
      CREATE INDEX video_cleanup ON appointments(video_started_at)
        WHERE video_id IS NOT NULL AND video_closed_at IS NULL;
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`
      ALTER TABLE appointments DROP COLUMN video_id, DROP COLUMN video_started_at,
        DROP COLUMN video_ended_at, DROP COLUMN video_closed_at;
      ALTER TABLE sessions DROP COLUMN issued_at;
    `);
  }
}

export class ScribeDemo1780000000014 implements MigrationInterface {
  async up(q: QueryRunner) {
    // Keep the rehearsal separate from any future permission to process audio.
    await q.query(`ALTER TABLE appointments ADD COLUMN scribe_demo_v1 text
      CHECK (scribe_demo_v1 IN ('requested','granted','declined','withdrawn'))`);
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE appointments DROP COLUMN scribe_demo_v1');
  }
}

export class LocalScribe1780000000015 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE appointments ADD COLUMN scribe_local_v1 text
      CHECK (scribe_local_v1 IN ('requested','granted','declined','withdrawn'))`);
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE appointments DROP COLUMN scribe_local_v1');
  }
}

export class ProviderConsent1780000000016 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE appointments
      ADD COLUMN scribe_provider_v1 text CHECK (scribe_provider_v1 IN ('requested','granted','declined','withdrawn')),
      ADD COLUMN note_requested_at timestamptz`);
  }
  async down(q: QueryRunner) {
    await q.query(
      'ALTER TABLE appointments DROP COLUMN scribe_provider_v1, DROP COLUMN note_requested_at',
    );
  }
}

export class PersonalTemplates1780000000017 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
   CREATE TABLE note_templates (
     template_id uuid PRIMARY KEY, clinic text NOT NULL, owner_id uuid NOT NULL,
     version_id uuid UNIQUE NOT NULL, revision integer NOT NULL CHECK(revision > 0),
     title text NOT NULL CHECK(length(title) BETWEEN 1 AND 60 AND lower(title)<>'soap'),
     body text NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
     FOREIGN KEY(clinic,owner_id) REFERENCES members(clinic,id)
   );
   CREATE UNIQUE INDEX personal_template_title ON note_templates(clinic,owner_id,lower(title));
  `);
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE note_templates');
  }
}

export class TemplateInstructions1780000000018 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE note_templates
 DROP CONSTRAINT note_templates_body_check,
 ADD CONSTRAINT note_templates_body_check CHECK(length(body) BETWEEN 1 AND 20000),
 ADD COLUMN global_instructions text NOT NULL DEFAULT '' CHECK(length(global_instructions)<=1000),
 ADD COLUMN missing text NOT NULL DEFAULT 'document' CHECK(missing IN ('document','omit','blank'))`);
  }
  async down(q: QueryRunner) {
    // Refuse a downgrade that would truncate an expanded definition.
    await q.query(`ALTER TABLE note_templates
 DROP CONSTRAINT note_templates_body_check,
 ADD CONSTRAINT note_templates_body_check CHECK(length(body) BETWEEN 1 AND 2000),
 DROP COLUMN global_instructions, DROP COLUMN missing`);
  }
}

export class ClinicianTemplateDefaults1780000000019 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
    ALTER TABLE note_templates ADD CONSTRAINT owned_template UNIQUE(clinic, owner_id, template_id);
    CREATE TABLE note_template_defaults (
      clinic text NOT NULL, owner_id uuid NOT NULL, system_id text, template_id uuid,
      PRIMARY KEY (clinic, owner_id),
      CHECK ((system_id IS NULL) <> (template_id IS NULL)),
      FOREIGN KEY (clinic, owner_id) REFERENCES members(clinic,id),
      FOREIGN KEY (clinic, owner_id, template_id)
        REFERENCES note_templates(clinic,owner_id,template_id) ON DELETE CASCADE
    )`);
  }
  async down(q: QueryRunner) {
    await q.query(
      'DROP TABLE note_template_defaults; ALTER TABLE note_templates DROP CONSTRAINT owned_template',
    );
  }
}

export class SupportDesk1780000000022 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE audit ADD COLUMN reason text;
 ALTER TABLE invoices ADD COLUMN review_reason text, ADD COLUMN reviewed_at timestamptz;
 CREATE INDEX desk_visits ON appointments(clinic,"startsAt",id);
 CREATE INDEX desk_activity ON audit(clinic,seq DESC);`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP INDEX desk_visits,desk_activity;
 ALTER TABLE audit DROP COLUMN reason;
 ALTER TABLE invoices DROP COLUMN review_reason,DROP COLUMN reviewed_at;`);
  }
}

export class RequestReliability1780000000023 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE request_receipts(
    scope text PRIMARY KEY, fingerprint text NOT NULL, response jsonb NOT NULL,
    expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours');
 CREATE INDEX expired_receipts ON request_receipts(expires_at);
 CREATE TABLE oidc_members (
    issuer text NOT NULL, subject text NOT NULL, clinic text NOT NULL, member_id uuid NOT NULL,
    PRIMARY KEY(issuer,subject,clinic), UNIQUE(clinic,member_id),
    FOREIGN KEY(clinic,member_id) REFERENCES members(clinic,id) ON DELETE CASCADE);
 CREATE TABLE oidc_pending (
    binding text PRIMARY KEY, verifier text NOT NULL, nonce text NOT NULL,
    clinic text NOT NULL, portal text NOT NULL, old_digest text,
    expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes');
 CREATE INDEX expired_logins ON oidc_pending(expires_at);
 ALTER TABLE sessions ADD COLUMN issuer text, ADD COLUMN subject text;`);
  }
  async down(q: QueryRunner) {
    await q.query(`DELETE FROM sessions WHERE issuer IS NOT NULL;
 ALTER TABLE sessions DROP COLUMN issuer,DROP COLUMN subject;
 DROP TABLE oidc_pending,oidc_members,request_receipts;`);
  }
}

export class PatientOnboarding1780000000024 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
    CREATE TABLE oidc_signup (
      binding text PRIMARY KEY, issuer text NOT NULL, subject text NOT NULL,
      clinic text NOT NULL CHECK (clinic IN ('north','south')),
      expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
    );
    CREATE INDEX expired_signup ON oidc_signup(expires_at);
    -- Keep the runtime's mapping access read-only. Only a fresh patient created
    -- in this call can be bound. No existing member ID or role is an input.
    CREATE FUNCTION enroll_patient(proof text, provider text, site text, display_name text)
    RETURNS TABLE(id uuid, subject text)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $enrollment$
    DECLARE identity_sub text;
    BEGIN
      DELETE FROM public.oidc_signup s WHERE s.binding=proof AND s.issuer=provider
        AND s.clinic=site AND s.expires_at>clock_timestamp()
        RETURNING s.subject INTO identity_sub;
      IF NOT FOUND THEN RETURN; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended(provider || ':' || identity_sub, 24));
      IF EXISTS (SELECT 1 FROM public.oidc_members m WHERE m.issuer=provider AND m.subject=identity_sub)
        THEN RETURN; END IF;
      id := gen_random_uuid();
      subject := identity_sub;
      INSERT INTO public.members(id,clinic,handle,name,role,password,profile)
        VALUES(id,site,'p_' || replace(id::text,'-',''),display_name,'patient','',
          '{"allergies":"","history":""}');
      INSERT INTO public.oidc_members(issuer,subject,clinic,member_id) VALUES(provider,identity_sub,site,id);
      RETURN NEXT;
    END; $enrollment$;
    REVOKE ALL ON FUNCTION enroll_patient(text,text,text,text) FROM PUBLIC;`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP FUNCTION enroll_patient(text,text,text,text);
      DROP TABLE oidc_signup;`);
  }
}

export function databaseOptions(
  url: string,
  profile?: 'authorization-lab' | 'authorization-dev',
) {
  if (profile === 'authorization-lab') assertLabDatabase(url);
  if (profile === 'authorization-dev') assertDevDatabase(url, 'migrate');
  return {
    type: 'postgres' as const,
    url,
    entities: [Member, Slot, Visit, ChartRow],
    migrations: [
      Scheduling1780000000000,
      Consultations1780000000001,
      CloudRuntime1780000000002,
      DeliverySignals1780000000003,
      Availability1780000000004,
      ConsultationRoom1780000000005,
      CompletedVisits1780000000006,
      VisitIntake1780000000007,
      SandboxCheckout1780000000008,
      CheckoutPolling1780000000009,
      HybridCatalogue1780000000010,
      HybridBooking1780000000011,
      PracticeDiscovery1780000000012,
      VideoVisit1780000000013,
      ScribeDemo1780000000014,
      LocalScribe1780000000015,
      ProviderConsent1780000000016,
      PersonalTemplates1780000000017,
      TemplateInstructions1780000000018,
      ClinicianTemplateDefaults1780000000019,
      MedicalRecords1780000000020,
      Notifications1780000000021,
      SupportDesk1780000000022,
      RequestReliability1780000000023,
      PatientOnboarding1780000000024,
      Workspaces1780000000026,
      ...(profile ? [AuthorizationLab1780000000027] : []),
      StaffAccess1780000000028,
      FollowUps1780000000029,
      Continuity1780000000030,
      ClinicalSafety1780000000031,
      LastEntry1780000000032,
      CancellationList1780000000033,
      ClinicalFiles1780000000034,
      FileMaintenance1780000000035,
    ],
    poolSize: 5,
    connectTimeoutMS: 3000,
    synchronize: false,
  };
}
