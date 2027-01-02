import type { MigrationInterface, QueryRunner } from 'typeorm';

// A request can receive exactly one offer. Rejoining creates a new decision ID.
export class CancellationList1780000000033 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
 CREATE TABLE cancellation_list(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 clinic text NOT NULL, patient_id uuid NOT NULL, preferred uuid,
 option_id uuid NOT NULL REFERENCES service_options(id),
 period text NOT NULL CHECK(period IN ('any','morning','afternoon')),
 through date NOT NULL, joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','offered','accepted','declined','expired','left','removed')),
 slot_id uuid REFERENCES slots(id), offered_at timestamptz, deadline timestamptz,
 released_by uuid, closed_at timestamptz,
 FOREIGN KEY(clinic,patient_id) REFERENCES members(clinic,id),
 FOREIGN KEY(clinic,preferred) REFERENCES members(clinic,id),
 CHECK((state IN ('waiting','offered'))=(closed_at IS NULL)),
 CHECK((state<>'offered' OR slot_id IS NOT NULL) AND
 (slot_id IS NULL)=(deadline IS NULL) AND (deadline IS NULL)=(offered_at IS NULL))
 );
 CREATE UNIQUE INDEX one_request ON cancellation_list(clinic,patient_id) WHERE state IN ('waiting','offered');
 CREATE UNIQUE INDEX one_offer ON cancellation_list(slot_id) WHERE state='offered';
 CREATE INDEX waiting_order ON cancellation_list(clinic,option_id,seq) WHERE state='waiting';
 CREATE INDEX due_offers ON cancellation_list(deadline) WHERE state='offered';
 CREATE INDEX due_preferences ON cancellation_list(through) WHERE state='waiting';
 CREATE INDEX offer_history ON cancellation_list(clinic,offered_at) WHERE offered_at IS NOT NULL;

 -- A bounded handoff window gives the minute sweep time to invite the next patient.
 -- Even a worker outage cannot hide a slot indefinitely.
 CREATE FUNCTION cancellation_hold(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM cancellation_list WHERE state='offered' AND slot_id=$1
  AND deadline + interval '90 seconds'>statement_timestamp())
 $$;

 -- Old application versions can still attempt a regular booking while rolling out.
 CREATE FUNCTION protect_offer() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE target uuid;
 BEGIN
 IF TG_TABLE_NAME='slots' THEN
   target:=NEW.id;
 ELSE
   IF TG_OP='UPDATE' AND OLD."slotId"=NEW."slotId" THEN RETURN NEW; END IF;
   target:=NEW."slotId";
   PERFORM id FROM slots WHERE id=target FOR SHARE;
 END IF;
 IF cancellation_hold(target) THEN
   RAISE EXCEPTION 'Reserved opening' USING ERRCODE='23505', CONSTRAINT='reserved_opening';
 END IF;
 RETURN NEW;
 END $$;
 CREATE TRIGGER guard_booking BEFORE INSERT OR UPDATE OF "slotId" ON appointments
 FOR EACH ROW EXECUTE FUNCTION protect_offer();
 CREATE TRIGGER guard_withdrawal BEFORE UPDATE OF published ON slots
 FOR EACH ROW WHEN (OLD.published AND NOT NEW.published) EXECUTE FUNCTION protect_offer();
 `);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN IF EXISTS(SELECT FROM cancellation_list) THEN
 RAISE EXCEPTION 'Preserve cancellation list history'; END IF; END $$;
 DROP TRIGGER guard_booking ON appointments;
 DROP TRIGGER guard_withdrawal ON slots;
 DROP FUNCTION protect_offer(),cancellation_hold(uuid);
 DROP TABLE cancellation_list`);
  }
}
