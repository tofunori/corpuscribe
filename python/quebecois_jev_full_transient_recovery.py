"""Additive, explicitly reviewed 503/529 recovery; default is offline.

Existing plans, ledgers, sources and provider credentials are never modified.
Known transient replies require exact root call/status/raw-hash review. Unknown
transport or token usage on HTTP200 never permits a resend.
"""
from __future__ import annotations

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor,as_completed
from datetime import datetime,timezone
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sqlite3
import time
import uuid
from collections import deque
import threading

import quebecois_jev_full_recovery as inherited
import quebecois_jev_full as proposal
import quebecois_jev_full_run as full
import quebecois_jev_typesafe_run as direct
import quebecois_jev_run as shared

MODEL,ENDPOINT=direct.MODEL,direct.ENDPOINT
PLAN_FILE='jev-full-transient-recovery-plan.json'
LEDGER_SCHEMA='redaction-qc-jev-typesafe-full-transient-execution-v1'
NEW_RESERVATION_USD=Decimal('.01')
MAX_INPUT_TOKENS=65536
POLICY={'eligible_http_statuses':[503,529],'max_attempts_per_target':3,'workers_max':2,
    'requests_per_second_max':5,'backoff_seconds_by_http_status':{'503':5,'529':30},
    'new_reservation_usd':'0.01','model':MODEL,'endpoint':ENDPOINT,
    'input_usd_per_million':'0.042','output_usd_per_million':'0','max_input_tokens':MAX_INPUT_TOKENS,
    'documentary_max_calculated_request_cost_usd':'0.002752512',
    'new_errors_require_explicit_root_exact_call_review':True,'automatic_error_review':False,
    'retain_all_unknown_cost_reservations':True,'historical_reservations_unchanged':True,
    'retry_transport_or_unknown_200_usage':False}
RunBlocked,require,file_sha=shared.RunBlocked,shared.require,shared.file_sha
canonical,digest=proposal.canonical,proposal.digest
now=direct.now
ro,check_call,verify_accepted=inherited.ro,inherited.check_call,inherited.verify_accepted
spent_and_held,external_exposure=direct.spent_and_held,full.external_exposure
HISTORY_TABLES=('metadata','origin_metadata','reservations','calls','outcomes','annotations','reviews503')


def history_sha(db):
    h=hashlib.sha256()
    for table in HISTORY_TABLES:
        schema=db.execute("SELECT sql FROM sqlite_master WHERE name=? AND type='table'",(table,)).fetchone()
        require(schema is not None,'Missing inherited history table')
        h.update((canonical([table,schema[0]])+'\n').encode())
        names=[r[1]for r in db.execute(f'PRAGMA table_info({table})')]
        order=','.join('"'+c+'"'for c in names)
        for row in db.execute(f'SELECT * FROM {table} ORDER BY {order}'):
            values=[{'base64':base64.b64encode(v).decode()}if isinstance(v,bytes)else v for v in row]
            h.update((canonical(values)+'\n').encode())
    return h.hexdigest()


def eligible_error(call,reserved):
    value,usage=check_call(call)
    require(call['http_status']in POLICY['eligible_http_statuses']and call['transport_error']is None and bytes(call['raw']),
            'Only received nonempty HTTP503/529 may receive an exact root retry review')
    require(not isinstance(value,dict)or(value.get('model')in(None,MODEL)and 'answers'not in value
            and('usage'not in value or usage is not None)),'Transient reply has invalid usage/model/classification')
    if usage is not None:
        require(usage[0]<=MAX_INPUT_TOKENS and usage[2]<=Decimal(reserved),'Transient token usage/cost exceeds pinned cap/attempt reservation')


def review_fields(review):
    required=('call_id','target_id','response_sha256','http_status','approved','reviewed_by','reviewed_at','decision','reason')
    require(isinstance(review,dict)and all(k in review for k in required),'Incomplete exact transient review')
    require(review['approved']is True and review['reviewed_by']=='root'and review['http_status']in(503,529)
            and review['decision']=='retry_transient'and all(isinstance(review[k],str)and review[k].strip()
            for k in('call_id','target_id','response_sha256','reviewed_at','reason')),'Invalid root transient review')
    return {k:review[k]for k in required}


