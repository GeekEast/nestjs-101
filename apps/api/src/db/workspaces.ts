import type { MigrationInterface, QueryRunner } from 'typeorm';

// No backfill by handle. Existing members and hosted bindings remain authoritative.
export class Workspaces1780000000026 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
    CREATE TABLE patient_accounts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, handle text UNIQUE NOT NULL,
      password text NOT NULL, issuer text, subject text,
      CHECK ((issuer IS NULL AND subject IS NULL AND password<>'') OR
             (issuer IS NOT NULL AND subject IS NOT NULL AND password='')),
      UNIQUE(issuer,subject)
    );
    CREATE TABLE account_sessions (
      digest text PRIMARY KEY, account_id uuid REFERENCES patient_accounts ON DELETE CASCADE NOT NULL,
      expires_at timestamptz NOT NULL
    );
    CREATE INDEX account_expiry ON account_sessions(expires_at);
    CREATE TABLE staff_workplaces (
      account_id uuid NOT NULL, clinic text NOT NULL, member_id uuid NOT NULL UNIQUE,
      PRIMARY KEY(account_id,clinic), FOREIGN KEY(clinic,member_id) REFERENCES members(clinic,id) ON DELETE CASCADE
    );
    ALTER TABLE oidc_signup DROP CONSTRAINT oidc_signup_clinic_check,
      ADD CONSTRAINT oidc_signup_clinic_check CHECK(clinic IN ('north','south','account'));

    -- A verified signup can create a clinic-free profile but can never attach
    -- the browser to a member selected by the caller.
    CREATE FUNCTION prepare_patient(proof text, provider text, display_name text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
    DECLARE sub text; result uuid;
    BEGIN
      DELETE FROM public.oidc_signup s WHERE s.binding=proof AND s.issuer=provider
        AND s.clinic='account' AND s.expires_at>clock_timestamp() RETURNING s.subject INTO sub;
      IF NOT FOUND THEN RETURN NULL; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended(provider || ':' || sub,24));
      IF EXISTS(SELECT FROM public.oidc_members WHERE issuer=provider AND subject=sub) THEN RETURN NULL; END IF;
      INSERT INTO public.patient_accounts(name,handle,password,issuer,subject)
        VALUES(display_name,'p_' || replace(gen_random_uuid()::text,'-',''),'',provider,sub)
        ON CONFLICT(issuer,subject) DO NOTHING RETURNING id INTO result;
      RETURN result;
    END $fn$;
    REVOKE ALL ON FUNCTION prepare_patient(text,text,text) FROM PUBLIC;

    -- The only hosted write path here creates a NEW patient. A record link,
    -- email address or matching handle can never bind an existing member.
    CREATE FUNCTION open_patient_membership(proof text, site text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
    DECLARE person record; created uuid; owner uuid; first_visit boolean;
    BEGIN
      IF site NOT IN ('north','south') THEN RETURN NULL; END IF;
      SELECT a.id,a.name,a.handle,a.password,a.issuer,a.subject INTO person
        FROM public.account_sessions s JOIN public.patient_accounts a ON a.id=s.account_id
        WHERE s.digest=proof AND s.expires_at>clock_timestamp() FOR UPDATE OF a;
      first_visit:=FOUND;
      IF first_visit THEN
        created:=person.id;
        owner:=created;
      ELSE
        SELECT m.id,m.name,m.handle,''::text AS password,s.issuer,s.subject INTO person
          FROM public.sessions s JOIN public.members m ON m.id=s.member_id AND m.clinic=s.clinic
          WHERE s.digest=proof AND s.expires_at>clock_timestamp() AND s.clinic<>site AND m.role='patient'
          AND (s.issuer IS NULL OR EXISTS(SELECT FROM public.oidc_members b WHERE b.issuer=s.issuer
            AND b.subject=s.subject AND b.clinic=m.clinic AND b.member_id=m.id)) FOR UPDATE OF m;
        IF NOT FOUND THEN RETURN NULL; END IF;
        INSERT INTO public.medical_records(clinic,patient_id,account_id)
          SELECT clinic,id,id FROM public.members WHERE id=person.id ON CONFLICT DO NOTHING;
        SELECT account_id INTO STRICT owner FROM public.medical_records WHERE patient_id=person.id;
        IF EXISTS(SELECT FROM public.medical_records WHERE account_id=owner AND clinic=site) THEN RETURN NULL; END IF;
        created:=gen_random_uuid();
      END IF;
      IF person.issuer IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(person.issuer || ':' || person.subject,24));
        IF EXISTS(SELECT FROM public.oidc_members WHERE issuer=person.issuer AND subject=person.subject
          AND (first_visit OR clinic=site)) THEN RETURN NULL; END IF;
      END IF;
      INSERT INTO public.members(id,clinic,handle,name,role,password,profile)
        VALUES(created,site,person.handle,person.name,'patient',person.password,'{"allergies":"","history":""}');
      INSERT INTO public.medical_records(clinic,patient_id,account_id) VALUES(site,created,owner);
      IF person.issuer IS NOT NULL THEN
        INSERT INTO public.oidc_members(issuer,subject,clinic,member_id) VALUES(person.issuer,person.subject,site,created);
      END IF;
      IF first_visit THEN DELETE FROM public.patient_accounts WHERE id=person.id; END IF;
      RETURN created;
    END $fn$;
    REVOKE ALL ON FUNCTION open_patient_membership(text,text) FROM PUBLIC;
  `);
  }
  async down(q: QueryRunner) {
    await q.query(`
    DO $$ BEGIN
      IF EXISTS(SELECT FROM patient_accounts) OR EXISTS(SELECT FROM staff_workplaces)
      THEN RAISE EXCEPTION 'Preserve platform accounts before rollback'; END IF;
    END $$;
    DROP FUNCTION open_patient_membership(text,text),prepare_patient(text,text,text);
    DELETE FROM oidc_signup WHERE clinic='account';
    ALTER TABLE oidc_signup DROP CONSTRAINT oidc_signup_clinic_check,
      ADD CONSTRAINT oidc_signup_clinic_check CHECK(clinic IN ('north','south'));
    DROP TABLE account_sessions,patient_accounts,staff_workplaces;
   `);
  }
}
