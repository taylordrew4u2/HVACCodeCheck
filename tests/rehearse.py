"""Only an opt-in, disposable PostgreSQL rehearsal. Never connects to an existing cluster."""
from pathlib import Path
from hashlib import sha256
import argparse
import subprocess
import time
import shutil
from contextlib import contextmanager
import tempfile

root = Path(__file__).resolve().parents[1]
files = sorted((root / "supabase/migrations").glob("*.sql"))
m = [f.read_bytes() for f in files]
digest = sha256(b"".join(m)).hexdigest()
old = (root / "tests/fixtures/review-v1.sql").read_bytes()
schema = (root / "supabase/schema.sql").read_bytes()
if len(files) != 8 or not schema.endswith(b"".join(m)):
    raise SystemExit("Unexpected schema or migration sequence")
if sha256(old).hexdigest() != "7a95fbfa642edc317b09ea5254992c9671d80d180689b4261d954bdfec15179d":
    raise SystemExit("Unrecognized old review fixture")
parser = argparse.ArgumentParser()
parser.add_argument("--bin", type=Path)
parser.add_argument("--disposable-sha256")
args = parser.parse_args()
print("Migration bytes SHA-256", digest, flush=True)
if not args.disposable_sha256 and not args.bin:
    raise SystemExit(0)  # fingerprint only
if args.disposable_sha256 != digest or not args.bin or not args.bin.is_absolute():
    raise SystemExit("Explicit matching migration hash and absolute binary directory required")

# Minimal synthetic pre-migration quote table. No Supabase storage or seed data.
base = schema[schema.index(b"CREATE TABLE IF NOT EXISTS quote_audits"):schema.index(b"CREATE TABLE IF NOT EXISTS call_conversions")]
base += b"""
ALTER TABLE public.quote_audits ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_audits TO service_role;
INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score,is_paid)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','synthetic','{}','{}',75,true);
"""
legacy = b"""
UPDATE public.quote_audits SET checkout_attempt='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
stripe_session_id='cs_synthetic',checkout_amount=1500,checkout_currency='usd';
INSERT INTO public.checkout_payment_reviews
(audit_id,observed_session_id,bound_session_id,observed_amount,bound_amount,live_mode,recorded_at,resolved_at)
SELECT id,'cs_observed','cs_synthetic',1200,1500,false,'2020-01-01 UTC','2020-01-02 UTC' FROM public.quote_audits;
"""
enroll = b"""
SELECT hvac_payments.import_current(id,checkout_attempt,stripe_session_id,'acct_SyntheticOnly',false,1500)
FROM public.quote_audits;
"""
@contextmanager
def disposable_directory():
    path = tempfile.mkdtemp(prefix="hvac_",dir="/tmp")
    try:
        yield path
    finally:
        if (Path(path)/"cluster/postmaster.pid").exists():
            raise RuntimeError("Stop not confirmed. Preserved temporary cluster at "+path)
        shutil.rmtree(path)

