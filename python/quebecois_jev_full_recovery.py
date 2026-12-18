"""Explicitly reviewed HTTP503 recovery in a new, source-bound full ledger.

Historical files are read-only. Default CLI is offline. A retry additionally
requires a durable exact-call/raw-hash review; transport loss is never retried.
"""
from __future__ import annotations

import argparse
import base64
from collections import deque
from concurrent.futures import ThreadPoolExecutor,as_completed
from datetime import datetime,timezone
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sqlite3
import threading
import time
import uuid

import quebecois_jev_full as proposal
import quebecois_jev_full_run as full
import quebecois_jev_typesafe_run as direct
import quebecois_jev_run as shared

MODEL,ENDPOINT = direct.MODEL,direct.ENDPOINT
NEW_RESERVATION_USD = Decimal('0.01')
MAX_INPUT_TOKENS = 65536
PLAN_FILE = 'jev-full-recovery-plan.json'
LEDGER_SCHEMA = 'redaction-qc-jev-typesafe-full-recovery-v1'
KNOWN_503_SHA256 = 'fb37ff97474d3dd7dacdc9e244bd1786b1f15ff8f2b0a5d6fd4d0f0c34dc295e'
POLICY = {'eligible_http_status':503,'max_attempts_per_target':3,'workers_max':4,
          'requests_per_second_max':10,'backoff_seconds':5,'new_reservation_usd':'0.01',
          'model':MODEL,'endpoint':ENDPOINT,'input_usd_per_million':'0.042','output_usd_per_million':'0',
          'max_input_tokens':MAX_INPUT_TOKENS,'documentary_max_calculated_request_cost_usd':'0.002752512',
          'new_503_requires_exact_call_review':True,'pre_reviewed_exact_503_sha256':KNOWN_503_SHA256,
          'retry_transport_or_unknown_200_usage':False,
          'retain_all_unknown_cost_reservations':True,'historical_reservations_unchanged':True}
RunBlocked,require,file_sha = shared.RunBlocked,shared.require,shared.file_sha
canonical,digest = proposal.canonical,proposal.digest
now = direct.now
spent_and_held,external_exposure = direct.spent_and_held,full.external_exposure
HISTORY_TABLES = ('metadata','reservations','calls','outcomes','annotations')


def ro(path):
    db=sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro',uri=True)
    db.row_factory=sqlite3.Row
    return db


def history_sha(db):
    h=hashlib.sha256()
    for table in HISTORY_TABLES:
        schema=db.execute("SELECT sql FROM sqlite_master WHERE name=? AND type='table'",(table,)).fetchone()
        require(schema is not None,'Missing origin history table')
        h.update((canonical([table,schema[0]])+'\n').encode())
        columns=[r[1]for r in db.execute(f'PRAGMA table_info({table})')]
        order=','.join('"'+c+'"'for c in columns)
        for row in db.execute(f'SELECT * FROM {table} ORDER BY {order}'):
            values=[{'base64':base64.b64encode(v).decode()}if isinstance(v,bytes)else v for v in row]
            h.update((canonical(values)+'\n').encode())
    return h.hexdigest()


def pricing_proof(root):
    path=root/'review'/'official-models.json'
    docs=json.loads(path.read_text())
    meta,md=docs.get('metadata',{}),docs.get('markdown','')
    require(meta.get('statusCode')==200 and meta.get('sourceURL') in {'https://docs.typesafe.ai/models','https://docs.typesafe.ai/models.md'},'Primary pricing/context documentation absent')
    require(all(s in md for s in ('jev-1.13.0','$0.042','64k tokens per request','Output tokens are free')),'Pinned documentary price/context proof changed')
    return {'path':str(path.resolve()),'sha256':file_sha(path),'source_url':meta['sourceURL'],
            'cached_at':meta.get('cachedAt'),'cache_state':meta.get('cacheState')}


