"""Full TypeSafe execution with one durable ledger and bounded parallel lots.

Default is offline preflight. --run needs a plan-bound full authorization.
No automatic retry: uncertain, rejected and provider-error calls remain in the
ledger, retain any unknown-cost reservation and block every later lot/restart.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from decimal import Decimal
import json
from pathlib import Path
import sqlite3
import time
import uuid

import quebecois_jev as rubric
import quebecois_jev_run as shared
import quebecois_jev_typesafe_run as direct
import quebecois_jev_full as proposal

MODEL, ENDPOINT = direct.MODEL, direct.ENDPOINT
RESERVATION_USD = direct.RESERVATION_USD
PRIOR_PILOT_FLOOR_USD = Decimal("0.015877260")
PRIOR_OR_HOLD_FLOOR_USD = Decimal("0.10")
MAX_BUDGET_USD = Decimal("5")
LEDGER_SCHEMA = "redaction-qc-jev-typesafe-full-execution-v1"
RunBlocked, require, file_sha = shared.RunBlocked, shared.require, shared.file_sha
now = direct.now
reconcile, spent_and_held = direct.reconcile, direct.spent_and_held
verify_indexed_sources, fingerprint_tables = proposal.verify_indexed_sources, proposal.fingerprint_tables


def preflight(root: Path) -> tuple[dict,list[dict],dict]:
    root = root.resolve()
    transaction = json.loads((root/"transaction.json").read_text())
    require(transaction.get("id") == root.name and transaction.get("database") == proposal.DATABASE, "Wrong full transaction/database identity")
    plan = json.loads((root/proposal.PLAN_FILE).read_text())
    s = plan["signature"]
    require(s.get("scope") == "full" and s.get("provider") == "typesafe-direct" and s.get("model") == MODEL
            and s.get("endpoint") == ENDPOINT and s.get("schema") == rubric.SCHEMA, "Unexpected full model/provider/schema/scope")
    require(plan["key"] == proposal.digest(proposal.canonical(s).encode()), "Full plan signature differs")
    folder = root/"jev-full-proposal"/plan["key"]
    require(Path(plan["jobs_path"]).resolve() == folder/"jobs.jsonl" and json.loads((folder/"plan.json").read_text()) == plan, "Full saved plans differ")
    require(plan.get("execution") == "not_started" and plan.get("api_calls") == 0 and all(plan.get(k) is False for k in ("reference_eligible","confidence_calibrated","scientific_truth_validated")), "Full proposal cannot promote annotations or mark execution")
    require(s.get("filter") == proposal.FILTER and s.get("target_order") == plan.get("target_order") == proposal.TARGET_ORDER
            and s.get("preparer_sha256") == file_sha(proposal.__file__)
            and s.get("dependencies_sha256") == proposal.dependencies(), "Full scripts, dependencies or filter changed")
    require(s.get("catalogue_sha256") == file_sha(root/"catalogue.json") == transaction.get("catalogue_sha256"), "Full catalogue checksum changed")
    require(s.get("rubric_sha256") == proposal.digest(proposal.canonical([rubric.DIMENSIONS,rubric.INSTRUCTION]).encode()), "Full rubric changed")
    jobs = proposal.jsonl_records((folder/"jobs.jsonl").read_bytes().decode("utf-8"))
    require(type(plan["targets"]) is int and 0 < len(jobs) == plan["targets"] and plan["decision_questions"] == 4*len(jobs), "Full target/question count differs")
    targets = [j["target"] for j in jobs]
    require(len({t["id"] for t in targets}) == len(jobs) and len({(t["article"],t["TARGET"]) for t in targets}) == len(jobs), "Duplicate full IDs or article+target text")
    require(len({t["article"] for t in targets}) == plan["documents"], "Target count confused with document count")
    require(proposal.digest(proposal.canonical(targets).encode()) == s["targets_sha256"] and proposal.digest(proposal.canonical(jobs).encode()) == s["jobs_sha256"], "Full canonical jobs or targets changed")
    total_bytes = sum(len(proposal.canonical(j["payload"]).encode()) for j in jobs)
    proxy = total_bytes * 378030 / 1095898 * .042 / 1_000_000 * 1.30
    require(total_bytes == plan["payload_utf8_bytes"] and plan["full_cost_proxy_usd"] == proxy
            and plan["cost_proxy_stop_threshold_usd"] == 3 and plan["cost_proxy_allows_execution"] is (proxy <= 3)
            and plan["cost_proxy_inputs"] == {"pilot_input_tokens":378030,"pilot_payload_utf8_bytes":1095898,"margin_multiplier":1.30}
            and plan["input_usd_per_million"] == "0.042" and plan["output_usd_per_million"] == "0", "Full cost proxy or price changed")
    db = sqlite3.connect((root/proposal.DATABASE).as_uri()+"?mode=ro",uri=True)
    try:
        db.execute("BEGIN")
        require(db.execute("PRAGMA quick_check").fetchone()[0] == "ok", "Full source DB failed quick_check")
        expected_targets, reserve_audit, html_rows = proposal.collect(db)
        require(expected_targets == targets and reserve_audit == plan["reserve_audit"], "Proposal omits or changes admissible full source targets/reserves")
        audit = verify_indexed_sources(db,jobs,plan)
    finally:
        db.close()
    return plan,jobs,audit


def approval(root: Path, plan: dict, requested_budget) -> tuple[dict,Decimal]:
    t = json.loads((root/"transaction.json").read_text())
    require(t.get("id") == root.name and t.get("database") == proposal.DATABASE, "Wrong full transaction identity")
    overall, consent = proposal.mapping_field(t,"full_authorization"), proposal.mapping_field(t,"typesafe_approval")
    require(overall.get("approved") is True and overall.get("approved_by") == "user" and overall.get("scope") == "full", "Explicit full user authorization is absent")
    require(consent.get("approved") is True and consent.get("approved_by") == "user" and consent.get("scope") == "full"
            and consent.get("currency") == "USD" and consent.get("plan_key") == plan["key"]
            and consent.get("endpoint") == ENDPOINT and consent.get("model") == MODEL
            and type(consent.get("targets")) is int and consent["targets"] == plan["targets"]
            and isinstance(consent.get("approved_at"),str) and bool(consent["approved_at"].strip()), "Full plan-bound TypeSafe approval is absent; --budget is not authorization")
    approved, full_budget = shared.numeric_cost(consent.get("budget_usd")), shared.numeric_cost(overall.get("budget_usd"))
    require(approved is not None and full_budget is not None and Decimal(0) < approved <= full_budget <= MAX_BUDGET_USD, "Invalid combined full budget approval")
    try:
        budget = Decimal(str(requested_budget))
    except Exception:
        raise RunBlocked("Invalid requested combined budget") from None
    require(budget.is_finite() and Decimal(0) < budget <= approved, "Requested budget exceeds durable full approval")
    require(plan["cost_proxy_allows_execution"] is True, "Full cost proxy exceeds 3 USD; stop and review before any request")
    return consent,budget


def external_exposure(root: Path, plan: dict | None = None) -> tuple[Decimal,Decimal]:
    """Read prior accounting, always include pilot cost and old uncertain hold.

    Root's historical ledgers remain unchanged. Floors do not disappear if an
    old file is unavailable. Declared larger history also remains accounted.
    """
    t = json.loads((root/"transaction.json").read_text())
    try:
        declared_cost = Decimal(str(t.get("prior_pilot_calculated_cost_usd",PRIOR_PILOT_FLOOR_USD)))
        declared_hold = Decimal(str(t.get("prior_openrouter_uncertainty_hold_usd",PRIOR_OR_HOLD_FLOOR_USD)))
    except Exception:
        raise RunBlocked("Invalid prior historical exposure") from None
    require(all(d.is_finite() and d >= 0 for d in (declared_cost,declared_hold)), "Invalid historical cost/hold")
    pilot_spent, or_spent, pilot_held, or_held = max(declared_cost,PRIOR_PILOT_FLOOR_USD),Decimal(0),Decimal(0),max(declared_hold,PRIOR_OR_HOLD_FLOOR_USD)
    if isinstance(t.get("parent_transaction"),str):
        parent = Path(t["parent_transaction"]).resolve()
        require(parent != root.resolve(), "Full transaction cannot be its own pilot")
        saved = parent/"jev-typesafe-plan.json"
        if saved.exists():
            old_plan = json.loads(saved.read_text())
            for old, is_direct in ((parent/"jev-typesafe-proposal"/old_plan["key"]/"execution"/"ledger.sqlite",True),
                                   (parent/"jev-proposal"/old_plan["signature"]["source_plan_key"]/"execution"/"ledger.sqlite",False)):
                if old.exists():
                    db = sqlite3.connect(old.as_uri()+"?mode=ro",uri=True)
                    try:
                        spent,held = direct.spent_and_held(db) if is_direct else shared.spent_and_held(db)
                        require(all(v.is_finite() and v >= 0 for v in (spent,held)), "Invalid historical ledger accounting")
                        if is_direct:
                            pilot_spent,pilot_held = max(pilot_spent,spent),held
                        else:
                            or_spent,or_held = spent,max(or_held,held)
                    finally:
                        db.close()
    return pilot_spent+or_spent,pilot_held+or_held


def execution_folder(root: Path,plan: dict) -> Path:
    return root/"jev-full-proposal"/plan["key"]/"execution"


def metadata_identity(plan: dict,consent: dict) -> dict:
    return {"ledger_schema":LEDGER_SCHEMA,"plan_key":plan["key"],"signature":proposal.canonical(plan["signature"]),
            "approval":proposal.canonical(consent),"runner_sha256":file_sha(__file__),"preparer_sha256":file_sha(proposal.__file__),
            "dependency_sha256":proposal.canonical(proposal.dependencies()),"model":MODEL,"endpoint":ENDPOINT,
            "reservation_usd":str(RESERVATION_USD),"prior_pilot_floor_usd":str(PRIOR_PILOT_FLOOR_USD),
            "prior_openrouter_hold_floor_usd":str(PRIOR_OR_HOLD_FLOOR_USD),
            "input_usd_per_million":"0.042","output_usd_per_million":"0","scope":"full",
            "billing_basis":"calculated_from_observed_tokens_not_invoice"}


def connect_ledger(path: Path,plan: dict,consent: dict) -> sqlite3.Connection:
    db = sqlite3.connect(path,isolation_level=None)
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
        input_tokens INTEGER,output_tokens INTEGER,calculated_cost_usd TEXT,model TEXT,transport_error TEXT,received_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS outcomes(call_id TEXT PRIMARY KEY REFERENCES calls(call_id),status TEXT NOT NULL,reason TEXT NOT NULL,recorded_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS annotations(target_id TEXT PRIMARY KEY,call_id TEXT UNIQUE NOT NULL REFERENCES calls(call_id),
        article TEXT NOT NULL,payload_sha256 TEXT NOT NULL,model TEXT NOT NULL,target_json TEXT NOT NULL,result_json TEXT NOT NULL,created_at TEXT NOT NULL);
    """)
    try:
        expected = metadata_identity(plan,consent)
        db.execute("BEGIN IMMEDIATE")
        old = dict(db.execute("SELECT key,value FROM metadata"))
        require(not old or old == expected, "Full ledger signatures/approval/policy changed")
        db.executemany("INSERT OR IGNORE INTO metadata VALUES(?,?)",expected.items())
        db.commit()
        return db
    except BaseException:
        db.rollback()
        db.close()
        raise