def inherited_review(db,call):
    # These events were already authorized under the immutable older policy.
    require(call['http_status']==503,'Inherited503 policy cannot authorize529')
    inherited.reviewed_503(db,call)


def reviewed_error(db,call):
    reservation=db.execute('SELECT reserved_usd FROM reservations WHERE call_id=?',(call['call_id'],)).fetchone()
    require(reservation is not None,'Reviewed error has no reservation')
    eligible_error(call,reservation[0])
    row=db.execute('SELECT review_json FROM reviews_errors WHERE call_id=?',(call['call_id'],)).fetchone()
    if row is None:
        inherited_review(db,call)
        return
    review=review_fields(json.loads(row[0]))
    require(all(review[k]==call[k]for k in('call_id','target_id','response_sha256','http_status')),'Root review does not identify exact transient reply')


def validate_origin(db,jobs,plan,consent):
    require(dict(db.execute('SELECT key,value FROM metadata'))==inherited.metadata_identity(plan,consent),'Inherited execution identity changed')
    inherited.verify_origin_copy(db,plan)
    by_id={j['target']['id']:j for j in jobs}
    counts={t:db.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0]for t in HISTORY_TABLES}
    require(counts['calls']==counts['reservations']==counts['outcomes'],'Origin contains a lost/incomplete attempt; no retry')
    required=[]
    by_target={}
    for r in db.execute('SELECT * FROM reservations ORDER BY target_id,attempt'):
        job=by_id.get(r['target_id']);ordinal=r['attempt']
        require(job and r['payload_sha256']==job['payload_sha256']and r['origin']in(0,1)
                and type(ordinal)is int and 1<=ordinal<=3 and Decimal(r['reserved_usd'])==(Decimal('.10')if r['origin']==1 else NEW_RESERVATION_USD),
                'Inherited reservation/source/ordinal differs')
        prior=by_target.get(r['target_id'])
        if ordinal==1:require(prior is None and r['retry_of']is None,'First inherited attempt has a parent')
        else:
            require(prior is not None and r['retry_of']==prior['call_id']and ordinal==prior['attempt']+1,'Inherited retry sequence differs')
            parent=db.execute('SELECT * FROM calls WHERE call_id=?',(r['retry_of'],)).fetchone()
            require(parent is not None,'Inherited retry parent absent');inherited_review(db,parent)
        by_target[r['target_id']]=r
        call=db.execute('SELECT * FROM calls WHERE call_id=?',(r['call_id'],)).fetchone()
        outcome=db.execute('SELECT status FROM outcomes WHERE call_id=?',(r['call_id'],)).fetchone()
        require(call is not None and outcome is not None and call['target_id']==r['target_id'],'Inherited call identity differs')
        check_call(call)
        if outcome[0]=='accepted':
            annotation=db.execute('SELECT * FROM annotations WHERE call_id=?',(call['call_id'],)).fetchone()
            require(annotation is not None,'Inherited success lacks annotation');verify_accepted(call,annotation,job,r['reserved_usd'])
        else:
            require(outcome[0]=='provider_error','Inherited rejected/uncertain reply forbids recovery')
            eligible_error(call,r['reserved_usd'])
            if call['http_status']==503 and db.execute('SELECT 1 FROM reviews503 WHERE call_id=?',(call['call_id'],)).fetchone():
                inherited_review(db,call)
            else:
                required.append({k:call[k]for k in('call_id','target_id','response_sha256','http_status')})
    require(counts['annotations']==db.execute("SELECT COUNT(*) FROM outcomes WHERE status='accepted'").fetchone()[0],
            'Inherited successful target population differs')
    for row in db.execute('SELECT call_id FROM reviews503'):
        call=db.execute('SELECT * FROM calls WHERE call_id=?',(row[0],)).fetchone()
        require(call is not None,'Orphan inherited review');inherited_review(db,call)
    return counts,sorted(required,key=lambda r:r['call_id'])


