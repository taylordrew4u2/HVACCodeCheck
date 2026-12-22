// Synthetic RPC contract model. This executes no migration SQL and does not
// emulate PostgreSQL locks, privileges or PostgREST schema resolution.
function ledgerFixture(db) {
  db.exec(`
    CREATE TABLE attempts(attempt TEXT PRIMARY KEY,audit TEXT,account TEXT,live INTEGER,amount INTEGER,stamp INTEGER,origin TEXT);
    CREATE TABLE bindings(session TEXT PRIMARY KEY,attempt TEXT UNIQUE);
    CREATE TABLE create_checks(check_id TEXT PRIMARY KEY,attempt TEXT,signal TEXT);
    CREATE TABLE checkout_reads(check_id TEXT PRIMARY KEY,attempt TEXT);
    CREATE TABLE facts(attempt TEXT,kind TEXT,PRIMARY KEY(attempt,kind));
    CREATE TABLE payments(session TEXT PRIMARY KEY,attempt TEXT UNIQUE,intent TEXT UNIQUE,audit TEXT);
    CREATE TABLE entitlements(audit TEXT PRIMARY KEY,session TEXT UNIQUE);
    CREATE TABLE evidence(audit TEXT,session TEXT,attempt TEXT,intent TEXT,amount INTEGER,live INTEGER,previous_resolution TEXT,PRIMARY KEY(audit,session,attempt,intent,amount,live));
    CREATE TABLE resolutions(evidence_id INTEGER PRIMARY KEY);
    CREATE TABLE exceptions(session TEXT PRIMARY KEY,reason TEXT);
    INSERT INTO entitlements SELECT id,NULL FROM quote_audits WHERE is_paid;
  `);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const fact=(attempt,kind)=>run("INSERT OR IGNORE INTO facts VALUES(?,?)",attempt,kind);
  const binding=attempt=>get("SELECT session FROM bindings WHERE attempt=?",attempt)?.session??null;
  const renewalPending=audit=>get(`SELECT 1 FROM evidence e WHERE audit=? AND previous_resolution IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM resolutions WHERE evidence_id=e.rowid)`,audit);
  function adopt(r,account,live,origin="verified_import") {
    run("INSERT INTO attempts VALUES(?,?,?,?,?,?,?)",r.checkout_attempt,r.id,account,+live,r.checkout_amount,Date.parse(r.checkout_reserved_at),origin);
    if(r.stripe_session_id) run("INSERT INTO bindings VALUES(?,?)",r.stripe_session_id,r.checkout_attempt);
  }
  function step(r,p,fault) {
    const {p_action:op,p_attempt:t,p_session:s,p_account:account,p_live:live,p_amount:amount}=p;
    const a=get("SELECT * FROM attempts WHERE attempt=?",r.checkout_attempt);
    if(r.checkout_attempt && (!a || a.audit!==r.id || a.account!==account || !!a.live!==live ||
        a.amount!==amount || a.amount!==r.checkout_amount || a.origin!=="new")) return "review";
    if(binding(r.checkout_attempt)!==r.stripe_session_id) return "conflict";
    if(["bind","bind_paid","bind_pending","uncertain"].includes(op)){
      const check=p.p_previous;
      if(t!==r.checkout_attempt || !get("SELECT 1 FROM create_checks WHERE check_id=? AND attempt=? AND signal IS NULL",check,t))return "conflict";
      if(op==="uncertain"){
        fact(t,"uncertain");
        run("DELETE FROM create_checks WHERE check_id=?",check);
        return "uncertain";
      }
      if(!s || (binding(t) && binding(t)!==s))return "conflict";
      if(!binding(t)){
        if(get("SELECT 1 FROM bindings WHERE session=?",s))return "duplicate_binding";
        run("INSERT INTO bindings VALUES(?,?)",s,t);
        run("UPDATE quote_audits SET stripe_session_id=? WHERE id=?",s,r.id);
      }
      if(op==="bind")run("DELETE FROM create_checks WHERE check_id=?",check);
      else {
        run("UPDATE create_checks SET signal=? WHERE check_id=?",op==="bind_paid"?"paid":"unpaid",check);
        if(op==="bind_pending")fact(t,"pending");
        if(fault==="signal_rollback")throw Error();
      }
      return "bound";
    }
    if(r.is_paid || get("SELECT 1 FROM entitlements WHERE audit=?",r.id))return "paid";
    if(!(Date.parse(r.expires_at)>Date.now()))return "expired";
    if(fault==="review_read")throw Error();
    if(r.checkout_failed_intent || renewalPending(r.id) || get("SELECT 1 FROM reviews WHERE audit_id=? AND resolved_at IS NULL",r.id) ||
        get("SELECT 1 FROM facts JOIN attempts USING(attempt) WHERE audit=? AND kind IN ('pending','failed')",r.id))return "review";
    if(get("SELECT 1 FROM checkout_reads JOIN attempts USING(attempt) WHERE audit=?",r.id))return "read_hold";
    if(get(`SELECT 1 FROM create_checks c JOIN attempts USING(attempt) WHERE audit=?
        AND (?<>'begin_create' OR ? IS NOT NULL OR c.attempt<>? OR c.signal IS NOT NULL)`,
        r.id,op,r.stripe_session_id,t))return "review";
    if(op==="reserve" || op==="rotate"){
      if(r.checkout_attempt!==p.p_previous || r.stripe_session_id!==s)return "changed";
      if(op==="rotate")fact(p.p_previous,"expired");
      const stamp=new Date().toISOString();
      run("UPDATE quote_audits SET checkout_attempt=?,checkout_reserved_at=?,checkout_amount=?,checkout_currency='usd',stripe_session_id=NULL WHERE id=?",t,stamp,amount,r.id);
      adopt(get("SELECT * FROM quote_audits WHERE id=?",r.id),account,live,"new");
      return "reserved";
    }
    if(!a || t!==a.attempt || r.stripe_session_id!==s)return "changed";
    if(op==="begin_create"){
      if(Date.now()-a.stamp>=3600000 || Date.now()<a.stamp)return "uncertain";
      run("INSERT INTO create_checks VALUES(?,?,NULL)",p.p_previous,t);
      fact(t,"dispatched");
    }
    if(op==="release")fact(t,"issued");
    return "eligible";
  }
  function event(r,p,fault){
    const {p_kind:kind,p_session:s,p_intent:intent,p_account:account,p_live:live,p_amount:amount}=p;
    const a=get("SELECT * FROM bindings JOIN attempts USING(attempt) WHERE session=?",s);
    if(!a){
      if(kind!=="paid" || !r.checkout_attempt || r.stripe_session_id===s)return "session_conflict";
      const current=get("SELECT * FROM attempts WHERE attempt=?",r.checkout_attempt);
      if(!current || current.audit!==r.id || current.account!==account || !!current.live!==live ||
         binding(r.checkout_attempt)!==r.stripe_session_id)return "session_conflict";
      if(fault==="review_write")throw Error();
      run("INSERT OR IGNORE INTO reviews(audit_id,observed_session_id,bound_attempt,bound_session_id,observed_amount,bound_amount,live_mode) VALUES(?,?,?,?,?,?,?)",
        r.id,s,r.checkout_attempt,r.stripe_session_id,amount,current.amount,+live);
      const claim=get("SELECT * FROM reviews WHERE audit_id=? AND observed_session_id=? AND bound_attempt=?",r.id,s,r.checkout_attempt);
      run("INSERT OR IGNORE INTO evidence VALUES(?,?,?,?,?,?,?)",r.id,s,r.checkout_attempt,intent,amount,+live,claim.resolved_at);
      const decided=get(`SELECT 1 FROM evidence e JOIN resolutions d ON e.rowid=d.evidence_id
        WHERE audit=? AND session=? AND attempt=? AND intent=? AND amount=? AND live=?`,
        r.id,s,r.checkout_attempt,intent,amount,+live);
      if(claim.resolved_at && !renewalPending(r.id) && (claim.observed_amount===amount || decided) && claim.bound_amount===current.amount &&
        !!claim.live_mode===live && (claim.bound_session_id===null || claim.bound_session_id===r.stripe_session_id))return "resolved";
      return r.is_paid?"possible_double_payment":"payment_review";
    }
    if(a.audit!==r.id)return "duplicate_binding";
    if(a.account!==account || !!a.live!==live)return "stripe_identity";
    if(a.amount!==amount)return "price_conflict";
    if(!r.checkout_attempt || (r.checkout_attempt===a.attempt)!==(r.stripe_session_id===s))return "session_conflict";
    const previous=get("SELECT * FROM payments WHERE session=?",s);
    if(previous)return kind==="pending" || (kind==="paid" && previous.intent===intent)?"duplicate":"terminal_conflict";
    if(kind!=="paid"){
      if(kind==="failed" && r.checkout_attempt===a.attempt){
        if(r.checkout_failed_intent && r.checkout_failed_intent!==intent)return "terminal_conflict";
        run("UPDATE quote_audits SET checkout_failed_intent=? WHERE id=?",intent,r.id);
      }
      fact(a.attempt,kind);
      return kind;
    }
    if(get("SELECT 1 FROM payments WHERE intent=?",intent))return "terminal_conflict";
    run("INSERT INTO payments VALUES(?,?,?,?)",s,a.attempt,intent,r.id);
    const granted=run("INSERT OR IGNORE INTO entitlements VALUES(?,?)",r.id,s).changes;
    if(fault==="after_entitlement")throw Error();
    if(!r.is_paid && !run("UPDATE quote_audits SET is_paid=1 WHERE id=?",r.id).changes)throw Error();
    const reason=!granted?"additional_payment":a.attempt===r.checkout_attempt?null:"superseded_paid";
    if(reason)run("INSERT INTO exceptions VALUES(?,?)",s,reason);
    return reason??"fulfilled";
  }
  function read(r,p,fault){
    const a=get("SELECT * FROM attempts JOIN bindings USING(attempt) WHERE session=?",p.p_session);
    if(!a || a.audit!==r.id || a.account!==p.p_account || !!a.live!==p.p_live || a.amount!==p.p_amount)return "conflict";
    if(p.p_action==="begin"){
      run("INSERT INTO checkout_reads VALUES(?,?)",p.p_check,a.attempt);
      return "started";
    }
    if(!["finish","pending"].includes(p.p_action) ||
       !run("DELETE FROM checkout_reads WHERE check_id=? AND attempt=?",p.p_check,a.attempt).changes)return "conflict";
    if(p.p_action==="pending"){
      const result=event(r,{...p,p_kind:"pending",p_intent:null},fault);
      if(!["pending","duplicate"].includes(result) || fault==="pending_rollback")throw Error();
    }
    return "finished";
  }
  function settleRead(r,p,fault){
    const held=get(`SELECT * FROM checkout_reads JOIN attempts USING(attempt) JOIN bindings USING(attempt)
      WHERE check_id=? AND session=?`,p.p_check,p.p_session);
    if(!held || held.audit!==r.id || held.account!==p.p_account || !!held.live!==p.p_live ||
       held.amount!==p.p_amount)return "conflict";
    const outcome=event(r,{...p,p_kind:"paid"},fault);
    if(!["duplicate","fulfilled","superseded_paid","additional_payment"].includes(outcome))return "conflict";
    if(fault==="before_read_cleanup" ||
       !get("SELECT 1 FROM payments WHERE session=? AND intent=? AND audit=?",p.p_session,p.p_intent,r.id) ||
       !get("SELECT 1 FROM entitlements WHERE audit=?",r.id) ||
       !run("DELETE FROM checkout_reads WHERE check_id=? AND attempt=?",p.p_check,held.attempt).changes)throw Error();
    return outcome;
  }
  function execute(name,p,fault){
    db.exec("BEGIN");
    try {
      const r=get("SELECT * FROM quote_audits WHERE id=?",p.p_audit);
      const handler={hvac_settle_checkout_read:settleRead,hvac_checkout_read:read,
        hvac_checkout_step:step,hvac_payment_event:event}[name];
      const result=r?handler(r,p,fault):"missing_report";
      db.exec("COMMIT");
      return result;
    } catch(e){db.exec("ROLLBACK");throw e;}
  }
  return {execute,adopt};
}
module.exports={ledgerFixture};