def parsed_reply(row):
    try:
        value=json.loads(bytes(row['raw']))
        usage=direct.token_usage(value)
        model=value.get('model')if isinstance(value,dict)and isinstance(value.get('model'),str)else None
    except Exception:
        value,usage,model=None,None,None
    return value,usage,model


def check_call(row):
    require(digest(bytes(row['raw']))==row['response_sha256'],'Raw response checksum differs')
    value,usage,model=parsed_reply(row)
    expected=(usage[0],usage[1],str(usage[2]))if usage is not None else(None,None,None)
    require(expected==(row['input_tokens'],row['output_tokens'],row['calculated_cost_usd'])and model==row['model'],
            'Saved usage/model/cost differs from raw')
    return value,usage


def eligible_503(row):
    value,usage=check_call(row)
    require(row['http_status']==503 and row['transport_error'] is None and bytes(row['raw']),
            'Only a received nonempty HTTP503 reply is reviewable for retry')
    require(not isinstance(value,dict)or value.get('model')in(None,MODEL),'HTTP503 contains a different model')
    require(not isinstance(value,dict)or 'usage'not in value or usage is not None,'HTTP503 contains invalid token usage')
    require(not isinstance(value,dict)or 'answers'not in value,'HTTP503 with decision answers requires separate review; no retry')
    if usage is not None:
        require(usage[0]<=MAX_INPUT_TOKENS and usage[2]<=NEW_RESERVATION_USD,
                'HTTP503 observed usage exceeds pinned cap/future reservation; no retry')


def verify_accepted(call,annotation,job,reserved):
    value,usage=check_call(call)
    require(call['http_status']==200 and call['transport_error'] is None and usage is not None,
            'Accepted reply has missing usage or non-success status')
    require(usage[0]<=MAX_INPUT_TOKENS and usage[2]<=Decimal(reserved),'Observed usage/cost exceeds pinned cap/reservation')
    result=direct.validate_response(value)
    require(annotation['call_id']==call['call_id'] and annotation['target_id']==call['target_id']==job['target']['id']
            and annotation['article']==job['target']['article'] and annotation['model']==call['model']==MODEL
            and annotation['payload_sha256']==job['payload_sha256'] and annotation['target_json']==canonical(job['target'])
            and annotation['result_json']==canonical(result),'Accepted annotation differs from source job/raw classification')


def validate_origin(db,jobs,plan,consent):
    require(dict(db.execute('SELECT key,value FROM metadata'))==full.metadata_identity(plan,consent),'Origin execution identity changed')
    by_id={j['target']['id']:j for j in jobs}
    counts={t:db.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0]for t in HISTORY_TABLES if t!='metadata'}
    require(counts['calls']==counts['reservations']==counts['outcomes'],'Origin contains a lost/incomplete attempt; no recovery')
    bad=[]
    for reservation in db.execute('SELECT * FROM reservations'):
        job=by_id.get(reservation['target_id'])
        require(job and reservation['payload_sha256']==job['payload_sha256']and Decimal(reservation['reserved_usd'])==direct.RESERVATION_USD,'Origin reservation identity differs')
        call=db.execute('SELECT * FROM calls WHERE call_id=?',(reservation['call_id'],)).fetchone()
        outcome=db.execute('SELECT * FROM outcomes WHERE call_id=?',(reservation['call_id'],)).fetchone()
        require(call and outcome and call['target_id']==reservation['target_id'],'Origin call/outcome identity differs')
        check_call(call)
        if outcome['status']=='accepted':
            annotation=db.execute('SELECT * FROM annotations WHERE call_id=?',(call['call_id'],)).fetchone()
            require(annotation is not None,'Origin accepted annotation absent')
            verify_accepted(call,annotation,job,reservation['reserved_usd'])
        else:
            require(outcome['status']=='provider_error','Origin non503/uncertain/rejected attempt blocks recovery')
            eligible_503(call)
            bad.append({'call_id':call['call_id'],'target_id':call['target_id'],'response_sha256':call['response_sha256'],'http_status':503})
    require(counts['annotations']==db.execute("SELECT COUNT(*) FROM outcomes WHERE status='accepted'").fetchone()[0],
            'Origin annotation population differs')
    return counts,bad


