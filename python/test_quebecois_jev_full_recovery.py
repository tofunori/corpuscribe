"""Isolated recovery simulations. No credentials, API or historical-file writes."""
import base64
from collections import Counter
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
import quebecois_jev_full_recovery as recovery
from test_quebecois_jev_full import fixture
from test_quebecois_jev_full_run import response

KNOWN_RAW_BASE64 = 'dXBzdHJlYW0gY29ubmVjdCBlcnJvciBvciBkaXNjb25uZWN0L3Jlc2V0IGJlZm9yZSBoZWFkZXJzLiByZXRyaWVkIGFuZCB0aGUgbGF0ZXN0IHJlc2V0IHJlYXNvbjogcmVtb3RlIGNvbm5lY3Rpb24gZmFpbHVyZSwgdHJhbnNwb3J0IGZhaWx1cmUgcmVhc29uOiBkZWxheWVkIGNvbm5lY3QgZXJyb3I6IENvbm5lY3Rpb24gcmVmdXNlZA=='
KNOWN_RAW = base64.b64decode(KNOWN_RAW_BASE64)


def recovery_fixture(root,count=2,accepted=1):
    source=fixture(root,count)
    _,jobs,_=original.preflight(root)
    original_consent,budget=original.approval(root,source,5)
    origin_folder=original.execution_folder(root,source)
    origin_folder.mkdir(parents=True)
    db=original.connect_ledger(origin_folder/'ledger.sqlite',source,original_consent)
    try:
        for i,job in enumerate(jobs[:accepted+1]):
            cid,_=original.reserve_lot(db,[job],budget,original.external_exposure(root))[0]
            raw=proposal.canonical(response()).encode() if i<accepted else KNOWN_RAW
            original.save_reply(db,cid,job,(200 if i<accepted else 503,raw,None,0.0))
        failed=dict(db.execute('SELECT call_id,target_id,response_sha256,http_status FROM calls WHERE http_status=503').fetchone())
    finally:
        db.close()
    docs=root/'review'/'official-models.json'
    docs.parent.mkdir()
    docs.write_text(json.dumps({'metadata':{'statusCode':200,'sourceURL':'https://docs.typesafe.ai/models',
        'cachedAt':'2026-09-29T19:46:56Z','cacheState':'hit'},
        'markdown':'Jev model jev-1.13.0. Price $0.042. 64k tokens per request. Output tokens are free.'}))
    plan=recovery.prepare(root)
    review=dict(failed,approved=True,reviewed_by='root',reviewed_at='2026-09-29T19:46:56Z',
        decision='retry_503',reason='Isolated fixture uses exact previously reviewed upstream error bytes.')
    consent={'approved':True,'approved_by':'user','approved_at':'2026-09-29T19:46:56Z','scope':'full_reviewed_503_recovery',
        'currency':'USD','budget_usd':5,'plan_key':plan['key'],'source_plan_key':source['key'],
        'policy_key':recovery.digest(recovery.canonical(recovery.POLICY).encode()),
        'origin_ledger_sha256':plan['signature']['origin_ledger_sha256'],'model':recovery.MODEL,'endpoint':recovery.ENDPOINT,
        'targets':plan['targets'],'reviewed_503_calls':[review]}
    transaction=json.loads((root/'transaction.json').read_text())
    transaction['recovery_approval']=consent
    (root/'transaction.json').write_text(json.dumps(transaction))
    return plan,jobs,consent


