BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL row_security = off;
-- Forward migration after nine. Preserve every outstanding read, including orphaned
-- markers. Never infer a payment from a marker or from a report projection.
DO $guard$
BEGIN
  IF obj_description(to_regclass('hvac_payments.checkout_reads'),'pg_class')
         IS DISTINCT FROM 'HVAC outstanding checkout reads v1'
     OR to_regprocedure('public.hvac_checkout_read(text,uuid,uuid,text,boolean,integer,text)') IS NULL
     OR to_regprocedure('public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text)') IS NULL
    THEN RAISE EXCEPTION 'Verified checkout read migration required'; END IF;
  -- Pin the actual predecessor, including the read guard. Replaying eight
  -- can leave nine's table and RPC in place but replace the checkout function.
  -- Permit the exact installed version of this file on a clean reapplication.
  IF NOT EXISTS (
    SELECT FROM pg_proc WHERE oid=to_regprocedure('public.hvac_checkout_step(text,uuid,text,boolean,integer,uuid,text,uuid)')
      AND prosecdef AND provolatile='v' AND encode(sha256(convert_to(prosrc,'UTF8')),'hex') IN (
        '4c8f4c39235b46e84e951b99fe66a4ca01f336921babd4d297038c8c60c2b782',
        '96fcfca783a75b14c5e50478f31c30fe46950ccf4f681aa319e8b6501acf8b0e')
  ) OR NOT EXISTS (
    SELECT FROM pg_proc WHERE oid=to_regprocedure('public.hvac_checkout_read(text,uuid,uuid,text,boolean,integer,text)')
      AND prosecdef AND provolatile='v' AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')
        ='1166d41c7d642b77490866a72ab20d03c4a8d53deeef3e8a4201538de5a22fbe'
  ) OR NOT EXISTS (
    SELECT FROM pg_proc WHERE oid=to_regprocedure('public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text)')
      AND prosecdef AND provolatile='v' AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')
        ='f31d52fde125a29913d50be3424ed10e0b884ad770a6c81a645c98e6d8bae590'
  ) THEN RAISE EXCEPTION 'Unexpected active checkout predecessor'; END IF;
  IF to_regclass('hvac_payments.create_checks') IS NOT NULL AND
     obj_description(to_regclass('hvac_payments.create_checks'),'pg_class')
       IS DISTINCT FROM 'HVAC create checks v1'
    THEN RAISE EXCEPTION 'Unknown create checks table'; END IF;
END;
$guard$;

CREATE TABLE IF NOT EXISTS hvac_payments.create_checks (
  check_id uuid PRIMARY KEY,
  attempt uuid NOT NULL REFERENCES hvac_payments.attempts(attempt),
  signal text CHECK (signal IN ('paid','unpaid')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE hvac_payments.create_checks IS 'HVAC create checks v1';
REVOKE ALL ON hvac_payments.create_checks FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS create_checks_attempt ON hvac_payments.create_checks(attempt);

DO $verify$
DECLARE t constant regclass := 'hvac_payments.create_checks'::regclass;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_class WHERE oid=t AND relkind='r' AND NOT relispartition AND relpersistence='p')
     OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid=t AND NOT tgisinternal)
     OR EXISTS (SELECT FROM pg_inherits WHERE inhparent=t OR inhrelid=t)
     OR (SELECT array_agg(attname::text || ':' || format_type(atttypid,atttypmod) || ':'
           || attnotnull::text || ':' || coalesce(pg_get_expr(adbin,adrelid),'') ORDER BY attnum)
         FROM pg_attribute LEFT JOIN pg_attrdef ON attrelid=adrelid AND attnum=adnum
         WHERE attrelid=t AND attnum>0 AND NOT attisdropped)
       IS DISTINCT FROM ARRAY['check_id:uuid:true:', 'attempt:uuid:true:', 'signal:text:false:',
          'started_at:timestamp with time zone:true:clock_timestamp()']
     OR (SELECT array_agg(pg_get_constraintdef(oid) ORDER BY pg_get_constraintdef(oid) COLLATE "C")
          FROM pg_constraint WHERE conrelid=t AND contype<>'n')
       IS DISTINCT FROM ARRAY['CHECK ((signal = ANY (ARRAY[''paid''::text, ''unpaid''::text])))',
                              'FOREIGN KEY (attempt) REFERENCES hvac_payments.attempts(attempt)',
                              'PRIMARY KEY (check_id)']
    THEN RAISE EXCEPTION 'Unexpected create checks schema'; END IF;
END;
$verify$;

