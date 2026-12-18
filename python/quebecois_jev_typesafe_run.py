"""Direct TypeSafe pilot: separate durable ledger, no automatic reference import.

Default execution is offline preflight. --run requires an explicit plan/endpoint
approval. Billing below is calculated from observed token usage and the saved
documented price, never represented as an invoice. No request is ever retried.
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
import json
import os
from pathlib import Path
import sqlite3
import time
import urllib.error
import urllib.request
import uuid

import quebecois_jev as proposal
import quebecois_jev_run as shared

MODEL = "jev-1.13.0"
ENDPOINT = "https://api.typesafe.ai/v1/systemone"
INPUT_USD_PER_MILLION = Decimal("0.042")
OUTPUT_USD_PER_MILLION = Decimal("0")
RESERVATION_USD = Decimal("0.10")
OPENROUTER_HOLD_FLOOR_USD = Decimal("0.10")
MAX_BUDGET_USD = Decimal("5")
LEDGER_SCHEMA = "redaction-qc-jev-typesafe-execution-v1"
RunBlocked = shared.RunBlocked
require = shared.require
file_sha = shared.file_sha


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def preflight(root: Path) -> tuple[dict, list[dict], dict]:
    root = root.resolve()
    source_plan, source_jobs, audit = shared.preflight(root)
    plan = json.loads((root / "jev-typesafe-plan.json").read_text())
    signature = plan["signature"]
    require(signature.get("provider") == "typesafe-direct" and signature.get("endpoint") == ENDPOINT
            and signature.get("model") == MODEL, "Unexpected direct provider, endpoint or version")
    require(plan["key"] == proposal.digest(proposal.canonical(signature).encode()), "Direct plan signature mismatch")
    require(signature.get("source_plan_key") == source_plan["key"]
            and signature.get("source_signature") == source_plan["signature"], "Direct/source plans differ")
    folder = root / "jev-typesafe-proposal" / plan["key"]
    jobs_file = folder / "jobs.jsonl"
    jobs = [json.loads(line) for line in jobs_file.read_text().splitlines()]
    require(proposal.digest(proposal.canonical(jobs).encode()) == signature["jobs_sha256"], "Direct canonical jobs changed")
    require(len(jobs) == len(source_jobs) == plan["targets"] == plan["documents"]
            and plan["decision_questions"] == len(jobs) * 4, "Direct target/document/question count mismatch")
    require(plan.get("execution") == "not_started" and plan.get("api_calls") == 0,
            "Direct proposal must remain unexecuted; execution lives in a separate ledger")
    require(all(plan.get(k) is False for k in ("reference_eligible", "scientific_truth_validated", "confidence_calibrated")),
            "Direct proposal must not promote references, truth or calibrated confidence")
    targets = [j["target"] for j in jobs]
    require(proposal.digest(proposal.canonical(targets).encode()) == signature["targets_sha256"]
            == source_plan["signature"]["targets_sha256"], "Direct targets changed")
    for direct, original in zip(jobs, source_jobs):
        expected_payload = dict(original["payload"], model=MODEL)
        require(direct["target"] == original["target"] and direct["payload"] == expected_payload,
                "Direct state/question/rubric differs from source proposal")
        require(direct["payload_sha256"] == proposal.digest(proposal.canonical(expected_payload).encode()),
                "Direct payload hash mismatch")
    # Do not read credentials. These current primary-doc snapshots establish
    # the contract and price; they are not proof of account credits or billing.
    for name in ("api-reference.json", "models.json", "choice.json"):
        docs = json.loads((folder / name).read_text())
        require(docs.get("metadata", {}).get("statusCode") == 200
                and isinstance(docs.get("markdown"), str), "Missing primary direct API documentation")
    return plan, jobs, audit


def approval(root: Path, plan: dict, requested_budget) -> tuple[dict, Decimal]:
    transaction = json.loads((root / "transaction.json").read_text())
    require(transaction.get("id") == root.name and transaction.get("production_import") == "not_started",
            "Transaction identity/import scope mismatch")
    consent = transaction.get("typesafe_approval")
    require(isinstance(consent, dict) and consent.get("approved") is True
            and consent.get("approved_by") == "user" and consent.get("scope") == "pilot"
            and consent.get("currency") == "USD" and consent.get("plan_key") == plan["key"]
            and consent.get("endpoint") == ENDPOINT and consent.get("model") == MODEL
            and consent.get("targets") == plan["targets"]
            and isinstance(consent.get("approved_at"), str) and bool(consent["approved_at"].strip()),
            "Explicit user approval for this direct endpoint/model/plan/pilot is absent")
    approved = shared.numeric_cost(consent.get("budget_usd"))
    require(approved is not None and Decimal(0) < approved <= MAX_BUDGET_USD,
            "Approved combined budget must be positive and no greater than 5 USD")
    try:
        budget = Decimal(str(requested_budget))
    except Exception:
        raise RunBlocked("Invalid requested budget") from None
    require(budget.is_finite() and Decimal(0) < budget <= approved, "Requested budget exceeds durable approval")
    return consent, budget


def credentials(path: Path | None) -> str:
    key = os.environ.get("TYPESAFE_API_KEY")
    if isinstance(key, str) and key.strip():
        return key.strip()
    if path is not None:
        try:
            text = path.read_text().strip()
            key = json.loads(text).get("TYPESAFE_API_KEY") if text.startswith("{") else text
        except Exception:
            raise RunBlocked("Cannot read the dedicated TypeSafe credential") from None
        if isinstance(key, str) and key.strip() and not any(c.isspace() for c in key.strip()):
            return key.strip()
    raise RunBlocked("TypeSafe credential is absent; no request sent")


def token_usage(value) -> tuple[int, int, Decimal] | None:
    usage = value.get("usage") if isinstance(value, dict) else None
    if not isinstance(usage, dict):
        return None
    inputs, outputs = usage.get("input_tokens"), usage.get("output_tokens")
    if not all(isinstance(n, int) and not isinstance(n, bool) and 0 <= n < 2**63 for n in (inputs, outputs)):
        return None
    # No usage.cost is assumed or trusted on this API. Output tokens are free.
    calculated = (Decimal(inputs) * INPUT_USD_PER_MILLION + Decimal(outputs) * OUTPUT_USD_PER_MILLION) / Decimal(1_000_000)
    return inputs, outputs, calculated


def validate_response(value: dict) -> dict:
    require(isinstance(value, dict) and value.get("model") == MODEL, "Unexpected direct response model")
    answers = value.get("answers")
    require(isinstance(answers, dict) and all(isinstance(a, dict) and "confidence" in a for a in answers.values()),
            "Direct Choice response is missing confidence")
    # Reuse the tested label/probability rules, after separately pinning the
    # direct version. The original response bytes remain untouched in storage.
    return shared.validate_response(dict(value, model=proposal.MODEL), proposal.MODEL)


def external_openrouter_exposure(root: Path, plan: dict) -> tuple[Decimal, Decimal]:
    spent, held = Decimal(0), OPENROUTER_HOLD_FLOOR_USD
    old = root / "jev-proposal" / plan["signature"]["source_plan_key"] / "execution" / "ledger.sqlite"
    if old.exists():
        db = sqlite3.connect(old.as_uri() + "?mode=ro", uri=True)
        try:
            raw_spent, raw_held = shared.spent_and_held(db)
            require(raw_spent.is_finite() and raw_held.is_finite() and raw_spent >= 0 and raw_held >= 0,
                    "Invalid external OpenRouter accounting")
            spent, held = raw_spent, max(raw_held, OPENROUTER_HOLD_FLOOR_USD)
        finally:
            db.close()
    return spent, held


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
        return error.code, error.read()


def execution_folder(root: Path, plan: dict) -> Path:
    return root / "jev-typesafe-proposal" / plan["key"] / "execution"


def connect_ledger(path: Path, plan: dict, consent: dict) -> sqlite3.Connection:
    db = sqlite3.connect(path, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=FULL")
    db.executescript("""
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reservations(target_id TEXT PRIMARY KEY,call_id TEXT UNIQUE NOT NULL,
        payload_sha256 TEXT NOT NULL,reserved_usd TEXT NOT NULL,reserved_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS calls(call_id TEXT PRIMARY KEY REFERENCES reservations(call_id),target_id TEXT UNIQUE NOT NULL,
        http_status INTEGER,seconds REAL NOT NULL,raw BLOB NOT NULL,response_sha256 TEXT NOT NULL,
        input_tokens INTEGER,output_tokens INTEGER,calculated_cost_usd TEXT,model TEXT,
        transport_error TEXT,received_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS outcomes(call_id TEXT PRIMARY KEY REFERENCES calls(call_id),status TEXT NOT NULL,
        reason TEXT NOT NULL,recorded_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS annotations(target_id TEXT PRIMARY KEY,call_id TEXT UNIQUE NOT NULL REFERENCES calls(call_id),
        article TEXT NOT NULL,payload_sha256 TEXT NOT NULL,model TEXT NOT NULL,target_json TEXT NOT NULL,
        result_json TEXT NOT NULL,created_at TEXT NOT NULL);
    """)
    expected = {"ledger_schema": LEDGER_SCHEMA, "plan_key": plan["key"], "signature": proposal.canonical(plan["signature"]),
        "approval": proposal.canonical(consent), "runner_sha256": file_sha(__file__),
        "validation_dependency_sha256": file_sha(shared.__file__), "reservation_usd": str(RESERVATION_USD),
        "openrouter_hold_floor_usd": str(OPENROUTER_HOLD_FLOOR_USD), "model": MODEL, "endpoint": ENDPOINT,
        "billing_basis": "calculated_from_observed_tokens_not_invoice",
        "input_usd_per_million": str(INPUT_USD_PER_MILLION), "output_usd_per_million": str(OUTPUT_USD_PER_MILLION)}
    try:
        db.execute("BEGIN IMMEDIATE")
        for k, v in expected.items():
            old = db.execute("SELECT value FROM metadata WHERE key=?", (k,)).fetchone()
            require(old is None or old[0] == v, "Direct ledger signature/approval/policy changed")
            db.execute("INSERT OR IGNORE INTO metadata VALUES(?,?)", (k, v))
        db.commit()
    except BaseException:
        db.rollback()
        db.close()
        raise
    return db


def calculated_and_held(db: sqlite3.Connection) -> tuple[Decimal, Decimal]:
    cost = sum((Decimal(r[0]) for r in db.execute("SELECT calculated_cost_usd FROM calls WHERE calculated_cost_usd IS NOT NULL")), Decimal(0))
    held = sum((Decimal(r[0]) for r in db.execute("SELECT r.reserved_usd FROM reservations r LEFT JOIN calls c ON c.call_id=r.call_id WHERE c.calculated_cost_usd IS NULL")), Decimal(0))
    return cost, held


def spent_and_held(db: sqlite3.Connection) -> tuple[Decimal, Decimal]:
    """Import helper: first value is token-calculated, never invoice-observed."""
    return calculated_and_held(db)


def settle(db: sqlite3.Connection, call_id: str, job: dict) -> str:
    row = db.execute("SELECT * FROM calls WHERE call_id=?", (call_id,)).fetchone()
    result = None
    if row["http_status"] != 200 and row["http_status"] is not None:
        status, reason = "provider_error", "HTTP " + str(row["http_status"]) + "; no retry; no annotation"
    elif row["calculated_cost_usd"] is None:
        status, reason = "uncertain", "Missing/invalid token usage; reservation retained"
    else:
        try:
            require(row["http_status"] == 200 and row["transport_error"] is None, "Non-success direct response")
            value = json.loads(bytes(row["raw"]))
            result = validate_response(value)
            require(Decimal(row["calculated_cost_usd"]) <= RESERVATION_USD, "Calculated charge exceeded per-call reservation")
            status, reason = "accepted", ""
        except Exception as error:
            status, reason = "rejected", str(error) if isinstance(error, RunBlocked) else "Invalid direct JSON/labels"
    db.execute("BEGIN IMMEDIATE")
    try:
        if status == "accepted":
            db.execute("INSERT INTO annotations VALUES(?,?,?,?,?,?,?,?)", (job["target"]["id"], call_id,
                job["target"]["article"], job["payload_sha256"], MODEL, proposal.canonical(job["target"]),
                proposal.canonical(result), now()))
        db.execute("INSERT INTO outcomes VALUES(?,?,?,?)", (call_id, status, reason, now()))
        db.commit()
    except BaseException:
        db.rollback()
        raise
    return status


def reconcile(db: sqlite3.Connection, jobs: list[dict]) -> None:
    by_id = {j["target"]["id"]: j for j in jobs}
    for row in db.execute("SELECT * FROM reservations").fetchall():
        require(row["target_id"] in by_id and row["payload_sha256"] == by_id[row["target_id"]]["payload_sha256"]
                and Decimal(row["reserved_usd"]) == RESERVATION_USD, "Direct reservation/proposal mismatch")
    for row in db.execute("SELECT * FROM calls").fetchall():
        reservation = db.execute("SELECT * FROM reservations WHERE call_id=?", (row["call_id"],)).fetchone()
        require(reservation and reservation["target_id"] == row["target_id"], "Direct call/reservation mismatch")
        raw = bytes(row["raw"])
        require(proposal.digest(raw) == row["response_sha256"], "Direct raw response changed")
        try:
            value = json.loads(raw)
            usage = token_usage(value)
            model = value.get("model") if isinstance(value, dict) and isinstance(value.get("model"), str) else None
        except Exception:
            usage, model = None, None
        actual = (usage[0], usage[1], str(usage[2])) if usage is not None else (None, None, None)
        require(actual == (row["input_tokens"], row["output_tokens"], row["calculated_cost_usd"])
                and model == row["model"], "Saved direct token accounting/model differs from raw response")
        if not db.execute("SELECT 1 FROM outcomes WHERE call_id=?", (row["call_id"],)).fetchone():
            settle(db, row["call_id"], by_id[row["target_id"]])
    for row in db.execute("SELECT * FROM annotations").fetchall():
        job = by_id.get(row["target_id"])
        call = db.execute("SELECT * FROM calls WHERE call_id=?", (row["call_id"],)).fetchone()
        outcome = db.execute("SELECT status FROM outcomes WHERE call_id=?", (row["call_id"],)).fetchone()
        require(job and call and outcome and outcome[0] == "accepted" and call["http_status"] == 200
                and call["transport_error"] is None and call["calculated_cost_usd"] is not None
                and call["target_id"] == row["target_id"] and row["model"] == call["model"] == MODEL
                and row["article"] == job["target"]["article"] and row["payload_sha256"] == job["payload_sha256"]
                and row["target_json"] == proposal.canonical(job["target"]), "Saved direct annotation provenance mismatch")
        try:
            raw_result = validate_response(json.loads(bytes(call["raw"])))
        except RunBlocked:
            raise
        except Exception:
            raise RunBlocked("Invalid saved direct classification") from None
        require(proposal.canonical(raw_result) == row["result_json"], "Saved classification differs from raw response")
    require(db.execute("SELECT COUNT(*) FROM annotations").fetchone()[0]
            == db.execute("SELECT COUNT(*) FROM outcomes WHERE status='accepted'").fetchone()[0], "Incomplete direct annotation ledger")
    require(db.execute("SELECT COUNT(*) FROM outcomes WHERE status!='accepted'").fetchone()[0] == 0,
            "Direct rejected/error/uncertain reply requires review; no automatic retry")
    require(calculated_and_held(db)[1] == 0, "Unsettled direct reservation requires review; no resend")


def report(db, plan, budget, audit, status, external) -> dict:
    results = [json.loads(r[0]) for r in db.execute("SELECT result_json FROM annotations")]
    calculated, held = calculated_and_held(db)
    return {"generated_at": now(), "status": status, "plan_key": plan["key"], "provider": "typesafe-direct",
        "model_requested": MODEL, "schema": proposal.SCHEMA, "source_verification": audit,
        "planned_targets": plan["targets"], "accepted_annotations": len(results),
        "attempts_reserved": db.execute("SELECT COUNT(*) FROM reservations").fetchone()[0],
        "response_records": db.execute("SELECT COUNT(*) FROM calls").fetchone()[0],
        "outcomes": dict(db.execute("SELECT status,COUNT(*) FROM outcomes GROUP BY status").fetchall()),
        "http_status_counts": {str(k): v for k, v in db.execute("SELECT http_status,COUNT(*) FROM calls GROUP BY http_status")},
        "combined_budget_usd": str(budget), "calculated_cost_usd": str(calculated), "billing_is_invoice": False,
        "billing_basis": "observed input_tokens times documented 0.042 USD per million; outputs free",
        "direct_held_reservations_usd": str(held), "openrouter_observed_cost_usd": str(external[0]),
        "openrouter_held_reservations_usd": str(external[1]),
        "cross_provider_held_usd": str(external[1]),
        "combined_accounted_exposure_usd": str(calculated + held + sum(external)),
        "classification_counts": {d: dict(Counter(r[d]["choice"] for r in results)) for d in proposal.DIMENSIONS},
        "estimated_prose_candidates_by_quality_probability": {str(p): sum(r["qualite"]["choice"] == "prose"
            and r["qualite"]["probabilities"]["prose"] >= p for r in results) for p in (0.5, 0.7, 0.9)},
        "probabilities_are_calibrated": False, "reference_eligible": False, "scientific_truth_validated": False,
        "limits": ["Calculated token charge is not an invoice or an account-credit verification.",
            "The OpenRouter uncertainty hold of at least 0.10 USD remains included in the combined budget.",
            "Unknown direct usage retains the reservation and blocks all further calls.",
            "Prose counts estimate extraction quality; no automatic source or scientific validation."]}


def write_report(folder: Path, value: dict, db: sqlite3.Connection) -> None:
    (folder / "report.json").write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    (folder / "report.md").write_text(f"Pilote TypeSafe direct : {value['status']}. {value['accepted_annotations']} annotations sur {value['planned_targets']} cibles.\n\n"
        f"Coût calculé depuis les tokens observés : {value['calculated_cost_usd']} USD (pas une facture). Réservations directes non résolues : {value['direct_held_reservations_usd']} USD. Réserve OpenRouter maintenue : {value['openrouter_held_reservations_usd']} USD. Exposition comptabilisée commune : {value['combined_accounted_exposure_usd']} USD sur {value['combined_budget_usd']} USD.\n\n"
        "Les réponses brutes sont conservées avant validation. Toute réponse inconnue ou erreur arrête les envois ; aucune reprise ne renvoie cette requête. Aucun passage n’est automatiquement admis comme référence. Les probabilités restent non calibrées et la vérité scientifique non validée.\n")
    if value["status"] != "blocked_existing_ledger":
        with (folder / "annotations.jsonl").open("w") as output:
            for row in db.execute("SELECT * FROM annotations ORDER BY target_id"):
                output.write(proposal.canonical({"id": row["target_id"], "article": row["article"], "call_id": row["call_id"],
                    "provider": "typesafe-direct", "model": row["model"], "payload_sha256": row["payload_sha256"],
                    "target": json.loads(row["target_json"]), "dimensions": json.loads(row["result_json"]),
                    "reference_eligible": False, "scientific_truth_validated": False}) + "\n")


def run(root: Path, budget="5", credential_file: Path | None = None, max_calls: int | None = None, transport=None) -> dict:
    root = root.resolve()
    plan, jobs, audit = preflight(root)
    consent, budget_decimal = approval(root, plan, budget)
    require(max_calls is None or isinstance(max_calls, int) and not isinstance(max_calls, bool) and max_calls > 0, "Invalid direct call limit")
    key = credentials(credential_file)
    folder = execution_folder(root, plan)
    transport = transport or http_post
    with shared.serialized(folder):
        db = connect_ledger(folder / "ledger.sqlite", plan, consent)
        try:
            external = external_openrouter_exposure(root, plan)
            try:
                reconcile(db, jobs)
            except RunBlocked:
                value = report(db, plan, budget_decimal, audit, "blocked_existing_ledger", external)
                write_report(folder, value, db)
                return value
            done = {r[0] for r in db.execute("SELECT target_id FROM annotations")}
            sent, status = 0, "complete"
            for job in jobs:
                ident = job["target"]["id"]
                if ident in done:
                    continue
                if max_calls is not None and sent >= max_calls:
                    status = "paused_after_call_limit"
                    break
                current, current_budget = approval(root, plan, budget)
                require(current == consent and current_budget == budget_decimal, "Direct approval changed during execution")
                external = external_openrouter_exposure(root, plan)
                calculated, held = calculated_and_held(db)
                if calculated + held + sum(external) + RESERVATION_USD > budget_decimal:
                    status = "stopped_combined_budget"
                    break
                call_id = uuid.uuid4().hex
                db.execute("BEGIN IMMEDIATE")
                try:
                    db.execute("INSERT INTO reservations VALUES(?,?,?,?,?)", (ident, call_id, job["payload_sha256"], str(RESERVATION_USD), now()))
                    db.commit()
                except BaseException:
                    db.rollback()
                    raise
                started, transport_error = time.perf_counter(), None
                try:
                    http_status, raw = transport(job["payload"], key)
                    require(isinstance(raw, bytes), "Direct transport must preserve raw response bytes")
                except Exception as error:
                    http_status, raw, transport_error = None, b"", type(error).__name__
                elapsed = round(time.perf_counter() - started, 6)
                try:
                    response = json.loads(raw)
                    usage = token_usage(response)
                    model = response.get("model") if isinstance(response, dict) and isinstance(response.get("model"), str) else None
                except Exception:
                    usage, model = None, None
                inputs, outputs, calculated = usage if usage is not None else (None, None, None)
                # Commit exact raw and observed usage before validating labels.
                db.execute("BEGIN IMMEDIATE")
                try:
                    db.execute("INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (call_id, ident, http_status, elapsed, raw,
                        proposal.digest(raw), inputs, outputs, str(calculated) if calculated is not None else None,
                        model, transport_error, now()))
                    db.commit()
                except BaseException:
                    db.rollback()
                    raise
                outcome = settle(db, call_id, job)
                sent += 1
                if outcome != "accepted":
                    status = "stopped_" + outcome
                    break
            value = report(db, plan, budget_decimal, audit, status, external_openrouter_exposure(root, plan))
            write_report(folder, value, db)
            return value
        finally:
            db.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("transaction_directory", type=Path)
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--budget", default="5", help="Combined USD bound; never constitutes user approval")
    parser.add_argument("--credential-file", type=Path, help="Dedicated TypeSafe key file; never printed")
    parser.add_argument("--max-calls", type=int, help="Pause after this many new direct requests")
    args = parser.parse_args()
    try:
        if args.run:
            value = run(args.transaction_directory, args.budget, args.credential_file, args.max_calls)
        else:
            plan, jobs, audit = preflight(args.transaction_directory)
            value = {"status": "verified_unexecuted_direct_proposal", "plan_key": plan["key"], "targets": len(jobs),
                "source_verification": audit, "api_calls": 0, "model": MODEL, "endpoint": ENDPOINT}
        print(json.dumps(value, ensure_ascii=False, indent=2))
        return 0 if value["status"] in {"complete", "paused_after_call_limit", "verified_unexecuted_direct_proposal"} else 2
    except Exception as error:
        print(json.dumps({"status": "blocked", "reason": str(error) if isinstance(error, RunBlocked) else type(error).__name__}, ensure_ascii=False))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
