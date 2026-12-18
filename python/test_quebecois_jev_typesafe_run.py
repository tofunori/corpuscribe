"""Direct-provider tests use temporary fixtures and injected transports only."""
from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import quebecois_jev as proposal
import quebecois_jev_run as old_runner
import quebecois_jev_typesafe_run as runner
from test_quebecois_jev_run import fixture as source_fixture, valid_response as old_response


def fixture(root: Path):
    old_plan, old_jobs = source_fixture(root, count=2)
    jobs = []
    for job in old_jobs:
        payload = dict(job["payload"], model=runner.MODEL)
        jobs.append({"target": job["target"], "payload": payload,
            "payload_sha256": proposal.digest(proposal.canonical(payload).encode())})
    signature = {"provider": "typesafe-direct", "endpoint": runner.ENDPOINT, "model": runner.MODEL,
        "source_plan_key": old_plan["key"], "source_signature": old_plan["signature"],
        "targets_sha256": old_plan["signature"]["targets_sha256"],
        "jobs_sha256": proposal.digest(proposal.canonical(jobs).encode())}
    key = proposal.digest(proposal.canonical(signature).encode())
    folder = root / "jev-typesafe-proposal" / key
    folder.mkdir(parents=True)
    (folder / "jobs.jsonl").write_text("".join(proposal.canonical(j) + "\n" for j in jobs))
    for name in ("api-reference.json", "models.json", "choice.json"):
        (folder / name).write_text(json.dumps({"markdown": "Offline primary-contract fixture", "metadata": {"statusCode": 200}}))
    plan = {"key": key, "signature": signature, "targets": 2, "documents": 2, "decision_questions": 8,
        "execution": "not_started", "api_calls": 0, "reference_eligible": False,
        "scientific_truth_validated": False, "confidence_calibrated": False}
    (root / "jev-typesafe-plan.json").write_text(json.dumps(plan))
    state = json.loads((root / "transaction.json").read_text())
    state["typesafe_approval"] = {"approved": True, "approved_by": "user", "approved_at": "2026-09-29T19:50:00+00:00",
        "scope": "pilot", "currency": "USD", "budget_usd": 5.0, "plan_key": key,
        "endpoint": runner.ENDPOINT, "model": runner.MODEL, "targets": 2}
    (root / "transaction.json").write_text(json.dumps(state))
    return plan, jobs, old_plan


def response(inputs=500, outputs=200):
    value = old_response(model=runner.MODEL)
    value["usage"] = {"input_tokens": inputs, "output_tokens": outputs}
    for answer in value["answers"].values():
        answer["confidence"] = 1.0
    return value


class DirectRunnerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "pilot"
        self.plan, self.jobs, self.old_plan = fixture(self.root)
        self.environment = patch.dict(runner.os.environ, {"TYPESAFE_API_KEY": "offline-only-key", "OPENROUTER_API_KEY": "offline-old-key"})
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.calls = 0

    def transport(self, payload, key):
        self.calls += 1
        self.assertEqual(payload["model"], runner.MODEL)
        return 200, json.dumps(response()).encode()

    @contextmanager
    def ledger(self):
        db = sqlite3.connect(runner.execution_folder(self.root, self.plan) / "ledger.sqlite")
        try:
            with db:
                yield db
        finally:
            db.close()

    def test_preflight_preserves_original_targets_and_questions(self):
        _, jobs, audit = runner.preflight(self.root)
        self.assertEqual(jobs, self.jobs)
        self.assertEqual(audit["targets_verified"], 2)
        with patch.object(runner, "credentials", side_effect=AssertionError("preflight must not read credentials")):
            runner.preflight(self.root)

    def test_budget_argument_is_not_explicit_direct_approval(self):
        state = json.loads((self.root / "transaction.json").read_text())
        del state["typesafe_approval"]
        (self.root / "transaction.json").write_text(json.dumps(state))
        with self.assertRaises(runner.RunBlocked):
            runner.run(self.root, budget="5", transport=self.transport)
        self.assertEqual(self.calls, 0)

    def test_combined_budget_always_includes_old_uncertainty_hold(self):
        value = runner.run(self.root, budget="0.15", transport=self.transport)
        self.assertEqual(value["status"], "stopped_combined_budget")
        self.assertEqual(value["cross_provider_held_usd"], "0.10")
        self.assertEqual(self.calls, 0)

    def test_actual_old_hold_is_read_only_and_not_double_counted(self):
        def refused(payload, key):
            return 402, b'{"error":{"code":402}}'
        old_runner.run(self.root, max_calls=1, transport=refused)
        path = old_runner.execution_folder(self.root, self.old_plan) / "ledger.sqlite"
        before = runner.file_sha(path)
        self.assertEqual(runner.external_openrouter_exposure(self.root, self.plan), (runner.Decimal(0), runner.Decimal("0.10")))
        self.assertEqual(runner.file_sha(path), before)

    def test_usage_charge_is_calculated_not_invoice_and_outputs_free(self):
        a = runner.token_usage(response(inputs=500, outputs=20_000))
        self.assertEqual(a[2], runner.Decimal("0.000021"))
        result = runner.run(self.root, max_calls=1, transport=self.transport)
        self.assertFalse(result["billing_is_invoice"])
        self.assertEqual(result["calculated_cost_usd"], "0.000021")
        self.assertEqual(result["combined_accounted_exposure_usd"], "0.100021")
        self.assertFalse(result["reference_eligible"])

    def test_reservation_and_raw_usage_commit_before_labels(self):
        def inspect_send(payload, key):
            with self.ledger() as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM reservations").fetchone()[0], 1)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM calls").fetchone()[0], 0)
                self.assertEqual(runner.spent_and_held(db), (runner.Decimal(0), runner.Decimal("0.10")))
            return self.transport(payload, key)
        original = runner.validate_response
        def inspect_labels(value):
            with self.ledger() as db:
                self.assertEqual(db.execute("SELECT input_tokens,output_tokens,calculated_cost_usd FROM calls").fetchone(), (500, 200, "0.000021"))
                self.assertTrue(db.execute("SELECT raw FROM calls").fetchone()[0])
                self.assertEqual(db.execute("SELECT COUNT(*) FROM annotations").fetchone()[0], 0)
            return original(value)
        with patch.object(runner, "validate_response", inspect_labels):
            result = runner.run(self.root, max_calls=1, transport=inspect_send)
        self.assertEqual(result["accepted_annotations"], 1)

    def test_resume_does_not_resend_and_exports_exact_provenance(self):
        runner.run(self.root, max_calls=1, transport=self.transport)
        result = runner.run(self.root, transport=self.transport)
        self.assertEqual(result["accepted_annotations"], 2)
        self.assertEqual(result["calculated_cost_usd"], "0.000042")
        runner.run(self.root, transport=self.transport)
        self.assertEqual(self.calls, 2)
        exported = [json.loads(s) for s in (runner.execution_folder(self.root, self.plan) / "annotations.jsonl").read_text().splitlines()]
        self.assertEqual(exported[0]["target"], self.jobs[0]["target"])
        self.assertFalse(exported[0]["reference_eligible"])

    def test_invalid_usage_holds_and_blocks_resume(self):
        def missing_usage(payload, key):
            self.calls += 1
            value = response()
            del value["usage"]["output_tokens"]
            return 200, json.dumps(value).encode()
        result = runner.run(self.root, transport=missing_usage)
        self.assertEqual(result["status"], "stopped_uncertain")
        self.assertEqual(result["direct_held_reservations_usd"], "0.10")
        self.assertEqual(result["combined_accounted_exposure_usd"], "0.20")
        self.assertEqual(runner.run(self.root, transport=self.transport)["status"], "blocked_existing_ledger")
        self.assertEqual(self.calls, 1)
        for bad in (True, -1, 1.0, "500", 2**63):
            self.assertIsNone(runner.token_usage(response(inputs=bad)))

    def test_http_refusal_has_one_attempt_no_annotation_and_hold(self):
        def refused(payload, key):
            self.calls += 1
            return 401, b'{"error":"unauthorized"}'
        result = runner.run(self.root, transport=refused)
        self.assertEqual(result["status"], "stopped_provider_error")
        self.assertEqual(result["http_status_counts"], {"401": 1})
        self.assertEqual(result["accepted_annotations"], 0)
        self.assertEqual(result["direct_held_reservations_usd"], "0.10")
        runner.run(self.root, transport=self.transport)
        self.assertEqual(self.calls, 1)

    def test_known_usage_rejected_labels_still_accounted(self):
        def wrong(payload, key):
            self.calls += 1
            value = response()
            value["answers"]["s0_qualite"]["choice"] = "unknown-invented"
            return 200, json.dumps(value).encode()
        result = runner.run(self.root, transport=wrong)
        self.assertEqual(result["status"], "stopped_rejected")
        self.assertEqual(result["calculated_cost_usd"], "0.000021")
        self.assertEqual(result["accepted_annotations"], 0)
        self.assertEqual(result["direct_held_reservations_usd"], "0")

    def test_crash_after_raw_commit_recovers_offline_without_resend(self):
        with patch.object(runner, "settle", side_effect=RuntimeError("offline crash")):
            with self.assertRaises(RuntimeError):
                runner.run(self.root, max_calls=1, transport=self.transport)
        result = runner.run(self.root, transport=self.transport)
        self.assertEqual(result["accepted_annotations"], 2)
        self.assertEqual(self.calls, 2)

    def test_annotation_and_token_accounting_integrity_on_resume(self):
        runner.run(self.root, max_calls=1, transport=self.transport)
        with self.ledger() as db:
            db.execute("UPDATE calls SET input_tokens=501")
        result = runner.run(self.root, transport=self.transport)
        self.assertEqual(result["status"], "blocked_existing_ledger")
        self.assertEqual(self.calls, 1)

    def test_corrupt_classification_blocks_resume(self):
        runner.run(self.root, max_calls=1, transport=self.transport)
        with self.ledger() as db:
            value = json.loads(db.execute("SELECT result_json FROM annotations").fetchone()[0])
            value["qualite"]["choice"] = "fragment"
            db.execute("UPDATE annotations SET result_json=?", (proposal.canonical(value),))
        result = runner.run(self.root, transport=self.transport)
        self.assertEqual(result["status"], "blocked_existing_ledger")
        self.assertEqual(self.calls, 1)

    def test_version_and_four_choice_contract_are_strict(self):
        for model in ("jev-latest", "jev-1.13", "jev-1.13.1", "typesafe/jev-1.13"):
            value = response()
            value["model"] = model
            with self.assertRaises(runner.RunBlocked):
                runner.validate_response(value)
        value = response()
        value["answers"]["s0_qualite"]["probabilities"]["prose"] = 0.8
        with self.assertRaises(runner.RunBlocked):
            runner.validate_response(value)


if __name__ == "__main__":
    unittest.main()
