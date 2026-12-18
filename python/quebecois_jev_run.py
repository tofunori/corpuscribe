"""Execute the saved French Jev pilot with durable accounting, never import it.

The default CLI only verifies the proposal. A paid run additionally requires an
explicit, plan-bound approval in transaction.json. Requests are serialized and
never retried: a lost response keeps its reservation and blocks further calls.
"""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import time
from typing import Callable
import urllib.error
import urllib.request
import uuid
import xml.etree.ElementTree as ET

import quebecois_jev as proposal

ENDPOINT = "https://openrouter.ai/api/alpha/decisions"
RESERVATION_USD = Decimal("0.10")
MAX_APPROVED_BUDGET_USD = Decimal("5.00")
LEDGER_SCHEMA = "redaction-qc-jev-execution-v1"
RESOLVED_MODEL = re.compile(r"typesafe/jev-1\.13(?:-[0-9]{8})?\Z")
NS = {"x": "http://www.w3.org/1999/xhtml"}
INVALID_XML = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


class RunBlocked(RuntimeError):
    """A fail-closed condition; messages contain no credentials or API body."""


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def file_sha(path: Path | str) -> str:
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RunBlocked(message)


def numeric_cost(value) -> Decimal | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value) or value < 0:
        return None
    return Decimal(str(value))


def approval(root: Path, plan: dict, requested_budget: float | str) -> tuple[dict, Decimal]:
    transaction = json.loads((root / "transaction.json").read_text())
    require(transaction.get("id") == root.name, "Transaction identity mismatch")
    require(transaction.get("production_import") == "not_started", "Production import must remain unstarted")
    require(transaction.get("jev_plan_key") == plan["key"], "Transaction does not identify this plan")
    value = transaction.get("jev_approval", {})
    require(isinstance(value, dict) and value.get("approved") is True,
            "Explicit transaction.jev_approval is absent; --budget is not authorization")
    require(value.get("approved_by") == "user" and value.get("scope") == "pilot"
            and value.get("currency") == "USD" and value.get("plan_key") == plan["key"]
            and isinstance(value.get("approved_at"), str) and bool(value["approved_at"].strip()),
            "Approval must identify the user, USD pilot scope, date and exact plan")
    approved = numeric_cost(value.get("budget_usd"))
    require(approved is not None and Decimal(0) < approved <= MAX_APPROVED_BUDGET_USD,
            "Approved budget must be positive and no greater than 5 USD")
    try:
        requested = Decimal(str(requested_budget))
    except Exception:
        raise RunBlocked("Invalid requested budget") from None
    require(requested.is_finite() and Decimal(0) < requested <= approved,
            "Requested budget exceeds or invalidates the durable approval")
    return value, requested


def credentials(credential_file: Path | None = None) -> str:
    key = os.environ.get("OPENROUTER_API_KEY")
    if key and key.strip():
        return key.strip()
    if credential_file is not None:
        try:
            # OpenCode auth.json: inspect only the OpenRouter entry. Never log
            # the document, enumerate providers or try another provider's key.
            item = json.loads(credential_file.read_text()).get("openrouter")
            key = item.get("key") if isinstance(item, dict) and item.get("type") == "api" else None
        except Exception:
            raise RunBlocked("Cannot read the OpenRouter API credential") from None
        if isinstance(key, str) and key.strip():
            return key.strip()
    raise RunBlocked("OpenRouter credential is absent; no request sent")