def proposed_plan(root):
    root=root.resolve()
    source,jobs,audit=full.preflight(root)
    consent,_=full.approval(root,source,'5')
    origin=full.execution_folder(root,source)/'ledger.sqlite'
    db=ro(origin)
    try:
        counts,bad=validate_origin(db,jobs,source,consent)
        origin_logical=history_sha(db)
    finally:
        db.close()
    signature={'source_plan_key':source['key'],'source_signature':source['signature'],'scope':'full_reviewed_503_recovery',
        'origin_ledger_path':str(origin),'origin_ledger_sha256':file_sha(origin),'origin_history_sha256':origin_logical,
        'origin_counts':counts,'origin_review_required_503':sorted(bad,key=lambda r:r['call_id']),
        'policy':POLICY,'pricing_proof':pricing_proof(root),'runner_sha256':file_sha(__file__),
        'original_runner_sha256':file_sha(full.__file__),'original_preparer_sha256':file_sha(proposal.__file__),
        'direct_validation_sha256':file_sha(direct.__file__),'shared_validation_sha256':file_sha(shared.__file__)}
    key=digest(canonical(signature).encode())
    return {'key':key,'signature':signature,'source_plan_key':source['key'],'targets':source['targets'],'documents':source['documents'],
        'decision_questions':source['decision_questions'],'jobs_path':source['jobs_path'],'execution':'not_started','api_calls':0,
        'reference_eligible':False,'scientific_truth_validated':False,'confidence_calibrated':False}


def prepare(root):
    root=root.resolve()
    require(not(root/PLAN_FILE).exists(),'Recovery plan already exists; inspect before rewriting')
    plan=proposed_plan(root)
    folder=root/'jev-full-recovery'/plan['key']
    folder.mkdir(parents=True,exist_ok=False)
    text=json.dumps(plan,ensure_ascii=False,indent=2)+'\n'
    (folder/'plan.json').write_text(text)
    (root/PLAN_FILE).write_text(text)
    return plan


def preflight(root):
    root=root.resolve()
    source,jobs,audit=full.preflight(root)
    plan=json.loads((root/PLAN_FILE).read_text())
    require(plan==proposed_plan(root),'Recovery signature/origin/policy/scripts/pricing changed')
    require(json.loads((root/'jev-full-recovery'/plan['key']/'plan.json').read_text())==plan,'Saved recovery plans differ')
    return plan,jobs,audit


def review_fields(review):
    required=('call_id','target_id','response_sha256','http_status','approved','reviewed_by','reviewed_at','decision','reason')
    require(isinstance(review,dict)and all(k in review for k in required),'Incomplete explicit HTTP503 review')
    require(review['approved']is True and review['http_status']==503 and review['decision']=='retry_503'
            and review['reviewed_by']in('root','user','independent_reviewer','signed_policy')
            and all(isinstance(review[k],str)and review[k].strip()for k in ('call_id','target_id','response_sha256','reviewed_at','reason')),
            'Invalid explicit HTTP503 review')
    result={k:review[k]for k in required}
    if review['reviewed_by']=='signed_policy':
        require(review.get('policy_key')==digest(canonical(POLICY).encode())
                and review['response_sha256']==KNOWN_503_SHA256 and isinstance(review.get('source_review_call_id'),str)
                and bool(review['source_review_call_id']),'Invalid pre-reviewed exact503 policy event')
        result.update(policy_key=review['policy_key'],source_review_call_id=review['source_review_call_id'])
    return result