def proposed_plan(root,_verified=None):
    root=root.resolve()
    old,jobs,audit=inherited.preflight(root)if _verified is None else _verified
    consent,_=inherited.approval(root,old,'5')
    origin=inherited.execution_folder(root,old)/'ledger.sqlite'
    db=ro(origin)
    try:
        counts,required=validate_origin(db,jobs,old,consent);logical=history_sha(db)
    finally:db.close()
    signature={'source_plan_key':old['source_plan_key'],'source_signature':old['signature']['source_signature'],
        'origin_plan_key':old['key'],'origin_signature':old['signature'],'scope':'full_reviewed_transient_recovery',
        'origin_ledger_path':str(origin),'origin_ledger_sha256':file_sha(origin),'origin_history_sha256':logical,
        'origin_counts':counts,'origin_review_required_errors':required,'policy':POLICY,
        'pricing_proof':inherited.pricing_proof(root),'runner_sha256':file_sha(__file__),
        'inherited_runner_sha256':file_sha(inherited.__file__),'original_runner_sha256':file_sha(full.__file__),
        'original_preparer_sha256':file_sha(proposal.__file__),'direct_validation_sha256':file_sha(direct.__file__),
        'shared_validation_sha256':file_sha(shared.__file__)}
    key=digest(canonical(signature).encode())
    return {'key':key,'signature':signature,'source_plan_key':old['source_plan_key'],'origin_plan_key':old['key'],
        'targets':old['targets'],'documents':old['documents'],'decision_questions':old['decision_questions'],
        'jobs_path':old['jobs_path'],'execution':'not_started','api_calls':0,
        'reference_eligible':False,'scientific_truth_validated':False,'confidence_calibrated':False}


def prepare(root):
    root=root.resolve();require(not(root/PLAN_FILE).exists(),'Transient plan already exists; do not rewrite')
    plan=proposed_plan(root);folder=root/'jev-full-transient-recovery'/plan['key'];folder.mkdir(parents=True,exist_ok=False)
    text=json.dumps(plan,ensure_ascii=False,indent=2)+'\n';(folder/'plan.json').write_text(text);(root/PLAN_FILE).write_text(text)
    return plan


def preflight(root):
    root=root.resolve();verified=inherited.preflight(root);_,jobs,audit=verified
    plan=json.loads((root/PLAN_FILE).read_text())
    require(plan==proposed_plan(root,verified),'Transient policy/history/source/scripts/documentation changed')
    require(json.loads((root/'jev-full-transient-recovery'/plan['key']/'plan.json').read_text())==plan,'Saved transient plans differ')
    return plan,jobs,audit


def approval(root,plan,requested_budget):
    old=json.loads((root/inherited.PLAN_FILE).read_text());old_consent,bound=inherited.approval(root,old,requested_budget)
    transaction=json.loads((root/'transaction.json').read_text());consent=proposal.mapping_field(transaction,'transient_recovery_approval')
    require(consent.get('approved')is True and consent.get('approved_by')=='root'
        and consent.get('authorization_basis')=='existing_full_user_approval'
        and consent.get('scope')=='full_reviewed_transient_recovery'and consent.get('currency')=='USD'
        and consent.get('plan_key')==plan['key']and consent.get('source_plan_key')==plan['source_plan_key']
        and consent.get('origin_plan_key')==plan['origin_plan_key']and consent.get('policy_key')==digest(canonical(POLICY).encode())
        and consent.get('origin_ledger_sha256')==plan['signature']['origin_ledger_sha256']
        and consent.get('model')==MODEL and consent.get('endpoint')==ENDPOINT and type(consent.get('targets'))is int
        and consent['targets']==plan['targets']and isinstance(consent.get('approved_at'),str)and bool(consent['approved_at'].strip()),
        'Explicit root technical review/addendum under existing full authorization is absent')
    approved=shared.numeric_cost(consent.get('budget_usd'))
    require(approved is not None and 0<bound<=approved<=5,'Transient addendum exceeds inherited/user combined budget')
    reviews=consent.get('reviewed_error_calls');require(isinstance(reviews,list),'Exact root transient reviews absent')
    normalized=[review_fields(r)for r in reviews]
    require(len({r['call_id']for r in normalized})==len(normalized),'Repeated transient review call IDs')
    for failed in plan['signature']['origin_review_required_errors']:
        require(any(all(r[k]==failed[k]for k in failed)for r in normalized),'Inherited unreviewed error lacks exact root review')
    return consent,bound


def execution_folder(root,plan):return root/'jev-full-transient-recovery'/plan['key']/'execution'