def preflight(root: Path) -> tuple[dict, list[dict], dict]:
    """Read-only verification of every job, not merely the first batch."""
    root = root.resolve()
    plan = json.loads((root / "jev-plan.json").read_text())
    signature = plan["signature"]
    require(signature["model"] == proposal.MODEL and signature["schema"] == proposal.SCHEMA,
            "Unexpected requested model or schema")
    require(plan["key"] == proposal.digest(proposal.canonical(signature).encode()), "Plan signature mismatch")
    expected_jobs = root / "jev-proposal" / plan["key"] / "jobs.jsonl"
    require(Path(plan["jobs_path"]).resolve() == expected_jobs, "Unexpected jobs location")
    require(json.loads((expected_jobs.parent / "plan.json").read_text()) == plan, "Saved plans differ")
    require(plan.get("execution") == "not_started" and plan.get("paid_calls") == 0,
            "The saved proposal must remain unexecuted; execution lives in a separate ledger")
    require(all(plan.get(k) is False for k in ("reference_eligible", "confidence_calibrated", "scientific_truth_validated")),
            "Proposal cannot promote references or scientific validity")
    require(file_sha(root / "catalogue.json") == signature["catalogue_sha256"], "Catalogue bytes changed")
    require(file_sha(proposal.__file__) == signature["preparer_sha256"], "Preparer bytes changed")
    require(proposal.digest(proposal.canonical([proposal.DIMENSIONS, proposal.INSTRUCTION]).encode())
            == signature["rubric_sha256"], "Rubric or prompt changed")
    jobs = [json.loads(line) for line in expected_jobs.read_text().splitlines()]
    require(0 < len(jobs) <= 200 and len(jobs) == plan["sentences"], "Invalid pilot size")
    targets = [j["target"] for j in jobs]
    require(proposal.digest(proposal.canonical(targets).encode()) == signature["targets_sha256"], "Targets changed")
    require(len({t["id"] for t in targets}) == len(jobs), "Duplicate target IDs")
    require(len({t["article"] for t in targets}) == plan["documents"] == len(jobs), "Pilot must use distinct articles")
    require(len({t["TARGET"] for t in targets}) == len(jobs), "Duplicate target texts")
    require(plan["decision_questions"] == len(jobs) * 4, "Question count mismatch")
    require(plan["payload_utf8_bytes"] == sum(len(proposal.canonical(j["payload"]).encode()) for j in jobs),
            "Payload byte count mismatch")
    hashes: dict[str, str] = {}
    layouts: dict[str, list] = {}
    legacy: dict[str, list[str]] = {}
    audit = Counter()
    def checked_sha(path: str | Path) -> str:
        key = str(path)
        if key not in hashes:
            hashes[key] = file_sha(path)
        return hashes[key]
    database = root / "quebecois-pilot.sqlite"
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
        require(db.execute("PRAGMA quick_check").fetchone()[0] == "ok", "Source database failed quick_check")
        stored = db.execute("SELECT value FROM pilot_metadata WHERE key='catalogue_sha256'").fetchone()
        require(stored and json.loads(stored[0]) == signature["catalogue_sha256"], "Source DB catalogue signature mismatch")
        for job in jobs:
            target = job["target"]
            source = target["source"]
            ident = target["id"]
            require(job["payload"] == proposal.payload(target), "Payload/state/questions mismatch: " + ident)
            require(job["payload_sha256"] == proposal.digest(proposal.canonical(job["payload"]).encode()),
                    "Payload bytes mismatch: " + ident)
            require(source.get("paragraph_verified") is False, "Unverified block was labelled a paragraph: " + ident)
            require(proposal.candidate_sentence(target["TARGET"]), "Target no longer meets proposal filter: " + ident)
            kind = source["kind"]
            audit[kind] += 1
            if kind == "legacy_jsonl_sentence":
                row = db.execute("SELECT s.article,s.section,s.text,p.source_path,p.source_line,p.source_sha256 "
                    "FROM sentences s JOIN sentence_provenance p ON p.sentence_id=s.id "
                    "JOIN documents d ON d.id=s.article WHERE s.id=? AND d.genre='article'", (ident,)).fetchone()
                require(row == (target["article"], target["section"], target["TARGET"], source["path"], source["line"], source["sha256"]),
                        "Legacy database provenance mismatch: " + ident)
                require(checked_sha(source["path"]) == source["sha256"], "Legacy source bytes changed: " + ident)
                if source["path"] not in legacy:
                    legacy[source["path"]] = Path(source["path"]).read_text().splitlines()
                require(isinstance(source["line"], int) and not isinstance(source["line"], bool)
                        and 1 <= source["line"] <= len(legacy[source["path"]]), "Invalid JSONL line: " + ident)
                require(json.loads(legacy[source["path"]][source["line"] - 1])["sent"] == target["TARGET"],
                        "Legacy JSONL target mismatch: " + ident)
                require(target["previous_entry"] == target["next_entry"] == "", "Invented legacy neighbors: " + ident)
            elif kind == "pending_pdf_block_span":
                row = db.execute("SELECT b.candidate_id,b.page_pdf,b.bbox_json,b.text,b.pdf_sha256,b.extraction_sha256,b.review_status,c.metadata_json "
                    "FROM source_blocks b JOIN candidates c ON c.id=b.candidate_id WHERE b.id=?", (source["block_id"],)).fetchone()
                require(row is not None, "Source block absent: " + ident)
                article, page, bbox, block, pdf_sha, extraction_sha, status, raw_meta = row
                candidate = json.loads(raw_meta)
                selected = candidate.get("selectedPdfSource", {})
                require(candidate.get("genre") == "article" and candidate.get("selectionStatus") == "selected_pending_sentence_review",
                        "Source article is not selected: " + ident)
                require(article == target["article"] and page == source["page_pdf"] and json.loads(bbox) == source["bbox"],
                        "Block address/bbox mismatch: " + ident)
                start, end = source["start"], source["end"]
                require(all(isinstance(x, int) and not isinstance(x, bool) for x in (start, end))
                        and 0 <= start < end <= len(block) and block[start:end] == target["TARGET"], "Exact Unicode offsets mismatch: " + ident)
                require(source["offset_unit"] == "unicode_codepoints" and target["section"] == "unknown", "Unexpected offset/section: " + ident)
                require(status == source.get("extraction_review") == "pending", "Excluded or reviewed block in proposal: " + ident)
                ranges = list(proposal.spans(block))
                matching = [i for i, r in enumerate(ranges) if r == (start, end, target["TARGET"])]
                require(len(matching) == 1, "Target span cannot be reproduced: " + ident)
                i = matching[0]
                require(target["previous_entry"] == (ranges[i - 1][2] if i else "")
                        and target["next_entry"] == (ranges[i + 1][2] if i + 1 < len(ranges) else ""), "Neighbors differ from same-block entries: " + ident)
                require(ident == source["block_id"] + ":" + str(start) + ":" + str(end), "Target ID differs from offsets: " + ident)
                require(source["pdf_path"] == selected.get("pdf_path")
                        and source["pdf_sha256"] == pdf_sha == selected.get("pdf_sha256"), "Selected PDF mismatch: " + ident)
                require(checked_sha(source["pdf_path"]) == pdf_sha, "PDF bytes changed: " + ident)
                layout = root / "extracted" / article / "layout.xhtml"
                require(checked_sha(layout) == extraction_sha == source["extraction_sha256"], "Extraction bytes changed: " + ident)
                if article not in layouts:
                    layouts[article] = ET.fromstring(INVALID_XML.sub("\ufffd", layout.read_text())).findall(".//x:page", NS)
                pages = layouts[article]
                require(isinstance(page, int) and 1 <= page <= len(pages), "Invalid physical page: " + ident)
                bn = int(source["block_id"].rsplit(":b", 1)[1])
                blocks = pages[page - 1].findall(".//x:block", NS)
                require(1 <= bn <= len(blocks), "Invalid extraction block: " + ident)
                xb = blocks[bn - 1]
                text = "\n".join(" ".join(w.text or "" for w in ln.findall("x:word", NS)) for ln in xb.findall("x:line", NS))
                require(text == block and {k: float(xb.attrib[k]) for k in ("xMin", "yMin", "xMax", "yMax")} == source["bbox"],
                        "Raw XHTML block text/bbox mismatch: " + ident)
            else:
                raise RunBlocked("Unknown source kind: " + ident)
    audit["targets_verified"] = len(jobs)
    audit["source_files_hashed"] = len(hashes)
    return plan, jobs, dict(audit)


