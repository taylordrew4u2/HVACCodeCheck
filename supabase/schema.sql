-- HVACCodeCheck.com — Production PostgreSQL Schema (Supabase Permanent Free Tier)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS fault_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand TEXT NOT NULL,
  board_family TEXT,
  equipment_type TEXT NOT NULL CHECK (equipment_type IN ('furnace', 'ac', 'heat_pump', 'mini_split')),
  code_display TEXT NOT NULL,
  code_slug TEXT NOT NULL,
  meaning TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('diy_safe', 'pro_recommended', 'critical_safety')),
  safe_first_checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  likely_parts JSONB NOT NULL DEFAULT '[]'::jsonb,
  safety_warning TEXT,
  oem_citation TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (brand, equipment_type, code_slug)
);

CREATE INDEX IF NOT EXISTS idx_fault_codes_brand_slug ON fault_codes (brand, code_slug);

CREATE TABLE IF NOT EXISTS city_cost_benchmarks (
  id SERIAL PRIMARY KEY,
  state_slug TEXT NOT NULL,
  city_slug TEXT NOT NULL,
  city_display TEXT NOT NULL,
  state_display TEXT NOT NULL,
  zip_prefixes TEXT[] NOT NULL,
  service_type TEXT NOT NULL CHECK (service_type IN ('ac-replacement', 'furnace-replacement', 'heat-pump-install')),
  range_low_usd INT NOT NULL,
  range_high_usd INT NOT NULL,
  key_price_drivers JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (service_type, state_slug, city_slug)
);

CREATE INDEX IF NOT EXISTS idx_city_benchmarks_lookup ON city_cost_benchmarks (service_type, state_slug, city_slug);

CREATE TABLE IF NOT EXISTS quote_audits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  access_token TEXT UNIQUE NOT NULL,
  zip_code TEXT,
  home_sqft INT,
  extracted_quote JSONB NOT NULL,
  audit_result JSONB NOT NULL,
  scope_score INT NOT NULL CHECK (scope_score >= 0 AND scope_score <= 100),
  score_deductions JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_paid BOOLEAN NOT NULL DEFAULT FALSE,
  stripe_session_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ DEFAULT NOW() + INTERVAL '30 days'
);

CREATE INDEX IF NOT EXISTS idx_quote_audits_token ON quote_audits (access_token);

