BEGIN;
SET LOCAL row_security = off;
LOCK TABLE public.quote_audits, public.checkout_payment_reviews IN SHARE ROW EXCLUSIVE MODE;
-- Requires 01-05. Keep the old columns as current pointers and read projections.
-- No historical account, mode or successful payment is inferred from a pointer.
-- Do not take over an unrelated schema or a partially installed draft.
DO $$
BEGIN
  IF to_regnamespace('hvac_payments') IS NOT NULL AND
     obj_description(to_regnamespace('hvac_payments'), 'pg_namespace') IS DISTINCT FROM 'HVACCodeCheck checkout ledger v1'
    THEN RAISE EXCEPTION 'Unexpected checkout ledger schema'; END IF;
END;
$$;
CREATE SCHEMA IF NOT EXISTS hvac_payments;
COMMENT ON SCHEMA hvac_payments IS 'HVACCodeCheck checkout ledger v1';
REVOKE ALL ON SCHEMA hvac_payments FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS hvac_payments.attempts (
  attempt uuid PRIMARY KEY,
  audit_id uuid NOT NULL REFERENCES public.quote_audits(id),
  account_id text NOT NULL CHECK (account_id ~ '^acct_[A-Za-z0-9]+$'),
  live boolean NOT NULL,
  amount integer NOT NULL CHECK (amount BETWEEN 50 AND 99999999),
  currency text NOT NULL CHECK (currency = 'usd'),
  reserved_at timestamptz,
  origin text NOT NULL CHECK (origin IN ('new','verified_import')),
  CHECK (origin = 'verified_import' OR reserved_at IS NOT NULL),
  UNIQUE (attempt, audit_id)
);
CREATE INDEX IF NOT EXISTS checkout_attempts_by_audit ON hvac_payments.attempts(audit_id);
CREATE TABLE IF NOT EXISTS hvac_payments.bindings (
  session_id text PRIMARY KEY CHECK (length(session_id) > 0),
  attempt uuid NOT NULL UNIQUE REFERENCES hvac_payments.attempts(attempt),
  bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (session_id, attempt)
);
-- One immutable fact per milestone. Dispatched without a binding is uncertain,
-- including a worker crash between the external API and the bind transaction.
CREATE TABLE IF NOT EXISTS hvac_payments.facts (
  attempt uuid NOT NULL REFERENCES hvac_payments.attempts(attempt),
  kind text NOT NULL CHECK (kind IN ('dispatched','issued','expired','pending','failed','uncertain')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (attempt, kind)
);
CREATE TABLE IF NOT EXISTS hvac_payments.payments (
  session_id text PRIMARY KEY,
  attempt uuid NOT NULL UNIQUE,
  audit_id uuid NOT NULL,
  intent_id text NOT NULL UNIQUE CHECK (intent_id ~ '^pi_[A-Za-z0-9]+$'),
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (session_id, attempt) REFERENCES hvac_payments.bindings(session_id, attempt),
  FOREIGN KEY (attempt, audit_id) REFERENCES hvac_payments.attempts(attempt, audit_id),
  UNIQUE (session_id, audit_id)
);
CREATE TABLE IF NOT EXISTS hvac_payments.entitlements (
  audit_id uuid PRIMARY KEY REFERENCES public.quote_audits(id),
  session_id text UNIQUE,
  source text NOT NULL CHECK (source IN ('legacy','verified')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((source = 'legacy') = (session_id IS NULL)),
  FOREIGN KEY (session_id, audit_id) REFERENCES hvac_payments.payments(session_id, audit_id)
);
INSERT INTO hvac_payments.entitlements (audit_id, source)
  SELECT id, 'legacy' FROM public.quote_audits WHERE is_paid
  ON CONFLICT (audit_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS hvac_payments.exceptions (
  session_id text PRIMARY KEY REFERENCES hvac_payments.payments(session_id),
  reason text NOT NULL CHECK (reason IN ('superseded_paid','additional_payment')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE FUNCTION hvac_payments.reject_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Payment history is append-only';
END;
$$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attempts','bindings','facts','payments','entitlements','exceptions'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS immutable ON hvac_payments.%I', t);
    EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hvac_payments.%I
      FOR EACH STATEMENT EXECUTE FUNCTION hvac_payments.reject_change()', t);
  END LOOP;
END;
$$;
REVOKE ALL ON hvac_payments.attempts, hvac_payments.bindings, hvac_payments.facts,
  hvac_payments.payments, hvac_payments.entitlements, hvac_payments.exceptions
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION hvac_payments.reject_change() FROM PUBLIC, anon, authenticated, service_role;

-- Old workers cannot overwrite a ledger pointer or set paid directly. Retain
-- ordinary report reads and the existing audit API's unpaid insert contract.
REVOKE UPDATE, DELETE, TRUNCATE ON public.quote_audits FROM PUBLIC, anon, authenticated, service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.checkout_payment_reviews FROM PUBLIC, anon, authenticated, service_role;
-- Refuse to proceed if inherited or column grants leave the legacy writer active.
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_any_column_privilege(role_name,'public.quote_audits','UPDATE')
       OR has_table_privilege(role_name,'public.quote_audits','DELETE,TRUNCATE')
       OR has_any_column_privilege(role_name,'public.checkout_payment_reviews','INSERT,UPDATE')
       OR has_table_privilege(role_name,'public.checkout_payment_reviews','DELETE,TRUNCATE')
       OR has_schema_privilege(role_name,'hvac_payments','USAGE') THEN
      RAISE EXCEPTION 'Unexpected inherited checkout privileges';
    END IF;
  END LOOP;
END;
$$;
CREATE OR REPLACE FUNCTION hvac_payments.check_initial_report() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.is_paid OR NEW.checkout_attempt IS NOT NULL OR NEW.stripe_session_id IS NOT NULL
     OR NEW.checkout_amount IS NOT NULL OR NEW.checkout_currency IS NOT NULL
     OR NEW.checkout_failed_intent IS NOT NULL OR NEW.checkout_reserved_at IS NOT NULL THEN
    RAISE EXCEPTION 'A new report must start unpaid and unbound';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION hvac_payments.check_initial_report() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS checkout_initial_report ON public.quote_audits;
CREATE TRIGGER checkout_initial_report BEFORE INSERT ON public.quote_audits
FOR EACH ROW EXECUTE FUNCTION hvac_payments.check_initial_report();

-- Owner-only transition for an independently verified, already issued exact
-- session. No inference from a signed claim, and no new-link permission.
CREATE OR REPLACE FUNCTION hvac_payments.import_current(
  p_audit uuid, p_attempt uuid, p_session text, p_account text, p_live boolean, p_amount integer
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE r public.quote_audits%ROWTYPE;
BEGIN
  SELECT * INTO STRICT r FROM public.quote_audits WHERE id=p_audit FOR UPDATE;
  IF r.checkout_attempt IS DISTINCT FROM p_attempt OR r.stripe_session_id IS DISTINCT FROM p_session
     OR r.checkout_amount IS DISTINCT FROM p_amount OR r.checkout_currency IS DISTINCT FROM 'usd'
     OR p_session IS NULL OR p_attempt IS NULL THEN
    RAISE EXCEPTION 'Existing binding does not match approved evidence';
  END IF;
  INSERT INTO hvac_payments.attempts VALUES
    (p_attempt,p_audit,p_account,p_live,p_amount,'usd',r.checkout_reserved_at,'verified_import');
  INSERT INTO hvac_payments.bindings(session_id,attempt) VALUES (p_session,p_attempt);
  INSERT INTO hvac_payments.facts(attempt,kind) VALUES (p_attempt,'issued');
END;
$$;
REVOKE ALL ON FUNCTION hvac_payments.import_current(uuid,uuid,text,text,boolean,integer)
  FROM PUBLIC, anon, authenticated, service_role;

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
  IF r.checkout_failed_intent IS NOT NULL OR EXISTS (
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

-- Caller verifies the raw event signature, direct-account credential pin, site,
-- mode, event type and status. Only an existing binding can prove ownership.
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
      AND observed_session_id=p_session AND bound_attempt=a.attempt;
    -- A null snapshot means "not yet bound at observation". Verify the same
    -- immutable attempt above. Never treat a different non-null ID as equivalent.
    IF claim.resolved_at IS NOT NULL AND claim.observed_amount=p_amount AND claim.live_mode=p_live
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

REVOKE ALL ON FUNCTION public.hvac_checkout_step(text,uuid,text,boolean,integer,uuid,text,uuid),
  public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hvac_checkout_step(text,uuid,text,boolean,integer,uuid,text,uuid),
  public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text) TO service_role;
COMMIT;