def approval(root,plan,requested_budget):
    source=json.loads((root/proposal.PLAN_FILE).read_text())
    original,budget=full.approval(root,source,requested_budget)
    transaction=json.loads((root/'transaction.json').read_text())
    consent=proposal.mapping_field(transaction,'recovery_approval')
    require(consent.get('approved')is True and consent.get('approved_by')=='user'and consent.get('scope')=='full_reviewed_503_recovery'
            and consent.get('currency')=='USD'and consent.get('plan_key')==plan['key']
            and consent.get('source_plan_key')==source['key']and consent.get('policy_key')==digest(canonical(POLICY).encode())
            and consent.get('origin_ledger_sha256')==plan['signature']['origin_ledger_sha256']
            and consent.get('model')==MODEL and consent.get('endpoint')==ENDPOINT and consent.get('targets')==plan['targets']
            and isinstance(consent.get('approved_at'),str)and bool(consent['approved_at'].strip()),
            'Durable source/policy/origin-bound recovery addendum is absent')
    approved=shared.numeric_cost(consent.get('budget_usd'))
    require(approved is not None and Decimal(0)<budget<=approved<=Decimal('5'),'Recovery budget exceeds original combined bound')
    reviews=consent.get('reviewed_503_calls')
    require(isinstance(reviews,list),'Exact HTTP503 call reviews absent')
    normalized=[review_fields(r)for r in reviews]
    require(len({r['call_id']for r in normalized})==len(normalized),'Repeated HTTP503 review IDs')
    for failed in plan['signature']['origin_review_required_503']:
        require(any(all(r[k]==failed[k]for k in failed)for r in normalized),'Origin503 is not explicitly reviewed')
    return consent,budget


def execution_folder(root,plan):
    return root/'jev-full-recovery'/plan['key']/'execution'


def metadata_identity(plan,consent):
    core={k:v for k,v in consent.items()if k!='reviewed_503_calls'}
    return {'ledger_schema':LEDGER_SCHEMA,'plan_key':plan['key'],'signature':canonical(plan['signature']),
        'approval_core':canonical(core),'runner_sha256':file_sha(__file__),'model':MODEL,'endpoint':ENDPOINT,
        'policy_key':digest(canonical(POLICY).encode()),'policy':canonical(POLICY),
        'origin_ledger_sha256':plan['signature']['origin_ledger_sha256'],'origin_history_sha256':plan['signature']['origin_history_sha256'],
        'billing_basis':'calculated_from_observed_tokens_not_invoice'}


def verify_origin_copy(db,plan):
    old=ro(plan['signature']['origin_ledger_path'])
    try:
        require(file_sha(plan['signature']['origin_ledger_path'])==plan['signature']['origin_ledger_sha256']and history_sha(old)==plan['signature']['origin_history_sha256'],'Original history changed')
        require(dict(db.execute('SELECT key,value FROM origin_metadata'))==dict(old.execute('SELECT key,value FROM metadata')),'Copied original metadata differs')
        for table in ('reservations','calls','outcomes','annotations'):
            columns=[r[1]for r in old.execute(f'PRAGMA table_info({table})')]
            pk='target_id'if table in ('reservations','annotations')else'call_id'
            if table=='reservations':
                pk='call_id'
            for row in old.execute(f'SELECT * FROM {table}'):
                actual=db.execute('SELECT '+','.join(columns)+f' FROM {table} WHERE {pk}=?',(row[pk],)).fetchone()
                require(actual is not None and tuple(actual)==tuple(row),'Historical row/raw/annotation was altered')
                if table=='reservations':
                    extra=db.execute('SELECT attempt,retry_of,origin FROM reservations WHERE call_id=?',(row['call_id'],)).fetchone()
                    require(tuple(extra)==(1,None,1),'Original attempt identity differs')
    finally:
        old.close()


