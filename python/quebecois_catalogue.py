"""Consolidate fr-QC discovery manifests without changing the source corpus.

Documentary eligibility is separate from sentence/extraction calibration. Researchers
retain their original evidence; this ledger checks identities, local files and quotas.
"""
from __future__ import annotations
import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import unicodedata


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def norm(value: str) -> str:
    value = value.lower().replace("œ", "oe").replace("æ", "ae")
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", value)
                  .encode("ascii", "ignore").decode())


def doi(value: str | None) -> str | None:
    match = re.search(r"10\.\d{4,9}/[^\s]+", value or "", re.I)
    return match.group().lower().rstrip(".,;") if match else None


def author_key(value: str) -> str:
    # Initials allow comparison to the abbreviated legacy registry. This is a quota
    # grouping, not a claim of unique person identity; retain the source name too.
    if "," in value:
        family, given = value.split(",", 1)
    else:
        parts = value.split()
        family, given = (parts[-1], " ".join(parts[:-1])) if parts else ("", "")
    return norm(family) + ":" + norm(given)[:1]


def body_supported(r: dict) -> bool:
    evidence = r.get("language_evidence", {})
    if not isinstance(evidence, dict):
        evidence = {}
    check = r.get("language_check", {})
    if not isinstance(check, dict):
        check = {}
    return bool(r.get("body_language") == "fr" or r.get("language_body_pdf") is True
                or evidence.get("body_verified") is True or evidence.get("body_fr_supported") is True
                or evidence.get("supported_fr") is True or evidence.get("body_inspected_pdf_pages")
                or check.get("status") == "french_body_sample_documented"
                or (r.get("language") == "fr" and r.get("body_language_evidence")))


def qc_supported(r: dict) -> bool:
    status = r.get("status", "")
    if status.startswith("exclu") or "foreign" in status or status.startswith("a_verifier"):
        return False
    # Only manifests with positive, author-linked evidence enter the documentary
    # count. Unresolved affiliations remain discoverable but cannot raise the count.
    positive = {
        "admissible_documente", "eligible_staging", "eligible_candidate_pdf_verified_not_imported",
        "validated_local_pending_global_review", "candidate_pdf_body_fr_author_qc_evidence",
        "candidate_public_article_pdf_fr_current_qc_evidence",
        "pdf_body_fr_and_qc_affiliation_verified_pending_extraction_review",
        "eligible_pdf_verified_pending_global_review",
        "admissible_source",
        "documented_bilingual_source_pending_original_language",
    }
    return status in positive and bool(r.get("affiliation_evidence") or r.get("affiliations_quebec")
                                       or r.get("affiliation_quote"))


def pdf_source(r: dict, manifest: Path) -> tuple[Path | None, str | None]:
    value = next((r[k] for k in ["article_pdf_path", "pdf_file", "pdf_path", "pdf_local_path", "local_pdf"]
                  if r.get(k)), None)
    if not value:
        return None, None
    path = Path(value)
    if not path.is_absolute():
        path = manifest.parent / path
    return path, r.get("article_pdf_sha256") or r.get("pdf_sha256")