CREATE TABLE IF NOT EXISTS call_conversions (
  id SERIAL PRIMARY KEY,
  network TEXT NOT NULL,
  subid TEXT,
  payout_usd NUMERIC(10,2),
  call_status TEXT,
  received_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE fault_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_cost_benchmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE quote_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_conversions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read fault_codes" ON fault_codes;
CREATE POLICY "Public read fault_codes" ON fault_codes FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public read city_cost_benchmarks" ON city_cost_benchmarks;
CREATE POLICY "Public read city_cost_benchmarks" ON city_cost_benchmarks FOR SELECT USING (true);

INSERT INTO storage.buckets (id, name, public)
VALUES ('quote-uploads', 'quote-uploads', false)
ON CONFLICT (id) DO NOTHING;

BEGIN;
-- Existing rows retain their payment state. Never infer ownership from legacy sessions.
ALTER TABLE public.quote_audits
  ADD COLUMN IF NOT EXISTS checkout_attempt uuid,
  ADD COLUMN IF NOT EXISTS checkout_amount integer CHECK (checkout_amount > 0),
  ADD COLUMN IF NOT EXISTS checkout_currency text CHECK (checkout_currency = 'usd');

CREATE UNIQUE INDEX IF NOT EXISTS quote_checkout_attempt_unique
  ON public.quote_audits (checkout_attempt) WHERE checkout_attempt IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS quote_checkout_session_unique
  ON public.quote_audits (stripe_session_id) WHERE checkout_attempt IS NOT NULL;

-- POST the capability in the RPC body instead of putting it into REST access logs.
CREATE OR REPLACE FUNCTION public.lookup_private_audit(report_token text)
RETURNS SETOF public.quote_audits
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT * FROM public.quote_audits WHERE access_token = report_token;
$$;
REVOKE EXECUTE ON FUNCTION public.lookup_private_audit(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_private_audit(text) TO service_role;
COMMIT;
BEGIN;
-- Leave historical attempts undated. They require reconciliation before retry.
ALTER TABLE public.quote_audits
  ADD COLUMN IF NOT EXISTS checkout_reserved_at timestamptz;
COMMIT;
BEGIN;
-- A signed failure is a hint to recheck the bound PaymentIntent, never an unlock.
ALTER TABLE public.quote_audits
  ADD COLUMN IF NOT EXISTS checkout_failed_intent text;
COMMIT;
BEGIN;
-- Evidence of a conflict only. Never use these claims as fulfillment authority.
CREATE TABLE IF NOT EXISTS public.checkout_payment_reviews (
  audit_id uuid NOT NULL,
  observed_session_id text NOT NULL,
  -- The reservation can win before Stripe returns a replacement ID.
  bound_attempt uuid NOT NULL,
  bound_session_id text,
  observed_amount bigint NOT NULL CHECK (observed_amount > 0),
  bound_amount integer NOT NULL CHECK (bound_amount > 0),
  live_mode boolean NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  PRIMARY KEY (audit_id, observed_session_id, bound_attempt),
  CHECK (bound_session_id IS NULL OR observed_session_id <> bound_session_id)
);
ALTER TABLE public.checkout_payment_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.checkout_payment_reviews FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.checkout_payment_reviews TO service_role;
COMMIT;
BEGIN;
-- Quiesce writers first. Keep this preflight and index build in one transaction.
-- Fail if row-level security would filter the preflight.
SET LOCAL row_security = off;
LOCK TABLE public.quote_audits IN SHARE ROW EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.quote_audits
    WHERE stripe_session_id IS NOT NULL
    GROUP BY stripe_session_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Conflicting Checkout session bindings require independent review'
      USING ERRCODE = '23505';
  END IF;
END;
$preflight$;

-- Default NULLS DISTINCT permits multiple unbound reports. Retain the old
-- partial index so earlier migrations and their rollback assumptions stay intact.
CREATE UNIQUE INDEX IF NOT EXISTS quote_checkout_session_all_unique
  ON public.quote_audits (stripe_session_id);

-- A same-named partial, invalid or otherwise incompatible index must not pass.
DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_attribute a
      ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
    WHERE i.indexrelid = 'public.quote_checkout_session_all_unique'::regclass
      AND i.indrelid = 'public.quote_audits'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate
      AND NOT i.indnullsnotdistinct AND i.indpred IS NULL AND i.indexprs IS NULL
      AND i.indnkeyatts = 1 AND a.attname = 'stripe_session_id' AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION 'Unexpected Checkout session index definition';
  END IF;
END;
$verify$;
COMMIT;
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
BEGIN;
SET LOCAL row_security = off;
-- Writers must remain drained from migration six through this verification.
-- The two known review drafts share a version. Never rerun four to repair it.
LOCK TABLE public.quote_audits IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.checkout_payment_reviews IN ACCESS EXCLUSIVE MODE;
LOCK TABLE hvac_payments.attempts, hvac_payments.bindings IN SHARE MODE;

DO $upgrade$
DECLARE
  target constant regclass := 'public.checkout_payment_reviews'::regclass;
  columns_seen text[];
  common_columns constant text[] := ARRAY[
    'audit_id:uuid:true','bound_amount:integer:true','live_mode:boolean:true',
    'observed_amount:bigint:true','observed_session_id:text:true',
    'recorded_at:timestamp with time zone:true','resolved_at:timestamp with time zone:false'
  ];
  pk_name name;
  pk_cols text[];
  legacy boolean;
  before_count bigint;
  mapped_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=target AND relkind='r'
                  AND relrowsecurity AND NOT relispartition)
     OR EXISTS (SELECT 1 FROM pg_inherits WHERE inhparent=target OR inhrelid=target)
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=target AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Review table security or structure differs from known drafts';
  END IF;

  SELECT array_agg(attname::text || ':' || format_type(atttypid,atttypmod) || ':' || attnotnull::text)
    INTO columns_seen FROM pg_attribute WHERE attrelid=target AND attnum>0 AND NOT attisdropped;
  SELECT c.conname, ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n,ord)
           JOIN pg_attribute a ON a.attrelid=target AND a.attnum=k.n ORDER BY k.ord)
    INTO STRICT pk_name,pk_cols FROM pg_constraint c
    WHERE c.conrelid=target AND c.contype='p' AND NOT c.condeferrable AND c.convalidated;
  legacy := pk_cols=ARRAY['audit_id','observed_session_id'];
  IF NOT (columns_seen @> common_columns) OR
     NOT ((legacy AND cardinality(columns_seen)=8 AND 'bound_session_id:text:true'=ANY(columns_seen))
       OR (pk_cols=ARRAY['audit_id','observed_session_id','bound_attempt']
           AND cardinality(columns_seen)=9 AND columns_seen @> ARRAY['bound_attempt:uuid:true','bound_session_id:text:false'])) THEN
    RAISE EXCEPTION 'Unrecognized review columns or key. Stop for schema review';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_index WHERE indrelid=target AND indisunique AND NOT indisprimary)
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=target AND contype IN ('f','x'))
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=target AND attnum>0 AND NOT attisdropped
                AND (attgenerated<>'' OR attidentity<>'' OR atthasdef<>(attname='recorded_at')))
     OR NOT EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
                    WHERE d.adrelid=target AND a.attname='recorded_at' AND pg_get_expr(d.adbin,d.adrelid)='now()') THEN
    RAISE EXCEPTION 'Unexpected review constraints, generated columns or defaults';
  END IF;

  IF legacy THEN
    -- No assignment from a current pointer, audit ID alone, or generated UUID.
    -- Zero-row legacy tables need no import. For populated ones the operator
    -- must already have verified and enrolled every exact bound session.
    SELECT count(*) INTO before_count FROM public.checkout_payment_reviews;
    ALTER TABLE public.checkout_payment_reviews ADD COLUMN bound_attempt uuid;
    UPDATE public.checkout_payment_reviews AS r SET bound_attempt=a.attempt
      FROM hvac_payments.bindings AS b JOIN hvac_payments.attempts AS a USING(attempt)
      WHERE b.session_id=r.bound_session_id AND a.audit_id=r.audit_id
        AND a.live=r.live_mode AND a.amount=r.bound_amount AND a.currency='usd'
        AND a.origin='verified_import';
    GET DIAGNOSTICS mapped_count = ROW_COUNT;
    IF mapped_count<>before_count OR EXISTS (
        SELECT 1 FROM public.checkout_payment_reviews WHERE bound_attempt IS NULL
    ) THEN
      RAISE EXCEPTION 'Unmapped legacy review. Verify historical ownership before upgrading';
    END IF;
    ALTER TABLE public.checkout_payment_reviews ALTER COLUMN bound_attempt SET NOT NULL,
      ALTER COLUMN bound_session_id DROP NOT NULL;
    EXECUTE format('ALTER TABLE public.checkout_payment_reviews DROP CONSTRAINT %I', pk_name);
    ALTER TABLE public.checkout_payment_reviews ADD PRIMARY KEY (audit_id,observed_session_id,bound_attempt);
  END IF;

  -- Validate the data too, independent of the original constraint names.
  IF EXISTS (SELECT 1 FROM public.checkout_payment_reviews WHERE observed_amount<=0 OR bound_amount<=0
             OR observed_session_id=bound_session_id OR bound_attempt IS NULL) THEN
    RAISE EXCEPTION 'Review evidence failed validation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i WHERE i.indrelid=target AND i.indisprimary AND i.indisvalid AND i.indisready
      AND i.indimmediate AND i.indnkeyatts=3 AND i.indnatts=3
      AND ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(n,ord)
                JOIN pg_attribute a ON a.attrelid=target AND a.attnum=k.n ORDER BY k.ord)
          =ARRAY['audit_id','observed_session_id','bound_attempt']
  ) THEN RAISE EXCEPTION 'Review primary key verification failed'; END IF;
END;
$upgrade$;

-- The original <> check accepts NULL under SQL three-valued logic. Enforce
-- the complete invariant explicitly for both drafts and validate existing rows.
ALTER TABLE public.checkout_payment_reviews DROP CONSTRAINT IF EXISTS hvac_review_shape_v2;
ALTER TABLE public.checkout_payment_reviews ADD CONSTRAINT hvac_review_shape_v2 CHECK (
  observed_amount>0 AND bound_amount>0 AND
  (bound_session_id IS NULL OR observed_session_id<>bound_session_id)
);
REVOKE ALL ON public.checkout_payment_reviews FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.checkout_payment_reviews TO service_role;
COMMIT;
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