def report(db,plan,budget,audit,status,external) -> dict:
    calculated,held = spent_and_held(db)
    classification = {d: dict(db.execute("SELECT json_extract(result_json,?),COUNT(*) FROM annotations GROUP BY json_extract(result_json,?)", (f'$.{d}.choice',f'$.{d}.choice'))) for d in rubric.DIMENSIONS}
    quality = {str(p): db.execute("SELECT COUNT(*) FROM annotations WHERE json_extract(result_json,'$.qualite.choice')='prose' AND json_extract(result_json,'$.qualite.probabilities.prose')>=?", (p,)).fetchone()[0] for p in (.5,.7,.9)}
    return {"generated_at":now(),"status":status,"scope":"full","plan_key":plan["key"],"provider":"typesafe-direct","model_requested":MODEL,
            "planned_targets":plan["targets"],"planned_documents":plan["documents"],"accepted_annotations":db.execute("SELECT COUNT(*) FROM annotations").fetchone()[0],
            "annotated_documents":db.execute("SELECT COUNT(DISTINCT article) FROM annotations").fetchone()[0],
            "attempts_reserved":db.execute("SELECT COUNT(*) FROM reservations").fetchone()[0],"response_records":db.execute("SELECT COUNT(*) FROM calls").fetchone()[0],
            "outcomes":dict(db.execute("SELECT status,COUNT(*) FROM outcomes GROUP BY status")),
            "http_status_counts":{str(k):v for k,v in db.execute("SELECT http_status,COUNT(*) FROM calls GROUP BY http_status")},
            "source_verification":audit,"combined_budget_usd":str(budget),"calculated_cost_usd":str(calculated),
            "billing_is_invoice":False,"billing_basis":"observed input_tokens times documented 0.042 USD per million; outputs free",
            "full_held_reservations_usd":str(held),"prior_calculated_cost_usd":str(external[0]),"cross_provider_held_usd":str(external[1]),
            "combined_accounted_exposure_usd":str(calculated+held+sum(external)),"classification_counts":classification,
            "estimated_prose_candidates_by_quality_probability":quality,"reference_eligible":False,"scientific_truth_validated":False,
            "probabilities_are_calibrated":False,"limits":["Calculated token charge is not an invoice.","Prior pilot cost and old OpenRouter uncertainty hold stay in the shared budget.",
                "An uncertain response or provider/validation error stops further lots and automatic resends.","Prose estimates concern extraction quality; no reference admission or scientific validation."]}


