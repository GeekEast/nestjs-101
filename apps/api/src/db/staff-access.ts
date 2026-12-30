import type { MigrationInterface, QueryRunner } from 'typeorm';

// Keep membership ids for historical appointments, attribution and audit.
// The database lock serializes login / workplace switching with revocation.
export class StaffAccess1780000000028 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE members
        ADD COLUMN access_state text NOT NULL DEFAULT 'active'
          CHECK(access_state IN ('active','invited','suspended','removed')),
        ADD COLUMN access_revision integer NOT NULL DEFAULT 1,
        ADD CONSTRAINT patient_access CHECK(role <> 'patient' OR access_state='active');
      CREATE FUNCTION protect_staff_session() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM id FROM members WHERE clinic=NEW.clinic AND id=NEW.member_id AND access_state='active' FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Inactive membership' USING ERRCODE='42501'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER staff_session BEFORE INSERT OR UPDATE OF member_id,clinic ON sessions
        FOR EACH ROW EXECUTE FUNCTION protect_staff_session();
      CREATE FUNCTION revoke_staff_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF (OLD.access_state,OLD.role) IS DISTINCT FROM (NEW.access_state,NEW.role) THEN
          NEW.access_revision:=OLD.access_revision+1;
          DELETE FROM sessions WHERE clinic=OLD.clinic AND member_id=OLD.id;
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER staff_access BEFORE UPDATE OF access_state,role ON members
        FOR EACH ROW EXECUTE FUNCTION revoke_staff_sessions();
      -- Operator-only activation is deliberately unavailable to the web login.
      CREATE FUNCTION bind_staff_invitation(site text, target_id uuid, expected_role text, provider text, staff_subject text)
        RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $fn$
      DECLARE invited record;
      BEGIN
        SELECT * INTO STRICT invited FROM public.members WHERE clinic=site AND id=target_id
          AND access_state='invited' AND role=expected_role AND role<>'patient' FOR UPDATE;
        IF provider IS NULL OR provider NOT LIKE 'https://%/' OR staff_subject IS NULL
          OR staff_subject NOT LIKE 'auth0|_%' THEN RAISE EXCEPTION 'Verified staff identity required'; END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended(provider || ':' || staff_subject,24));
        IF EXISTS(SELECT FROM public.patient_accounts WHERE issuer=provider AND subject=staff_subject)
          OR EXISTS(SELECT FROM public.oidc_members o JOIN public.members m ON m.id=o.member_id
            WHERE o.issuer=provider AND o.subject=staff_subject AND
            (m.role='patient' OR (m.role='practitioner')<>(expected_role='practitioner'))) THEN
          RAISE EXCEPTION 'Incompatible membership';
        END IF;
        INSERT INTO public.oidc_members(issuer,subject,clinic,member_id) VALUES(provider,staff_subject,site,target_id);
        UPDATE public.members SET access_state='active',role=expected_role WHERE id=target_id;
        INSERT INTO public.audit(clinic,actor_id,action,target,reason)
          VALUES(site,'00000000-0000-0000-0000-000000000000','staff.activated',target_id,expected_role);
      END $fn$;
      REVOKE ALL ON FUNCTION bind_staff_invitation(text,uuid,text,text,text) FROM PUBLIC;
      DO $$ BEGIN
        IF to_regclass('public.authorization_outbox') IS NOT NULL THEN
          CREATE TRIGGER authorization_access AFTER UPDATE OF access_state ON members
            FOR EACH ROW EXECUTE FUNCTION queue_authorization_change();
          IF current_user='careflow_migrate' THEN
            GRANT SELECT(access_state) ON members TO careflow_projection;
          END IF;
        END IF;
      END $$;
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`
      DO $$ BEGIN
        IF EXISTS(SELECT FROM members WHERE access_state <> 'active' OR access_revision <> 1)
        THEN RAISE EXCEPTION 'Cannot remove staff access controls after use'; END IF;
      END $$;
      DROP FUNCTION bind_staff_invitation(text,uuid,text,text,text);
      DROP TRIGGER IF EXISTS authorization_access ON members;
      DROP TRIGGER staff_access ON members;
      DROP FUNCTION revoke_staff_sessions();
      DROP TRIGGER staff_session ON sessions;
      DROP FUNCTION protect_staff_session();
      ALTER TABLE members DROP COLUMN access_revision,DROP COLUMN access_state;
    `);
  }
}
