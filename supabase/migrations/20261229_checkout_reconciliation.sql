BEGIN;
SET LOCAL row_security = off;
LOCK TABLE public.quote_audits, public.checkout_payment_reviews IN SHARE ROW EXCLUSIVE MODE;

SET LOCAL search_path = pg_catalog;
-- Seven normalizes both historical layouts. A current-looking draft four alone
-- lacks its validated constraint. Do not adopt a partial or unrelated ledger.
DO $guard$
DECLARE
  reviews constant regclass := 'public.checkout_payment_reviews'::regclass;
  evidence regclass := to_regclass('hvac_payments.claim_evidence');
  decisions regclass := to_regclass('hvac_payments.claim_resolutions');
BEGIN
  IF obj_description(to_regnamespace('hvac_payments'),'pg_namespace')
       IS DISTINCT FROM 'HVACCodeCheck checkout ledger v1'
     OR to_regprocedure('public.hvac_checkout_step(text,uuid,text,boolean,integer,uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text)') IS NULL
     OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid=reviews
          AND conname='hvac_review_shape_v2' AND contype='c' AND convalidated
          AND pg_get_expr(conbin,conrelid) =
          '((observed_amount > 0) AND (bound_amount > 0) AND ((bound_session_id IS NULL) OR (observed_session_id <> bound_session_id)))')
    THEN RAISE EXCEPTION 'Verified migration seven required'; END IF;
  IF has_any_column_privilege('service_role',reviews,'INSERT,UPDATE')
     OR has_table_privilege('service_role',reviews,'DELETE,TRUNCATE')
     OR NOT EXISTS (SELECT FROM pg_class WHERE oid=reviews AND relkind='r' AND relrowsecurity)
     OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid=reviews AND NOT tgisinternal)
     OR EXISTS (SELECT FROM pg_index WHERE indrelid=reviews AND indisunique AND NOT indisprimary)
     OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid=reviews AND contype='p'
          AND pg_get_constraintdef(oid)='PRIMARY KEY (audit_id, observed_session_id, bound_attempt)')
     OR (SELECT array_agg(attname::text || ':' || format_type(atttypid,atttypmod) || ':' || attnotnull::text ORDER BY attname)
          FROM pg_attribute WHERE attrelid=reviews AND attnum>0 AND NOT attisdropped)
        IS DISTINCT FROM ARRAY['audit_id:uuid:true','bound_amount:integer:true','bound_attempt:uuid:true',
          'bound_session_id:text:false','live_mode:boolean:true','observed_amount:bigint:true',
          'observed_session_id:text:true','recorded_at:timestamp with time zone:true','resolved_at:timestamp with time zone:false']
    THEN RAISE EXCEPTION 'Unexpected review schema'; END IF;
  IF (evidence IS NULL) <> (decisions IS NULL)
     OR (evidence IS NOT NULL AND (obj_description(evidence,'pg_class') IS DISTINCT FROM 'HVAC claim evidence v1'
        OR obj_description(decisions,'pg_class') IS DISTINCT FROM 'HVAC claim resolutions v1')) THEN
    RAISE EXCEPTION 'Unrecognized reconciliation tables. Verify migration history';
  END IF;
END;
$guard$;

