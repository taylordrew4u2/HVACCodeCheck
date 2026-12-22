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