def metadata_identity(plan,consent):
    return {'ledger_schema':LEDGER_SCHEMA,'plan_key':plan['key'],'signature':canonical(plan['signature']),
        'approval_core':canonical({k:v for k,v in consent.items()if k!='reviewed_error_calls'}),
        'runner_sha256':file_sha(__file__),'model':MODEL,'endpoint':ENDPOINT,'policy_key':digest(canonical(POLICY).encode()),
        'policy':canonical(POLICY),'origin_ledger_sha256':plan['signature']['origin_ledger_sha256'],
        'origin_history_sha256':plan['signature']['origin_history_sha256'],
        'billing_basis':'calculated_from_observed_tokens_not_invoice'}


def verify_origin_copy(db,plan):
    old=ro(plan['signature']['origin_ledger_path'])
    try:
        require(file_sha(plan['signature']['origin_ledger_path'])==plan['signature']['origin_ledger_sha256']
                and history_sha(old)==plan['signature']['origin_history_sha256'],'Frozen inherited journal changed')
        for table in HISTORY_TABLES:
            destination='origin_metadata'if table=='metadata'else'origin_ancestor_metadata'if table=='origin_metadata'else table
            names=[r[1]for r in old.execute(f'PRAGMA table_info({table})')]
            pk='key'if table in('metadata','origin_metadata')else'target_id'if table=='annotations'else'call_id'
            for row in old.execute(f'SELECT * FROM {table}'):
                got=db.execute('SELECT '+','.join(names)+f' FROM {destination} WHERE {pk}=?',(row[pk],)).fetchone()
                require(got is not None and tuple(got)==tuple(row),'Copied inherited row/raw/review/annotation changed')
            if table in('metadata','origin_metadata','reviews503'):
                require(db.execute(f'SELECT COUNT(*) FROM {destination}').fetchone()[0]==old.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0],
                        'Extra inherited metadata/review appeared')
        old_ids={r[0]for r in old.execute('SELECT call_id FROM reservations')}
        for row in db.execute('SELECT call_id,origin,reserved_usd FROM reservations'):
            if row['call_id']not in old_ids:
                require(row['origin']==0 and Decimal(row['reserved_usd'])==NEW_RESERVATION_USD,
                        'New attempt may not claim historical origin/reservation')
    finally:old.close()


def sync_reviews(db,consent):
    incoming={r['call_id']:review_fields(r)for r in consent['reviewed_error_calls']}
    saved=dict(db.execute('SELECT call_id,review_json FROM reviews_errors'))
    require(all(k in incoming and v==canonical(incoming[k])for k,v in saved.items()),'Saved root review changed/disappeared')
    db.execute('BEGIN IMMEDIATE')
    try:
        for cid,review in incoming.items():
            call=db.execute('SELECT * FROM calls WHERE call_id=?',(cid,)).fetchone()
            r=db.execute('SELECT reserved_usd FROM reservations WHERE call_id=?',(cid,)).fetchone()
            require(call is not None and r is not None and all(review[k]==call[k]for k in('call_id','target_id','response_sha256','http_status')),
                    'Root review does not match a received exact error')
            eligible_error(call,r[0]);db.execute('INSERT OR IGNORE INTO reviews_errors VALUES(?,?)',(cid,canonical(review)))
        db.commit()
    except BaseException:db.rollback();raise


