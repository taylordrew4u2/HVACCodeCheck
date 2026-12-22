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
