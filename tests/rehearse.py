"""Only an opt-in, disposable PostgreSQL rehearsal. Never connects to an existing cluster."""
from pathlib import Path
from hashlib import sha256
import argparse
import json
from itertools import product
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
if (len(files) != 10 or not schema.endswith(b"".join(m)) or
    sha256(b"".join(m[:9])).hexdigest() != "b1bc8da7d2cc2d0ed256790f9f42b0d451d4fbf00b3a2da8730a564570c8a279"):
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
base = schema[schema.index(b"CREATE TABLE IF NOT EXISTS quote_audits"):schema.index(b"ALTER TABLE fault_codes ENABLE ROW LEVEL SECURITY")]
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
     AND current_setting('server_version_num')::int=170012
     AND current_setting('transaction_isolation')='read committed'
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
    def pending_observation(db):
        # Each query commits in a different psql session. No provider or shared
        # connection participates. Inject failure *after* deleting the marker.
        identity = "'33333333-3333-4333-8333-333333333333','acct_SyntheticOnly',false,1500"
        attempt = "'44444444-4444-4444-8444-444444444444'"
        session = "'cs_observe'"
        def read(action, n):
            return f"SELECT public.hvac_checkout_read('{action}','55555555-5555-4555-8555-55555555555{n}',{identity},{session});"
        release = f"SELECT public.hvac_checkout_step('release',{identity},{attempt},{session},NULL);"
        rotate = f"SELECT public.hvac_checkout_step('rotate',{identity},gen_random_uuid(),{session},{attempt});"
        def check(sql,expected):
            result=query(db,("SET ROLE service_role;"+sql).encode())
            if result.splitlines()!=expected:
                raise RuntimeError("Unexpected observation results: "+repr(result))
        check(f"""
          INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
            VALUES ('33333333-3333-4333-8333-333333333333','observe','{{}}','{{}}',75);
          SELECT public.hvac_checkout_step('reserve',{identity},{attempt},NULL,NULL);
          SELECT public.hvac_checkout_step('begin_create',{identity},{attempt},NULL,{attempt});
          SELECT public.hvac_checkout_step('bind',{identity},{attempt},{session},{attempt});
          {read('begin',1)}
          {read('begin',2)}
          {read('finish',2)}
          {read('finish',2)}
          {read('begin',3).replace('acct_SyntheticOnly','acct_Other')}
          {read('pending',1).replace('cs_observe','cs_other')}
        """,[b"reserved",b"eligible",b"bound",b"started",b"started",b"finished",b"conflict",b"conflict",b"conflict"])
        query(db,b"""
          CREATE FUNCTION public.fail_pending() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'injected pending failure'; END; $$;
          CREATE TRIGGER fail_pending BEFORE INSERT ON hvac_payments.facts
            FOR EACH ROW WHEN (NEW.kind='pending') EXECUTE FUNCTION public.fail_pending();
        """)
        query(db,("SET ROLE service_role;"+read('pending',1)).encode(),b"injected pending failure")
        query(db,b"DROP TRIGGER fail_pending ON hvac_payments.facts; DROP FUNCTION public.fail_pending();")
        query(db,m[8])
        query(db,m[9])
        check(release+rotate,[b"read_hold",b"read_hold"])
        check(read("pending",1)+release+rotate,[b"finished",b"review",b"review"])
        pay=f"SELECT public.hvac_payment_event('paid',{identity},'usd',{session},'pi_observe');"
        check(pay+pay+release,[b"fulfilled",b"duplicate",b"paid"])
        result=query(db,f"""
          SELECT count(*) FROM hvac_payments.checkout_reads WHERE attempt={attempt};
          SELECT count(*) FROM hvac_payments.facts WHERE attempt={attempt} AND kind='pending';
          SELECT count(*) FROM hvac_payments.payments WHERE attempt={attempt};
          SELECT count(*) FROM hvac_payments.entitlements WHERE session_id={session};
        """.encode())
        if result.splitlines()!=[b"0",b"1",b"1",b"1"]:
            raise RuntimeError("Unexpected pending observation history")
        print("Pending rollback, isolated read holds, reapplication and late settlement passed")

    def create_observations(db):
        for signal,action in (("paid","bind_paid"),("unpaid","bind_pending")):
            ids=query(db,b"SELECT gen_random_uuid() FROM generate_series(1,5);").decode().splitlines()
            audit,attempt,a,b,new=ids
            sid="cs_create"+signal
            ident=f"'{audit}','acct_SyntheticOnly',false,1500"
            def step(op,nonce,t=attempt):
                session="NULL" if op in ("reserve","begin_create","uncertain") else f"'{sid}'"
                return f"SELECT public.hvac_checkout_step('{op}',{ident},'{t}',{session},'{nonce}');"
            def check(sql,expected):
                actual=query(db,("SET ROLE service_role;"+sql).encode()).splitlines()
                if actual!=expected:
                    raise RuntimeError(f"Create hold mismatch {actual!r}")
            setup=f"""INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
                VALUES ('{audit}','create{signal}','{{}}','{{}}',70);
                SELECT public.hvac_checkout_step('reserve',{ident},'{attempt}',NULL,NULL);"""
            check(setup+step("begin_create",a)+step("begin_create",b),[b"reserved",b"eligible",b"eligible"])
            blocked=step("release",attempt)+step("rotate",attempt,new)
            check("BEGIN;"+step(action,a)+"ROLLBACK;"+step("bind",b)+blocked,[b"bound",b"bound",b"review",b"review"])
            check(step(action,a)+step("uncertain",a)+blocked,[b"bound",b"conflict",b"review",b"review"])
            evidence=f"SELECT signal FROM hvac_payments.create_checks WHERE attempt='{attempt}';"
            state=query(db,(evidence+f"""
                SELECT count(*) FROM hvac_payments.payments WHERE audit_id='{audit}';
                SELECT count(*) FROM hvac_payments.entitlements WHERE audit_id='{audit}';
                SELECT count(*) FROM hvac_payments.facts WHERE attempt='{attempt}' AND kind='pending';
                SELECT is_paid FROM public.quote_audits WHERE id='{audit}';
            """).encode()).splitlines()
            if state!=[signal.encode(),b"0",b"0",b"1" if signal=="unpaid" else b"0",b"f"]:
                raise RuntimeError("Create signal evidence mismatch")
            pay=f"SELECT public.hvac_payment_event('paid',{ident},'usd','{sid}','pi_create{signal}');"
            check(pay+pay,[b"fulfilled",b"duplicate"])
            if query(db,evidence.encode())!=signal.encode():
                raise RuntimeError("Lost create observation")
        print("Create holds, overlapping retries, rollback and independent fulfillment passed")

    def isolation_control(db, guarded=False):
        audit="aaaa1111-1111-4111-8111-111111111111"
        attempt="bbbb1111-1111-4111-8111-111111111111"
        identity=f"'{audit}','acct_SyntheticOnly',false,1500"
        begin=f"SELECT public.hvac_checkout_read('begin',gen_random_uuid(),{identity},'cs_control');"
        release=f"SELECT public.hvac_checkout_step('release',{identity},'{attempt}','cs_control',NULL);"
        if guarded:
            race(db,begin,begin+release,b"started",b"started\nunsupported_isolation",True,right_isolation="repeatable read")
            if query(db,("BEGIN ISOLATION LEVEL SERIALIZABLE; SET ROLE service_role;"+release+"ROLLBACK;").encode())!=b"unsupported_isolation":
                raise RuntimeError("Serializable authorization accepted")
            return
        result=query(db,f"""SET ROLE service_role;
          INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
            VALUES ('{audit}','fixed-control','{{}}','{{}}',73);
          SELECT public.hvac_checkout_step('reserve',{identity},'{attempt}',NULL,NULL);
          SELECT public.hvac_checkout_step('dispatch',{identity},'{attempt}',NULL,NULL);
          SELECT public.hvac_checkout_step('bind',{identity},'{attempt}','cs_control',NULL);
        """.encode())
        if result.splitlines()!=[b"reserved",b"eligible",b"bound"]:
            raise RuntimeError("Control preparation failed")
        race(db,begin,release,b"started",b"eligible",True,right_isolation="repeatable read")
        if query(db,release.encode())!=b"read_hold":
            raise RuntimeError("Fresh snapshot did not see marker")
        print("Confirmed negative control: repeatable read authorized despite committed marker, fresh snapshot held")

    def mixed_reads(db, n, pair, reverse, ending):
        # Reader A records pending on the current attempt or pays the old one.
        # B finishes its own current read, or tries to rotate with A outstanding.
        def uid(k):
            return f"88888888-8888-4888-8888-{n:08d}{k:04d}"
        audit,old,current,a,b=map(uid,range(5))
        ident=f"'{audit}','acct_SyntheticOnly',false,1500"
        paid=pair=="paid_finish"
        rotate=pair=="pending_rotate"
        sid=f"cs_mix{n}"
        observed=sid+"old" if paid else sid
        def step(op,t,s="NULL",prev="NULL"):
            return f"SELECT public.hvac_checkout_step('{op}',{ident},'{t}',{s},{prev});"
        def read(op,reader,session):
            return f"SELECT public.hvac_checkout_read('{op}','{reader}',{ident},'{session}');"
        setup=f"""SET ROLE service_role;
            INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
            VALUES ('{audit}','mixed{n}','{{}}','{{}}',70);"""
        setup+=step("reserve",old)+step("begin_create",old,"NULL",f"'{uid(6)}'")
        setup+=step("bind",old,f"'{sid}old'",f"'{uid(6)}'")
        setup+=step("rotate",current,f"'{sid}old'",f"'{old}'")
        setup+=step("begin_create",current,"NULL",f"'{uid(7)}'")+step("bind",current,f"'{sid}'",f"'{uid(7)}'")
        setup+=read("begin",a,observed)
        if not rotate:
            setup+=read("begin",b,sid)
        if query(db,setup.encode()).splitlines()!=[b"reserved",b"eligible",b"bound"]*2+[b"started"]*(1 if rotate else 2):
            raise RuntimeError("Mixed reader setup failed")
        record=(f"SELECT public.hvac_settle_checkout_read('{a}',{ident},'{observed}','pi_mix{n}');"
                if paid else read("pending",a,observed))
        replacement=step("rotate",uid(8),f"'{sid}'",f"'{current}'")
        other=replacement if rotate else read("finish",b,sid)
        result=b"superseded_paid" if paid else b"finished"
        committed=ending=="commit"
        peer=(b"review" if committed and not reverse else b"read_hold") if rotate else b"finished"
        if ending=="failure":
            query(db,f"""CREATE CONSTRAINT TRIGGER inject_abort AFTER DELETE ON hvac_payments.checkout_reads
              DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.check_id='{a}')
              EXECUTE FUNCTION public.abort_finish();""".encode())
        if reverse:
            race(db,other,record,peer,result,True,second_commit=ending!="rollback",second_inject=ending=="failure")
        else:
            race(db,record,other,result,peer,ending!="rollback",inject=ending=="failure")
        if ending=="failure":
            query(db,b"DROP TRIGGER inject_abort ON hvac_payments.checkout_reads;")
        history=query(db,f"""
            SELECT count(*) FROM hvac_payments.checkout_reads WHERE check_id='{a}';
            SELECT count(*) FROM hvac_payments.checkout_reads WHERE check_id='{b}';
            SELECT count(*) FROM hvac_payments.facts WHERE attempt='{current}' AND kind='pending';
            SELECT count(*) FROM hvac_payments.payments WHERE audit_id='{audit}';
            SELECT count(*) FROM hvac_payments.entitlements WHERE audit_id='{audit}';
            SELECT count(*) FROM hvac_payments.exceptions WHERE session_id='{observed}' AND reason='superseded_paid';
            SELECT is_paid AND checkout_attempt='{current}' FROM public.quote_audits WHERE id='{audit}';
            SELECT count(*) FROM hvac_payments.attempts WHERE audit_id='{audit}';
        """.encode()).splitlines()
        granted=committed and paid
        if history!=[b"0" if committed else b"1",b"0",b"1" if committed and not paid else b"0"]+[
                b"1" if granted else b"0"]*3+[b"t" if granted else b"f",b"2"]:
            raise RuntimeError(f"Mixed reader evidence mismatch {history!r}")
        state=b"read_hold" if not committed else b"paid" if paid else b"review"
        if query(db,("SET ROLE service_role;"+step("release",current,f"'{sid}'")+replacement).encode()).splitlines()!=[state,state]:
            raise RuntimeError("Mixed reader hold lost")
        print("Observed",pair,"peer first" if reverse else "record first",ending,"passed",flush=True)


    observed_waits = []

    def race(db,left,right,expected_left,expected_right,commit,inject=False, *,
             second_commit=True,second_inject=False,right_isolation="read committed"):
        cmd = [str(args.bin/"psql"),"-X","-w","-qAt","-v","ON_ERROR_STOP=1","-h",folder,
               "-U","fixture_owner","-d",db]
        workers = []
        def connect(label,statement):
            proc = subprocess.Popen(cmd,cwd=work,env=env,stdin=subprocess.PIPE,
                                    stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            workers.append(proc)
            level=right_isolation if label=="second_payment" else "read committed"
            proc.stdin.write(target_guard(db) + f"""
              SET application_name='{label}';
              SET statement_timeout='12s';
              SET idle_in_transaction_session_timeout='15s';
              SET ROLE service_role;
              BEGIN ISOLATION LEVEL {level};
              DO $iso$ BEGIN IF current_setting('transaction_isolation') <> '{level}'
                  OR current_user <> 'service_role'
                THEN RAISE EXCEPTION 'wrong isolation or role'; END IF; END $iso$;
              SELECT pg_backend_pid();
              {statement}
            """.encode() + b"\n")
            proc.stdin.flush()
            return proc,int(proc.stdout.readline())

        def check_result(proc,expected):
            # Read all RPC results *before* sending COMMIT. An expected deferred
            # failure must never pass on the strength of a statement-time error.
            actual=b"\n".join(proc.stdout.readline().strip() for _ in expected.splitlines())
            if actual!=expected:
                raise RuntimeError(f"RPC result {actual!r}, expected {expected!r}")

        def finish(proc,do_commit,abort):
            end=b"COMMIT" if do_commit else b"ROLLBACK"
            # Restore command tags only for the transaction terminator. A zero
            # psql exit alone would not distinguish COMMIT from ROLLBACK.
            out,err=proc.communicate(b"\\set QUIET off\n"+end+b";\n",timeout=10)
            if abort:
                message=abort if isinstance(abort,bytes) else b"injected read commit failure"
                if not do_commit or proc.returncode!=3 or message not in err or out.strip():
                    raise RuntimeError(f"Missing deferred failure {message!r}: {err!r}")
            elif proc.returncode or out.strip()!=end:
                raise RuntimeError(f"Unexpected {end!r} outcome: {out!r} {err!r}")

        try:
            first,blocker = connect('first_payment',left)
            # Do not start the peer until the first RPC has completed. Keep its
            # transaction open while an independent session verifies both PIDs.
            check_result(first,expected_left)
            second,waiter = connect('second_payment',right)
            for _ in range(100):
                if query(db,f"""SELECT count(*) FROM pg_stat_activity
                    WHERE pid={waiter} AND datname=current_database()
                      AND wait_event_type='Lock' AND {blocker}=ANY(pg_blocking_pids(pid));""".encode())==b"1":
                    break
                time.sleep(.01)
            else:
                raise RuntimeError("No competing settlement lock observed")
            finish(first,commit,inject)
            check_result(second,expected_right)
            finish(second,second_commit,second_inject)
            observed_waits.append((blocker,waiter))
            return blocker,waiter
        finally:
            for proc in workers:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()

    class CreateCase:
        """One R8 schedule. All identifiers are local synthetic constants."""
        def __init__(self,db,n,fixture):
            self.db=db
            self.label=f"R8-{n}"
            self.fixture=fixture
            self.history=fixture=="historical"
            self.review_snapshot=None
            self.audit,self.t,self.a,self.b,self.r,self.old,self.next_attempt=[
                f"99999999-9999-4999-8999-{n:08d}{i:04d}" for i in range(7)]
            self.s,self.i=f"cs_r8n{n}",f"pi_r8n{n}"
            self.s0,self.i0=f"cs_r8old{n}",f"pi_r8old{n}"
            self.ident=f"'{self.audit}','acct_SyntheticOnly',false,1500"
            setup=f"""INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
                       VALUES ('{self.audit}','{self.label}','{{}}','{{}}',75);"""
            if self.history:
                setup+=self.step("reserve",t=self.old)+self.step("begin_create",self.b,t=self.old)
                setup+=self.step("bind",self.b,self.s0,self.old)+self.step("rotate",self.old,self.s0)
                expected=["reserved","eligible","bound","reserved"]
            else:
                setup+=self.step("reserve")
                expected=["reserved"]
            setup+=self.step("begin_create",self.a)
            expected.append("eligible")
            checks=[(self.a,None)]
            if fixture not in ("one","historical"):
                setup+=self.step("begin_create",self.b)
                expected.append("eligible")
                checks.append((self.b,None))
            self.check(setup,*expected)
            self.state(checks,bound=False)
            if fixture in ("bound","clean","reader"):
                self.check(self.sql("bind"),"bound")
                self.state([(self.a,None)])
            if fixture=="clean":
                self.check(self.step("bind",self.a,self.s),"bound")
                self.state([])
            if fixture=="reader":
                self.check(f"SELECT public.hvac_checkout_read('begin','{self.r}',{self.ident},'{self.s}');","started")
                self.state([(self.a,None)],reading=True)

        def step(self,action,nonce=None,session=None,t=None):
            sid=f"'{session}'" if session else "NULL"
            prev=f"'{nonce}'" if nonce else "NULL"
            return f"SELECT public.hvac_checkout_step('{action}',{self.ident},'{t or self.t}',{sid},{prev});"

        def sql(self,action):
            if action in ("bind_paid","bind_pending"):
                return self.step(action,self.a,self.s)
            if action=="bind":
                return self.step("bind",self.b,self.s)
            if action=="uncertain":
                return self.step("uncertain",self.b)
            if action=="rotate":
                return self.step("rotate",self.t,self.s,self.next_attempt)
            if action=="release":
                return self.step("release",session=self.s)
            if action=="settle":
                return f"SELECT public.hvac_settle_checkout_read('{self.r}',{self.ident},'{self.s}','{self.i}');"
            if action=="pending":
                return f"SELECT public.hvac_payment_event('pending',{self.ident},'usd','{self.s}',NULL);"
            sid,intent={"paid":(self.s,self.i),"historical":(self.s0,self.i0),
                        "different":(self.s,self.i+"other")}[action]
            return f"SELECT public.hvac_payment_event('paid',{self.ident},'usd','{sid}','{intent}');"

        def check(self,sql,*expected):
            result=query(self.db,("SET ROLE service_role;"+sql).encode()).decode().splitlines()
            if result!=list(expected):
                raise RuntimeError(f"{self.label}: {result!r}, expected {expected!r}")

        def state(self,checks,*,bound=True,pending=False,uncertain=False,issued=False,
                  payment=None,review=False,reading=False,old_paid=False):
            # Fresh owner connection after the workers exit. Compare the entire
            # per-report row sets, including nulls and empty tables. A 'review'
            # RPC alone cannot identify which of several possible holds survived.
            audit,t,s=self.audit,self.t,self.s
            attempts=[t]
            bindings=[[t,s]] if bound else []
            facts=[[t,"dispatched"]]
            for present,kind in ((pending,"pending"),(uncertain,"uncertain"),(issued,"issued")):
                if present:
                    facts.append([t,kind])
            if self.history:
                attempts.append(self.old)
                bindings.append([self.old,self.s0])
                facts.extend([[self.old,"dispatched"],[self.old,"expired"]])
            payments,grants,exceptions=[],[],[]
            if old_paid:
                payments.append([self.old,self.s0,self.i0])
                grants.append([self.s0,"verified"])
                exceptions.append([self.s0,"superseded_paid"])
            if payment:
                payments.append([t,s,payment])
                if old_paid:
                    exceptions.append([s,"additional_payment"])
                else:
                    grants.append([s,"verified"])
            report=f"audit_id='{audit}'"
            owned=f"attempt IN (SELECT attempt FROM hvac_payments.attempts WHERE {report})"
            # The fragment list contains only synthetic test values and fixed
            # column names. Each SQL result is one JSON array of typed rows.
            tables=[
                ("public.quote_audits","checkout_attempt,stripe_session_id,is_paid,checkout_failed_intent,"
                 "checkout_amount,checkout_currency,expires_at>clock_timestamp()",f"id='{audit}'",
                 [[t,s if bound else None,bool(grants),None,1500,"usd",True]]),
                ("attempts","attempt,account_id,live,amount,currency,origin",report,
                 [[x,"acct_SyntheticOnly",False,1500,"usd","new"] for x in attempts]),
                ("bindings","attempt,session_id",owned,bindings),
                ("create_checks","check_id,attempt,signal",owned+f" OR check_id IN ('{self.a}','{self.b}')",
                 [[nonce,t,signal] for nonce,signal in checks]),
                ("checkout_reads","check_id,attempt",owned+f" OR check_id='{self.r}'",[[self.r,t]] if reading else []),
                ("facts","attempt,kind",owned,facts),
                ("payments","attempt,session_id,intent_id",report,payments),
                ("entitlements","session_id,source",report,grants),
                ("exceptions","session_id,reason",f"session_id IN (SELECT session_id FROM hvac_payments.payments WHERE {report})",exceptions),
                ("public.checkout_payment_reviews","observed_session_id,bound_attempt,bound_session_id,"
                 "observed_amount,bound_amount,live_mode,resolved_at",report,[[s,t,None,1500,1500,False,None]] if review else []),
                ("claim_evidence","observed_session_id,bound_attempt,intent_id,amount,live,previous_resolution",
                 report,[[s,t,self.i,1500,False,None]] if review else []),
                ("claim_resolutions","evidence_id",f"evidence_id IN (SELECT evidence_id FROM hvac_payments.claim_evidence WHERE {report})",[])
            ]
            sql="SET search_path=pg_catalog,hvac_payments;"
            for table,fields,where,_ in tables:
                sql+=f"SELECT coalesce(json_agg(json_build_array({fields})),'[]') FROM {table} WHERE {where};\n"
            if review:
                sql+=f"""SELECT r.recorded_at,e.evidence_id,e.seen_at
                        FROM public.checkout_payment_reviews r JOIN claim_evidence e
                        USING(audit_id,observed_session_id,bound_attempt) WHERE {report};"""
            results=query(self.db,sql.encode()).decode().splitlines()
            if review:
                snapshot=results.pop()
                if self.review_snapshot is not None and snapshot!=self.review_snapshot:
                    raise RuntimeError(f"{self.label}: original review or evidence replaced")
                self.review_snapshot=snapshot
            if len(results)!=len(tables):
                raise RuntimeError(f"{self.label}: incomplete durable state")
            for (table,_,_,expected),result in zip(tables,results):
                if sorted(json.loads(result),key=repr)!=sorted(expected,key=repr):
                    raise RuntimeError(f"{self.label}: {table} {result}, expected {expected!r}")

        def compete(self,order,expected,aborted,ending):
            first,second=order
            self.label+=f" {first}/{second} {ending} {aborted or 'both'}"
            error=False
            if ending=="failure":
                # Inject only on the intended worker and exact row. In particular
                # the early webhook inserts evidence instead of a payment.
                worker="first_payment" if aborted==first else "second_payment"
                if aborted in ("bind_paid","bind_pending"):
                    table,event,condition="create_checks","UPDATE OF signal",f"NEW.check_id='{self.a}'"
                elif aborted in ("bind","uncertain"):
                    table,event,condition="create_checks","DELETE",f"OLD.check_id='{self.b}'"
                elif aborted=="settle":
                    table,event,condition="checkout_reads","DELETE",f"OLD.check_id='{self.r}'"
                elif expected[aborted]=="payment_review":
                    table,event,condition="claim_evidence","INSERT",f"NEW.audit_id='{self.audit}'"
                elif aborted=="pending":
                    table,event,condition="facts","INSERT",f"NEW.attempt='{self.t}' AND NEW.kind='pending'"
                else:
                    sid=self.s0 if aborted=="historical" else self.s
                    table,event,condition="payments","INSERT",f"NEW.session_id='{sid}'"
                error=f"injected R8 {worker} {aborted}".encode()
                query(self.db,f"""CREATE CONSTRAINT TRIGGER abort_r8 AFTER {event} ON hvac_payments.{table}
                    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
                    WHEN (current_setting('application_name')='{worker}' AND {condition})
                    EXECUTE FUNCTION public.abort_r8('{error.decode()}');""".encode())
            try:
                self.pids=race(self.db,self.sql(first),self.sql(second),expected[first].encode(),expected[second].encode(),
                               not (aborted==first and ending=="rollback"),error if aborted==first else False,
                               second_commit=not (aborted==second and ending=="rollback"),
                               second_inject=error if aborted==second else False)
            except RuntimeError as exc:
                raise RuntimeError(f"{self.label}: {exc}") from exc
            finally:
                if ending=="failure":
                    query(self.db,f"DROP TRIGGER abort_r8 ON hvac_payments.{table};".encode())

    def schedules(a,b,abortable):
        for order in ((a,b),(b,a)):
            yield order,None,"commit"
            for action in (order[:1] if abortable=="first" else abortable):
                for ending in ("rollback","failure"):
                    yield order,action,ending

    def signal_schedule(c,signal,peer,order,aborted,ending):
        # R8 1–7 and 10. 'paid' is a webhook for the current session,
        # 'historical' is for its predecessor. Neither consumes a create check.
        saved=aborted!=signal
        peer_saved=aborted!=peer
        unmatched=c.fixture=="one" and (order[0]=="paid" or not saved)
        peer_result={"bind":"bound","uncertain":"uncertain","release":"review","rotate":"review",
                     "paid":"payment_review" if unmatched else "fulfilled","historical":"superseded_paid"}[peer]
        c.compete(order,{signal:"bound",peer:peer_result},aborted,ending)
        value="paid" if signal=="bind_paid" else "unpaid"
        checks=[(c.a,value if saved else None)]
        if aborted in ("bind","uncertain"):
            checks.append((c.b,None))
        state=dict(bound=saved or c.fixture=="bound" or peer=="bind",
                   pending=saved and signal=="bind_pending",uncertain=peer=="uncertain" and peer_saved,
                   review=unmatched and peer_saved,old_paid=peer=="historical" and peer_saved,
                   payment=c.i if peer=="paid" and peer_saved and not unmatched else None)
        c.state(checks,**state)
        disposition="paid" if state["payment"] or state["old_paid"] else "review"
        c.check(c.sql("release")+c.sql("rotate"),disposition,disposition)
        if not saved:
            if not state["bound"] and peer=="uncertain":
                # Only a retry on this attempt is allowed. Roll back the probe.
                c.check("BEGIN;"+c.step("begin_create",c.r)+"ROLLBACK;","eligible")
            if state["review"]:
                c.check(c.sql("paid"),"payment_review")
                c.state(checks,**state)
            c.check(c.sql(signal),"bound")
            state.update(bound=True,pending=signal=="bind_pending")
            checks[0]=(c.a,value)
            c.state(checks,**state)
        c.check(c.step("uncertain",c.a),"conflict")
        if peer in ("paid","historical"):
            paid_key="payment" if peer=="paid" else "old_paid"
            if not state[paid_key]:
                c.check(c.sql(peer),"fulfilled" if peer=="paid" else "superseded_paid")
                state[paid_key]=c.i if peer=="paid" else True
                c.state(checks,**state)
            c.check(c.sql(peer),"duplicate")
            if peer=="historical":
                c.check(c.sql("paid"),"additional_payment")
                state["payment"]=c.i
                c.state(checks,**state)
                c.check(c.sql("historical")+c.sql("paid"),"duplicate","duplicate")
        else:
            c.check(c.sql("release")+c.sql("rotate"),"review","review")
        c.state(checks,**state)

    def pending_schedule(c,order,aborted,ending):
        # R8 8. Only a committed payment may suppress the pending fact.
        pending=order[0]=="pending" or aborted=="paid"
        c.compete(order,{"paid":"fulfilled","pending":"pending" if pending else "duplicate"},aborted,ending)
        keep=pending and aborted!="pending"
        checks=[(c.a,None)]
        c.state(checks,pending=keep,payment=None if aborted=="paid" else c.i)
        if aborted=="paid":
            c.check(c.sql("paid"),"fulfilled")
            c.state(checks,pending=keep,payment=c.i)
        c.check(c.sql("paid")+c.sql("pending"),"duplicate","duplicate")
        c.state(checks,pending=keep,payment=c.i)

    def paid_read_schedule(c,order,aborted,ending):
        # R8 9. A failed or conflicting read keeps its own marker. An exact
        # retry may consume it only when the intent matches committed evidence.
        first,second=order
        conflict="different" in order
        loser="conflict" if second=="settle" else "terminal_conflict"
        expected={first:"fulfilled",second:"fulfilled" if aborted==first else loser if conflict else "duplicate"}
        c.compete(order,expected,aborted,ending)
        winner=second if aborted==first else first
        intent=c.i+"other" if winner=="different" else c.i
        held=aborted=="settle" or winner=="different"
        checks=[(c.a,None)]
        c.state(checks,reading=held,payment=intent)
        if held:
            c.check(c.sql("settle"),"conflict" if winner=="different" else "duplicate")
            c.state(checks,reading=winner=="different",payment=intent)
        c.check(c.sql("different" if winner=="different" else "paid"),"duplicate")
        c.state(checks,reading=winner=="different",payment=intent)

    def r8_cases():
        # Vary one transaction outcome at a time. Its peer always commits.
        for signal,peer in product(("bind_paid","bind_pending"),("bind","uncertain","release","rotate")):
            unbound=peer in ("bind","uncertain")
            for schedule in schedules(signal,peer,(signal,peer) if unbound else (signal,)):
                fixture="two" if unbound else "bound"
                yield fixture,signal_schedule,(signal,peer),schedule
        for signal,fixture in product(("bind_paid","bind_pending"),("one","bound","historical")):
            peer="historical" if fixture=="historical" else "paid"
            for schedule in schedules(signal,peer,(signal,peer)):
                yield fixture,signal_schedule,(signal,peer),schedule
        for schedule in schedules("pending","paid","first"):
            yield "bound",pending_schedule,(),schedule
        for peer in ("paid","different"):
            for schedule in schedules("settle",peer,"first"):
                yield "reader",paid_read_schedule,(),schedule
        # A webhook-first duplicate still has to commit the read cleanup.
        for ending in ("rollback","failure"):
            yield "reader",paid_read_schedule,(),(("paid","settle"),"settle",ending)

    def create_races(db):
        baseline=len(observed_waits)
        query(db,b"""CREATE FUNCTION public.abort_r8() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION '%', TG_ARGV[0]; END; $$;""")
        seen=set()
        for n,(fixture,run_case,actions,schedule) in enumerate(r8_cases(),1):
            c=CreateCase(db,n,fixture)
            run_case(c,*actions,*schedule)
            seen.add((fixture,schedule))
            print(c.label,fixture,"blocker",c.pids[0],"waiter",c.pids[1],"passed",flush=True)
        query(db,b"DROP FUNCTION public.abort_r8();")
        waits=len(observed_waits)-baseline
        # 64 competing creates/decisions, 60 signal/webhook pairs, 6
        # pending/paid and 14 paid-read/webhook schedules.
        if waits!=n or n!=len(seen) or n!=144:
            raise RuntimeError("Missing or repeated R8 schedule or blocker observation")

        # R8 4. An ordinary finish of the last check must actually enable release.
        c=CreateCase(db,n+1,"clean")
        c.check("BEGIN;"+c.sql("rotate")+"ROLLBACK;","reserved")
        c.state([])
        c.check(c.sql("release"),"eligible")
        c.state([],issued=True)
        for i,action in enumerate(("bind_paid","bind_pending"),n+2):
            c=CreateCase(db,i,"one")
            # Discard the bind result. psql must still exit successfully after
            # COMMIT. No application readback is used to simulate a rollback.
            query(db,("SET ROLE service_role; BEGIN;"+c.sql(action)+"COMMIT;").encode())
            checks=[(c.a,"paid" if action=="bind_paid" else "unpaid")]
            pending=action=="bind_pending"
            c.state(checks,pending=pending)
            c.check(c.sql(action)+c.step("uncertain",c.a)+c.sql("release")+c.sql("rotate"),
                    "conflict","conflict","review","review")
            c.state(checks,pending=pending)
            c.check(c.sql("paid"),"fulfilled")
            c.state(checks,pending=pending,payment=c.i)
            c.check(c.sql("paid"),"duplicate")
            c.state(checks,pending=pending,payment=c.i)
        print(f"Observed total {len(observed_waits)} waits: {baseline} prior and {waits} R8. "
              "Ordinary release and two lost-acknowledgement controls passed.",flush=True)

    def observation_races(db):
        def check(sql, *expected):
            result = query(db, ("SET ROLE service_role;"+sql).encode()).decode().splitlines()
            if result != list(expected):
                raise RuntimeError("Observation result %r expected %r" % (result,expected))

        def observation(action, reader=1, historical=False):
            sid = old if historical else current
            return f"SELECT public.hvac_checkout_read('{action}','{nonce(reader)}',{identity},'{sid}');"

        def settle(reader=1, sid=None, intent=None):
            return (f"SELECT public.hvac_settle_checkout_read('{nonce(reader)}',{identity},"
                    f"'{sid or old}','{intent or 'pi_read'+str(n)}');")

        # Deliberately abort a successful-looking finish at COMMIT while the
        # competitor is blocked. The pre-existing read must survive the abort.
        query(db,b"""CREATE FUNCTION public.abort_finish() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'injected read commit failure'; END; $$;""")
        cases = ("begin_release","begin_rotate","release_begin","rotate_begin","overlap",
                 "pending_commit","pending_rollback","pending_failure","old_begin",
                 "old_paid_commit","old_paid_rollback","old_paid_failure","old_duplicate")
        for n,case in enumerate(cases,1):
            def nonce(part):
                return f"77777777-7777-4777-8777-{n:08d}{part:04d}"
            audit, attempt, replacement = nonce(10),nonce(11),nonce(12)
            identity = f"'{audit}','acct_SyntheticOnly',false,1500"
            old,current = f"cs_read{n}",f"cs_next{n}"
            check(f"""
              INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
                VALUES ('{audit}','read{n}','{{}}','{{}}',70);
              SELECT public.hvac_checkout_step('reserve',{identity},'{attempt}',NULL,NULL);
              SELECT public.hvac_checkout_step('begin_create',{identity},'{attempt}',NULL,'{attempt}');
              SELECT public.hvac_checkout_step('bind',{identity},'{attempt}','{old}','{attempt}');
              SELECT public.hvac_checkout_step('rotate',{identity},'{replacement}','{old}','{attempt}');
              SELECT public.hvac_checkout_step('begin_create',{identity},'{replacement}',NULL,'{replacement}');
              SELECT public.hvac_checkout_step('bind',{identity},'{replacement}','{current}','{replacement}');
            ""","reserved","eligible","bound","reserved","eligible","bound")
            release = f"SELECT public.hvac_checkout_step('release',{identity},'{replacement}','{current}',NULL);"
            rotate = f"SELECT public.hvac_checkout_step('rotate',{identity},'{nonce(13)}','{current}','{replacement}');"
            begin = observation("begin")
            left,right = begin,release
            first,second = "started","read_hold"
            if case=="begin_rotate":
                right = rotate
            elif case in ("release_begin","rotate_begin"):
                left,right = (release if case=="release_begin" else rotate),begin
                first,second = ("eligible" if case=="release_begin" else "reserved"),"started"
            elif case=="overlap":
                check(begin,"started")
                left,right = observation("begin",2),observation("finish",1)
                second = "finished"
            elif case.startswith("pending_"):
                check(begin,"started")
                left,first = observation("pending"),"finished"
                second = "review" if case=="pending_commit" else "read_hold"
            elif case=="old_begin":
                left = observation("begin",historical=True)
            elif case.startswith("old_paid") or case=="old_duplicate":
                check(observation("begin",historical=True),"started")
                check(settle(sid=current)+settle(reader=3)+settle(intent="bad")+release,
                      "conflict","conflict","conflict","read_hold")
                left, first = settle(), "superseded_paid"
                if case=="old_paid_commit":
                    second="paid"
                elif case=="old_duplicate":
                    left=f"SELECT public.hvac_payment_event('paid',{identity},'usd','{old}','pi_read{n}');"
                    right,second=settle(),"duplicate"
            inject=case.endswith("_failure")
            if inject:
                query(db,b"""CREATE CONSTRAINT TRIGGER inject_abort AFTER DELETE ON hvac_payments.checkout_reads
                   DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.abort_finish();""")
            race(db,left,right,first.encode(),second.encode(),not case.endswith("_rollback"),inject)
            if inject:
                query(db,b"DROP TRIGGER inject_abort ON hvac_payments.checkout_reads;")
            paid=case in ("old_paid_commit","old_duplicate")
            pending=case=="pending_commit"
            result=query(db,f"""
              SELECT is_paid FROM public.quote_audits WHERE id='{audit}';
              SELECT count(*) FROM hvac_payments.checkout_reads WHERE check_id='{nonce(2 if case=="overlap" else 1)}';
              SELECT count(*) FROM hvac_payments.facts WHERE attempt='{replacement}' AND kind='pending';
              SELECT count(*) FROM hvac_payments.payments WHERE audit_id='{audit}';
              SELECT count(*) FROM hvac_payments.entitlements WHERE audit_id='{audit}' AND session_id='{old}';
              SELECT count(*) FROM hvac_payments.exceptions WHERE session_id='{old}' AND reason='superseded_paid';
              SELECT count(*) FROM hvac_payments.facts WHERE attempt='{replacement}' AND kind='issued';
            """.encode()).decode().splitlines()
            value="1" if paid else "0"
            if result!=["t" if paid else "f","0" if (paid or pending) else "1",
                        "1" if pending else "0",value,value,value,"1" if case=="release_begin" else "0"]:
                raise RuntimeError(f"Unexpected {case} history: {result}")
            if case=="overlap":
                check(observation("finish",1)+release+observation("finish",2)+release,
                      "conflict","read_hold","finished","eligible")
            elif case=="rotate_begin":
                check(f"SELECT public.hvac_checkout_step('begin_create',{identity},'{nonce(13)}',NULL,'{nonce(13)}');","read_hold")
            else:
                state = "paid" if paid else "review" if pending else "read_hold"
                check(release+rotate,state,state)
            if case in ("old_paid_failure","old_paid_rollback"):
                check(settle()+release,"superseded_paid","paid")
            print("Observed lock and verified",case,flush=True)
        n=0
        for pair in ("paid_finish","pending_finish","pending_rotate"):
            for reverse in (False,True):
                for ending in ("commit","rollback","failure"):
                    n+=1
                    mixed_reads(db,n,pair,reverse,ending)
        query(db,b"DROP FUNCTION public.abort_finish();")


    def settlement_race(db, commit, case="duplicate", historical=False):
        # Webhook settlement and the underlying settlement operation used by status.
        suffix = str({"duplicate":1,"renewal":3,"pay_first":5,"release_first":7}[case] + int(not commit))
        if historical:
            suffix = format(int(suffix)+4,"x")
        renewal = case=="renewal"
        audit = "11111111-1111-4111-8111-11111111111" + suffix
        attempt = "22222222-2222-4222-8222-22222222222" + suffix
        identity = f"'{audit}','acct_SyntheticOnly',false,1500"
        session = "cs_race" + suffix
        prepared = query(db,f"""
          SET ROLE service_role;
          INSERT INTO public.quote_audits(id,access_token,extracted_quote,audit_result,scope_score)
            VALUES ('{audit}','race{suffix}','{{}}','{{}}',80);
          SELECT public.hvac_checkout_step('reserve',{identity},'{attempt}',NULL,NULL);
          SELECT public.hvac_checkout_step('begin_create',{identity},'{attempt}',NULL,'{attempt}');
          SELECT public.hvac_checkout_step('bind',{identity},'{attempt}','{session}','{attempt}');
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
        releasing_attempt, releasing_session = attempt, session
        settlement = b"fulfilled"
        if historical:
            releasing_attempt = "66666666-6666-4666-8666-66666666666" + suffix
            releasing_session = "cs_replacement" + suffix
            rotated=query(db,f"""
              SET ROLE service_role;
              SELECT public.hvac_checkout_step('rotate',{identity},'{releasing_attempt}','{session}','{attempt}');
              SELECT public.hvac_checkout_step('begin_create',{identity},'{releasing_attempt}',NULL,'{releasing_attempt}');
              SELECT public.hvac_checkout_step('bind',{identity},'{releasing_attempt}','{releasing_session}','{releasing_attempt}');
            """.encode())
            if rotated.splitlines()!=[b"reserved",b"eligible",b"bound"]:
                raise RuntimeError("Could not prepare synthetic replacement")
            settlement = b"superseded_paid"
        release = f"SELECT public.hvac_checkout_step('release',{identity},'{releasing_attempt}','{releasing_session}',NULL);"
        if case=="pay_first":
            expected_left = settlement
            right = release
            expected_right = b"paid" if commit else b"eligible"
        if case=="release_first":
            left = release
            expected_left, expected_right = b"eligible", settlement
        race(db,left,right,expected_left,expected_right,commit)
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
        if case in ("pay_first","release_first"):
            paid = case=="release_first" or commit
            issued = commit if case=="release_first" else not commit
            facts = query(db,f"""
              SELECT count(*) FROM hvac_payments.facts WHERE attempt='{releasing_attempt}' AND kind='issued';
              SET ROLE service_role;
              {pay}
              {release}
            """.encode())
            if counts.splitlines() != ([b"1",b"1",b"t"] if paid else [b"0",b"0",b"f"]):
                raise RuntimeError("Unexpected payment/release state")
            if facts.splitlines()!=[b"1" if issued else b"0",b"duplicate" if paid else settlement,b"paid"]:
                raise RuntimeError("Incorrect release history or subsequent authorization")
            if historical and query(db,f"""
              SELECT count(*) FROM hvac_payments.exceptions WHERE session_id='{session}' AND reason='superseded_paid';
              SELECT count(*) FROM public.quote_audits WHERE id='{audit}' AND stripe_session_id='{releasing_session}' AND is_paid;
            """.encode()).splitlines()!=[b"1",b"1"]:
                raise RuntimeError("Historical settlement changed binding or lost exception")
            print("Observed", "historical" if historical else "current",case,"lock, first","commit" if commit else "rollback","passed")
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
            query(name,m[8],b"Verified reconciliation migration required")
            query(name,m[7])
            query(name,m[7])
            query(name,m[9],b"Verified checkout read migration required")
            query(name,m[8])
            query(name,m[8])
            if name=="current_shape":
                isolation_control(name)
                query(name,m[7])
                query(name,m[9],b"Unexpected active checkout predecessor")
                query(name,m[8])
            query(name,m[9])
            query(name,m[9])
            if name=="current_shape":
                isolation_control(name,True)
                query(name,b"BEGIN; ALTER TABLE hvac_payments.create_checks ADD COLUMN drift text;"+m[9],
                      b"Unexpected create checks schema")
            query(name,b"SET ROLE service_role; DELETE FROM hvac_payments.create_checks;",b"permission denied")
            query(name,b"SET ROLE service_role; DELETE FROM hvac_payments.checkout_reads;",b"permission denied")
            for role in (b"anon",b"authenticated"):
                query(name,b"SET ROLE "+role+b"; SELECT public.hvac_settle_checkout_read(NULL,NULL,NULL,NULL,NULL,NULL,NULL);",b"permission denied")
                query(name,b"SET ROLE "+role+b"; SELECT public.hvac_checkout_read('begin',NULL,NULL,NULL,NULL,NULL,NULL);",b"permission denied")
            if name=="current_shape":
                query(name,b"BEGIN; ALTER TABLE hvac_payments.checkout_reads ADD COLUMN drift text;"+m[8],
                      b"Unexpected checkout reads schema")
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
        mutant=b"BEGIN;\n"+mutant[mutant.index(b"CREATE OR REPLACE FUNCTION public.hvac_payment_event("):]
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
        create_observations(target)
        pending_observation(target)
        observation_races(target)
        for case in ("duplicate","renewal","pay_first","release_first"):
            for commit in (True,False):
                settlement_race(target,commit,case)
                if case in ("pay_first","release_first"):
                    settlement_race(target,commit,case,historical=True)
        create_races(target)
    finally:
        if (data/"postmaster.pid").exists():
            run("pg_ctl","-D",str(data),"-m","fast","-w","stop")