class FakeClock:
    def __init__(self):
        self.value=0.0
        self.sleeps=[]
    def monotonic(self):return self.value
    def sleep(self,value):
        self.sleeps.append(value)
        self.value+=value


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=Path(self.tmp.name)/'fixture'
        self.plan,self.jobs,self.consent=recovery_fixture(self.root)
        self.clock=FakeClock()
        self.patches=[patch.object(recovery.direct,'credentials',return_value='mock-transport-only'),
            patch.object(recovery.time,'monotonic',self.clock.monotonic),patch.object(recovery.time,'sleep',self.clock.sleep)]
        for item in self.patches:item.start()
        self.origin=Path(self.plan['signature']['origin_ledger_path'])
        self.origin_sha=recovery.file_sha(self.origin)

    def tearDown(self):
        for item in reversed(self.patches):item.stop()
        self.assertEqual(recovery.file_sha(self.origin),self.origin_sha)
        self.tmp.cleanup()

    def ok(self,p,k):return 200,proposal.canonical(response()).encode()

    def ledger(self):
        db=sqlite3.connect(recovery.execution_folder(self.root,self.plan)/'ledger.sqlite')
        db.row_factory=sqlite3.Row
        return db

    def test_original_exact_hash_and_recovery_preserve_success_without_resend(self):
        self.assertEqual(recovery.digest(KNOWN_RAW),recovery.KNOWN_503_SHA256)
        seen=[]
        result=recovery.run(self.root,workers=4,transport=lambda p,k:(seen.append(p['state'][0]['source_id']) or self.ok(p,k)))
        self.assertEqual(result['status'],'complete')
        self.assertEqual(result['accepted_annotations'],self.plan['targets'])
        self.assertEqual(len(seen),self.plan['targets']-1)
        self.assertEqual(len(seen),len(set(seen)))
        self.assertEqual(result['retained_reviewed_503_calls'],1)
        self.assertEqual(Decimal(result['retained_reviewed_503_holds_usd']),Decimal('.10'))
        self.assertEqual(Decimal(result['calculated_cost_usd']),Decimal('.000042')*self.plan['targets'])
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.10'))
        self.assertEqual(Decimal(result['prior_calculated_cost_usd']),Decimal('.015877260'))
        self.assertEqual(Decimal(result['cross_provider_held_usd']),Decimal('.10'))
        self.assertFalse(result['reference_eligible'])
        db=self.ledger()
        try:
            recovery.verify_origin_copy(db,self.plan)
            recovery.reconcile(db,self.jobs,self.plan)
        finally:db.close()
        resumed=recovery.run(self.root,workers=4,transport=lambda p,k:self.fail('no resend of accepted target'))
        self.assertEqual(resumed['response_records'],result['response_records'])

    def test_exact_future_503_auto_event_preserves_new_hold_and_retries_once(self):
        first=self.jobs[1]['target']['id']
        seen=Counter()
        def transport(p,k):
            ident=p['state'][0]['source_id'];seen[ident]+=1
            return (503,KNOWN_RAW) if ident==first and seen[ident]==1 else self.ok(p,k)
        result=recovery.run(self.root,workers=1,transport=transport)
        self.assertEqual(result['status'],'complete')
        self.assertEqual(seen[first],2)
        self.assertEqual(result['retained_reviewed_503_calls'],2)
        self.assertEqual(Decimal(result['retained_reviewed_503_holds_usd']),Decimal('.11'))
        self.assertTrue(any(value>4 for value in self.clock.sleeps))
        db=self.ledger()
        try:
            signed=[json.loads(r[0]) for r in db.execute('SELECT review_json FROM reviews503') if json.loads(r[0])['reviewed_by']=='signed_policy']
            self.assertEqual(len(signed),1)
            self.assertEqual(signed[0]['policy_key'],result['recoveryPolicyKey'])
            self.assertEqual(signed[0]['response_sha256'],recovery.KNOWN_503_SHA256)
            recovery.reconcile(db,self.jobs,self.plan)
        finally:db.close()

    def test_max_three_includes_origin_attempt_and_keeps_every_unknown_hold(self):
        result=recovery.run(self.root,workers=1,transport=lambda p,k:(503,KNOWN_RAW))
        self.assertEqual(result['status'],'stopped_attempt_policy')
        self.assertEqual(result['retained_reviewed_503_calls'],3)
        self.assertEqual(Decimal(result['retained_reviewed_503_holds_usd']),Decimal('.12'))
        db=self.ledger()
        try:self.assertEqual(db.execute('SELECT MAX(attempt) FROM reservations').fetchone()[0],3)
        finally:db.close()
        result=recovery.run(self.root,workers=1,transport=lambda p,k:self.fail('quota forbids any resend'))
        self.assertEqual(result['status'],'stopped_attempt_policy')

    def test_different_503_or_429_stops_and_has_no_auto_review_or_retry(self):
        result=recovery.run(self.root,workers=1,transport=lambda p,k:(503,b'{"error":"different upstream response"}'))
        self.assertEqual(result['status'],'stopped_provider_error')
        self.assertEqual(result['retained_reviewed_503_calls'],1)
        again=recovery.run(self.root,workers=4,transport=lambda p,k:self.fail('new503 requires explicit review'))
        self.assertEqual(again['status'],'blocked_existing_recovery_ledger')
        root=Path(self.tmp.name)/'429fixture';plan,_,_=recovery_fixture(root)
        result=recovery.run(root,workers=1,transport=lambda p,k:(429,b'{"error":"rate limit"}'))
        self.assertEqual(result['status'],'stopped_provider_error')
        self.assertEqual(recovery.run(root,transport=lambda p,k:self.fail('429 no retry'))['status'],'blocked_existing_recovery_ledger')

    def test_unknown_200_usage_or_transport_preserves_hold_no_resend(self):
        result=recovery.run(self.root,workers=1,transport=lambda p,k:(200,proposal.canonical(response(False)).encode()))
        self.assertEqual(result['status'],'stopped_uncertain')
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.11'))
        self.assertEqual(recovery.run(self.root,transport=lambda p,k:self.fail('unknownusage no retry'))['status'],'blocked_existing_recovery_ledger')
        root=Path(self.tmp.name)/'transportfixture';recovery_fixture(root)
        def lost(p,k):raise TimeoutError('synthetic lost reply')
        result=recovery.run(root,workers=1,transport=lost)
        self.assertEqual(result['status'],'stopped_uncertain')
        self.assertEqual(recovery.run(root,transport=lambda p,k:self.fail('transport no retry'))['status'],'blocked_existing_recovery_ledger')

    def test_crash_after_reservation_is_unknown_and_never_resends(self):
        folder=recovery.execution_folder(self.root,self.plan);folder.mkdir(parents=True)
        db=recovery.connect_ledger(folder/'ledger.sqlite',self.plan,self.consent)
        job=self.jobs[1]
        try:
            parent=self.consent['reviewed_503_calls'][0]['call_id']
            db.execute('INSERT INTO reservations VALUES(?,?,?,?,?,?,?,?)',(job['target']['id'],'lost',job['payload_sha256'],'.01',recovery.now(),2,parent,0))
        finally:db.close()
        result=recovery.run(self.root,transport=lambda p,k:self.fail('crash reservation cannot resend'))
        self.assertEqual(result['status'],'blocked_existing_recovery_ledger')
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.11'))

    def test_invalid_classification_charged_before_rejection(self):
        value=response();value['answers']['s0_role']['probabilities']={'bad':1.0}
        raw=proposal.canonical(value).encode()
        result=recovery.run(self.root,workers=1,transport=lambda p,k:(200,raw))
        self.assertEqual(result['status'],'stopped_rejected')
        self.assertEqual(Decimal(result['calculated_cost_usd']),Decimal('.000084'))
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.10'))
        db=self.ledger()
        try:self.assertEqual(bytes(db.execute('SELECT raw FROM calls WHERE response_sha256=?',(recovery.digest(raw),)).fetchone()[0]),raw)
        finally:db.close()

    def test_cap_and_attempt_reservation_checked_for_503_too(self):
        raw=proposal.canonical({'usage':{'input_tokens':65537,'output_tokens':0},'model':recovery.MODEL}).encode()
        result=recovery.run(self.root,workers=1,transport=lambda p,k:(503,raw))
        self.assertEqual(result['status'],'stopped_rejected')
        self.assertEqual(result['retained_reviewed_503_calls'],1)
        self.assertEqual(recovery.run(self.root,transport=lambda p,k:self.fail('cap violation'))['status'],'blocked_existing_recovery_ledger')
        root=Path(self.tmp.name)/'overreserve';recovery_fixture(root)
        value=response();value['usage']['input_tokens']=300000
        result=recovery.run(root,workers=1,transport=lambda p,k:(200,proposal.canonical(value).encode()))
        self.assertEqual(result['status'],'stopped_rejected')
        self.assertEqual(Decimal(result['calculated_cost_usd']),Decimal('.012642'))

    def test_atomic_lot_four_reservations_and_inflight_results_preserved_on_error(self):
        writer_threads=[];seen=[];lock=threading.Lock()
        # Observe the four holds before any worker can return a reply and release one.
        observed = threading.Barrier(4, timeout=10)
        real_save=recovery.save_reply
        def save(*args):
            writer_threads.append(threading.get_ident());return real_save(*args)
        def transport(p,k):
            db=self.ledger()
            try:
                live=db.execute('SELECT COUNT(*) FROM reservations WHERE origin=0').fetchone()[0]
                held=recovery.spent_and_held(db)[1]
            finally:db.close()
            with lock:seen.append(p['state'][0]['source_id']);first=len(seen)==1
            observed.wait()
            self.assertEqual(live,4)
            self.assertEqual(held,Decimal('.14'))
            return 200,proposal.canonical(response(not first)).encode()
        with patch.object(recovery,'save_reply',side_effect=save):
            result=recovery.run(self.root,workers=4,max_calls=4,transport=transport)
        self.assertEqual(len(seen),4)
        self.assertEqual(set(writer_threads),{threading.get_ident()})
        self.assertEqual(result['status'],'stopped_uncertain')
        self.assertEqual(result['accepted_annotations'],4)
        self.assertEqual(result['response_records'],6)
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.11'))

    def test_combined_budget_truncates_lot_and_resume_skips_completed(self):
        floor=Decimal('.015877260')+Decimal('.10')+Decimal('.10')+Decimal('.000042')
        result=recovery.run(self.root,budget=str(floor+Decimal('.009')),workers=4,transport=lambda p,k:self.fail('bound'))
        self.assertEqual(result['status'],'stopped_combined_budget')
        self.assertEqual(result['response_records'],2)
        seen=[]
        result=recovery.run(self.root,budget=str(floor+Decimal('.01')),workers=4,max_calls=1,
            transport=lambda p,k:(seen.append(p['state'][0]['source_id'])or self.ok(p,k)))
        self.assertEqual(len(seen),1)
        self.assertEqual(result['status'],'paused_after_call_limit')
        self.assertLessEqual(Decimal(result['combined_accounted_exposure_usd']),floor+Decimal('.01'))
        result=recovery.run(self.root,workers=4,transport=lambda p,k:(seen.append(p['state'][0]['source_id'])or self.ok(p,k)))
        self.assertEqual(result['status'],'complete')
        self.assertEqual(len(seen),len(set(seen)))

    def test_accepted_annotation_and_policy_review_integrity(self):
        recovery.run(self.root,workers=1,max_calls=1,transport=self.ok)
        db=self.ledger()
        try:
            row=db.execute('SELECT target_id,result_json FROM annotations WHERE call_id NOT IN(SELECT call_id FROM reservations WHERE origin=1)').fetchone()
            result=json.loads(row['result_json']);result['role']['choice']='objectif'
            db.execute('UPDATE annotations SET result_json=? WHERE target_id=?',(proposal.canonical(result),row['target_id']))
            db.commit()
        finally:db.close()
        self.assertEqual(recovery.run(self.root,transport=lambda p,k:self.fail('tamperedannotation'))['status'],'blocked_existing_recovery_ledger')

    def test_signed_503_event_key_tamper_blocks_successful_recovery_import(self):
        seen=Counter()
        def transport(p,k):
            ident=p['state'][0]['source_id'];seen[ident]+=1
            return (503,KNOWN_RAW) if ident==self.jobs[1]['target']['id'] and seen[ident]==1 else self.ok(p,k)
        self.assertEqual(recovery.run(self.root,workers=1,transport=transport)['status'],'complete')
        db=self.ledger()
        try:
            row=next(r for r in db.execute('SELECT call_id,review_json FROM reviews503') if json.loads(r[1])['reviewed_by']=='signed_policy')
            changed=json.loads(row[1]);changed['policy_key']='unapproved-policy'
            db.execute('UPDATE reviews503 SET review_json=? WHERE call_id=?',(proposal.canonical(changed),row[0]))
            db.commit()
            with self.assertRaises(recovery.RunBlocked):recovery.reconcile(db,self.jobs,self.plan)
        finally:db.close()

    def test_138_attempt_fixture_above_200_targets_copies_exact_then_resumes_once(self):
        root=Path(self.tmp.name)/'large-fixture'
        plan,jobs,consent=recovery_fixture(root,count=204,accepted=137)
        self.assertEqual(plan['signature']['origin_counts'],{'reservations':138,'calls':138,'outcomes':138,'annotations':137})
        self.assertEqual(plan['targets'],208)
        source_path=Path(plan['signature']['origin_ledger_path']);source_sha=recovery.file_sha(source_path)
        seen=[]
        first=recovery.run(root,workers=4,max_calls=4,transport=lambda p,k:(seen.append(p['state'][0]['source_id'])or self.ok(p,k)))
        self.assertEqual(first['accepted_annotations'],141)
        final=recovery.run(root,workers=4,transport=lambda p,k:(seen.append(p['state'][0]['source_id'])or self.ok(p,k)))
        self.assertEqual(final['status'],'complete')
        self.assertEqual(final['accepted_annotations'],208)
        self.assertEqual(final['response_records'],209)
        self.assertEqual(len(seen),71)
        self.assertEqual(len(set(seen)),71)
        self.assertEqual(recovery.file_sha(source_path),source_sha)
        self.assertEqual(Decimal(final['calculated_cost_usd']),Decimal('.000042')*208)
        self.assertEqual(Decimal(final['full_held_reservations_usd']),Decimal('.10'))

    def test_missing_durable_approval_and_pricing_doc_tamper_block_before_credentials(self):
        transaction=json.loads((self.root/'transaction.json').read_text());del transaction['recovery_approval']
        (self.root/'transaction.json').write_text(json.dumps(transaction))
        with patch.object(recovery.direct,'credentials') as credentials:
            with self.assertRaises(recovery.RunBlocked):recovery.run(self.root,transport=lambda p,k:self.fail('approval'))
            credentials.assert_not_called()
        path=self.root/'review'/'official-models.json';value=json.loads(path.read_text());value['markdown']+=' changed'
        path.write_text(json.dumps(value))
        with self.assertRaises(recovery.RunBlocked):recovery.preflight(self.root)

    def test_global_rolling_one_second_rate_and_max_workers(self):
        pacer=recovery.RequestPacer();starts=[]
        for size in [4]*8+[2]:
            pacer.record(size);starts.extend([self.clock.value]*size)
        for end in starts:
            self.assertLessEqual(sum(end-1<t<=end for t in starts),10)
        self.assertTrue(any(value>0 for value in self.clock.sleeps))
        with self.assertRaises(recovery.RunBlocked):recovery.run(self.root,workers=5,transport=self.ok)


if __name__=='__main__':unittest.main()