def validate_response(value: dict, pinned_model: str | None = None) -> dict:
    require(isinstance(value, dict), "Response is not an object")
    model = value.get("model")
    require(isinstance(model, str) and bool(RESOLVED_MODEL.fullmatch(model)), "Unexpected returned model version")
    require(pinned_model is None or model == pinned_model, "Resolved model changed during this pilot")
    answers = value.get("answers")
    require(isinstance(answers, dict) and set(answers) == {"s0_" + d for d in proposal.DIMENSIONS}, "Missing or extra answer dimensions")
    for dimension, labels in proposal.DIMENSIONS.items():
        item = answers["s0_" + dimension]
        require(isinstance(item, dict) and item.get("type") == "choice" and item.get("choice") in labels, "Invalid choice label")
        probabilities = item.get("probabilities")
        require(isinstance(probabilities, dict) and set(probabilities) == set(labels), "Missing or extra probability labels")
        numbers = list(probabilities.values())
        require(all(isinstance(n, (int, float)) and not isinstance(n, bool) and math.isfinite(n) and 0 <= n <= 1 for n in numbers), "Invalid probability value")
        require(abs(sum(numbers) - 1) <= 0.01, "Probability sum is not one")
        require(probabilities[item["choice"]] >= max(numbers) - 0.02, "Choice conflicts with probabilities")
        if "confidence" in item:
            n = item["confidence"]
            require(isinstance(n, (int, float)) and not isinstance(n, bool) and math.isfinite(n) and 0 <= n <= 1, "Invalid confidence")
    return {d: answers["s0_" + d] for d in proposal.DIMENSIONS}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(request.full_url, code, "Redirect refused", headers, fp)