def write_report(folder,value,db,export=False):
    temp = folder/"report.json.tmp"
    temp.write_text(json.dumps(value,ensure_ascii=False,indent=2)+"\n")
    temp.replace(folder/"report.json")
    (folder/"report.md").write_text(f"Traitement complet TypeSafe : {value['status']}. {value['accepted_annotations']} annotations sur {value['planned_targets']} cibles de {value['planned_documents']} articles.\n\n"
        f"Coût calculé : {value['calculated_cost_usd']} USD, pas une facture. Réservations non résolues : {value['full_held_reservations_usd']} USD ; historique calculé : {value['prior_calculated_cost_usd']} USD ; réserves historiques : {value['cross_provider_held_usd']} USD. Exposition commune : {value['combined_accounted_exposure_usd']} USD sur {value['combined_budget_usd']} USD.\n\n"
        "Les réponses brutes sont conservées avant validation. Les probabilités restent non calibrées et aucun passage n’est automatiquement admis comme référence ni validé scientifiquement.\n")
    if export:
        temp = folder/"annotations.jsonl.tmp"
        with temp.open("w") as output:
            for row in db.execute("SELECT * FROM annotations ORDER BY target_id"):
                output.write(proposal.canonical({"id":row["target_id"],"article":row["article"],"call_id":row["call_id"],"provider":"typesafe-direct",
                    "model":row["model"],"payload_sha256":row["payload_sha256"],"target":json.loads(row["target_json"]),
                    "dimensions":json.loads(row["result_json"]),"reference_eligible":False,"scientific_truth_validated":False})+"\n")
        temp.replace(folder/"annotations.jsonl")