-- Keep the original observation and all subsequent intent identities. Never
-- manufacture evidence for legacy decisions. No private report tokens or payloads.
CREATE TABLE IF NOT EXISTS hvac_payments.claim_evidence (
  audit_id uuid NOT NULL,
  observed_session_id text NOT NULL,
  bound_attempt uuid NOT NULL,
  intent_id text NOT NULL CHECK (intent_id ~ '^pi_[A-Za-z0-9]+$'),
  amount integer NOT NULL CHECK (amount > 0),
  live boolean NOT NULL,
  previous_resolution timestamptz,
  seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  evidence_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  PRIMARY KEY (audit_id, observed_session_id, bound_attempt, intent_id, amount, live),
  FOREIGN KEY (audit_id,observed_session_id,bound_attempt)
    REFERENCES public.checkout_payment_reviews(audit_id,observed_session_id,bound_attempt)
);
CREATE TABLE IF NOT EXISTS hvac_payments.claim_resolutions (
  evidence_id uuid PRIMARY KEY REFERENCES hvac_payments.claim_evidence(evidence_id),
  resolved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE hvac_payments.claim_evidence IS 'HVAC claim evidence v1';
COMMENT ON TABLE hvac_payments.claim_resolutions IS 'HVAC claim resolutions v1';
LOCK TABLE hvac_payments.claim_evidence, hvac_payments.claim_resolutions IN SHARE ROW EXCLUSIVE MODE;
DO $verify$
DECLARE
  e constant regclass := 'hvac_payments.claim_evidence'::regclass;
  d constant regclass := 'hvac_payments.claim_resolutions'::regclass;
  t regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY[e,d] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=t AND relkind='r' AND NOT relispartition)
       OR EXISTS (SELECT FROM pg_inherits WHERE inhparent=t OR inhrelid=t)
       OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid=t AND NOT tgisinternal
            AND (tgname<>'immutable' OR tgfoid<>'hvac_payments.reject_change()'::regprocedure))
       OR EXISTS (SELECT FROM pg_index WHERE indrelid=t AND indisunique AND
          (NOT indisvalid OR NOT indisready OR NOT EXISTS (SELECT FROM pg_constraint WHERE conindid=indexrelid AND conrelid=t)))
       OR EXISTS (SELECT FROM pg_constraint WHERE conrelid=t AND NOT convalidated)
       OR (SELECT array_agg(attname::text || ':' || format_type(atttypid,atttypmod) || ':' || attnotnull::text
              || ':' || coalesce(pg_get_expr(adbin,adrelid),'') ORDER BY attnum)
           FROM pg_attribute LEFT JOIN pg_attrdef ON attrelid=adrelid AND attnum=adnum
           WHERE attrelid=t AND attnum>0 AND NOT attisdropped)
          IS DISTINCT FROM (CASE WHEN t=e THEN ARRAY[
            'audit_id:uuid:true:', 'observed_session_id:text:true:', 'bound_attempt:uuid:true:',
            'intent_id:text:true:', 'amount:integer:true:', 'live:boolean:true:',
            'previous_resolution:timestamp with time zone:false:', 'seen_at:timestamp with time zone:true:clock_timestamp()',
            'evidence_id:uuid:true:gen_random_uuid()']
          ELSE ARRAY['evidence_id:uuid:true:', 'resolved_at:timestamp with time zone:true:clock_timestamp()'] END)
       OR (SELECT array_agg(pg_get_constraintdef(oid) ORDER BY pg_get_constraintdef(oid) COLLATE "C")
           FROM pg_constraint WHERE conrelid=t AND contype<>'n')
          IS DISTINCT FROM (CASE WHEN t=e THEN ARRAY[
            'CHECK ((amount > 0))',
            'CHECK ((intent_id ~ ''^pi_[A-Za-z0-9]+$''::text))',
            'FOREIGN KEY (audit_id, observed_session_id, bound_attempt) REFERENCES public.checkout_payment_reviews(audit_id, observed_session_id, bound_attempt)',
            'PRIMARY KEY (audit_id, observed_session_id, bound_attempt, intent_id, amount, live)',
            'UNIQUE (evidence_id)']
          ELSE ARRAY['FOREIGN KEY (evidence_id) REFERENCES hvac_payments.claim_evidence(evidence_id)',
                     'PRIMARY KEY (evidence_id)'] END)
      THEN RAISE EXCEPTION 'Unexpected reconciliation schema'; END IF;
  END LOOP;
END;
$verify$;
REVOKE ALL ON hvac_payments.claim_resolutions FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS immutable ON hvac_payments.claim_resolutions;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hvac_payments.claim_resolutions
  FOR EACH STATEMENT EXECUTE FUNCTION hvac_payments.reject_change();
REVOKE ALL ON hvac_payments.claim_evidence FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS immutable ON hvac_payments.claim_evidence;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hvac_payments.claim_evidence
  FOR EACH STATEMENT EXECUTE FUNCTION hvac_payments.reject_change();

-- A resolved public row stays unchanged. Each new evidence tuple observed
-- after resolution needs its own owner-only disposition under the report lock.
CREATE OR REPLACE FUNCTION hvac_payments.renewal_pending(report uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM hvac_payments.claim_evidence e
    WHERE e.audit_id=report AND e.previous_resolution IS NOT NULL
      AND NOT EXISTS (SELECT FROM hvac_payments.claim_resolutions d WHERE d.evidence_id=e.evidence_id)
  );