def sync_reviews(db,consent):
    incoming={r['call_id']:review_fields(r)for r in consent['reviewed_503_calls']}
    saved={row[0]:row[1]for row in db.execute('SELECT call_id,review_json FROM reviews503')}
    require(all((json.loads(v).get('reviewed_by')=='signed_policy')or(k in incoming and v==canonical(incoming[k]))for k,v in saved.items()),'A previously saved503 review changed or disappeared')
    db.execute('BEGIN IMMEDIATE')
    try:
        for call_id,review in incoming.items():
            call=db.execute('SELECT * FROM calls WHERE call_id=?',(call_id,)).fetchone()
            require(call is not None and call['target_id']==review['target_id']and call['response_sha256']==review['response_sha256'],
                    '503 review does not identify an existing exact raw reply')
            eligible_503(call)
            db.execute('INSERT OR IGNORE INTO reviews503 VALUES(?,?)',(call_id,canonical(review)))
        db.commit()
    except BaseException:
        db.rollback()
        raise


def connect_ledger(path,plan,consent):
    db=sqlite3.connect(path,isolation_level=None)
    db.row_factory=sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON');db.execute('PRAGMA journal_mode=WAL');db.execute('PRAGMA synchronous=FULL')
    db.executescript("""
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS origin_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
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
    """)
    old=None
    try:
        expected=metadata_identity(plan,consent)
        saved=dict(db.execute('SELECT key,value FROM metadata'))
        require(not saved or saved==expected,'Recovery identity/approval core/policy changed')
        if not saved:
            require(all(db.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0]==0 for t in ('origin_metadata','reservations','calls','outcomes','annotations','reviews503')),'Unidentified recovery history is not empty')
            old=ro(plan['signature']['origin_ledger_path'])
            require(file_sha(plan['signature']['origin_ledger_path'])==plan['signature']['origin_ledger_sha256']and history_sha(old)==plan['signature']['origin_history_sha256'],'Original source ledger changed')
            db.execute('BEGIN IMMEDIATE')
            db.executemany('INSERT INTO metadata VALUES(?,?)',expected.items())
            db.executemany('INSERT INTO origin_metadata VALUES(?,?)',[tuple(r)for r in old.execute('SELECT * FROM metadata')])
            for r in old.execute('SELECT * FROM reservations'):
                db.execute('INSERT INTO reservations VALUES(?,?,?,?,?,?,?,?)',tuple(r)+(1,None,1))
            for table in ('calls','outcomes','annotations'):
                for r in old.execute(f'SELECT * FROM {table}'):
                    db.execute(f'INSERT INTO {table} VALUES('+','.join('?'for _ in r)+')',tuple(r))
            db.commit()
        verify_origin_copy(db,plan)
        sync_reviews(db,consent)
        return db
    except BaseException:
        db.rollback();db.close();raise
    finally:
        if old is not None:old.close()


def reviewed_503(db,call):
    eligible_503(call)
    row=db.execute('SELECT review_json FROM reviews503 WHERE call_id=?',(call['call_id'],)).fetchone()
    require(row is not None,'Received503 has no explicit exact-call review; no next lot/retry')
    review=review_fields(json.loads(row[0]))
    require(review['call_id']==call['call_id']and review['target_id']==call['target_id']and review['response_sha256']==call['response_sha256'],'503 review/raw identity differs')
    if review['reviewed_by']=='signed_policy':
        source=db.execute('SELECT review_json FROM reviews503 WHERE call_id=?',(review['source_review_call_id'],)).fetchone()
        require(source is not None and json.loads(source[0]).get('reviewed_by')!='signed_policy'
                and json.loads(source[0]).get('response_sha256')==KNOWN_503_SHA256,'Pre-reviewed503 policy has no explicit original source review')


