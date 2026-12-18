"""Mocked paid transport only; no API keys, provider requests or real DB writes."""
import json
from decimal import Decimal
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

import quebecois_jev as rubric
import quebecois_jev_full as full
import quebecois_jev_full_run as runner
from test_quebecois_jev_full import fixture


def response(usage=True):
    answers={}
    for d,criteria in rubric.DIMENSIONS.items():
        choice=next(iter(criteria))
        answers['s0_'+d]={"type":"choice","choice":choice,"confidence":1.0,"probabilities":{k:float(k==choice) for k in criteria}}
    value={"model":runner.MODEL,"answers":answers}
    if usage:
        value['usage']={"input_tokens":1000,"output_tokens":0}
    return value


class FullRunnerTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=Path(self.tmp.name)/'full-fixture'
        self.plan=fixture(self.root)
        self.credential=patch.object(runner.direct,'credentials',return_value='mock-transport-only')
        self.credential.start()

    def tearDown(self):
        self.credential.stop()
        self.tmp.cleanup()

    def transport(self,payload,key):
        return 200,full.canonical(response()).encode()

    def ledger(self):
        db=sqlite3.connect(runner.execution_folder(self.root,self.plan)/'ledger.sqlite')
        db.row_factory=sqlite3.Row
        return db

    def test_resume_preserves_first_call_without_resend(self):
        seen=[]
        def transport(p,k):
            seen.append(p['state'][0]['source_id'])
            return self.transport(p,k)
        first=runner.run(self.root,max_calls=1,workers=4,transport=transport)
        self.assertEqual(first['status'],'paused_after_call_limit')
        self.assertEqual(first['accepted_annotations'],1)
        final=runner.run(self.root,workers=4,transport=transport)
        self.assertEqual(final['status'],'complete')
        self.assertEqual(final['accepted_annotations'],self.plan['targets'])
        self.assertEqual(len(seen),len(set(seen)))
        self.assertEqual(Decimal(final['prior_calculated_cost_usd']),Decimal('0.015877260'))
        self.assertEqual(Decimal(final['cross_provider_held_usd']),Decimal('.10'))
        self.assertFalse(final['billing_is_invoice'])
        self.assertFalse(final['reference_eligible'])

    def test_missing_plan_bound_full_approval_sends_nothing(self):
        t=json.loads((self.root/'transaction.json').read_text())
        del t['typesafe_approval']
        (self.root/'transaction.json').write_text(json.dumps(t))
        with patch.object(runner.direct,'credentials') as credential:
            with self.assertRaises(runner.RunBlocked):
                runner.run(self.root,transport=lambda p,k:self.fail('not authorized'))
            credential.assert_not_called()

    def test_warmup_30_uses_30_articles_in_parallel(self):
        root=Path(self.tmp.name)/'full-warmup-fixture'
        fixture(root,62,legacy_articles=31)
        seen=[]
        lock=threading.Lock()
        def transport(p,k):
            with lock:
                seen.append(p['state'][0]['article'])
            return self.transport(p,k)
        result=runner.run(root,max_calls=30,workers=4,transport=transport)
        self.assertEqual(result['status'],'paused_after_call_limit')
        self.assertEqual(result['accepted_annotations'],30)
        self.assertEqual(len(set(seen)),30)

    def test_unknown_usage_holds_budget_and_blocks_resume(self):
        seen=[]
        def transport(p,k):
            seen.append(p['state'][0]['source_id'])
            return 200,full.canonical(response(False)).encode()
        result=runner.run(self.root,transport=transport)
        self.assertEqual(result['status'],'stopped_uncertain')
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.10'))
        resumed=runner.run(self.root,transport=transport)
        self.assertEqual(resumed['status'],'blocked_existing_ledger')
        self.assertEqual(len(seen),1)
        db=self.ledger()
        try:
            self.assertIsNone(db.execute('SELECT calculated_cost_usd FROM calls').fetchone()[0])
            self.assertEqual(db.execute('SELECT COUNT(*) FROM annotations').fetchone()[0],0)
        finally:
            db.close()

    def test_invalid_labels_keep_raw_usage_and_calculated_charge(self):
        value=response()
        value['answers']['s0_role']['probabilities']={'wrong':1.0}
        raw=full.canonical(value).encode()
        result=runner.run(self.root,transport=lambda p,k:(200,raw))
        self.assertEqual(result['status'],'stopped_rejected')
        self.assertEqual(Decimal(result['calculated_cost_usd']),Decimal('.000042'))
        self.assertEqual(Decimal(result['full_held_reservations_usd']),0)
        db=self.ledger()
        try:
            self.assertEqual(bytes(db.execute('SELECT raw FROM calls').fetchone()[0]),raw)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM annotations').fetchone()[0],0)
        finally:
            db.close()
        self.assertEqual(runner.run(self.root,transport=lambda p,k:self.fail('no retry'))['status'],'blocked_existing_ledger')

    def test_provider_402_or_transport_failure_has_no_retry(self):
        result=runner.run(self.root,transport=lambda p,k:(402,b'{"error":"insufficient balance"}'))
        self.assertEqual(result['status'],'stopped_provider_error')
        self.assertEqual(result['outcomes'],{'provider_error':1})
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.10'))
        self.assertEqual(runner.run(self.root,transport=lambda p,k:self.fail('no retry'))['status'],'blocked_existing_ledger')

    def test_parallel_error_preserves_inflight_and_stops_next_lot(self):
        lock=threading.Lock()
        calls=[]
        def transport(p,k):
            with lock:
                calls.append(p['state'][0]['source_id'])
                first=len(calls)==1
            return 200,full.canonical(response(not first)).encode()
        result=runner.run(self.root,workers=4,transport=transport)
        self.assertEqual(len(calls),4)
        self.assertEqual(result['status'],'stopped_uncertain')
        self.assertEqual(result['response_records'],4)
        self.assertEqual(result['accepted_annotations'],3)
        self.assertEqual(Decimal(result['full_held_reservations_usd']),Decimal('.10'))
        self.assertEqual(runner.run(self.root,workers=4,transport=lambda p,k:self.fail('no retry'))['status'],'blocked_existing_ledger')

    def test_budget_includes_history_before_reservation(self):
        result=runner.run(self.root,budget='.20',workers=4,transport=lambda p,k:self.fail('insufficient combined bound'))
        self.assertEqual(result['status'],'stopped_combined_budget')
        self.assertEqual(result['attempts_reserved'],0)
        # The first four calls cannot fit, so only one is reserved. Resume is
        # safe because that one known reply is complete and never duplicated.
        result=runner.run(self.root,budget='.22',workers=4,transport=self.transport)
        self.assertEqual(result['attempts_reserved'],1)
        self.assertLessEqual(Decimal(result['combined_accounted_exposure_usd']),Decimal('.22'))

    def test_annotation_must_equal_validated_raw_classification(self):
        runner.run(self.root,max_calls=1,transport=self.transport)
        db=self.ledger()
        try:
            row=db.execute('SELECT target_id,result_json FROM annotations').fetchone()
            changed=json.loads(row['result_json'])
            changed['role']['choice']='objectif'
            db.execute('UPDATE annotations SET result_json=? WHERE target_id=?',(full.canonical(changed),row['target_id']))
            db.commit()
        finally:
            db.close()
        result=runner.run(self.root,transport=lambda p,k:self.fail('tampered classification'))
        self.assertEqual(result['status'],'blocked_existing_ledger')

    def test_over_proxy_plan_has_no_execution_approval(self):
        plan=dict(self.plan,cost_proxy_allows_execution=False)
        with self.assertRaises(runner.RunBlocked):
            runner.approval(self.root,plan,5)


if __name__=='__main__':
    unittest.main()