$$;
REVOKE ALL ON FUNCTION hvac_payments.renewal_pending(uuid) FROM PUBLIC, anon, authenticated, service_role;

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

-- Server-only lookup after report authorization. No unverified projection,
-- browser-provided session or unmatched claim is a recovery candidate.
CREATE OR REPLACE FUNCTION public.hvac_payment_candidates(
  p_audit uuid, p_account text, p_live boolean
) RETURNS TABLE(session_id text, amount integer, currency text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT b.session_id,a.amount,a.currency
  FROM hvac_payments.attempts a
  JOIN hvac_payments.bindings b USING(attempt)
  JOIN public.quote_audits q ON q.id=a.audit_id
  WHERE a.audit_id=p_audit AND a.account_id=p_account AND a.live=p_live
    AND NOT EXISTS (SELECT 1 FROM hvac_payments.payments p WHERE p.session_id=b.session_id)
  ORDER BY (q.checkout_attempt=a.attempt) DESC NULLS LAST, b.bound_at DESC, a.attempt
  LIMIT 5;
$$;
REVOKE ALL ON FUNCTION public.hvac_payment_candidates(uuid,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hvac_payment_candidates(uuid,text,boolean) TO service_role;

-- Preserve the existing transaction and RPC signature for webhook and status checks.
CREATE OR REPLACE FUNCTION public.hvac_payment_event(
  p_kind text, p_audit uuid, p_account text, p_live boolean, p_amount integer,
  p_currency text, p_session text, p_intent text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.quote_audits%ROWTYPE;
  a hvac_payments.attempts%ROWTYPE;
  claim public.checkout_payment_reviews%ROWTYPE;
  prior text;
  reason text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('pending','failed','paid') OR p_session IS NULL OR p_session=''
     OR p_amount IS NULL OR p_amount<=0 OR p_currency IS DISTINCT FROM 'usd'
     OR p_live IS NULL OR p_account IS NULL OR
     (p_kind<>'pending' AND (p_intent IS NULL OR p_intent !~ '^pi_[A-Za-z0-9]+$'))
    THEN RETURN 'invalid_payment'; END IF;
  SELECT * INTO r FROM public.quote_audits WHERE id=p_audit FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing_report'; END IF;
  IF EXISTS(SELECT 1 FROM public.quote_audits WHERE stripe_session_id=p_session AND id<>p_audit)
    THEN RETURN 'duplicate_binding'; END IF;

  SELECT x.* INTO a FROM hvac_payments.bindings b
    JOIN hvac_payments.attempts x USING(attempt) WHERE b.session_id=p_session;
  IF NOT FOUND THEN
    -- Never infer a historical link from metadata or a matching price.
    IF p_kind<>'paid' OR r.checkout_attempt IS NULL OR r.checkout_amount IS NULL
       OR r.checkout_currency IS DISTINCT FROM p_currency OR r.stripe_session_id=p_session
      THEN RETURN 'session_conflict'; END IF;
    SELECT * INTO a FROM hvac_payments.attempts WHERE attempt=r.checkout_attempt AND audit_id=p_audit;
    IF NOT FOUND OR a.account_id<>p_account OR a.live<>p_live OR a.amount<>r.checkout_amount
      THEN RETURN 'session_conflict'; END IF;
    SELECT session_id INTO prior FROM hvac_payments.bindings WHERE attempt=a.attempt;
    IF prior IS DISTINCT FROM r.stripe_session_id THEN RETURN 'session_conflict'; END IF;
    INSERT INTO public.checkout_payment_reviews
      (audit_id,observed_session_id,bound_attempt,bound_session_id,observed_amount,bound_amount,live_mode)
      VALUES(p_audit,p_session,a.attempt,prior,p_amount,a.amount,p_live) ON CONFLICT DO NOTHING;
    SELECT * INTO STRICT claim FROM public.checkout_payment_reviews WHERE audit_id=p_audit
      AND observed_session_id=p_session AND bound_attempt=a.attempt FOR UPDATE;
    -- A disposition covers only evidence already seen. Preserve the old decision
    -- when a new intent arrives, including the first replay of a pre-08 claim.
    INSERT INTO hvac_payments.claim_evidence
      (audit_id,observed_session_id,bound_attempt,intent_id,amount,live,previous_resolution)
      VALUES (p_audit,p_session,a.attempt,p_intent,p_amount,p_live,claim.resolved_at)
      ON CONFLICT DO NOTHING;
    -- A different amount cannot inherit the original disposition. Only an
    -- explicit decision on that exact tuple can acknowledge it without access.
    IF claim.resolved_at IS NOT NULL AND NOT hvac_payments.renewal_pending(p_audit)
       AND (claim.observed_amount=p_amount OR EXISTS (
         SELECT FROM hvac_payments.claim_evidence e JOIN hvac_payments.claim_resolutions d USING(evidence_id)
         WHERE e.audit_id=p_audit AND e.observed_session_id=p_session AND e.bound_attempt=a.attempt
           AND e.intent_id=p_intent AND e.amount=p_amount AND e.live=p_live
       ))
       AND claim.live_mode=p_live
       AND claim.bound_amount=a.amount AND (claim.bound_session_id IS NULL OR claim.bound_session_id=prior)
      THEN RETURN 'resolved'; END IF;
    RETURN CASE WHEN r.is_paid THEN 'possible_double_payment' ELSE 'payment_review' END;
  END IF;

  IF a.audit_id<>p_audit THEN RETURN 'duplicate_binding'; END IF;
  IF a.account_id<>p_account OR a.live<>p_live THEN RETURN 'stripe_identity'; END IF;
  IF a.amount<>p_amount OR a.currency<>p_currency THEN RETURN 'price_conflict'; END IF;
  IF r.checkout_attempt IS NULL OR
     (a.attempt=r.checkout_attempt AND (r.stripe_session_id IS DISTINCT FROM p_session
        OR r.checkout_amount IS DISTINCT FROM a.amount OR r.checkout_currency IS DISTINCT FROM a.currency))
     OR (a.attempt<>r.checkout_attempt AND r.stripe_session_id=p_session)
    THEN RETURN 'session_conflict'; END IF;
  SELECT intent_id INTO prior FROM hvac_payments.payments WHERE session_id=p_session;
  IF FOUND THEN
    IF p_kind='pending' OR (p_kind='paid' AND prior=p_intent) THEN RETURN 'duplicate'; END IF;
    RETURN 'terminal_conflict';
  END IF;

  IF p_kind IN ('pending','failed') THEN
    IF p_kind='failed' AND r.checkout_attempt=a.attempt THEN
      IF r.checkout_failed_intent IS NOT NULL AND r.checkout_failed_intent<>p_intent
        THEN RETURN 'terminal_conflict'; END IF;
      UPDATE public.quote_audits SET checkout_failed_intent=p_intent WHERE id=p_audit;
    END IF;
    INSERT INTO hvac_payments.facts(attempt,kind) VALUES(a.attempt,p_kind) ON CONFLICT DO NOTHING;
    RETURN p_kind;
  END IF;

  INSERT INTO hvac_payments.payments(session_id,attempt,audit_id,intent_id)
    VALUES(p_session,a.attempt,p_audit,p_intent) ON CONFLICT (intent_id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'terminal_conflict'; END IF;
  INSERT INTO hvac_payments.entitlements(audit_id,session_id,source)
    VALUES(p_audit,p_session,'verified') ON CONFLICT (audit_id) DO NOTHING;
  IF NOT FOUND THEN
    reason := 'additional_payment';
  ELSIF r.checkout_attempt<>a.attempt THEN
    reason := 'superseded_paid';
  END IF;
  IF NOT r.is_paid THEN
    UPDATE public.quote_audits SET is_paid=true WHERE id=p_audit AND NOT is_paid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Entitlement projection failed'; END IF;
  END IF;
  IF reason IS NOT NULL THEN
    INSERT INTO hvac_payments.exceptions(session_id,reason) VALUES(p_session,reason);
  END IF;
  RETURN coalesce(reason,'fulfilled');
END;
$$;

REVOKE ALL ON FUNCTION public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text) TO service_role;
COMMIT;