-- Every decision locks the same report. No lock spans a Stripe API call.
CREATE OR REPLACE FUNCTION public.hvac_checkout_step(
  p_action text, p_audit uuid, p_account text, p_live boolean, p_amount integer,
  p_attempt uuid, p_session text, p_previous uuid
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.quote_audits%ROWTYPE;
  a hvac_payments.attempts%ROWTYPE;
  sid text;
  stamp timestamptz;
BEGIN
  -- A fixed snapshot may miss a committed insert into a child table after
  -- waiting on a report that was only locked. Never authorize from that view.
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed'
    THEN RETURN 'unsupported_isolation'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('reserve','rotate','inspect','begin_create','bind',
                                         'bind_paid','bind_pending','release','uncertain')
     OR p_attempt IS NULL OR p_account IS NULL OR p_live IS NULL OR p_amount IS NULL THEN RETURN 'conflict'; END IF;
  SELECT * INTO r FROM public.quote_audits WHERE id=p_audit FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing_report'; END IF;
  stamp := clock_timestamp();
  IF r.checkout_attempt IS NOT NULL THEN
    SELECT * INTO a FROM hvac_payments.attempts WHERE attempt=r.checkout_attempt AND audit_id=p_audit;
    IF NOT FOUND OR a.account_id<>p_account OR a.live<>p_live OR a.amount<>p_amount
       OR r.checkout_amount IS DISTINCT FROM a.amount OR r.checkout_currency IS DISTINCT FROM a.currency
       OR a.origin<>'new' THEN RETURN 'review'; END IF;
    SELECT session_id INTO sid FROM hvac_payments.bindings WHERE attempt=a.attempt;
    IF sid IS DISTINCT FROM r.stripe_session_id THEN RETURN 'conflict'; END IF;
  ELSIF r.stripe_session_id IS NOT NULL OR r.checkout_amount IS NOT NULL OR r.checkout_reserved_at IS NOT NULL
    OR EXISTS (SELECT 1 FROM hvac_payments.attempts WHERE audit_id=p_audit) THEN RETURN 'review';
  END IF;

  -- p_previous carries a fresh per-call nonce for create actions. It is
  -- independent of the attempt UUID used for provider idempotency.
  IF p_action IN ('bind','bind_paid','bind_pending','uncertain') THEN
    IF a.attempt IS DISTINCT FROM p_attempt OR NOT EXISTS (
      SELECT FROM hvac_payments.create_checks WHERE check_id=p_previous
        AND attempt=p_attempt AND signal IS NULL
    ) THEN RETURN 'conflict'; END IF;
    IF p_action='uncertain' THEN
      INSERT INTO hvac_payments.facts(attempt,kind) VALUES(p_attempt,'uncertain') ON CONFLICT DO NOTHING;
      DELETE FROM hvac_payments.create_checks WHERE check_id=p_previous;
      RETURN 'uncertain';
    END IF;
    IF p_session IS NULL OR p_session='' OR (sid IS NOT NULL AND sid<>p_session)
      THEN RETURN 'conflict'; END IF;
    IF EXISTS (SELECT FROM public.quote_audits WHERE stripe_session_id=p_session AND id<>p_audit)
      THEN RETURN 'duplicate_binding'; END IF;
    IF sid IS NULL THEN
      INSERT INTO hvac_payments.bindings(session_id,attempt) VALUES(p_session,p_attempt);
      UPDATE public.quote_audits SET stripe_session_id=p_session WHERE id=p_audit;
      IF NOT FOUND THEN RAISE EXCEPTION 'Binding projection failed'; END IF;
    END IF;
    IF p_action='bind' THEN
      DELETE FROM hvac_payments.create_checks WHERE check_id=p_previous;
    ELSE
      -- An observation is a hold only. It never proves a payment.
      UPDATE hvac_payments.create_checks SET signal=CASE p_action
        WHEN 'bind_paid' THEN 'paid' ELSE 'unpaid' END WHERE check_id=p_previous;
      IF NOT FOUND THEN RAISE EXCEPTION 'Missing create observation'; END IF;
      IF p_action='bind_pending' THEN
        INSERT INTO hvac_payments.facts(attempt,kind) VALUES(p_attempt,'pending') ON CONFLICT DO NOTHING;
      END IF;
    END IF;
    RETURN 'bound';
  END IF;

  IF r.is_paid OR EXISTS (SELECT 1 FROM hvac_payments.entitlements WHERE audit_id=p_audit)
    THEN RETURN 'paid'; END IF;
  IF r.expires_at IS NULL OR r.expires_at<=stamp THEN RETURN 'expired'; END IF;
  IF r.checkout_failed_intent IS NOT NULL OR hvac_payments.renewal_pending(p_audit) OR EXISTS (
    SELECT 1 FROM public.checkout_payment_reviews WHERE audit_id=p_audit AND resolved_at IS NULL
  ) OR EXISTS (
    SELECT 1 FROM hvac_payments.facts f JOIN hvac_payments.attempts x USING(attempt)
    WHERE x.audit_id=p_audit AND f.kind IN ('failed','pending')
  ) THEN RETURN 'review'; END IF;

  -- A provider read is outstanding, or its result could not be saved.
  -- Allow fulfillment, in-flight binding and reconciliation independently.
  IF EXISTS (SELECT FROM hvac_payments.checkout_reads c
             JOIN hvac_payments.attempts x USING(attempt) WHERE x.audit_id=p_audit)
    THEN RETURN 'read_hold'; END IF;

  -- Overlapping retries may share the original idempotency key while still
  -- unbound. Each must finish its own check before release or rotation.
  IF EXISTS (SELECT FROM hvac_payments.create_checks c
             JOIN hvac_payments.attempts x USING(attempt) WHERE x.audit_id=p_audit
               AND (p_action<>'begin_create' OR sid IS NOT NULL OR c.attempt<>p_attempt OR c.signal IS NOT NULL))
    THEN RETURN 'review'; END IF;
  IF p_action IN ('reserve','rotate') THEN
    IF p_action='reserve' THEN
      IF r.checkout_attempt IS NOT NULL OR p_session IS NOT NULL OR p_previous IS NOT NULL THEN RETURN 'changed'; END IF;
    ELSE
      -- Trusted app must just have retrieved expired/unpaid with explicit null intent.
      IF p_previous IS NULL OR a.attempt IS DISTINCT FROM p_previous OR sid IS NULL OR sid IS DISTINCT FROM p_session
        THEN RETURN 'changed'; END IF;
      INSERT INTO hvac_payments.facts(attempt,kind) VALUES(p_previous,'expired');
    END IF;
    INSERT INTO hvac_payments.attempts VALUES(p_attempt,p_audit,p_account,p_live,p_amount,'usd',stamp,'new');
    UPDATE public.quote_audits SET checkout_attempt=p_attempt, checkout_amount=p_amount,
      checkout_currency='usd', checkout_reserved_at=stamp, stripe_session_id=NULL WHERE id=p_audit;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reservation projection failed'; END IF;
    RETURN 'reserved';
  END IF;
  IF a.attempt IS DISTINCT FROM p_attempt OR sid IS DISTINCT FROM p_session THEN RETURN 'changed'; END IF;
  IF p_action='inspect' THEN RETURN 'eligible'; END IF;
  IF p_action='begin_create' AND sid IS NULL AND p_previous IS NOT NULL THEN
    IF stamp<a.reserved_at OR stamp>=a.reserved_at+interval '1 hour' THEN RETURN 'uncertain'; END IF;
    INSERT INTO hvac_payments.create_checks(check_id,attempt) VALUES(p_previous,p_attempt);
    INSERT INTO hvac_payments.facts(attempt,kind) VALUES(p_attempt,'dispatched') ON CONFLICT DO NOTHING;
    RETURN 'eligible';
  END IF;
  IF p_action='release' AND sid IS NOT NULL THEN
    INSERT INTO hvac_payments.facts(attempt,kind) VALUES(p_attempt,'issued') ON CONFLICT DO NOTHING;
    RETURN 'eligible';
  END IF;
  RETURN 'conflict';
END;
$$;

REVOKE ALL ON FUNCTION public.hvac_checkout_step(text,uuid,text,boolean,integer,uuid,text,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hvac_checkout_step(text,uuid,text,boolean,integer,uuid,text,uuid) TO service_role;

-- Only the trusted server can attest to the expanded Stripe snapshot. It
-- validates the site, Session, succeeded intent and full USD amount received.
-- As in checkout_read, serialize on the report before checking the exact reader.
CREATE OR REPLACE FUNCTION public.hvac_settle_checkout_read(
  p_check uuid, p_audit uuid, p_account text, p_live boolean, p_amount integer,
  p_session text, p_intent text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  bound uuid;
  outcome text;
BEGIN
  PERFORM FROM public.quote_audits WHERE id=p_audit FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing_report'; END IF;
  SELECT a.attempt INTO bound
    FROM hvac_payments.checkout_reads c
    JOIN hvac_payments.attempts a USING(attempt)
    JOIN hvac_payments.bindings b USING(attempt)
    WHERE c.check_id=p_check AND b.session_id=p_session AND a.audit_id=p_audit
      AND a.account_id=p_account AND a.live=p_live AND a.amount=p_amount AND a.currency='usd'
    FOR UPDATE OF c;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;

  outcome := public.hvac_payment_event('paid',p_audit,p_account,p_live,p_amount,'usd',p_session,p_intent);
  IF outcome IS NULL OR outcome NOT IN ('fulfilled','superseded_paid','additional_payment','duplicate')
    THEN RETURN 'conflict'; END IF;

  -- A duplicate is safe only for the same payment and existing entitlement.
  IF NOT EXISTS (
    SELECT FROM hvac_payments.payments p
    JOIN hvac_payments.entitlements e USING(audit_id)
    JOIN public.quote_audits q ON q.id=p.audit_id
    WHERE p.audit_id=p_audit AND p.attempt=bound AND p.session_id=p_session
      AND p.intent_id=p_intent AND q.is_paid
  ) THEN RAISE EXCEPTION 'Unconfirmed checkout settlement'; END IF;
  DELETE FROM hvac_payments.checkout_reads WHERE check_id=p_check AND attempt=bound;
  IF NOT FOUND THEN RAISE EXCEPTION 'Checkout read cleanup failed'; END IF;
  RETURN outcome;
END;
$$;
REVOKE ALL ON FUNCTION public.hvac_settle_checkout_read(uuid,uuid,text,boolean,integer,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hvac_settle_checkout_read(uuid,uuid,text,boolean,integer,text,text)
  TO service_role;
COMMIT;
