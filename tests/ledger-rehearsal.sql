-- Synthetic, rollback-only checks AFTER all ten migrations, in a disposable
-- database as the migration owner. No Stripe, secrets, external IDs or fixtures.
-- Refuse to run without an explicit per-session disposable database marker.
BEGIN;
DO $$
BEGIN
  IF current_setting('hvac.disposable',true) IS DISTINCT FROM 'synthetic-only' THEN
    RAISE EXCEPTION 'Disposable synthetic rehearsal only';
  END IF;
END;
$$;

DO $$
DECLARE
  report uuid := gen_random_uuid();
  old_id uuid := gen_random_uuid();
  new_id uuid := gen_random_uuid();
  unbound uuid := gen_random_uuid();
  pending_report uuid := gen_random_uuid();
  acct text := 'acct_SyntheticOnly';
  s1 text := 'cs_' || old_id;
  s2 text := 'cs_' || new_id;
  other_id text := 'cs_review_' || unbound;
  late_id text := 'cs_current_' || unbound;
  pi1 text := 'pi_' || replace(old_id::text,'-','');
  pi2 text := 'pi_' || replace(new_id::text,'-','');
  result text;
BEGIN
  IF has_function_privilege('anon','public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.hvac_checkout_step(text,uuid,text,boolean,integer,uuid,text,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.hvac_payment_event(text,uuid,text,boolean,integer,text,text,text)','EXECUTE')
     OR has_any_column_privilege('service_role','public.quote_audits','UPDATE') THEN
    RAISE EXCEPTION 'Unsafe RPC permissions';
  END IF;
  INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
    VALUES(report,report::text,'{}','{}',50),(pending_report,pending_report::text,'{}','{}',50);

  IF public.hvac_checkout_step('reserve',report,acct,false,1500,old_id,NULL,NULL) IS DISTINCT FROM 'reserved' THEN RAISE EXCEPTION 'reserve'; END IF;
  IF public.hvac_checkout_step('begin_create',report,acct,false,1500,old_id,NULL,old_id) IS DISTINCT FROM 'eligible' THEN RAISE EXCEPTION 'dispatch'; END IF;
  IF public.hvac_checkout_step('bind',report,acct,false,1500,old_id,s1,old_id) IS DISTINCT FROM 'bound' THEN RAISE EXCEPTION 'bind'; END IF;
  IF public.hvac_checkout_step('release',report,acct,false,1500,old_id,s1,NULL) IS DISTINCT FROM 'eligible' THEN RAISE EXCEPTION 'release'; END IF;
  IF public.hvac_checkout_step('rotate',report,acct,false,1500,new_id,s1,old_id) IS DISTINCT FROM 'reserved' THEN RAISE EXCEPTION 'rotate'; END IF;
  IF public.hvac_checkout_step('begin_create',report,acct,false,1500,new_id,NULL,new_id) IS DISTINCT FROM 'eligible' THEN RAISE EXCEPTION 'replacement'; END IF;
  IF (SELECT array_agg(session_id) FROM public.hvac_payment_candidates(report,acct,false)) IS DISTINCT FROM ARRAY[s1]
      OR EXISTS(SELECT 1 FROM public.hvac_payment_candidates(report,acct,true))
      OR EXISTS(SELECT 1 FROM public.hvac_payment_candidates(report,'acct_Elsewhere',false))
      OR EXISTS(SELECT 1 FROM public.hvac_payment_candidates(pending_report,acct,false))
    THEN RAISE EXCEPTION 'candidate isolation'; END IF;
  IF public.hvac_payment_event('paid',report,acct,true,1500,'usd',s1,pi1) IS DISTINCT FROM 'stripe_identity' THEN RAISE EXCEPTION 'wrong mode'; END IF;
  IF public.hvac_payment_event('paid',report,acct,false,1500,'usd',s1,pi1) IS DISTINCT FROM 'superseded_paid' THEN RAISE EXCEPTION 'late payment'; END IF;
  IF public.hvac_checkout_step('bind',report,acct,false,1500,new_id,s2,new_id) IS DISTINCT FROM 'bound' THEN RAISE EXCEPTION 'in-flight response'; END IF;
  IF (SELECT array_agg(session_id) FROM public.hvac_payment_candidates(report,acct,false)) IS DISTINCT FROM ARRAY[s2]
    THEN RAISE EXCEPTION 'only bound unpaid replacement expected'; END IF;
  IF public.hvac_checkout_step('release',report,acct,false,1500,new_id,s2,NULL) IS DISTINCT FROM 'paid' THEN RAISE EXCEPTION 'must not release'; END IF;
  IF public.hvac_payment_event('paid',report,acct,false,1500,'usd',s2,pi1) IS DISTINCT FROM 'terminal_conflict' THEN RAISE EXCEPTION 'intent reuse'; END IF;
  IF public.hvac_payment_event('paid',report,acct,false,1500,'usd',s2,pi2) IS DISTINCT FROM 'additional_payment' THEN RAISE EXCEPTION 'second payment'; END IF;
  IF public.hvac_payment_event('paid',report,acct,false,1500,'usd',s2,pi2) IS DISTINCT FROM 'duplicate' THEN RAISE EXCEPTION 'duplicate'; END IF;
  IF (SELECT count(*) FROM hvac_payments.payments WHERE audit_id=report)<>2
     OR (SELECT count(*) FROM hvac_payments.entitlements WHERE audit_id=report)<>1
     OR NOT EXISTS(SELECT 1 FROM public.quote_audits WHERE id=report AND is_paid AND stripe_session_id=s2)
    THEN RAISE EXCEPTION 'payment or entitlement cardinality'; END IF;

  BEGIN
    UPDATE hvac_payments.bindings SET session_id='forbidden' WHERE attempt=old_id;
    RAISE EXCEPTION 'binding was mutable';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Payment history is append-only' THEN RAISE; END IF;
  END;

  IF public.hvac_checkout_step('reserve',pending_report,acct,false,1500,unbound,NULL,NULL) IS DISTINCT FROM 'reserved' THEN RAISE EXCEPTION 'second report'; END IF;
  IF public.hvac_checkout_step('begin_create',pending_report,acct,false,1500,unbound,NULL,unbound) IS DISTINCT FROM 'eligible' THEN RAISE EXCEPTION 'second dispatch'; END IF;
  result := public.hvac_payment_event('paid',pending_report,acct,false,1500,'usd',other_id,'pi_unbound');
  IF result IS DISTINCT FROM 'payment_review' THEN RAISE EXCEPTION 'unbound claim'; END IF;
  IF public.hvac_checkout_step('bind',pending_report,acct,false,1500,unbound,late_id,unbound) IS DISTINCT FROM 'bound' THEN RAISE EXCEPTION 'later bind'; END IF;
  IF public.hvac_checkout_step('release',pending_report,acct,false,1500,unbound,late_id,NULL) IS DISTINCT FROM 'review' THEN RAISE EXCEPTION 'hold'; END IF;
  UPDATE public.checkout_payment_reviews SET resolved_at=clock_timestamp()
    WHERE audit_id=pending_report AND bound_attempt=unbound AND bound_session_id IS NULL;
  IF public.hvac_payment_event('paid',pending_report,acct,false,1500,'usd',other_id,'pi_unbound') IS DISTINCT FROM 'resolved'
    THEN RAISE EXCEPTION 'resolved null snapshot'; END IF;
  result := public.hvac_payment_event('paid',pending_report,acct,false,1500,'usd',other_id,'pi_changed');
  IF result IS DISTINCT FROM 'payment_review'
    OR NOT EXISTS(SELECT 1 FROM public.checkout_payment_reviews WHERE audit_id=pending_report AND resolved_at IS NOT NULL AND bound_session_id IS NULL)
    OR (SELECT count(*) FROM hvac_payments.claim_evidence WHERE audit_id=pending_report)<>2
    OR NOT EXISTS(SELECT 1 FROM hvac_payments.claim_evidence WHERE audit_id=pending_report AND previous_resolution IS NOT NULL)
    THEN RAISE EXCEPTION 'changed intent reused a resolution'; END IF;
  IF public.hvac_checkout_step('release',pending_report,acct,false,1500,unbound,late_id,NULL) IS DISTINCT FROM 'review'
     OR public.hvac_checkout_step('rotate',pending_report,acct,false,1500,gen_random_uuid(),late_id,unbound) IS DISTINCT FROM 'review'
    THEN RAISE EXCEPTION 'renewal did not block checkout'; END IF;
  IF public.hvac_payment_event('paid',pending_report,acct,false,1500,'usd',other_id,'pi_changed') IS DISTINCT FROM 'payment_review'
     OR (SELECT count(*) FROM hvac_payments.claim_evidence WHERE audit_id=pending_report)<>2
    THEN RAISE EXCEPTION 'renewal replay'; END IF;
  INSERT INTO hvac_payments.claim_resolutions(evidence_id)
    SELECT evidence_id FROM hvac_payments.claim_evidence WHERE audit_id=pending_report AND intent_id='pi_changed';
  IF public.hvac_payment_event('paid',pending_report,acct,false,1500,'usd',other_id,'pi_changed') IS DISTINCT FROM 'resolved'
     OR public.hvac_checkout_step('release',pending_report,acct,false,1500,unbound,late_id,NULL) IS DISTINCT FROM 'eligible'
    THEN RAISE EXCEPTION 'exact decision did not clear renewal'; END IF;
  IF public.hvac_payment_event('paid',pending_report,acct,false,1501,'usd',other_id,'pi_changed') IS DISTINCT FROM 'payment_review'
     OR public.hvac_checkout_step('release',pending_report,acct,false,1500,unbound,late_id,NULL) IS DISTINCT FROM 'review'
    THEN RAISE EXCEPTION 'changed amount failed to hold sales'; END IF;
  INSERT INTO hvac_payments.claim_resolutions(evidence_id)
    SELECT evidence_id FROM hvac_payments.claim_evidence WHERE audit_id=pending_report AND amount=1501;
  IF public.hvac_payment_event('paid',pending_report,acct,false,1501,'usd',other_id,'pi_changed') IS DISTINCT FROM 'resolved'
    THEN RAISE EXCEPTION 'amount decision was not specific to its evidence'; END IF;
  BEGIN
    DELETE FROM hvac_payments.claim_resolutions;
    RAISE EXCEPTION 'resolution was mutable';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Payment history is append-only' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE hvac_payments.claim_evidence SET previous_resolution=NULL;
    RAISE EXCEPTION 'evidence was mutable';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Payment history is append-only' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM public.hvac_payment_candidates(report,acct,false))
    THEN RAISE EXCEPTION 'paid candidates returned'; END IF;
  IF EXISTS (SELECT 1 FROM hvac_payments.entitlements WHERE audit_id=pending_report)
    THEN RAISE EXCEPTION 'unbound claim granted access'; END IF;
END;
$$;
ROLLBACK;