with disposable_directory() as folder:
    work = Path(folder)
    data = work / "cluster"
    env = {"HOME":folder, "PATH":str(args.bin)+":/usr/bin:/bin", "LC_ALL":"C"}
    def run(tool,*argv,sql=None,expected=None):
        result = subprocess.run([str(args.bin/tool),*argv], input=sql, cwd=work,
                                env=env, capture_output=True,timeout=90)
        if expected is not None:
            if not result.returncode or expected not in result.stderr:
                raise RuntimeError("Expected rejection missing: "+repr(expected)+" "+result.stderr.decode())
        elif result.returncode:
            raise RuntimeError(result.stderr.decode())
        return result.stdout.strip()
    def target_guard(db):
        # Verify the disposable cluster in the same session before any SQL file.
        assert db in ("postgres","current_shape","old_empty","old_populated","unknown_shape")
        guard = f"""
DO $guard$ BEGIN
 IF (current_database()='{db}' AND current_user='fixture_owner'
     AND current_setting('server_version_num')::int / 10000=17
     AND current_setting('data_directory')='{data}'
     AND current_setting('listen_addresses')=''
     AND current_setting('unix_socket_directories')='{folder}'
     AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL
     AND (SELECT system_identifier::text FROM pg_control_system())='{system_id}') IS NOT TRUE
 THEN RAISE EXCEPTION 'Wrong disposable target'; END IF;
END $guard$;
""".encode()
        return guard

    def query(db,sql,expected=None):
        sql = target_guard(db) + sql
        return run("psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-h",folder,
                   "-U","fixture_owner","-d",db,sql=sql,expected=expected)
    def settlement_race(db, commit, renewal=False):
        # Both webhook and authenticated status use this exact service-role RPC.
        suffix = ("3" if commit else "4") if renewal else ("1" if commit else "2")
        audit = "11111111-1111-4111-8111-11111111111" + suffix
        attempt = "22222222-2222-4222-8222-22222222222" + suffix
        identity = f"'{audit}','acct_SyntheticOnly',false,1500"
        session = "cs_race" + suffix
        prepared = query(db,f"""
          SET ROLE service_role;
          INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
            VALUES ('{audit}','race{suffix}','{{}}','{{}}',80);
          SELECT public.hvac_checkout_step('reserve',{identity},'{attempt}',NULL,NULL);
          SELECT public.hvac_checkout_step('dispatch',{identity},'{attempt}',NULL,NULL);
          SELECT public.hvac_checkout_step('bind',{identity},'{attempt}','{session}',NULL);
          SELECT session_id FROM public.hvac_payment_candidates('{audit}','acct_SyntheticOnly',false);
        """.encode())
        if prepared.splitlines()!=[b"reserved",b"eligible",b"bound",session.encode()]:
            raise RuntimeError("Could not prepare synthetic binding")
        pay = f"SELECT public.hvac_payment_event('paid',{identity},'usd','{session}','pi_race{suffix}');"
        left, right = pay, pay
        expected_left = b"fulfilled"
        expected_right = b"duplicate" if commit else b"fulfilled"
        if renewal:
            # Simulate an old resolved claim without any recorded intent.
            query(db,f"""
              INSERT INTO public.checkout_payment_reviews
                (audit_id,observed_session_id,bound_attempt,bound_session_id,observed_amount,bound_amount,live_mode,resolved_at)
                VALUES ('{audit}','cs_old{suffix}','{attempt}','{session}',1500,1500,false,'2020-01-02 UTC');
            """.encode())
            left = f"SELECT public.hvac_payment_event('paid',{identity},'usd','cs_old{suffix}','pi_new{suffix}');"
            right = f"SELECT public.hvac_checkout_step('release',{identity},'{attempt}','{session}',NULL);"
            expected_left = b"payment_review"
            expected_right = b"review" if commit else b"eligible"
        cmd = [str(args.bin/"psql"),"-X","-w","-qAt","-v","ON_ERROR_STOP=1","-h",folder,
               "-U","fixture_owner","-d",db]
        workers = []
        def connect(label,statement):
            proc = subprocess.Popen(cmd,cwd=work,env=env,stdin=subprocess.PIPE,
                                    stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            workers.append(proc)
            proc.stdin.write(target_guard(db) + f"""
              SET application_name='{label}';
              SET statement_timeout='12s';
              SET idle_in_transaction_session_timeout='15s';
              SET ROLE service_role;
              BEGIN;
              {statement}
            """.encode() + b"\n")
            proc.stdin.flush()
            return proc
        try:
            first = connect('first_payment',left)
            if first.stdout.readline().strip()!=expected_left:
                raise RuntimeError("First settlement failed")
            second = connect('second_payment',right)
            for _ in range(100):
                if query(db,b"""SELECT count(*) FROM pg_stat_activity
                    WHERE application_name='second_payment' AND wait_event_type='Lock'
                    AND cardinality(pg_blocking_pids(pid))>0;""")==b"1":
                    break
                time.sleep(.01)
            else:
                raise RuntimeError("No competing settlement lock observed")
            first.communicate(b"COMMIT;\n" if commit else b"ROLLBACK;\n",timeout=10)
            output,_ = second.communicate(b"COMMIT;\n",timeout=10)
            if first.returncode or second.returncode or output.strip()!=expected_right:
                raise RuntimeError("Unexpected concurrent settlement result")
        finally:
            for proc in workers:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
        counts = query(db,f"""
           SELECT count(*) FROM hvac_payments.payments WHERE audit_id='{audit}';
           SELECT count(*) FROM hvac_payments.entitlements WHERE audit_id='{audit}' AND session_id='{session}';
           SELECT is_paid FROM public.quote_audits WHERE id='{audit}';
        """.encode())
        if renewal:
            history = query(db,f"""
              SELECT count(*) FROM public.checkout_payment_reviews WHERE audit_id='{audit}' AND resolved_at='2020-01-02 UTC';
              SELECT hvac_payments.renewal_pending('{audit}');
            """.encode())
            if counts.splitlines()!=[b'0',b'0',b'f'] or history.splitlines()!=[b'1',b't' if commit else b'f']:
                raise RuntimeError("Renewal damaged history or changed access")
            print("Observed renewal/release lock, first", "commit" if commit else "rollback", "passed")
            return
        if counts!=b'1\n1\nt':
            raise RuntimeError("Unexpected settlement cardinality")
        print("Observed settlement lock, first", "commit" if commit else "rollback", "passed")

    run("initdb","--no-locale","-E","UTF8","-U","fixture_owner","-A","trust","-D",str(data))
    system_id = next(line.split(":")[1].strip() for line in run("pg_controldata",str(data)).decode().splitlines()
                     if line.startswith("Database system identifier"))
    assert system_id.isdigit()
    with (data/"postgresql.conf").open("a") as conf:
        conf.write("\nlisten_addresses = ''\nunix_socket_directories = '"+folder+"'\nunix_socket_permissions = 0700\n")
    try:
        run("pg_ctl","-D",str(data),"-w","-l",str(work/"server.log"),"start")
        query("postgres", b"CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;")
        for name in ("current_shape","old_empty","old_populated","unknown_shape"):
            query("postgres",("CREATE DATABASE "+name+";").encode())
            query(name,base)
            for i,sql in enumerate(m[:6]):
                query(name,old if i==3 and name.startswith("old_") else sql)
                if i==3 and name=="old_populated":
                    query(name,legacy)
            query(name,(root/"tests/review-history.sql").read_bytes())
            query(name,m[7],b"Verified migration seven required")
            if name=="unknown_shape":
                query(name,b"ALTER TABLE public.checkout_payment_reviews ADD COLUMN unexpected text;")
                query(name,m[6],b"Unrecognized review columns")
                print(name,"rejected",flush=True)
                continue
            if name=="old_populated":
                query(name,m[6],b"Unmapped legacy review")
                if query(name,b"SELECT count(*) FROM pg_attribute WHERE attrelid='public.checkout_payment_reviews'::regclass AND attname='bound_attempt' AND NOT attisdropped;")!=b"0":
                    raise RuntimeError("Failed upgrade changed the draft")
                query(name,enroll)
            query(name,m[6])
            query(name,m[6])
            if name=="current_shape":
                # A failed migration closes its session and rolls back these injected changes.
                query(name,b"BEGIN; ALTER TABLE public.checkout_payment_reviews ADD COLUMN drift text;"+m[7],
                      b"Unexpected review schema")
                query(name,b"BEGIN; CREATE TABLE hvac_payments.claim_evidence(unexpected text);"+m[7],
                      b"Unrecognized reconciliation tables")
            query(name,m[7])
            query(name,m[7])
            if name=="current_shape":
                query(name,b"BEGIN; ALTER TABLE hvac_payments.claim_evidence ADD COLUMN drift text;"+m[7],
                      b"Unexpected reconciliation schema")
                print("Missing seven and unexpected schema rejected",flush=True)
            query(name,b"SET ROLE service_role; INSERT INTO hvac_payments.claim_resolutions DEFAULT VALUES;",b"permission denied")
            query(name,b"SET ROLE anon; SELECT * FROM public.hvac_payment_candidates(gen_random_uuid(),'acct_SyntheticOnly',false);",b"permission denied")
            query(name,b"SET ROLE authenticated; SELECT * FROM public.hvac_payment_candidates(gen_random_uuid(),'acct_SyntheticOnly',false);",b"permission denied")
            query(name,b"SET ROLE service_role; SELECT * FROM hvac_payments.claim_evidence;",b"permission denied")
            if query(name,b"SELECT count(*) FROM hvac_payments.entitlements WHERE source='legacy' AND session_id IS NULL; SELECT count(*) FROM hvac_payments.payments;")!=b"1\n0":
                raise RuntimeError("Grandfathered access or payment evidence changed")
            if name=="old_populated" and query(name,b"""SELECT count(*) FROM public.checkout_payment_reviews
              WHERE bound_attempt='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' AND observed_amount=1200 AND bound_amount=1500
              AND observed_session_id='cs_observed' AND bound_session_id='cs_synthetic' AND NOT live_mode
              AND recorded_at='2020-01-01 UTC' AND resolved_at='2020-01-02 UTC';""")!=b"1":
                raise RuntimeError("Original evidence changed")
            if name=="old_populated":
                # The old decision has no intent. Resolve the first new observation,
                # then vary just the intent. Neither delivery may change the old row.
                renewed=query(name,b"""BEGIN;
                  CREATE TEMP TABLE original_review AS SELECT * FROM public.checkout_payment_reviews;
                  SET LOCAL ROLE service_role;
                  SELECT count(*) FROM public.hvac_payment_candidates('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','acct_SyntheticOnly',false);
                  SELECT public.hvac_payment_event('paid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','acct_SyntheticOnly',false,1200,'usd','cs_observed','pi_after');
                  RESET ROLE;
                  INSERT INTO hvac_payments.claim_resolutions(evidence_id)
                    SELECT evidence_id FROM hvac_payments.claim_evidence WHERE intent_id='pi_after';
                  SET LOCAL ROLE service_role;
                  SELECT public.hvac_payment_event('paid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','acct_SyntheticOnly',false,1200,'usd','cs_observed','pi_after');
                  SELECT public.hvac_payment_event('paid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','acct_SyntheticOnly',false,1200,'usd','cs_observed','pi_later');
                  RESET ROLE;
                  SELECT count(*) FROM (TABLE original_review EXCEPT TABLE public.checkout_payment_reviews) missing;
                  SELECT count(*) FROM public.checkout_payment_reviews;
                  SELECT count(*) FROM hvac_payments.claim_evidence;
                  SELECT hvac_payments.renewal_pending('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
                  SELECT count(*) FROM hvac_payments.payments;
                  ROLLBACK;""")
                if renewed.splitlines()!=[b"1",b"possible_double_payment",b"resolved",b"possible_double_payment",b"0",b"1",b"2",b"t",b"0"]:
                    raise RuntimeError("Legacy decision mutated or incorrectly reused")
            query(name,b"SET hvac.disposable='synthetic-only';\n"+(root/"tests/ledger-rehearsal.sql").read_bytes())
            query(name,b"SET ROLE service_role; UPDATE public.quote_audits SET is_paid=true;",b"permission denied")
            print(name,"passed",flush=True)

        # Negative control in a rollback-only transaction. Collapse intent identity
        # and require the specific behavioral assertion to catch the mutant.
        marker=b"a.attempt,p_intent,p_amount,p_live,claim.resolved_at"
        if m[7].count(marker)!=1 or not m[7].rstrip().endswith(b"COMMIT;"):
            raise RuntimeError("Recheck mutation target")
        mutant=m[7].rstrip()[:-len(b"COMMIT;")].replace(marker,marker.replace(b"p_intent",b"'pi_collapsed'"))
        fixture=(root/"tests/ledger-rehearsal.sql").read_bytes()
        query("current_shape",b"SET hvac.disposable='synthetic-only';"+mutant+fixture,
              b"changed intent reused a resolution")
        print("Intent-blind mutation detected",flush=True)

        # Deliberately replay on the isolated current layout only. Never replay
        # four as an upgrade strategy. Even an interrupted replay changes grants.
        probe = b"""
        BEGIN;
        SET LOCAL ROLE service_role;
        INSERT INTO public.checkout_payment_reviews
          (audit_id,observed_session_id,bound_attempt,bound_session_id,
           observed_amount,bound_amount,live_mode)
        VALUES(gen_random_uuid(),'cs_probe',gen_random_uuid(),NULL,1500,1500,false)
        RETURNING 'inserted';
        ROLLBACK;
        """
        target = "current_shape"
        query(target,probe,b"permission denied")
        for version,sql in enumerate(m,1):
            query(target,sql)
            can_insert = query(target,b"""
                SELECT has_any_column_privilege(
                  'service_role','public.checkout_payment_reviews','INSERT');
            """)
            if can_insert == b"t":
                if query(target,probe) != b"inserted" or version not in (4,5):
                    raise RuntimeError("Unexpected review INSERT access")
                print("WARNING: direct service review INSERT allowed after",version,flush=True)
            elif can_insert == b"f":
                query(target,probe,b"permission denied")
            else:
                raise RuntimeError("Unknown review INSERT privilege")
        if query(target,b"""
            SELECT count(*) FROM public.checkout_payment_reviews;
            SELECT count(*) FROM hvac_payments.entitlements WHERE source='legacy' AND session_id IS NULL;
            SELECT count(*) FROM hvac_payments.payments;
        """) != b"0\n1\n0":
            raise RuntimeError("Reapplication changed synthetic evidence")
        print("Ordered reapplication and final review permissions passed",flush=True)
        settlement_race(target,True)
        settlement_race(target,False)
        settlement_race(target,True,renewal=True)
        settlement_race(target,False,renewal=True)
    finally:
        if (data/"postmaster.pid").exists():
            run("pg_ctl","-D",str(data),"-m","fast","-w","stop")
