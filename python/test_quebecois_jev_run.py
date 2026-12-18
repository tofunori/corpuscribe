"""Offline safety tests: no provider API, production corpus or real key access."""
from __future__ import annotations

import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

import quebecois_jev as proposal
import quebecois_jev_run as runner


TEXT = "Les données de cette étude montrent une variation importante dans les stations du bassin avec une incertitude qui reste explicitement estimée."


def valid_response(cost=0.0003, model="typesafe/jev-1.13-20260917"):
    answers = {}
    for dimension, labels in proposal.DIMENSIONS.items():
        choice = "prose" if dimension == "qualite" else next(iter(labels))
        answers["s0_" + dimension] = {"type": "choice", "choice": choice,
            "probabilities": {label: float(label == choice) for label in labels}}
    return {"model": model, "answers": answers, "usage": {"cost": cost, "input_tokens": 500}}


def fixture(root: Path, count=2, pdf=False):
    root.mkdir()
    catalogue = root / "catalogue.json"
    catalogue.write_text('{"records":[]}\n')
    db = sqlite3.connect(root / "quebecois-pilot.sqlite")
    db.executescript("""
      CREATE TABLE pilot_metadata(key TEXT,value TEXT);
      CREATE TABLE documents(id TEXT,genre TEXT);
      CREATE TABLE sentences(id TEXT,article TEXT,section TEXT,text TEXT);
      CREATE TABLE sentence_provenance(sentence_id TEXT,source_path TEXT,source_line INTEGER,source_sha256 TEXT);
      CREATE TABLE candidates(id TEXT,metadata_json TEXT);
      CREATE TABLE source_blocks(id TEXT,candidate_id TEXT,page_pdf INTEGER,bbox_json TEXT,text TEXT,pdf_sha256 TEXT,extraction_sha256 TEXT,review_status TEXT);
    """)
    ch = runner.file_sha(catalogue)
    db.execute("INSERT INTO pilot_metadata VALUES('catalogue_sha256',?)", (json.dumps(ch),))
    rows = []
    source = root / "legacy.jsonl"
    sentences = [TEXT.replace("importante", "importante " + str(i)) for i in range(count)]
    source.write_text("".join(json.dumps({"sent": t}, ensure_ascii=False) + "\n" for t in sentences))
    sh = runner.file_sha(source)
    for i, text in enumerate(sentences):
        article, sid = "A" + str(i), "S" + str(i)
        db.execute("INSERT INTO documents VALUES(?, 'article')", (article,))
        db.execute("INSERT INTO sentences VALUES(?,?,?,?)", (sid, article, "methods", text))
        db.execute("INSERT INTO sentence_provenance VALUES(?,?,?,?)", (sid, str(source), i + 1, sh))
        rows.append({"id": sid, "article": article, "section": "methods", "TARGET": text,
            "previous_entry": "", "next_entry": "", "source": {"kind": "legacy_jsonl_sentence",
            "path": str(source), "line": i + 1, "sha256": sh, "paragraph_verified": False}})
    if pdf:
        article = "P0"
        text = "😀 " + TEXT
        path = root / "mock.pdf"
        path.write_bytes(b"%PDF-1.7\nOffline fixture bytes, not parsed as a real PDF.\n")
        ph = runner.file_sha(path)
        bbox = {"xMin": 10.0, "yMin": 20.0, "xMax": 100.0, "yMax": 60.0}
        folder = root / "extracted" / article
        folder.mkdir(parents=True)
        html = ET.Element("{http://www.w3.org/1999/xhtml}html")
        page = ET.SubElement(html, "{http://www.w3.org/1999/xhtml}page")
        block = ET.SubElement(page, "{http://www.w3.org/1999/xhtml}block", {k: str(v) for k, v in bbox.items()})
        line = ET.SubElement(block, "{http://www.w3.org/1999/xhtml}line")
        for word in text.split():
            ET.SubElement(line, "{http://www.w3.org/1999/xhtml}word").text = word
        layout = folder / "layout.xhtml"
        ET.ElementTree(html).write(layout, encoding="utf-8")
        eh = runner.file_sha(layout)
        bid = article + ":p1:b1"
        db.execute("INSERT INTO candidates VALUES(?,?)", (article, json.dumps({"genre": "article",
            "selectionStatus": "selected_pending_sentence_review", "selectedPdfSource": {"pdf_path": str(path), "pdf_sha256": ph}})))
        db.execute("INSERT INTO source_blocks VALUES(?,?,?,?,?,?,?,?)", (bid, article, 1, json.dumps(bbox), text, ph, eh, "pending"))
        rows.append({"id": bid + ":0:" + str(len(text)), "article": article, "section": "unknown",
            "TARGET": text, "previous_entry": "", "next_entry": "", "source": {"kind": "pending_pdf_block_span",
            "block_id": bid, "page_pdf": 1, "bbox": bbox, "pdf_path": str(path), "pdf_sha256": ph,
            "extraction_sha256": eh, "start": 0, "end": len(text), "offset_unit": "unicode_codepoints",
            "paragraph_verified": False, "extraction_review": "pending"}})
    db.commit()
    db.close()
    jobs = [{"target": t, "payload": proposal.payload(t), "payload_sha256": proposal.digest(proposal.canonical(proposal.payload(t)).encode())} for t in rows]
    signature = {"model": proposal.MODEL, "schema": proposal.SCHEMA, "catalogue_sha256": ch,
        "preparer_sha256": runner.file_sha(proposal.__file__),
        "rubric_sha256": proposal.digest(proposal.canonical([proposal.DIMENSIONS, proposal.INSTRUCTION]).encode()),
        "limit": len(rows), "targets_sha256": proposal.digest(proposal.canonical(rows).encode())}
    key = proposal.digest(proposal.canonical(signature).encode())
    folder = root / "jev-proposal" / key
    folder.mkdir(parents=True)
    jobfile = folder / "jobs.jsonl"
    jobfile.write_text("".join(proposal.canonical(j) + "\n" for j in jobs))
    plan = {"key": key, "signature": signature, "jobs_path": str(jobfile), "sentences": len(rows),
        "documents": len(rows), "decision_questions": len(rows) * 4, "execution": "not_started", "paid_calls": 0,
        "payload_utf8_bytes": sum(len(proposal.canonical(j["payload"]).encode()) for j in jobs),
        "reference_eligible": False, "confidence_calibrated": False, "scientific_truth_validated": False}
    for f in (root / "jev-plan.json", folder / "plan.json"):
        f.write_text(json.dumps(plan))
    consent = {"approved": True, "budget_usd": 5.0, "currency": "USD", "scope": "pilot",
        "plan_key": key, "approved_by": "user", "approved_at": "2026-09-29T19:00:00+00:00"}
    transaction = {"id": root.name, "production_import": "not_started", "jev_plan_key": key, "jev_approval": consent}
    (root / "transaction.json").write_text(json.dumps(transaction))
    return plan, jobs


