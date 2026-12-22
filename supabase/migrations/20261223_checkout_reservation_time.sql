BEGIN;
-- Leave historical attempts undated. They require reconciliation before retry.
ALTER TABLE public.quote_audits
  ADD COLUMN IF NOT EXISTS checkout_reserved_at timestamptz;
COMMIT;
