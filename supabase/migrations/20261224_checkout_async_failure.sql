BEGIN;
-- A signed failure is a hint to recheck the bound PaymentIntent, never an unlock.
ALTER TABLE public.quote_audits
  ADD COLUMN IF NOT EXISTS checkout_failed_intent text;
COMMIT;
