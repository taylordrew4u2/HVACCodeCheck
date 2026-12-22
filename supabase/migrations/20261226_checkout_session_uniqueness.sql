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