def reserve_lot(db,lot,budget,external,accounted=None):
    """Commit all lot reservations before scheduling any request.

    The process-wide file lock makes this ledger single-writer. Its short SQL
    write lock covers the sum check and insert; at most four holds exist in flight.
    """
    db.execute("BEGIN IMMEDIATE")
    try:
        # Only this process/thread writes while serialized(folder) is held.
        # Its verified in-memory running sums avoid scanning every prior call
        # for each lot; direct callers may request the SQL recomputation.
        calculated,held = accounted if accounted is not None else spent_and_held(db)
        require(calculated+held+sum(external)+RESERVATION_USD*len(lot) <= budget, "Next lot would exceed the combined budget")
        records = [(j["target"]["id"],uuid.uuid4().hex,j["payload_sha256"],str(RESERVATION_USD),now()) for j in lot]
        db.executemany("INSERT INTO reservations VALUES(?,?,?,?,?)",records)
        db.commit()
        return [(record[1],job) for record,job in zip(records,lot)]
    except BaseException:
        db.rollback()
        raise


def perform_request(transport,job,key):
    started = time.perf_counter()
    try:
        status,raw = transport(job["payload"],key)
        require(type(status) is int and isinstance(raw,bytes), "Transport did not preserve raw HTTP reply")
        error = None
    except Exception as failure:
        status,raw,error = None,b"",type(failure).__name__
    return status,raw,error,round(time.perf_counter()-started,6)