def auto_review_exact_503(db,call):
    """Append a policy event only for the exact already-reviewed raw bytes."""
    try:
        eligible_503(call)
    except RunBlocked:
        return False
    if call['response_sha256']!=KNOWN_503_SHA256:return False
    existing=db.execute('SELECT 1 FROM reviews503 WHERE call_id=?',(call['call_id'],)).fetchone()
    if existing:
        reviewed_503(db,call);return True
    sources=[json.loads(r[0])for r in db.execute('SELECT review_json FROM reviews503')]
    original=next((r for r in sources if r['response_sha256']==KNOWN_503_SHA256 and r['reviewed_by']!='signed_policy'),None)
    require(original is not None,'Exact503 has no explicit root-reviewed source event')
    event=review_fields({'call_id':call['call_id'],'target_id':call['target_id'],'response_sha256':call['response_sha256'],
        'http_status':503,'approved':True,'reviewed_by':'signed_policy','reviewed_at':now(),'decision':'retry_503',
        'reason':'Exact rawSHA matches root-reviewed upstream failure under pinned recovery policy; unknown charge hold retained',
        'policy_key':digest(canonical(POLICY).encode()),'source_review_call_id':original['call_id']})
    db.execute('BEGIN IMMEDIATE')
    try:
        db.execute('INSERT INTO reviews503 VALUES(?,?)',(call['call_id'],canonical(event)));db.commit()
    except BaseException:
        db.rollback();raise
    return True


def settle(db,call_id,job):
    call=db.execute('SELECT * FROM calls WHERE call_id=?',(call_id,)).fetchone()
    reservation=db.execute('SELECT reserved_usd FROM reservations WHERE call_id=?',(call_id,)).fetchone()
    value,usage=check_call(call)
    result=None
    if usage is not None and (usage[0]>MAX_INPUT_TOKENS or usage[2]>Decimal(reservation[0])):
        status,reason='rejected','Observed price/context/cost exceeds this attempt reservation'
    elif call['http_status']!=200 and call['http_status']is not None:
        status,reason='provider_error','HTTP '+str(call['http_status'])+'; no retry without eligible explicit503 review'
    elif call['transport_error']is not None or usage is None:
        status,reason='uncertain','Transport/lost or missing invalid token usage; hold retained; no resend'
    else:
        try:
            require(usage[0]<=MAX_INPUT_TOKENS and usage[2]<=Decimal(reservation[0]),'Observed price/context/cost exceeds this attempt reservation')
            result=direct.validate_response(value)
            status,reason='accepted',''
        except Exception as error:
            status,reason='rejected',str(error)if isinstance(error,RunBlocked)else'Invalid classification'
    db.execute('BEGIN IMMEDIATE')
    try:
        if status=='accepted':
            db.execute('INSERT INTO annotations VALUES(?,?,?,?,?,?,?,?)',(job['target']['id'],call_id,job['target']['article'],job['payload_sha256'],MODEL,canonical(job['target']),canonical(result),now()))
        db.execute('INSERT INTO outcomes VALUES(?,?,?,?)',(call_id,status,reason,now()));db.commit()
    except BaseException:
        db.rollback();raise
    return status


