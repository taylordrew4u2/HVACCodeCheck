BEGIN;
SET LOCAL row_security = off;
SET LOCAL search_path = pg_catalog;
LOCK TABLE public.quote_audits IN SHARE ROW EXCLUSIVE MODE;

-- Forward-only addition after eight. Never infer a previous provider result.
DO $guard$
BEGIN
  IF to_regprocedure('hvac_payments.renewal_pending(uuid)') IS NULL
     OR to_regprocedure('public.hvac_payment_candidates(uuid,text,boolean)') IS NULL
     OR to_regprocedure('public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text)') IS NULL
     OR to_regprocedure('public.hvac_checkout_step(text,uuid,text,boolean,integer,uuid,text,uuid)') IS NULL
     OR obj_description(to_regclass('hvac_payments.claim_resolutions'),'pg_class')
          IS DISTINCT FROM 'HVAC claim resolutions v1'
    THEN RAISE EXCEPTION 'Verified reconciliation migration required'; END IF;
  IF to_regclass('hvac_payments.checkout_reads') IS NOT NULL AND
     obj_description(to_regclass('hvac_payments.checkout_reads'),'pg_class')
        IS DISTINCT FROM 'HVAC outstanding checkout reads v1'
    THEN RAISE EXCEPTION 'Unexpected checkout reads table'; END IF;
END;
$guard$;

-- Transient work, never payment evidence. One nonce per external request.
-- No automatic timeout: a crashed reader could have observed pending funds.
CREATE TABLE IF NOT EXISTS hvac_payments.checkout_reads (
  check_id uuid PRIMARY KEY,
  attempt uuid NOT NULL REFERENCES hvac_payments.bindings(attempt),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE hvac_payments.checkout_reads IS 'HVAC outstanding checkout reads v1';
REVOKE ALL ON hvac_payments.checkout_reads FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS checkout_reads_attempt ON hvac_payments.checkout_reads(attempt);
DO $verify$
DECLARE t constant regclass := 'hvac_payments.checkout_reads'::regclass;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_class WHERE oid=t AND relkind='r' AND NOT relispartition AND relpersistence='p')
     OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid=t AND NOT tgisinternal)
     OR EXISTS (SELECT FROM pg_inherits WHERE inhparent=t OR inhrelid=t)
     OR (SELECT array_agg(attname::text || ':' || format_type(atttypid,atttypmod) || ':'
           || attnotnull::text || ':' || coalesce(pg_get_expr(adbin,adrelid),'') ORDER BY attnum)
         FROM pg_attribute LEFT JOIN pg_attrdef ON attrelid=adrelid AND attnum=adnum
         WHERE attrelid=t AND attnum>0 AND NOT attisdropped)
       IS DISTINCT FROM ARRAY['check_id:uuid:true:', 'attempt:uuid:true:',
          'started_at:timestamp with time zone:true:clock_timestamp()']
     OR (SELECT array_agg(pg_get_constraintdef(oid) ORDER BY pg_get_constraintdef(oid) COLLATE "C")
          FROM pg_constraint WHERE conrelid=t AND contype<>'n')
       IS DISTINCT FROM ARRAY['FOREIGN KEY (attempt) REFERENCES hvac_payments.bindings(attempt)',
                              'PRIMARY KEY (check_id)']
    THEN RAISE EXCEPTION 'Unexpected checkout reads schema'; END IF;
END;
$verify$;

-- Only a trusted server can attest to a fresh, verified Session. No database
-- transaction is open during retrieval. A failed finish retains the read hold.
CREATE OR REPLACE FUNCTION public.hvac_checkout_read(
  p_action text, p_check uuid, p_audit uuid, p_account text, p_live boolean,
  p_amount integer, p_session text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  bound uuid;
  outcome text;
BEGIN
  PERFORM FROM public.quote_audits WHERE id=p_audit FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing_report'; END IF;
  SELECT a.attempt INTO bound FROM hvac_payments.attempts a
    JOIN hvac_payments.bindings b USING(attempt)
    WHERE a.audit_id=p_audit AND a.account_id=p_account AND a.live=p_live
      AND a.amount=p_amount AND a.currency='usd' AND b.session_id=p_session;
  IF NOT FOUND OR p_check IS NULL THEN RETURN 'conflict'; END IF;
  IF p_action='begin' THEN
    INSERT INTO hvac_payments.checkout_reads(check_id,attempt) VALUES(p_check,bound);
    RETURN 'started';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('pending','finish') THEN RETURN 'conflict'; END IF;
  DELETE FROM hvac_payments.checkout_reads WHERE check_id=p_check AND attempt=bound;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;
  IF p_action='pending' THEN
    outcome := public.hvac_payment_event('pending',p_audit,p_account,p_live,p_amount,'usd',p_session,NULL);
    IF outcome IS NULL OR outcome NOT IN ('pending','duplicate') THEN
      RAISE EXCEPTION 'Unable to persist pending checkout';
    END IF;
  END IF;
  RETURN 'finished';
END;
$$;
REVOKE ALL ON FUNCTION public.hvac_checkout_read(text,uuid,uuid,text,boolean,integer,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hvac_checkout_read(text,uuid,uuid,text,boolean,integer,text) TO service_role;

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
  IF p_action IS NULL OR p_action NOT IN ('reserve','rotate','inspect','dispatch','bind','release','uncertain')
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

  -- A verified response to an in-flight create must be retained even when a
  -- payment/review/expiry won the race. Binding never authorizes URL release.
  IF p_action IN ('bind','uncertain') THEN
    IF a.attempt IS DISTINCT FROM p_attempt OR NOT EXISTS (
      SELECT 1 FROM hvac_payments.facts WHERE attempt=p_attempt AND kind='dispatched'
    ) THEN RETURN 'conflict'; END IF;
    IF p_action='uncertain' THEN
      INSERT INTO hvac_payments.facts(attempt,kind) VALUES(p_attempt,'uncertain') ON CONFLICT DO NOTHING;
      RETURN 'uncertain';
    END IF;
    IF p_session IS NULL OR p_session='' THEN RETURN 'conflict'; END IF;
    IF sid IS NOT NULL THEN RETURN CASE WHEN sid=p_session THEN 'bound' ELSE 'conflict' END; END IF;
    IF EXISTS (SELECT 1 FROM public.quote_audits WHERE stripe_session_id=p_session AND id<>p_audit)
      THEN RETURN 'duplicate_binding'; END IF;
    INSERT INTO hvac_payments.bindings(session_id,attempt) VALUES(p_session,p_attempt);
    UPDATE public.quote_audits SET stripe_session_id=p_session WHERE id=p_audit;
    IF NOT FOUND THEN RAISE EXCEPTION 'Binding projection failed'; END IF;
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
  IF p_action='dispatch' AND sid IS NULL THEN
    IF stamp<a.reserved_at OR stamp>=a.reserved_at+interval '1 hour' THEN RETURN 'uncertain'; END IF;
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

COMMIT;