def connect_ledger(path,plan,consent):
    db=sqlite3.connect(path,isolation_level=None);db.row_factory=sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON');db.execute('PRAGMA journal_mode=WAL');db.execute('PRAGMA synchronous=FULL')
    db.executescript("""
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS origin_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS origin_ancestor_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reservations(target_id TEXT NOT NULL,call_id TEXT PRIMARY KEY,payload_sha256 TEXT NOT NULL,
        reserved_usd TEXT NOT NULL,reserved_at TEXT NOT NULL,attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 3),
        retry_of TEXT REFERENCES calls(call_id),origin INTEGER NOT NULL,UNIQUE(target_id,attempt));
      CREATE TABLE IF NOT EXISTS calls(call_id TEXT PRIMARY KEY REFERENCES reservations(call_id),target_id TEXT NOT NULL,
        http_status INTEGER,seconds REAL NOT NULL,raw BLOB NOT NULL,response_sha256 TEXT NOT NULL,input_tokens INTEGER,
        output_tokens INTEGER,calculated_cost_usd TEXT,model TEXT,transport_error TEXT,received_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS outcomes(call_id TEXT PRIMARY KEY REFERENCES calls(call_id),status TEXT NOT NULL,reason TEXT NOT NULL,recorded_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS annotations(target_id TEXT PRIMARY KEY,call_id TEXT UNIQUE NOT NULL REFERENCES calls(call_id),
        article TEXT NOT NULL,payload_sha256 TEXT NOT NULL,model TEXT NOT NULL,target_json TEXT NOT NULL,result_json TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reviews503(call_id TEXT PRIMARY KEY REFERENCES calls(call_id),review_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reviews_errors(call_id TEXT PRIMARY KEY REFERENCES calls(call_id),review_json TEXT NOT NULL);
    """)
    old=None
    try:
        expected=metadata_identity(plan,consent);saved=dict(db.execute('SELECT key,value FROM metadata'))
        require(not saved or saved==expected,'Transient execution identity/addendum changed')
        if not saved:
            require(all(db.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0]==0 for t in('origin_metadata','origin_ancestor_metadata','reservations','calls','outcomes','annotations','reviews503','reviews_errors')),
                    'Unidentified transient journal is not empty')
            old=ro(plan['signature']['origin_ledger_path'])
            require(file_sha(plan['signature']['origin_ledger_path'])==plan['signature']['origin_ledger_sha256']and history_sha(old)==plan['signature']['origin_history_sha256'],
                    'Inherited journal changed before copy')
            db.execute('PRAGMA defer_foreign_keys=ON');db.execute('BEGIN IMMEDIATE')
            db.executemany('INSERT INTO metadata VALUES(?,?)',expected.items())
            for table in HISTORY_TABLES:
                destination='origin_metadata'if table=='metadata'else'origin_ancestor_metadata'if table=='origin_metadata'else table
                for row in old.execute(f'SELECT * FROM {table}'):
                    db.execute(f'INSERT INTO {destination} VALUES('+','.join('?'for _ in row)+')',tuple(row))
            db.commit()
        verify_origin_copy(db,plan);sync_reviews(db,consent);return db
    except BaseException:db.rollback();db.close();raise
    finally:
        if old is not None:old.close()


def settle(db,cid,job):
    call=db.execute('SELECT * FROM calls WHERE call_id=?',(cid,)).fetchone()
    reserved=db.execute('SELECT reserved_usd FROM reservations WHERE call_id=?',(cid,)).fetchone()[0]
    value,usage=check_call(call);result=None
    if usage is not None and(usage[0]>MAX_INPUT_TOKENS or usage[2]>Decimal(reserved)):
        status,reason='rejected','Observed context/cost exceeds pinned cap/attempt reserve'
    elif call['http_status']is not None and call['http_status']!=200:
        status,reason='provider_error','HTTP '+str(call['http_status'])+'; new exact root transient review required before retry'
    elif call['transport_error']is not None or usage is None:
        status,reason='uncertain','Transport/lost or unknown invalid usage; hold retained; no resend'
    else:
        try:result=direct.validate_response(value);status,reason='accepted',''
        except Exception as error:status,reason='rejected',str(error)if isinstance(error,RunBlocked)else'Invalid classification'
    db.execute('BEGIN IMMEDIATE')
    try:
        if status=='accepted':
            db.execute('INSERT INTO annotations VALUES(?,?,?,?,?,?,?,?)',(job['target']['id'],cid,job['target']['article'],job['payload_sha256'],MODEL,canonical(job['target']),canonical(result),now()))
        db.execute('INSERT INTO outcomes VALUES(?,?,?,?)',(cid,status,reason,now()));db.commit()
    except BaseException:db.rollback();raise
    return status