class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "pilot"
        self.plan, self.jobs = fixture(self.root)
        self.env = patch.dict(runner.os.environ, {"OPENROUTER_API_KEY": "offline-test-key"})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.calls = 0

    def transport(self, payload, key):
        self.calls += 1
        return 200, json.dumps(valid_response()).encode()

    def ledger(self):
        return sqlite3.connect(runner.execution_folder(self.root, self.plan) / "ledger.sqlite")

    def test_budget_argument_cannot_create_approval(self):
        state = json.loads((self.root / "transaction.json").read_text())
        del state["jev_approval"]
        (self.root / "transaction.json").write_text(json.dumps(state))
        with self.assertRaises(runner.RunBlocked):
            runner.run(self.root, budget=5, transport=self.transport)
        self.assertEqual(self.calls, 0)
        self.assertFalse(runner.execution_folder(self.root, self.plan).exists())

    def test_budget_cannot_exceed_approval(self):
        with self.assertRaises(runner.RunBlocked):
            runner.run(self.root, budget=5.01, transport=self.transport)
        self.assertEqual(self.calls, 0)

    def test_exact_unicode_pdf_and_legacy_sources_verified(self):
        other = Path(self.temp.name) / "pdf-pilot"
        fixture(other, count=1, pdf=True)
        _, jobs, audit = runner.preflight(other)
        self.assertEqual(audit["targets_verified"], 2)
        self.assertTrue(jobs[-1]["target"]["TARGET"].startswith("😀"))

    def test_changed_source_stops_before_network(self):
        (self.root / "legacy.jsonl").write_text('{"sent":"changed"}\n')
        with self.assertRaises(runner.RunBlocked):
            runner.run(self.root, transport=self.transport)
        self.assertEqual(self.calls, 0)

    def test_reservation_is_committed_before_network(self):
        def inspect(payload, key):
            with self.ledger() as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM reservations").fetchone()[0], 1)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM calls").fetchone()[0], 0)
                self.assertEqual(runner.spent_and_held(db), (runner.Decimal(0), runner.RESERVATION_USD))
            return self.transport(payload, key)
        result = runner.run(self.root, max_calls=1, transport=inspect)
        self.assertEqual(result["accepted_annotations"], 1)
        self.assertEqual(result["held_reservations_usd"], "0")

    def test_successful_resume_never_resends_completed_targets(self):
        first = runner.run(self.root, max_calls=1, transport=self.transport)
        self.assertEqual(first["status"], "paused_after_call_limit")
        second = runner.run(self.root, transport=self.transport)
        self.assertEqual(second["status"], "complete")
        self.assertEqual(second["accepted_annotations"], 2)
        self.assertEqual(second["observed_cost_usd"], "0.0006")
        runner.run(self.root, transport=self.transport)
        self.assertEqual(self.calls, 2)

    def test_unknown_cost_holds_reservation_and_blocks_resume(self):
        def unknown(payload, key):
            self.calls += 1
            value = valid_response()
            del value["usage"]["cost"]
            return 200, json.dumps(value).encode()
        first = runner.run(self.root, transport=unknown)
        self.assertEqual(first["status"], "stopped_uncertain")
        self.assertEqual(first["held_reservations_usd"], "0.10")
        again = runner.run(self.root, transport=self.transport)
        self.assertEqual(again["status"], "blocked_existing_ledger")
        self.assertEqual(self.calls, 1)

    def test_timeout_has_no_retry_and_no_uncertain_resend(self):
        def timeout(payload, key):
            self.calls += 1
            raise TimeoutError("do not print credential secrets")
        result = runner.run(self.root, transport=timeout)
        self.assertEqual(result["status"], "stopped_uncertain")
        runner.run(self.root, transport=self.transport)
        self.assertEqual(self.calls, 1)
        with self.ledger() as db:
            self.assertEqual(db.execute("SELECT transport_error FROM calls").fetchone()[0], "TimeoutError")

    def test_rejected_labels_are_charged_and_raw_is_durable_first(self):
        value = valid_response()
        value["answers"]["s0_role"]["choice"] = "invented"
        raw = json.dumps(value).encode()
        def bad(payload, key):
            self.calls += 1
            return 200, raw
        original = runner.validate_response
        def inspect(response, pinned=None):
            with self.ledger() as db:
                self.assertEqual(db.execute("SELECT raw,cost_usd FROM calls").fetchone(), (raw, "0.0003"))
                self.assertEqual(db.execute("SELECT COUNT(*) FROM annotations").fetchone()[0], 0)
            return original(response, pinned)
        with patch.object(runner, "validate_response", inspect):
            result = runner.run(self.root, transport=bad)
        self.assertEqual(result["status"], "stopped_rejected")
        self.assertEqual(result["observed_cost_usd"], "0.0003")
        self.assertEqual(result["accepted_annotations"], 0)
        runner.run(self.root, transport=self.transport)
        self.assertEqual(self.calls, 1)

    def test_reply_committed_before_crash_recovers_offline(self):
        with patch.object(runner, "settle", side_effect=RuntimeError("simulated crash after raw commit")):
            with self.assertRaises(RuntimeError):
                runner.run(self.root, max_calls=1, transport=self.transport)
        result = runner.run(self.root, transport=self.transport)
        self.assertEqual(result["accepted_annotations"], 2)
        self.assertEqual(self.calls, 2)

    def test_reservation_prevents_next_call_above_remaining_budget(self):
        def charged(payload, key):
            self.calls += 1
            return 200, json.dumps(valid_response(cost=0.06)).encode()
        result = runner.run(self.root, budget="0.15", transport=charged)
        self.assertEqual(result["status"], "stopped_budget")
        self.assertEqual(self.calls, 1)
        self.assertEqual(result["observed_cost_usd"], "0.06")

    def test_insufficient_budget_sends_zero_calls(self):
        result = runner.run(self.root, budget="0.09", transport=self.transport)
        self.assertEqual(result["status"], "stopped_budget")
        self.assertEqual(self.calls, 0)

    def test_model_resolution_must_be_exact_and_consistent(self):
        for wrong in ("typesafe/jev-1.130", "typesafe/jev-1.13-latest", "typesafe/jev-1.14"):
            with self.assertRaises(runner.RunBlocked):
                runner.validate_response(valid_response(model=wrong))
        runner.run(self.root, max_calls=1, transport=self.transport)
        def changed(payload, key):
            return 200, json.dumps(valid_response(model="typesafe/jev-1.13-20260918")).encode()
        result = runner.run(self.root, transport=changed)
        self.assertEqual(result["status"], "stopped_rejected")
        self.assertEqual(result["accepted_annotations"], 1)
        self.assertEqual(result["observed_cost_usd"], "0.0006")

    def test_mutated_annotation_blocks_resume_without_paid_call(self):
        runner.run(self.root, max_calls=1, transport=self.transport)
        with self.ledger() as db:
            result = json.loads(db.execute("SELECT result_json FROM annotations").fetchone()[0])
            result["qualite"]["choice"] = "fragment"
            db.execute("UPDATE annotations SET result_json=?", (proposal.canonical(result),))
        result = runner.run(self.root, transport=self.transport)
        self.assertEqual(result["status"], "blocked_existing_ledger")
        self.assertEqual(self.calls, 1)

    def test_export_keeps_exact_target_and_provisional_flags(self):
        runner.run(self.root, max_calls=1, transport=self.transport)
        path = runner.execution_folder(self.root, self.plan) / "annotations.jsonl"
        value = json.loads(path.read_text())
        self.assertEqual(value["id"], self.jobs[0]["target"]["id"])
        self.assertEqual(value["target"], self.jobs[0]["target"])
        self.assertFalse(value["reference_eligible"])
        self.assertFalse(value["scientific_truth_validated"])

    def test_probabilities_and_cost_types_fail_closed(self):
        for bad in (True, -0.1, float("nan"), float("inf"), "0.3"):
            self.assertIsNone(runner.numeric_cost(bad))
        for bad in (True, -0.1, float("nan"), float("inf")):
            value = valid_response()
            value["answers"]["s0_qualite"]["probabilities"]["prose"] = bad
            with self.assertRaises(runner.RunBlocked):
                runner.validate_response(value)
        value = valid_response()
        value["answers"]["s0_qualite"]["probabilities"]["prose"] = 0.8
        with self.assertRaises(runner.RunBlocked):
            runner.validate_response(value)

    def test_credentials_use_only_openrouter_entry(self):
        path = Path(self.temp.name) / "auth.json"
        path.write_text(json.dumps({"other-provider": {"key": "never-selected"},
            "openrouter": {"type": "api", "key": "openrouter-only"}}))
        with patch.dict(runner.os.environ, {}, clear=True):
            self.assertEqual(runner.credentials(path), "openrouter-only")
        path.write_text(json.dumps({"other-provider": {"key": "never-selected"}}))
        with patch.dict(runner.os.environ, {}, clear=True), self.assertRaises(runner.RunBlocked):
            runner.credentials(path)


if __name__ == "__main__":
    unittest.main()
