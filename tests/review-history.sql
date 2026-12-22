-- Read-only operator preflight, after separate authorization. No row data,
-- SQL statement bodies, credentials or bound identifiers are returned.
BEGIN READ ONLY;
SELECT current_setting('server_version_num') AS pg_version,
  to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS history_present,
  to_regclass('public.checkout_payment_reviews') IS NOT NULL AS reviews_present,
  to_regclass('hvac_payments.attempts') IS NOT NULL AS ledger_present;
-- Only query the standard Supabase version column if available.
SELECT CASE WHEN EXISTS (
  SELECT FROM pg_attribute WHERE attrelid=to_regclass('supabase_migrations.schema_migrations')
    AND attname='version' AND NOT attisdropped
) THEN 'SELECT version FROM supabase_migrations.schema_migrations WHERE version::text IN
  (''20261222'',''20261223'',''20261224'',''20261225'',''20261226'',''20261227'',''20261228'',''20261229'',''20261230'',''20261231'') ORDER BY version'
ELSE 'SELECT ''History unavailable. Check the authorized deployment record.'' AS status' END
\gexec
SELECT attname,format_type(atttypid,atttypmod) AS type,attnotnull
FROM pg_attribute WHERE attrelid=to_regclass('public.checkout_payment_reviews')
  AND attnum>0 AND NOT attisdropped ORDER BY attnum;
SELECT conname,contype,convalidated,condeferrable,
  ARRAY(SELECT a.attname FROM unnest(c.conkey) WITH ORDINALITY k(n,pos)
        JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.n ORDER BY pos) AS columns
FROM pg_constraint c WHERE conrelid=to_regclass('public.checkout_payment_reviews')
ORDER BY conname;
COMMIT;