def consolidate(root: Path) -> dict:
    state = json.loads((root / "transaction.json").read_text())
    if state["id"] != root.name or state["production_import"] != "not_started":
        raise ValueError("Inspect transaction before consolidating")
    baseline = Path(state["baseline_directory"])
    for name, expected in state["baseline_sha256"].items():
        if sha(baseline / name) != expected:
            raise ValueError(f"Baseline changed: {name}")
    with (baseline / "manifeste.csv").open() as source:
        legacy = [r for r in csv.DictReader(source) if r["statut"] == "inclus"]
    used = Counter(author_key(r["auteurs"].split(";")[0]) for r in legacy)
    legacy_dois = {doi(r["url_doi"]): r["slug"] for r in legacy if doi(r["url_doi"])}
    legacy_titles = {norm(r["titre"]): r["slug"] for r in legacy}
    records, by_key, hash_cache = [], {}, {}
    manifests = [root / "candidates-root.json", *sorted((root / "agents").glob("*/candidates.json"))]
    for manifest in manifests:
        values = json.loads(manifest.read_text())
        if isinstance(values, dict):
            values = values.get("candidates", [])
        for original in values:
            r = dict(original)
            canonical_doi = doi(r.get("doi"))
            title = r.get("title", "")
            authors = r.get("authors", [])
            if isinstance(authors, str):
                authors = authors.split(";")
            first = r.get("first_author") or (authors[0] if authors else "")
            year = r.get("publication_year") or r.get("year") or r.get("citation_year")
            year = int(year) if year else None
            key = canonical_doi or "title:" + norm(title)
            pdf, expected = pdf_source(r, manifest)
            pdf_valid = False
            if pdf and pdf.exists() and expected:
                if str(pdf) not in hash_cache:
                    hash_cache[str(pdf)] = sha(pdf)
                if hash_cache[str(pdf)] != expected:
                    raise ValueError(f"PDF hash mismatch: {pdf}")
                pdf_valid = pdf.read_bytes()[:5] == b"%PDF-"
            original_path = r.get("original_pdf_file") or r.get("source_issue_pdf_path")
            original_hash = r.get("original_pdf_sha256") or r.get("source_issue_pdf_sha256")
            if original_path and original_hash:
                original_pdf = Path(original_path)
                if str(original_pdf) not in hash_cache:
                    hash_cache[str(original_pdf)] = sha(original_pdf)
                if hash_cache[str(original_pdf)] != original_hash:
                    raise ValueError(f"Original issue PDF hash mismatch: {original_pdf}")
            html = r.get("access", {}).get("public_html_read_success") is True if isinstance(r.get("access"), dict) else False
            qualified = body_supported(r) and qc_supported(r) and (pdf_valid or html)
            version = {"manifest": str(manifest.resolve()), "id": r["id"],
                       "pdf_path": str(pdf.resolve()) if pdf else None, "pdf_sha256": expected,
                       "pdf_verified": pdf_valid, "documentary_supported": qualified,
                       "record": r}
            if key in by_key:
                current = by_key[key]
                current["versions"].append(version)
                if qualified and not current["documentary_supported"]:
                    current.update(metadata=r, documentary_supported=True, primary_manifest=str(manifest.resolve()),
                                   title=title, authors=authors, first_author=first,
                                   first_author_quota_key=author_key(first), year=year,
                                   group="archive" if year and year < 2005 else "recent" if year and year > 2022 else "historical",
                                   genre=r.get("genre", "article"))
                continue
            record = {"id": r["id"], "identity": key, "doi": canonical_doi, "title": title,
                      "authors": authors, "first_author": first, "first_author_quota_key": author_key(first),
                      "year": year, "group": "archive" if year and year < 2005 else "recent" if year and year > 2022 else "historical",
                      "genre": r.get("genre", "article"), "documentary_supported": qualified,
                      "primary_manifest": str(manifest.resolve()), "metadata": r, "versions": [version]}
            by_key[key] = record
            records.append(record)
    ids = Counter(r["id"] for r in records)
    for r in records:
        if ids[r["id"]] > 1:
            r["id"] = "qc:" + hashlib.sha256(r["identity"].encode()).hexdigest()[:20]
        duplicate = legacy_dois.get(r["doi"]) or legacy_titles.get(norm(r["title"]))
        r["baseline_duplicate"] = duplicate
        r["selection_status"] = "pending_documentary_evidence"
        r["reference_eligible"] = False
        if duplicate:
            r["selection_status"] = "already_in_baseline"
        elif not r["year"] or not 1800 <= r["year"] <= 2100:
            r["selection_status"] = "pending_valid_publication_year"
        elif r["documentary_supported"]:
            if r["metadata"].get("reference_original_language_pending"):
                r["selection_status"] = "reserve_bilingual_original_language"
            elif r["genre"] != "article":
                r["selection_status"] = "separate_report"
            elif r["group"] == "archive":
                r["selection_status"] = "separate_archive"
            elif not r["first_author"]:
                r["selection_status"] = "pending_first_author"
            elif used[r["first_author_quota_key"]] >= 2:
                r["selection_status"] = "reserve_first_author_cap"
            else:
                r["selection_status"] = "selected_pending_sentence_review"
                used[r["first_author_quota_key"]] += 1
        r["senior_roles"] = "not_inferred_from_cosignature; verify declared roles separately"
    old_articles = sum(r["genre"] == "article" for r in legacy)
    selected = [r for r in records if r["selection_status"] == "selected_pending_sentence_review"]
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(), "target_articles": state["target_articles"],
        "baseline_articles": old_articles, "new_documentary_supported_articles": sum(r["genre"] == "article" and r["documentary_supported"] and not r["baseline_duplicate"] for r in records),
        "new_selected_articles": len(selected), "total_selected_articles": old_articles + len(selected),
        "groups_selected": dict(Counter(r["group"] for r in selected)),
        "selection_counts": dict(Counter(r["selection_status"] for r in records)),
        "raw_records": sum(len(r["versions"]) for r in records), "unique_candidates": len(records),
        "unique_pdf_files_hash_verified": len(hash_cache), "new_calibrated_reference_articles": 0,
        "paid_jev_calls": 0, "baseline_hashes_unchanged": True,
        "quota_policy": "max 2 first-author documents including all legacy genres; surname+first-initial conservative grouping",
        "records": records,
    }
    for name, expected in state["baseline_sha256"].items():
        if sha(baseline / name) != expected:
            raise ValueError(f"Baseline changed during consolidation: {name}")
    target = root / "catalogue.json"
    temporary = target.with_suffix(".json.part")
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    temporary.replace(target)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("transaction_directory", type=Path)
    args = parser.parse_args()
    value = consolidate(args.transaction_directory.resolve())
    print(json.dumps({k: v for k, v in value.items() if k != "records"}, ensure_ascii=False, indent=2))