def http_post(payload: dict, key: str) -> tuple[int, bytes]:
    request = urllib.request.Request(ENDPOINT, data=proposal.canonical(payload).encode(),
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"}, method="POST")
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(request, timeout=60) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        # Preserve the primary error response too. There is no retry branch.
        return error.code, error.read()


def execution_folder(root: Path, plan: dict) -> Path:
    return root / "jev-proposal" / plan["key"] / "execution"


@contextmanager
def serialized(folder: Path):
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / "run.lock").open("a") as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RunBlocked("Another runner owns this execution ledger") from None
        try:
            yield
        finally:
            fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def connect_ledger(path: Path, plan: dict, consent: dict) -> sqlite3.Connection:
    db = sqlite3.connect(path, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=FULL")
    db.executescript("""
        CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS reservations(
          target_id TEXT PRIMARY KEY,call_id TEXT UNIQUE NOT NULL,payload_sha256 TEXT NOT NULL,
          reserved_usd TEXT NOT NULL,reserved_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS calls(
          call_id TEXT PRIMARY KEY REFERENCES reservations(call_id),target_id TEXT UNIQUE NOT NULL,
          http_status INTEGER,seconds REAL NOT NULL,raw BLOB NOT NULL,response_sha256 TEXT NOT NULL,
          cost_usd TEXT,model TEXT,transport_error TEXT,received_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS outcomes(
          call_id TEXT PRIMARY KEY REFERENCES calls(call_id),status TEXT NOT NULL,
          reason TEXT NOT NULL,recorded_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS annotations(
          target_id TEXT PRIMARY KEY,call_id TEXT UNIQUE NOT NULL REFERENCES calls(call_id),
          article TEXT NOT NULL,payload_sha256 TEXT NOT NULL,model TEXT NOT NULL,
          target_json TEXT NOT NULL,result_json TEXT NOT NULL,created_at TEXT NOT NULL);
    """)
    expected = {"ledger_schema": LEDGER_SCHEMA, "signature": proposal.canonical(plan["signature"]),
                "plan_key": plan["key"], "approval": proposal.canonical(consent),
                "runner_sha256": file_sha(__file__), "reservation_usd": str(RESERVATION_USD)}
    try:
        db.execute("BEGIN IMMEDIATE")
        for key, value in expected.items():
            old = db.execute("SELECT value FROM metadata WHERE key=?", (key,)).fetchone()
            require(old is None or old[0] == value, "Execution ledger signature/approval/policy changed")
            db.execute("INSERT OR IGNORE INTO metadata VALUES(?,?)", (key, value))
        db.commit()
    except BaseException:
        db.rollback()
        db.close()
        raise
    return db


def spent_and_held(db: sqlite3.Connection) -> tuple[Decimal, Decimal]:
    spent = sum((Decimal(r[0]) for r in db.execute("SELECT cost_usd FROM calls WHERE cost_usd IS NOT NULL")), Decimal(0))
    held = sum((Decimal(r[0]) for r in db.execute("SELECT r.reserved_usd FROM reservations r LEFT JOIN calls c ON c.call_id=r.call_id WHERE c.cost_usd IS NULL")), Decimal(0))
    return spent, held


def settle(db: sqlite3.Connection, call_id: str, job: dict) -> str:
    """Labels are checked only after raw bytes and observed cost are committed."""
    row = db.execute("SELECT * FROM calls WHERE call_id=?", (call_id,)).fetchone()
    reason = ""
    result = None
    if row["cost_usd"] is None:
        status, reason = "uncertain", "Missing, invalid or unknown usage.cost; reservation retained"
    else:
        try:
            require(row["http_status"] == 200 and row["transport_error"] is None, "Non-success API response")
            value = json.loads(bytes(row["raw"]))
            pinned = db.execute("SELECT value FROM metadata WHERE key='resolved_model'").fetchone()
            result = validate_response(value, pinned[0] if pinned else None)
            require(Decimal(row["cost_usd"]) <= RESERVATION_USD, "Observed cost exceeded per-call reservation")
            status = "accepted"
        except Exception as error:
            status = "rejected"
            reason = str(error) if isinstance(error, RunBlocked) else "Invalid response JSON/labels"
    db.execute("BEGIN IMMEDIATE")
    try:
        if status == "accepted":
            db.execute("INSERT OR IGNORE INTO metadata VALUES('resolved_model',?)", (row["model"],))
            db.execute("INSERT INTO annotations VALUES(?,?,?,?,?,?,?,?)", (job["target"]["id"], call_id,
                job["target"]["article"], job["payload_sha256"], row["model"],
                proposal.canonical(job["target"]), proposal.canonical(result), now()))
        db.execute("INSERT INTO outcomes VALUES(?,?,?,?)", (call_id, status, reason, now()))
        db.commit()
    except BaseException:
        db.rollback()
        raise
    return status


def reconcile(db: sqlite3.Connection, jobs: list[dict]) -> None:
    """Recover committed replies offline; never resend an existing reservation."""
    by_id = {j["target"]["id"]: j for j in jobs}
    for row in db.execute("SELECT * FROM reservations").fetchall():
        require(row["target_id"] in by_id and row["payload_sha256"] == by_id[row["target_id"]]["payload_sha256"]
                and Decimal(row["reserved_usd"]) == RESERVATION_USD, "Reservation does not match this proposal")
    for row in db.execute("SELECT * FROM calls").fetchall():
        reservation = db.execute("SELECT * FROM reservations WHERE call_id=?", (row["call_id"],)).fetchone()
        require(reservation and reservation["target_id"] == row["target_id"], "Call/reservation identity mismatch")
        raw = bytes(row["raw"])
        require(proposal.digest(raw) == row["response_sha256"], "Saved raw response changed")
        try:
            value = json.loads(raw)
            cost = numeric_cost(value.get("usage", {}).get("cost")) if isinstance(value, dict) and isinstance(value.get("usage"), dict) else None
        except Exception:
            cost = None
        require((str(cost) if cost is not None else None) == row["cost_usd"], "Saved usage.cost mismatch")
        if not db.execute("SELECT 1 FROM outcomes WHERE call_id=?", (row["call_id"],)).fetchone():
            settle(db, row["call_id"], by_id[row["target_id"]])
    for row in db.execute("SELECT * FROM annotations").fetchall():
        job = by_id.get(row["target_id"])
        outcome = db.execute("SELECT status FROM outcomes WHERE call_id=?", (row["call_id"],)).fetchone()
        call = db.execute("SELECT * FROM calls WHERE call_id=?", (row["call_id"],)).fetchone()
        pinned = db.execute("SELECT value FROM metadata WHERE key='resolved_model'").fetchone()
        require(job and outcome and outcome[0] == "accepted" and row["payload_sha256"] == job["payload_sha256"]
                and row["target_json"] == proposal.canonical(job["target"])
                and row["article"] == job["target"]["article"] and call
                and call["target_id"] == row["target_id"] and call["http_status"] == 200
                and call["cost_usd"] is not None and call["transport_error"] is None
                and pinned and call["model"] == row["model"] == pinned[0], "Saved annotation provenance/model mismatch")
        try:
            value = json.loads(bytes(call["raw"]))
            raw_result = validate_response(value, pinned[0])
            require(value["model"] == row["model"] and proposal.canonical(raw_result) == row["result_json"],
                    "Saved annotation differs from validated raw response")
        except RunBlocked:
            raise
        except Exception:
            raise RunBlocked("Invalid saved annotation/raw response") from None
    require(db.execute("SELECT COUNT(*) FROM annotations").fetchone()[0]
            == db.execute("SELECT COUNT(*) FROM outcomes WHERE status='accepted'").fetchone()[0],
            "Accepted calls and annotations are incomplete")
    require(db.execute("SELECT COUNT(*) FROM outcomes WHERE status!='accepted'").fetchone()[0] == 0,
            "Rejected/uncertain response requires review; no automatic retry or further call")
    _, held = spent_and_held(db)
    require(held == 0, "Unsettled reservation requires review; no automatic resend")


def report(db: sqlite3.Connection, plan: dict, budget: Decimal, audit: dict, status: str) -> dict:
    rows = db.execute("SELECT result_json FROM annotations").fetchall()
    results = [json.loads(r[0]) for r in rows]
    spent, held = spent_and_held(db)
    counts = {d: dict(Counter(r[d]["choice"] for r in results)) for d in proposal.DIMENSIONS}
    thresholds = {str(p): sum(r["qualite"]["choice"] == "prose" and r["qualite"]["probabilities"]["prose"] >= p for r in results) for p in (0.5, 0.7, 0.9)}
    return {"generated_at": now(), "status": status, "plan_key": plan["key"], "model_requested": proposal.MODEL,
        "schema": proposal.SCHEMA, "source_verification": audit, "planned_targets": plan["sentences"],
        "accepted_annotations": len(results), "paid_attempts": db.execute("SELECT COUNT(*) FROM reservations").fetchone()[0],
        "response_records": db.execute("SELECT COUNT(*) FROM calls").fetchone()[0],
        "outcomes": dict(db.execute("SELECT status,COUNT(*) FROM outcomes GROUP BY status").fetchall()),
        "approved_execution_budget_usd": str(budget), "observed_cost_usd": str(spent), "held_reservations_usd": str(held),
        "accounted_exposure_usd": str(spent + held), "classification_counts": counts,
        "estimated_prose_candidates_by_quality_probability": thresholds,
        "probabilities_are_calibrated": False, "reference_eligible": False, "scientific_truth_validated": False,
        "limits": ["Prose counts are estimated extraction triage, not stylistic or scientific validation.",
                   "Adjacent entries are not certified paragraphs; unknown sections remain unknown.",
                   "The 0.10 USD reservation is a conservative accounting policy, not a provider price guarantee.",
                   "Unknown usage.cost retains its reservation and blocks all further calls."]}


def write_report(folder: Path, value: dict, db: sqlite3.Connection | None = None) -> None:
    (folder / "report.json").write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    (folder / "report.md").write_text(
        f"Pilote Jev : {value['status']}. {value['accepted_annotations']} annotations acceptées sur {value['planned_targets']} cibles.\n\n"
        f"{value['paid_attempts']} tentatives réservées ; coût observé : {value['observed_cost_usd']} USD ; réservations non résolues : {value['held_reservations_usd']} USD.\n\n"
        "Les réponses brutes et les coûts, y compris les réponses rejetées, sont conservés dans le journal SQLite séparé. Aucun document ni aucune phrase n’est automatiquement admis comme référence. Les probabilités ne sont pas calibrées et la vérité scientifique n’est pas validée.\n\n"
        "Les nombres de prose ci-dessous estiment uniquement la qualité d’extraction selon Jev :\n\n"
        + "\n".join(f"- Probabilité de prose ≥ {p} : {n}" for p, n in value["estimated_prose_candidates_by_quality_probability"].items()) + "\n")
    if db is not None and value["status"] != "blocked_existing_ledger":
        with (folder / "annotations.jsonl").open("w") as output:
            for row in db.execute("SELECT * FROM annotations ORDER BY target_id"):
                output.write(proposal.canonical({"id": row["target_id"], "article": row["article"],
                    "call_id": row["call_id"], "model": row["model"], "payload_sha256": row["payload_sha256"],
                    "target": json.loads(row["target_json"]), "dimensions": json.loads(row["result_json"]),
                    "reference_eligible": False, "scientific_truth_validated": False}) + "\n")


def run(root: Path, budget: float | str = 5, credential_file: Path | None = None,
        max_calls: int | None = None, transport: Callable | None = None) -> dict:
    root = root.resolve()
    plan, jobs, audit = preflight(root)
    consent, budget_decimal = approval(root, plan, budget)
    require(max_calls is None or isinstance(max_calls, int) and not isinstance(max_calls, bool) and max_calls > 0, "Invalid call limit")
    key = credentials(credential_file)
    folder = execution_folder(root, plan)
    transport = transport or http_post
    with serialized(folder):
        db = connect_ledger(folder / "ledger.sqlite", plan, consent)
        status = "complete"
        try:
            try:
                reconcile(db, jobs)
            except RunBlocked:
                status = "blocked_existing_ledger"
                value = report(db, plan, budget_decimal, audit, status)
                write_report(folder, value, db)
                return value
            completed = {r[0] for r in db.execute("SELECT target_id FROM annotations")}
            sent = 0
            for job in jobs:
                ident = job["target"]["id"]
                if ident in completed:
                    continue
                if max_calls is not None and sent >= max_calls:
                    status = "paused_after_call_limit"
                    break
                current_consent, current_budget = approval(root, plan, budget)
                require(current_consent == consent and current_budget == budget_decimal, "Approval changed during execution")
                spent, held = spent_and_held(db)
                if spent + held + RESERVATION_USD > budget_decimal:
                    status = "stopped_budget"
                    break
                call_id = uuid.uuid4().hex
                # This FULL-synchronous commit precedes every possible network
                # effect. A crash from here onward cannot trigger a resend.
                db.execute("BEGIN IMMEDIATE")
                try:
                    db.execute("INSERT INTO reservations VALUES(?,?,?,?,?)", (ident, call_id, job["payload_sha256"], str(RESERVATION_USD), now()))
                    db.commit()
                except BaseException:
                    db.rollback()
                    raise
                started = time.perf_counter()
                error_name = None
                try:
                    http_status, raw = transport(job["payload"], key)
                    require(isinstance(raw, bytes), "Transport must return raw response bytes")
                except Exception as error:
                    # The exception text may contain credentials or a URL.
                    # Retain only its type, and never retry the reservation.
                    http_status, raw, error_name = None, b"", type(error).__name__
                elapsed = round(time.perf_counter() - started, 6)
                try:
                    response = json.loads(raw)
                    cost = numeric_cost(response.get("usage", {}).get("cost")) if isinstance(response, dict) and isinstance(response.get("usage"), dict) else None
                    model = response.get("model") if isinstance(response, dict) and isinstance(response.get("model"), str) else None
                except Exception:
                    cost, model = None, None
                # Raw body + cost are committed before attempting any labels.
                db.execute("BEGIN IMMEDIATE")
                try:
                    db.execute("INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,?)", (call_id, ident, http_status, elapsed, raw,
                        proposal.digest(raw), str(cost) if cost is not None else None, model, error_name, now()))
                    db.commit()
                except BaseException:
                    db.rollback()
                    raise
                outcome = settle(db, call_id, job)
                sent += 1
                if outcome != "accepted":
                    status = "stopped_" + outcome
                    break
            value = report(db, plan, budget_decimal, audit, status)
            write_report(folder, value, db)
            return value
        finally:
            db.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("transaction_directory", type=Path)
    parser.add_argument("--run", action="store_true", help="Send requests only with durable plan-bound user approval")
    parser.add_argument("--budget", type=str, default="5", help="Additional USD bound; never constitutes approval")
    parser.add_argument("--credential-file", type=Path, help="OpenCode auth.json; only openrouter API entry is used")
    parser.add_argument("--max-calls", type=int, help="Pause after this many new calls (e.g. 1 for the first inspected response)")
    args = parser.parse_args()
    try:
        if args.run:
            value = run(args.transaction_directory, args.budget, args.credential_file, args.max_calls)
        else:
            plan, jobs, audit = preflight(args.transaction_directory)
            value = {"status": "verified_unexecuted_proposal", "plan_key": plan["key"], "targets": len(jobs),
                     "source_verification": audit, "paid_calls": 0}
        print(json.dumps(value, ensure_ascii=False, indent=2))
        return 0 if value["status"] in {"complete", "paused_after_call_limit", "verified_unexecuted_proposal"} else 2
    except Exception as error:
        # Never expose arbitrary exception messages (JSON/transport/auth may
        # contain secrets). Our own checked conditions are deliberately safe.
        print(json.dumps({"status": "blocked", "reason": str(error) if isinstance(error, RunBlocked) else type(error).__name__}, ensure_ascii=False))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