def reconcile(db,jobs,plan=None,allow_policy_reviews=False):
    if plan is not None:verify_origin_copy(db,plan)
    by_id={j['target']['id']:j for j in jobs}
    for reservation in db.execute('SELECT * FROM reservations ORDER BY target_id,attempt').fetchall():
        job=by_id.get(reservation['target_id'])
        require(job and reservation['payload_sha256']==job['payload_sha256'],'Attempt/source job identity differs')
        require(type(reservation['attempt'])is int and 1<=reservation['attempt']<=3,'Attempt quota violated')
        expected=direct.RESERVATION_USD if reservation['origin']==1 else NEW_RESERVATION_USD
        require(reservation['origin']in(0,1)and Decimal(reservation['reserved_usd'])==expected,'Attempt reserve/history changed')
        if reservation['attempt']==1:
            require(reservation['retry_of']is None,'First attempt has a retry parent')
        else:
            parent=db.execute('SELECT r.target_id,r.attempt,c.* FROM reservations r JOIN calls c ON c.call_id=r.call_id WHERE r.call_id=?',(reservation['retry_of'],)).fetchone()
            require(parent is not None and parent['target_id']==reservation['target_id']and parent['attempt']==reservation['attempt']-1,'Retry parent or sequence differs')
            reviewed_503(db,parent)
        call=db.execute('SELECT * FROM calls WHERE call_id=?',(reservation['call_id'],)).fetchone()
        require(call is not None,'Durable attempt without reply is uncertain; never resend')
        require(call['target_id']==reservation['target_id'],'Call/reservation target differs')
        check_call(call)
        outcome=db.execute('SELECT status FROM outcomes WHERE call_id=?',(call['call_id'],)).fetchone()
        if outcome is None:
            settle(db,call['call_id'],job)
            outcome=db.execute('SELECT status FROM outcomes WHERE call_id=?',(call['call_id'],)).fetchone()
        if outcome[0]=='accepted':
            annotation=db.execute('SELECT * FROM annotations WHERE call_id=?',(call['call_id'],)).fetchone()
            require(annotation is not None,'Accepted attempt has no annotation')
            verify_accepted(call,annotation,job,reservation['reserved_usd'])
        else:
            require(outcome[0]=='provider_error','Rejected/uncertain reply blocks all recovery; no retry')
            if allow_policy_reviews:auto_review_exact_503(db,call)
            reviewed_503(db,call)
    require(db.execute('SELECT COUNT(*) FROM annotations').fetchone()[0]==db.execute("SELECT COUNT(*) FROM outcomes WHERE status='accepted'").fetchone()[0],'Duplicate/incomplete successful target ledger')
    require(db.execute('SELECT COUNT(*) FROM calls').fetchone()[0]==db.execute('SELECT COUNT(*) FROM reservations').fetchone()[0],'Orphan/lost calls or reservations')
    for row in db.execute('SELECT call_id FROM reviews503'):
        call=db.execute('SELECT * FROM calls WHERE call_id=?',(row[0],)).fetchone()
        require(call is not None,'Orphan503 review')
        reviewed_503(db,call)


def report(db,plan,budget,audit,status,external):
    value=full.report(db,plan,budget,audit,status,external)
    failed=list(db.execute("SELECT c.call_id,r.reserved_usd,c.calculated_cost_usd FROM calls c JOIN reservations r ON r.call_id=c.call_id JOIN reviews503 v ON v.call_id=c.call_id WHERE c.http_status=503"))
    value.update(recoveryPolicyKey=digest(canonical(POLICY).encode()),source_plan_key=plan['source_plan_key'],
        origin_ledger_sha256=plan['signature']['origin_ledger_sha256'],origin_history_sha256=plan['signature']['origin_history_sha256'],
        retained_reviewed_503_calls=len(failed),retained_reviewed_503_holds_usd=str(sum((Decimal(r['reserved_usd'])for r in failed if r['calculated_cost_usd']is None),Decimal(0))),
        attempts_by_ordinal=dict(db.execute('SELECT attempt,COUNT(*) FROM reservations GROUP BY attempt')),new_reservation_usd=str(NEW_RESERVATION_USD),
        successful_targets_are_unique=True,known_costs_counted_once=True,pricing_proof=plan['signature']['pricing_proof'])
    return value


def attempt_for(db,job):
    prior=db.execute('SELECT r.attempt,c.* FROM reservations r LEFT JOIN calls c ON c.call_id=r.call_id WHERE r.target_id=? ORDER BY r.attempt DESC LIMIT 1',(job['target']['id'],)).fetchone()
    if prior is None:return 1,None,0.0
    require(prior['call_id']is not None,'Lost reply is not retryable')
    reviewed_503(db,prior)
    require(prior['attempt']<3,'Maximum three total attempts reached for target')
    try:
        timestamp=datetime.fromisoformat(prior['received_at'])
        require(timestamp.tzinfo is not None,'503 timestamp lacks timezone')
        wait=max(0,POLICY['backoff_seconds']-(datetime.now(timezone.utc)-timestamp).total_seconds())
    except Exception:
        raise RunBlocked('Cannot verify503 backoff timestamp')from None
    return prior['attempt']+1,prior['call_id'],wait


