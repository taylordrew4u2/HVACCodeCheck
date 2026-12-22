"""Only an opt-in, disposable PostgreSQL rehearsal. Never connects to an existing cluster."""
from pathlib import Path
from hashlib import sha256
import argparse
import subprocess
import shutil
from contextlib import contextmanager
import tempfile

root = Path(__file__).resolve().parents[1]
files = sorted((root / "supabase/migrations").glob("*.sql"))
m = [f.read_bytes() for f in files]
digest = sha256(b"".join(m)).hexdigest()
old = (root / "tests/fixtures/review-v1.sql").read_bytes()
schema = (root / "supabase/schema.sql").read_bytes()
if len(files) != 7 or not schema.endswith(b"".join(m)):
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
    def query(db,sql,expected=None):
        return run("psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-h",folder,
                   "-U","fixture_owner","-d",db,sql=sql,expected=expected)
    run("initdb","--no-locale","-E","UTF8","-U","fixture_owner","-A","trust","-D",str(data))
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
            if query(name,b"SELECT count(*) FROM hvac_payments.entitlements WHERE source='legacy' AND session_id IS NULL; SELECT count(*) FROM hvac_payments.payments;")!=b"1\n0":
                raise RuntimeError("Grandfathered access or payment evidence changed")
            if name=="old_populated" and query(name,b"""SELECT count(*) FROM public.checkout_payment_reviews
              WHERE bound_attempt='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' AND observed_amount=1200 AND bound_amount=1500
              AND observed_session_id='cs_observed' AND bound_session_id='cs_synthetic' AND NOT live_mode
              AND recorded_at='2020-01-01 UTC' AND resolved_at='2020-01-02 UTC';""")!=b"1":
                raise RuntimeError("Original evidence changed")
            query(name,b"SET hvac.disposable='synthetic-only';\n"+(root/"tests/ledger-rehearsal.sql").read_bytes())
            query(name,b"SET ROLE service_role; UPDATE public.quote_audits SET is_paid=true;",b"permission denied")
            print(name,"passed",flush=True)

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
    finally:
        if (data/"postmaster.pid").exists():
            run("pg_ctl","-D",str(data),"-m","fast","-w","stop")