def save_reply(db,cid,job,reply):
    status,raw,error,seconds=reply;value,usage,model=inherited.parsed_reply({'raw':raw})
    a,b,cost=usage if usage is not None else(None,None,None)
    db.execute('BEGIN IMMEDIATE')
    try:
        db.execute('INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(cid,job['target']['id'],status,seconds,raw,digest(raw),a,b,str(cost)if cost is not None else None,model,error,now()));db.commit()
    except BaseException:db.rollback();raise
    return settle(db,cid,job)


def reconcile(db,jobs,plan=None):
    if plan is not None:verify_origin_copy(db,plan)
    by_id={j['target']['id']:j for j in jobs}
    for r in db.execute('SELECT * FROM reservations ORDER BY target_id,attempt').fetchall():
        job=by_id.get(r['target_id']);require(job and r['payload_sha256']==job['payload_sha256'],'Transient source/job identity differs')
        require(r['origin']in(0,1)and type(r['attempt'])is int and 1<=r['attempt']<=3
                and Decimal(r['reserved_usd'])==(Decimal('.10')if r['origin']==1 else NEW_RESERVATION_USD),'Historical reserve/ordinal changed')
        if r['attempt']==1:require(r['retry_of']is None,'First attempt has retry parent')
        else:
            parent=db.execute('SELECT r.target_id,r.attempt,c.* FROM reservations r JOIN calls c ON c.call_id=r.call_id WHERE r.call_id=?',(r['retry_of'],)).fetchone()
            require(parent is not None and parent['target_id']==r['target_id']and parent['attempt']==r['attempt']-1,'Transient retry parent/ordinal differs')
            reviewed_error(db,parent)
        call=db.execute('SELECT * FROM calls WHERE call_id=?',(r['call_id'],)).fetchone()
        require(call is not None,'Durable attempt without reply is uncertain; never resend');require(call['target_id']==r['target_id'],'Call/reservation target differs')
        check_call(call);outcome=db.execute('SELECT status FROM outcomes WHERE call_id=?',(r['call_id'],)).fetchone()
        if outcome is None:
            settle(db,r['call_id'],job);outcome=db.execute('SELECT status FROM outcomes WHERE call_id=?',(r['call_id'],)).fetchone()
        if outcome[0]=='accepted':
            a=db.execute('SELECT * FROM annotations WHERE call_id=?',(r['call_id'],)).fetchone()
            require(a is not None,'Accepted transient attempt lacks annotation');verify_accepted(call,a,job,r['reserved_usd'])
        else:
            require(outcome[0]=='provider_error','Rejected/uncertain reply forbids transient recovery');reviewed_error(db,call)
    require(db.execute('SELECT COUNT(*) FROM calls').fetchone()[0]==db.execute('SELECT COUNT(*) FROM reservations').fetchone()[0],
            'Orphan/lost transient attempts')
    require(db.execute('SELECT COUNT(*) FROM annotations').fetchone()[0]==db.execute("SELECT COUNT(*) FROM outcomes WHERE status='accepted'").fetchone()[0],
            'Successful call/annotation population differs')
    for table,key in(('reservations','call_id'),('calls','call_id'),('outcomes','call_id'),('annotations','target_id'),('annotations','call_id')):
        count,unique=db.execute(f'SELECT COUNT(*),COUNT(DISTINCT {key}) FROM {table}').fetchone()
        require(count==unique,'Duplicate transient call or successful target identity')
    for row in db.execute('SELECT call_id FROM reviews_errors'):
        call=db.execute('SELECT * FROM calls WHERE call_id=?',(row[0],)).fetchone();require(call is not None,'Orphan root error review');reviewed_error(db,call)


def attempt_for(db,job):
    r=db.execute('SELECT r.attempt,c.* FROM reservations r LEFT JOIN calls c ON c.call_id=r.call_id WHERE r.target_id=? ORDER BY r.attempt DESC LIMIT 1',(job['target']['id'],)).fetchone()
    if r is None:return 1,None,0.0
    require(r['call_id']is not None,'Lost reply cannot be retried');reviewed_error(db,r);require(r['attempt']<3,'Three total attempts reached')
    stamp=datetime.fromisoformat(r['received_at']);require(stamp.tzinfo is not None,'Transient reply timestamp has no timezone')
    wait=max(0,POLICY['backoff_seconds_by_http_status'][str(r['http_status'])]-(datetime.now(timezone.utc)-stamp).total_seconds())
    return r['attempt']+1,r['call_id'],wait


def report(db,plan,budget,audit,status,external):
    value=full.report(db,plan,budget,audit,status,external)
    rows=list(db.execute('SELECT c.*,r.reserved_usd FROM calls c JOIN reservations r ON r.call_id=c.call_id WHERE c.http_status IN(503,529)'))
    reviewed=[]
    for row in rows:
        try:reviewed_error(db,row);reviewed.append(row)
        except RunBlocked:pass
    breakdown={str(code):{'calls':sum(r['http_status']==code for r in reviewed),
        'unknown_cost_holds_usd':str(sum((Decimal(r['reserved_usd'])for r in reviewed if r['http_status']==code and r['calculated_cost_usd']is None),Decimal(0)))}for code in(503,529)}
    held=sum((Decimal(r['reserved_usd'])for r in reviewed if r['calculated_cost_usd']is None),Decimal(0))
    value.update(recoveryPolicyKey=digest(canonical(POLICY).encode()),transientRecoveryPolicyKey=digest(canonical(POLICY).encode()),
        reviewed_error_http_status_counts={str(code):breakdown[str(code)]['calls']for code in(503,529)},
        source_plan_key=plan['source_plan_key'],origin_plan_key=plan['origin_plan_key'],
        origin_ledger_sha256=plan['signature']['origin_ledger_sha256'],origin_history_sha256=plan['signature']['origin_history_sha256'],
        retained_reviewed_error_calls=len(reviewed),retained_reviewed_error_holds_usd=str(held),retained_reviewed_errors_by_http_status=breakdown,
        attempts_by_ordinal=dict(db.execute('SELECT attempt,COUNT(*) FROM reservations GROUP BY attempt')),
        new_reservation_usd=str(NEW_RESERVATION_USD),successful_targets_are_unique=True,known_costs_counted_once=True,
        pricing_proof=plan['signature']['pricing_proof'])
    value['limits']=[s for s in value['limits']if 'automatic resends'not in s]+[
        'Each new received HTTP503/529 requires its own exact root review; transport/unknown200/schema errors never permit a retry.',
        'Inherited503 reviews retain their original policy;529 is reported separately, with30s minimum backoff.']
    return value


class RequestPacer:
    """At most five actual transport starts in any rolling second."""
    def __init__(self):
        self.started=deque()
        self.lock=threading.Lock()

    def wait(self,size):
        require(1<=size<=POLICY['workers_max'],'Invalid paced lot')
        while True:
            current=time.monotonic()
            while self.started and self.started[0]<=current-1:
                self.started.popleft()
            overflow=len(self.started)+size-POLICY['requests_per_second_max']
            if overflow<=0:return
            time.sleep(max(0.001,self.started[overflow-1]+1-current))

    def record(self,size):
        with self.lock:
            self.wait(size)
            stamp=time.monotonic()
            self.started.extend([stamp]*size)

    def perform(self,transport,job,key):
        def paced_transport(payload,credential):
            self.record(1)
            return transport(payload,credential)
        return full.perform_request(paced_transport,job,key)


def run(root,budget='5',credential_file=None,max_calls=None,workers=2,transport=None,checkpoint=200):
    root=root.resolve()
    require(type(workers)is int and 1<=workers<=POLICY['workers_max'],'Transient workers must be1..2')
    require(max_calls is None or type(max_calls)is int and max_calls>0,'Invalid recovery call limit')
    require(type(checkpoint)is int and checkpoint>=100,'Checkpoint must be at least100 calls')
    plan,jobs,audit=preflight(root);consent,bound=approval(root,plan,budget)
    folder=execution_folder(root,plan);transport=transport or direct.http_post
    with shared.serialized(folder):
        db=connect_ledger(folder/'ledger.sqlite',plan,consent)
        try:
            external=external_exposure(root,plan)
            try:
                reconcile(db,jobs,plan)
            except RunBlocked:
                value=report(db,plan,bound,audit,'blocked_existing_transient_ledger',external)
                full.write_report(folder,value,db);return value
            done={r[0]for r in db.execute('SELECT target_id FROM annotations')}
            pending=[j for j in jobs if j['target']['id']not in done]
            key=direct.credentials(credential_file)
            calculated,held=spent_and_held(db);sent,last,status=0,0,'complete';offset=0;next_lot=time.monotonic();pacer=RequestPacer()
            with ThreadPoolExecutor(max_workers=workers)as executor:
                while offset<len(pending):
                    if max_calls is not None and sent>=max_calls:
                        status='paused_after_call_limit';break
                    current,current_bound=approval(root,plan,budget)
                    require(current==consent and current_bound==bound,'Recovery approval changed during run')
                    slots=int((bound-calculated-held-sum(external))/NEW_RESERVATION_USD)
                    if slots<1:status='stopped_combined_budget';break
                    size=min(workers,slots,len(pending)-offset,max_calls-sent if max_calls is not None else workers)
                    lot=pending[offset:offset+size]
                    try:
                        attempts=[attempt_for(db,j)for j in lot]
                    except RunBlocked:
                        status='stopped_attempt_policy';break
                    wait=max([max(0,next_lot-time.monotonic())]+[a[2]for a in attempts])
                    if wait:time.sleep(wait)
                    pacer.wait(len(lot))
                    db.execute('BEGIN IMMEDIATE')
                    try:
                        require(calculated+held+sum(external)+NEW_RESERVATION_USD*len(lot)<=bound,'Recovery lot would exceed shared budget')
                        records=[]
                        for job,(ordinal,parent,_)in zip(lot,attempts):
                            cid=uuid.uuid4().hex
                            db.execute('INSERT INTO reservations VALUES(?,?,?,?,?,?,?,?)',(job['target']['id'],cid,job['payload_sha256'],str(NEW_RESERVATION_USD),now(),ordinal,parent,0));records.append((cid,job))
                        db.commit()
                    except BaseException:
                        db.rollback();raise
                    held+=NEW_RESERVATION_USD*len(records);next_lot=time.monotonic()+len(records)/POLICY['requests_per_second_max']
                    futures={executor.submit(pacer.perform,transport,job,key):(cid,job)for cid,job in records};failed=None
                    for future in as_completed(futures):
                        cid,job=futures[future];outcome=save_reply(db,cid,job,future.result());sent+=1
                        raw_cost=db.execute('SELECT calculated_cost_usd FROM calls WHERE call_id=?',(cid,)).fetchone()[0]
                        if raw_cost is not None:calculated+=Decimal(raw_cost);held-=NEW_RESERVATION_USD
                        if outcome!='accepted':
                            failed=failed or outcome
                    offset+=len(lot)
                    if failed:status='stopped_'+failed;break
                    if sent-last>=checkpoint:
                        value=report(db,plan,bound,audit,'running',external);full.write_report(folder,value,db)
                        print(canonical({'progress':value['accepted_annotations'],'targets':plan['targets'],'calculated_cost_usd':value['calculated_cost_usd']}),flush=True);last=sent
            if status=='complete':
                try:
                    _,_,audit=preflight(root);reconcile(db,jobs,plan)
                except Exception:
                    status='stopped_final_verification'
            value=report(db,plan,bound,audit,status,external_exposure(root,plan))
            full.write_report(folder,value,db,export=status not in('stopped_final_verification','blocked_existing_transient_ledger'))
            return value
        finally:
            db.close()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('transaction_directory',type=Path)
    parser.add_argument('--prepare',action='store_true');parser.add_argument('--run',action='store_true')
    parser.add_argument('--budget',default='5');parser.add_argument('--credential-file',type=Path)
    parser.add_argument('--max-calls',type=int);parser.add_argument('--workers',type=int,default=2);parser.add_argument('--checkpoint',type=int,default=200)
    args=parser.parse_args()
    try:
        require(not(args.prepare and args.run),'Prepare and run are separate actions')
        if args.prepare:value=prepare(args.transaction_directory)
        elif args.run:value=run(args.transaction_directory,args.budget,args.credential_file,args.max_calls,args.workers,checkpoint=args.checkpoint)
        else:
            plan,jobs,audit=preflight(args.transaction_directory)
            value={'status':'verified_unexecuted_transient_recovery','plan_key':plan['key'],'targets':len(jobs),'source_verification':audit,'api_calls':0}
        print(json.dumps(value,ensure_ascii=False,indent=2))
        return 0 if value.get('status')in(None,'complete','paused_after_call_limit','verified_unexecuted_transient_recovery') else 2
    except Exception as error:
        print(json.dumps({'status':'blocked','reason':str(error)if isinstance(error,RunBlocked)else type(error).__name__}));return 2


if __name__=='__main__':raise SystemExit(main())
