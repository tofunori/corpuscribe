"""Offline additive503/529 simulations. No real credentials, API or DB writes."""
from collections import Counter
from datetime import datetime,timezone
from decimal import Decimal
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

import quebecois_jev_full as proposal
import quebecois_jev_full_run as original
import quebecois_jev_full_recovery as old
import quebecois_jev_full_transient_recovery as runner
from test_quebecois_jev_full import fixture
from test_quebecois_jev_full_recovery import KNOWN_RAW,FakeClock
from test_quebecois_jev_full_run import response

OVERLOADED_RAW=b'{"detail":{"error_type":"system_overloaded","message":"We are currently experiencing high traffic and cannot process your request. Please try again later."}}'


def transient_fixture(root,count=2,successful_new=1,before_prepare=None,recent_529=False):
    source=fixture(root,count,before_prepare=before_prepare)
    _,jobs,_=original.preflight(root);consent,budget=original.approval(root,source,5)
    folder=original.execution_folder(root,source);folder.mkdir(parents=True)
    db=original.connect_ledger(folder/'ledger.sqlite',source,consent)
    try:
        for i,job in enumerate(jobs[:2]):
            with patch.object(original,'now',return_value='2000-01-01T00:00:00+00:00'):
                cid,_=original.reserve_lot(db,[job],budget,original.external_exposure(root))[0]
                original.save_reply(db,cid,job,(200 if i==0 else 503,proposal.canonical(response()).encode()if i==0 else KNOWN_RAW,None,0))
        failed=dict(db.execute('SELECT call_id,target_id,response_sha256,http_status FROM calls WHERE http_status=503').fetchone())
    finally:db.close()
    docs=root/'review'/'official-models.json';docs.parent.mkdir()
    docs.write_text(json.dumps({'metadata':{'statusCode':200,'sourceURL':'https://docs.typesafe.ai/models'},
        'markdown':'Jev model jev-1.13.0. Price $0.042. 64k tokens per request. Output tokens are free.'}))
    plan=old.prepare(root)
    consent_old={'approved':True,'approved_by':'user','approved_at':'2026-09-29T00:00:00Z','scope':'full_reviewed_503_recovery',
        'currency':'USD','budget_usd':5,'plan_key':plan['key'],'source_plan_key':source['key'],
        'policy_key':old.digest(old.canonical(old.POLICY).encode()),'origin_ledger_sha256':plan['signature']['origin_ledger_sha256'],
        'model':old.MODEL,'endpoint':old.ENDPOINT,'targets':plan['targets'],'reviewed_503_calls':[dict(failed,
            approved=True,reviewed_by='root',reviewed_at='2026-09-29T00:00:00Z',decision='retry_503',reason='Synthetic exact503 review; hold retained.')]}
    transaction=json.loads((root/'transaction.json').read_text());transaction['recovery_approval']=consent_old
    (root/'transaction.json').write_text(json.dumps(transaction))
    oldfolder=old.execution_folder(root,plan);oldfolder.mkdir(parents=True)
    db=old.connect_ledger(oldfolder/'ledger.sqlite',plan,consent_old)
    try:
        raw=proposal.canonical(response()).encode();cost=str(Decimal('.000042'));result=proposal.canonical(original.direct.validate_response(response()))
        db.execute('BEGIN IMMEDIATE')
        for i,job in enumerate(jobs[1:successful_new+1]):
            cid=f'synthetic-success-{i:06d}'
            ordinal,parent=(2,failed['call_id'])if i==0 else(1,None)
            stamp='2000-01-03T00:00:00+00:00'
            db.execute('INSERT INTO reservations VALUES(?,?,?,?,?,?,?,?)',(job['target']['id'],cid,job['payload_sha256'],'.01',stamp,ordinal,parent,0))
            db.execute('INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(cid,job['target']['id'],200,0,raw,old.digest(raw),1000,0,cost,old.MODEL,None,stamp))
            db.execute('INSERT INTO outcomes VALUES(?,?,?,?)',(cid,'accepted','',stamp))
            db.execute('INSERT INTO annotations VALUES(?,?,?,?,?,?,?,?)',(job['target']['id'],cid,job['target']['article'],job['payload_sha256'],old.MODEL,proposal.canonical(job['target']),result,stamp))
        job=jobs[successful_new+1];cid='synthetic-overloaded'
        stamp=runner.now()if recent_529 else'2000-01-03T00:00:00+00:00'
        db.execute('INSERT INTO reservations VALUES(?,?,?,?,?,?,?,?)',(job['target']['id'],cid,job['payload_sha256'],'.01',stamp,1,None,0))
        db.commit()
        with patch.object(old,'now',return_value=stamp):old.save_reply(db,cid,job,(529,OVERLOADED_RAW,None,0))
    finally:db.close()
    plan=runner.prepare(root)
    review={'call_id':cid,'target_id':job['target']['id'],'response_sha256':runner.digest(OVERLOADED_RAW),'http_status':529,
        'approved':True,'reviewed_by':'root','reviewed_at':'2026-09-29T00:00:00Z','decision':'retry_transient',
        'reason':'Synthetic exact overloaded529 review; previous hold remains.'}
    consent={'approved':True,'approved_by':'root','authorization_basis':'existing_full_user_approval','approved_at':'2026-09-29T00:00:00Z',
        'scope':'full_reviewed_transient_recovery','currency':'USD','budget_usd':5,'plan_key':plan['key'],
        'source_plan_key':source['key'],'origin_plan_key':plan['origin_plan_key'],'policy_key':runner.digest(runner.canonical(runner.POLICY).encode()),
        'origin_ledger_sha256':plan['signature']['origin_ledger_sha256'],'model':runner.MODEL,'endpoint':runner.ENDPOINT,
        'targets':plan['targets'],'reviewed_error_calls':[review]}
    transaction['transient_recovery_approval']=consent;(root/'transaction.json').write_text(json.dumps(transaction))
    return plan,jobs,consent


class TransientTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)/'fixture'
        self.plan,self.jobs,self.consent=transient_fixture(self.root)
        self.clock=FakeClock()
        self.patches=[patch.object(runner.direct,'credentials',return_value='mock-only'),
            patch.object(runner.time,'monotonic',self.clock.monotonic),patch.object(runner.time,'sleep',self.clock.sleep)]
        for p in self.patches:p.start()
        self.origin=Path(self.plan['signature']['origin_ledger_path']);self.origin_sha=runner.file_sha(self.origin)

    def tearDown(self):
        for p in reversed(self.patches):p.stop()
        self.assertEqual(runner.file_sha(self.origin),self.origin_sha)
        self.temp.cleanup()

    def ok(self,p,k):return 200,proposal.canonical(response()).encode()

    def db(self):
        db=sqlite3.connect(runner.execution_folder(self.root,self.plan)/'ledger.sqlite');db.row_factory=sqlite3.Row;return db

    def append_review(self,cid):
        db=self.db()
        try:r=db.execute('SELECT * FROM calls WHERE call_id=?',(cid,)).fetchone()
        finally:db.close()
        t=json.loads((self.root/'transaction.json').read_text())
        t['transient_recovery_approval']['reviewed_error_calls'].append({k:r[k]for k in('call_id','target_id','http_status','response_sha256')}|{
            'approved':True,'reviewed_by':'root','reviewed_at':runner.now(),'decision':'retry_transient','reason':'Additional isolated exact-call review.'})
        (self.root/'transaction.json').write_text(json.dumps(t))

    def latest(self):
        db=self.db()
        try:return db.execute('SELECT call_id FROM calls WHERE http_status=529 AND call_id<>? ORDER BY received_at DESC LIMIT 1',('synthetic-overloaded',)).fetchone()[0]
        finally:db.close()

    def test_529_success_skips_history_and_retains_both_old_error_holds(self):
        self.assertEqual(runner.digest(OVERLOADED_RAW),'c1f9f2eab357758fb11ca80895a9a321a9d17c1056e7cac7c82ddd146953f24c')
        seen=[]
        result=runner.run(self.root,workers=2,transport=lambda p,k:(seen.append(p['state'][0]['source_id'])or self.ok(p,k)))
        self.assertEqual(result['status'],'complete');self.assertEqual(len(seen),self.plan['targets']-2)
        self.assertEqual(len(seen),len(set(seen)))
        self.assertEqual(result['reviewed_error_http_status_counts'],{'503':1,'529':1})
        self.assertEqual(Decimal(result['retained_reviewed_error_holds_usd']),Decimal('.11'))
        self.assertEqual(Decimal(result['cross_provider_held_usd']),Decimal('.10'))
        self.assertEqual(Decimal(result['calculated_cost_usd']),Decimal('.000042')*self.plan['targets'])
        db=self.db()
        try:runner.verify_origin_copy(db,self.plan);runner.reconcile(db,self.jobs,self.plan)
        finally:db.close()
        again=runner.run(self.root,transport=lambda p,k:self.fail('success cannot resend'))
        self.assertEqual(again['response_records'],result['response_records'])

    def test_future_529_same_raw_stops_without_implicit_review(self):
        result=runner.run(self.root,workers=1,max_calls=1,transport=lambda p,k:(529,OVERLOADED_RAW))
        self.assertEqual(result['status'],'stopped_provider_error')
        self.assertEqual(result['reviewed_error_http_status_counts']['529'],1)
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.12'))
        again=runner.run(self.root,transport=lambda p,k:self.fail('received529 not implicitlyretryable'))
        self.assertEqual(again['status'],'blocked_existing_transient_ledger')

    def test_explicit_second_review_max3_counts_inherited_attempt(self):
        runner.run(self.root,workers=1,max_calls=1,transport=lambda p,k:(529,OVERLOADED_RAW));cid=self.latest();self.append_review(cid)
        runner.run(self.root,workers=1,max_calls=1,transport=lambda p,k:(529,OVERLOADED_RAW));cid=self.latest();self.append_review(cid)
        result=runner.run(self.root,workers=1,transport=lambda p,k:self.fail('3totalalready'))
        self.assertEqual(result['status'],'stopped_attempt_policy')
        self.assertEqual(result['reviewed_error_http_status_counts']['529'],3)
        self.assertEqual(Decimal(result['retained_reviewed_error_holds_usd']),Decimal('.13'))

    def test_503_same_historical_raw_needs_own_new_root_review(self):
        result=runner.run(self.root,workers=1,max_calls=1,transport=lambda p,k:(503,KNOWN_RAW))
        self.assertEqual(result['status'],'stopped_provider_error')
        self.assertEqual(runner.run(self.root,transport=lambda p,k:self.fail('no new503autopolicy'))['status'],'blocked_existing_transient_ledger')
        db=self.db()
        try:cid=db.execute('SELECT call_id FROM calls WHERE http_status=503 AND call_id NOT IN(SELECT call_id FROM reviews503)').fetchone()[0]
        finally:db.close()
        self.append_review(cid)
        self.assertEqual(runner.run(self.root,workers=1,transport=self.ok)['status'],'complete')

    def test_no_transport_unknown200_or_other_status_retry(self):
        result=runner.run(self.root,workers=1,transport=lambda p,k:(200,proposal.canonical(response(False)).encode()))
        self.assertEqual(result['status'],'stopped_uncertain')
        self.assertEqual(runner.run(self.root,transport=lambda p,k:self.fail('unknown200'))['status'],'blocked_existing_transient_ledger')
        for status in(429,402,500):
            root=Path(self.temp.name)/f'error-{status}';transient_fixture(root)
            result=runner.run(root,workers=1,transport=lambda p,k:(status,b'{"error":"synthetic"}'))
            self.assertEqual(result['status'],'stopped_provider_error')
            self.assertEqual(runner.run(root,transport=lambda p,k:self.fail('otherstatus'))['status'],'blocked_existing_transient_ledger')

    def test_crash_reserved_and_transport_loss_stop_without_resend(self):
        folder=runner.execution_folder(self.root,self.plan);folder.mkdir(parents=True)
        db=runner.connect_ledger(folder/'ledger.sqlite',self.plan,self.consent);job=self.jobs[2]
        try:db.execute('INSERT INTO reservations VALUES(?,?,?,?,?,?,?,?)',(job['target']['id'],'lost',job['payload_sha256'],'.01',runner.now(),2,'synthetic-overloaded',0))
        finally:db.close()
        self.assertEqual(runner.run(self.root,transport=lambda p,k:self.fail('lostreservation'))['status'],'blocked_existing_transient_ledger')
        root=Path(self.temp.name)/'losttransport';transient_fixture(root)
        def lost(p,k):raise TimeoutError('synthetic')
        self.assertEqual(runner.run(root,workers=1,transport=lost)['status'],'stopped_uncertain')
        self.assertEqual(runner.run(root,transport=lambda p,k:self.fail('losttransport'))['status'],'blocked_existing_transient_ledger')

    def test_bad_usage_labels_and_over_reserve_saved_before_stop(self):
        value=response();value['answers']['s0_role']['probabilities']={'bad':1.0}
        result=runner.run(self.root,workers=1,transport=lambda p,k:(200,proposal.canonical(value).encode()))
        self.assertEqual(result['status'],'stopped_rejected');self.assertEqual(Decimal(result['calculated_cost_usd']),Decimal('.000126'))
        root=Path(self.temp.name)/'overcap';transient_fixture(root)
        raw=proposal.canonical({'model':runner.MODEL,'usage':{'input_tokens':300000,'output_tokens':0}}).encode()
        result=runner.run(root,workers=1,transport=lambda p,k:(529,raw))
        self.assertEqual(result['status'],'stopped_rejected');self.assertEqual(Decimal(result['calculated_cost_usd']),Decimal('.012684'))
        self.assertEqual(runner.run(root,transport=lambda p,k:self.fail('overcap'))['status'],'blocked_existing_transient_ledger')

    def test_budget_combines_all_generations_and_two_reservations_before_network(self):
        floor=Decimal('.000084')+Decimal('.11')+Decimal('.015877260')+Decimal('.10')
        blocked=runner.run(self.root,budget=str(floor+Decimal('.009')),transport=lambda p,k:self.fail('budget'))
        self.assertEqual(blocked['response_records'],4);self.assertEqual(blocked['status'],'stopped_combined_budget')
        seen=[];barrier=threading.Barrier(2)
        def transport(p,k):
            db=self.db()
            try:
                self.assertEqual(db.execute('SELECT COUNT(*) FROM reservations').fetchone()[0],6)
                self.assertEqual(runner.spent_and_held(db)[1],Decimal('.13'))
            finally:db.close()
            seen.append(p['state'][0]['source_id']);barrier.wait();return self.ok(p,k)
        result=runner.run(self.root,workers=2,max_calls=2,transport=transport)
        self.assertEqual(len(seen),2);self.assertEqual(result['status'],'paused_after_call_limit')

    def test_529_backoff_30s_and_global_rate5_workers2(self):
        root=Path(self.temp.name)/'recent';transient_fixture(root,recent_529=True)
        runner.run(root,workers=1,max_calls=1,transport=self.ok)
        self.assertTrue(any(29<value<=30 for value in self.clock.sleeps))
        pacer=runner.RequestPacer();starts=[]
        for size in[2]*8:
            pacer.record(size);starts.extend([self.clock.value]*size)
        for stamp in starts:self.assertLessEqual(sum(stamp-1<t<=stamp for t in starts),5)
        with self.assertRaises(runner.RunBlocked):runner.run(self.root,workers=3,transport=self.ok)

    def test_wrong_status_or_missing_root_review_cannot_authorize_same_raw(self):
        t=json.loads((self.root/'transaction.json').read_text());t['transient_recovery_approval']['reviewed_error_calls'][0]['http_status']=503
        (self.root/'transaction.json').write_text(json.dumps(t))
        with patch.object(runner.direct,'credentials')as credentials:
            with self.assertRaises(runner.RunBlocked):runner.run(self.root,transport=self.ok)
            credentials.assert_not_called()

    def test_large22800_history_exact_copy_and_only_remaining_targets_sent(self):
        root=Path(self.temp.name)/'large';plan,jobs,consent=transient_fixture(root,count=22800,successful_new=22797)
        self.assertEqual(plan['signature']['origin_counts']['calls'],22800)
        source=Path(plan['signature']['origin_ledger_path']);sha=runner.file_sha(source)
        seen=[];result=runner.run(root,workers=2,transport=lambda p,k:(seen.append(p['state'][0]['source_id'])or self.ok(p,k)))
        self.assertEqual(result['status'],'complete');self.assertEqual(result['accepted_annotations'],22804)
        self.assertEqual(len(seen),6);self.assertEqual(len(set(seen)),6)
        self.assertEqual(runner.file_sha(source),sha)
        db=sqlite3.connect(runner.execution_folder(root,plan)/'ledger.sqlite');db.row_factory=sqlite3.Row
        try:runner.verify_origin_copy(db,plan);runner.reconcile(db,jobs,plan)
        finally:db.close()


if __name__=='__main__':unittest.main()