def save_reply(db,call_id,job,reply):
    status,raw,error,seconds = reply
    try:
        value = json.loads(raw)
        usage = direct.token_usage(value)
        model = value.get("model") if isinstance(value,dict) and isinstance(value.get("model"),str) else None
    except Exception:
        usage,model = None,None
    inputs,outputs,calculated = usage if usage is not None else (None,None,None)
    db.execute("BEGIN IMMEDIATE")
    try:
        db.execute("INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",(call_id,job["target"]["id"],status,seconds,raw,proposal.digest(raw),inputs,outputs,
            str(calculated) if calculated is not None else None,model,error,now()))
        db.commit()
    except BaseException:
        db.rollback()
        raise
    # Accounting and raw reply are durable even if subsequent label validation fails.
    return direct.settle(db,call_id,job)


def run(root: Path,budget="5",credential_file=None,max_calls=None,workers=1,transport=None,checkpoint=200):
    root = root.resolve()
    require(type(workers) is int and 1 <= workers <= 4, "Workers must be 1..4")
    require(max_calls is None or type(max_calls) is int and max_calls > 0, "Invalid call limit")
    require(type(checkpoint) is int and checkpoint >= 100, "Progress checkpoint must be at least 100 calls")
    plan,jobs,audit = preflight(root)
    consent,bound = approval(root,plan,budget)
    folder = execution_folder(root,plan)
    transport = transport or direct.http_post
    with shared.serialized(folder):
        db = connect_ledger(folder/"ledger.sqlite",plan,consent)
        try:
            external = external_exposure(root,plan)
            try:
                reconcile(db,jobs)
            except RunBlocked:
                value = report(db,plan,bound,audit,"blocked_existing_ledger",external)
                write_report(folder,value,db)
                return value
            key = direct.credentials(credential_file)
            done = {r[0] for r in db.execute("SELECT target_id FROM annotations")}
            remaining = [j for j in jobs if j["target"]["id"] not in done]
            sent,last_checkpoint,status = 0,0,"complete"
            calculated,held = spent_and_held(db)
            next_lot_at = time.monotonic()
            with ThreadPoolExecutor(max_workers=workers) as executor:
                for offset in range(0,len(remaining),workers):
                    if max_calls is not None and sent >= max_calls:
                        status = "paused_after_call_limit"
                        break
                    lot = remaining[offset:offset+workers]
                    if max_calls is not None:
                        lot = lot[:max_calls-sent]
                    current,current_bound = approval(root,plan,budget)
                    require(current == consent and current_bound == bound, "Full approval changed during execution")
                    # The pilot is frozen. Its verified exposure and hard
                    # historical floors are captured at start, checked at end.
                    slots = int((bound-calculated-held-sum(external))/RESERVATION_USD)
                    if slots < 1:
                        status = "stopped_combined_budget"
                        break
                    # Near the bound reduce concurrency, never skip jobs.
                    if slots < len(lot):
                        lot = lot[:slots]
                    records = reserve_lot(db,lot,bound,external,(calculated,held))
                    held += RESERVATION_USD*len(records)
                    # Four-request lots are globally paced to <=15 req/s.
                    # Reservations stay durable if interrupted while pacing.
                    time.sleep(max(0,next_lot_at-time.monotonic()))
                    next_lot_at = time.monotonic()+len(records)/15
                    futures = {executor.submit(perform_request,transport,job,key):(call_id,job) for call_id,job in records}
                    failed = None
                    for future in as_completed(futures):
                        call_id,job = futures[future]
                        outcome = save_reply(db,call_id,job,future.result())
                        cost_row = db.execute("SELECT calculated_cost_usd FROM calls WHERE call_id=?",(call_id,)).fetchone()
                        if cost_row[0] is not None:
                            calculated += Decimal(cost_row[0])
                            held -= RESERVATION_USD
                        sent += 1
                        if outcome != "accepted":
                            failed = failed or outcome
                    if failed:
                        status = "stopped_"+failed
                        break
                    if len(lot) < min(workers,len(remaining)-offset):
                        # A budget-shrunk lot cannot advance by workers and omit
                        # targets. Return safely; a resume starts from its ledger.
                        status = "paused_after_call_limit" if max_calls is not None and sent >= max_calls else "stopped_combined_budget"
                        break
                    if sent-last_checkpoint >= checkpoint:
                        value = report(db,plan,bound,audit,"running",external)
                        write_report(folder,value,db)
                        print(proposal.canonical({"progress":value["accepted_annotations"],"targets":plan["targets"],"calculated_cost_usd":value["calculated_cost_usd"]}),flush=True)
                        last_checkpoint = sent
            # Sources are rechecked after complete execution without re-sending.
            if status == "complete":
                db_source = sqlite3.connect((root/proposal.DATABASE).as_uri()+"?mode=ro",uri=True)
                try:
                    db_source.execute("BEGIN")
                    audit = verify_indexed_sources(db_source,jobs,plan)
                except Exception:
                    status = "stopped_source_change_after_execution"
                finally:
                    db_source.close()
            value = report(db,plan,bound,audit,status,external_exposure(root,plan))
            write_report(folder,value,db,export=status != "stopped_source_change_after_execution")
            return value
        finally:
            db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("transaction_directory",type=Path)
    parser.add_argument("--run",action="store_true")
    parser.add_argument("--budget",default="5")
    parser.add_argument("--credential-file",type=Path)
    parser.add_argument("--max-calls",type=int)
    parser.add_argument("--workers",type=int,default=1)
    parser.add_argument("--checkpoint",type=int,default=200)
    args = parser.parse_args()
    try:
        if args.run:
            value = run(args.transaction_directory,args.budget,args.credential_file,args.max_calls,args.workers,checkpoint=args.checkpoint)
        else:
            plan,jobs,audit = preflight(args.transaction_directory)
            value = {"status":"verified_unexecuted_full_proposal","plan_key":plan["key"],"targets":len(jobs),"documents":plan["documents"],"source_verification":audit,"api_calls":0}
        print(json.dumps(value,ensure_ascii=False,indent=2))
        return 0 if value["status"] in {"complete","paused_after_call_limit","verified_unexecuted_full_proposal"} else 2
    except Exception as error:
        print(json.dumps({"status":"blocked","reason":str(error) if isinstance(error,RunBlocked) else type(error).__name__}))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