def save_reply(db,call_id,job,reply):
    status,raw,error,seconds=reply
    try:
        value=json.loads(raw);usage=direct.token_usage(value)
        model=value.get('model')if isinstance(value,dict)and isinstance(value.get('model'),str)else None
    except Exception:
        usage,model=None,None
    inputs,outputs,cost=usage if usage is not None else(None,None,None)
    db.execute('BEGIN IMMEDIATE')
    try:
        db.execute('INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(call_id,job['target']['id'],status,seconds,raw,digest(raw),inputs,outputs,str(cost)if cost is not None else None,model,error,now()));db.commit()
    except BaseException:
        db.rollback();raise
    return settle(db,call_id,job)


class RequestPacer:
    """At most ten actual transport starts in any rolling second."""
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
    require(type(workers)is int and 1<=workers<=POLICY['workers_max'],'Recovery workers must be1..4')
    require(max_calls is None or type(max_calls)is int and max_calls>0,'Invalid recovery call limit')
    require(type(checkpoint)is int and checkpoint>=100,'Checkpoint must be at least100 calls')
    plan,jobs,audit=preflight(root);consent,bound=approval(root,plan,budget)
    folder=execution_folder(root,plan);transport=transport or direct.http_post
    with shared.serialized(folder):
        db=connect_ledger(folder/'ledger.sqlite',plan,consent)
        try:
            external=external_exposure(root,plan)
            try:
                reconcile(db,jobs,plan,allow_policy_reviews=True)
            except RunBlocked:
                value=report(db,plan,bound,audit,'blocked_existing_recovery_ledger',external)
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
                    futures={executor.submit(pacer.perform,transport,job,key):(cid,job)for cid,job in records};failed=None;retry_jobs=[]
                    for future in as_completed(futures):
                        cid,job=futures[future];outcome=save_reply(db,cid,job,future.result());sent+=1
                        raw_cost=db.execute('SELECT calculated_cost_usd FROM calls WHERE call_id=?',(cid,)).fetchone()[0]
                        if raw_cost is not None:calculated+=Decimal(raw_cost);held-=NEW_RESERVATION_USD
                        if outcome!='accepted':
                            call=db.execute('SELECT * FROM calls WHERE call_id=?',(cid,)).fetchone()
                            if outcome=='provider_error'and auto_review_exact_503(db,call):retry_jobs.append(job)
                            else:failed=failed or outcome
                    offset+=len(lot)
                    if failed:status='stopped_'+failed;break
                    if retry_jobs:pending[offset:offset]=retry_jobs
                    if sent-last>=checkpoint:
                        value=report(db,plan,bound,audit,'running',external);full.write_report(folder,value,db)
                        print(canonical({'progress':value['accepted_annotations'],'targets':plan['targets'],'calculated_cost_usd':value['calculated_cost_usd']}),flush=True);last=sent
            if status=='complete':
                try:
                    _,_,audit=preflight(root);reconcile(db,jobs,plan)
                except Exception:
                    status='stopped_final_verification'
            value=report(db,plan,bound,audit,status,external_exposure(root,plan))
            full.write_report(folder,value,db,export=status not in('stopped_final_verification','blocked_existing_recovery_ledger'))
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
            value={'status':'verified_unexecuted_recovery','plan_key':plan['key'],'targets':len(jobs),'source_verification':audit,'api_calls':0}
        print(json.dumps(value,ensure_ascii=False,indent=2))
        return 0 if value.get('status')in(None,'complete','paused_after_call_limit','verified_unexecuted_recovery') else 2
    except Exception as error:
        print(json.dumps({'status':'blocked','reason':str(error)if isinstance(error,RunBlocked)else type(error).__name__}));return 2


if __name__=='__main__':raise SystemExit(main())
