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
