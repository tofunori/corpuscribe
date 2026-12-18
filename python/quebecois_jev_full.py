"""Prepare all admissible French targets in the separate full-corpus snapshot.

No network. This command writes only the new full transaction's HTML index and
proposal. Exact target text is never corrected, shortened or dehyphenated.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import sqlite3

import quebecois_jev as rubric
import quebecois_jev_run as shared
import quebecois_jev_typesafe_run as direct

MODEL = direct.MODEL
ENDPOINT = direct.ENDPOINT
DATABASE = "quebecois-full.sqlite"
PLAN_FILE = "jev-full-plan.json"
SOURCE_TABLES = ("documents", "sentences", "sentence_provenance", "jev_labels", "candidates",
                 "source_blocks", "source_blocks_before_cleanup", "clean_block_provenance", "source_md_blocks")
DERIVATION_KEYS = ("source_kind", "source_path", "source_sha256", "column_id", "flags_json",
                   "original_layout_path", "original_layout_sha256", "recipe_path", "recipe_sha256")
FILTER = {"min_words": 5, "max_words": 180, "terminal_punctuation": True,
          "document_french_sufficient": True, "dedup": "article_plus_exact_target"}
TARGET_ORDER = {"method": "round_robin_articles", "article_order": "sha256_utf8_article_id",
                "within_article_order": "sha256_utf8_target_id", "tie_break": "literal_id"}
RunBlocked, require, file_sha = shared.RunBlocked, shared.require, shared.file_sha
canonical, digest = rubric.canonical, rubric.digest


def mapping_field(record: dict, key: str) -> dict:
    """Nullable source fields in the real catalogue are absent mappings.

    Other malformed types fail explicitly instead of masquerading as proof.
    """
    value = record.get(key)
    require(value is None or isinstance(value,dict), "Metadata field must be an object or null: " + key)
    return value or {}


def jsonl_records(text: str) -> list[dict]:
    """JSONL records are separated by LF, not Unicode text-line separators.

    U+2028/U+2029 are legal literal characters inside a JSON string. Splitting
    with str.splitlines() would corrupt such exact source text and payloads.
    """
    return [json.loads(line) for line in text.split("\n") if line]


def sentence_exclusion(text: str) -> str | None:
    words = re.findall(r"[^\W_]+", text.lower())
    if len(words) < FILTER["min_words"]:
        return "length_below_5"
    if len(words) > FILTER["max_words"]:
        return "length_above_180"
    if not re.search(r'[.!?…][\"»”’\)\]]*$', text):
        return "no_terminal_punctuation"
    if "\ufffd" in text or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text):
        return "invalid_character"
    if re.search(r"https?://|www\.|\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b", text, re.I):
        return "url_or_email"
    # A conservative reserve for obvious English abstracts. Short French
    # sentences need no arbitrary count of French function words.
    en = sum(w in {"the", "of", "with", "that", "this", "these", "which", "and", "were", "was", "is", "are", "from", "been"} for w in words)
    fr = sum(w in {"le", "la", "les", "des", "une", "du", "dans", "est", "sont", "pour", "avec", "cette", "ces", "que", "qui", "ainsi", "ont", "étude", "données", "un", "de", "et"} for w in words)
    if en >= 4 and en > fr * 2 and en / len(words) >= .12:
        return "obvious_english_dominant"
    return None


def payload(target: dict) -> dict:
    value = rubric.payload(target)
    value["model"] = MODEL
    source = target["source"]
    value["state"][0]["source_context"] = {
        "kind": source["kind"], "paragraph_verified": False,
        "extraction_review": source.get("extraction_review", "historical_pending"),
        "page_pdf": source.get("page_pdf"),
        "derivation_kind": mapping_field(source,"derivation").get("source_kind"),
    }
    return value


def table_exists(db, table) -> bool:
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def html_spans(text: str):
    """Merge false Markdown citation boundaries, preserving literal offsets.

    The historical/PDF splitter remains untouched. HTML italics can hide the
    abbreviation suffix from it (_et al_.), and e.g. is not a sentence ending.
    """
    start = None
    end = None
    for a,b,sentence in rubric.spans(text):
        if start is None:
            start = a
        end = b
        match = re.search(r"([\w.*-]+)\.[\"»”’\)\]]*$",sentence)
        token = match.group(1).replace("_","").replace("*","").replace(".","").lower() if match else ""
        if token in {"eg","ie","al"}:
            continue
        yield start,b,text[start:b]
        start = None
    if start is not None:
        yield start,end,text[start:end]


def fingerprint_tables(db: sqlite3.Connection) -> str:
    """Logical source-only hash; additive annotation imports may change DB bytes.

    SQL schemas and all rows of the immutable source/index tables count.
    Metadata, Jev annotations and execution ledgers do not count.
    The caller can hold a write lock while computing this same fingerprint.
    """
    h = hashlib.sha256()
    for table in SOURCE_TABLES:
        row = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
        h.update((canonical([table, row[0] if row else None]) + "\n").encode())
        if row is None:
            continue
        cols = [r[1] for r in db.execute(f'PRAGMA table_info("{table}")')]
        # Stable primary column first; all columns break ties deterministically.
        order = ",".join('"' + c + '"' for c in cols)
        for values in db.execute(f'SELECT * FROM "{table}" ORDER BY {order}'):
            h.update((canonical(list(values)) + "\n").encode())
    return h.hexdigest()


def html_blocks(text: str):
    """Exact whole-file offsets; only body, before annexes/references.

    Headings, tables, figure captions and links remain reserve blocks. Markdown
    formatting is preserved because removing it would falsify file offsets.
    """
    body = re.search(r"(?m)^##\s+Corps de l[’']article[^\n]*\n", text)
    require(body is not None, "HTML Markdown has no explicit article-body boundary")
    stop = re.search(r"(?m)^##\s+(?:Parties annexes|Références|Bibliographie|Liste des figures|Liste des tableaux)\b", text[body.end():])
    end = body.end() + stop.start() if stop else len(text)
    section,object_scope = "unknown",None
    for match in re.finditer(r"\S(?:.*?\S)?(?=\n\s*\n|\Z)", text[body.end():end], re.S):
        start, finish = body.end() + match.start(), body.end() + match.end()
        chunk = text[start:finish]
        reason = None
        if chunk.startswith("#"):
            section = chunk.splitlines()[0].lstrip("# ")
            object_scope = None
            reason = "reserve_heading"
        elif any(line.lstrip().startswith("|") for line in chunk.splitlines()):
            reason = "reserve_table"
        elif re.match(r"^(?:Figure|Tableau)\s+\d+\s*$", chunk, re.I) or (chunk.startswith("**") and chunk.endswith("**")):
            reason = "reserve_caption"
            if re.match(r"^Tableau\s+\d+\s*$",chunk,re.I):
                object_scope = "table"
            elif re.match(r"^Figure\s+\d+\s*$",chunk,re.I):
                object_scope = "figure"
        elif chunk.startswith(("[", "![")):
            reason = "reserve_link_or_media"
            if chunk.startswith("[Voir la liste des"):
                object_scope = None
        elif object_scope == "table":
            # In these primary Érudit Markdown bodies, notes follow the table
            # and end at its explicit navigation link. They are table content.
            reason = "reserve_table_note"
        yield start, finish, chunk, section, reason


def collect(db: sqlite3.Connection) -> tuple[list[dict], dict, list[tuple]]:
    """Return jobs' targets, complete reserve counts, and exact HTML index rows."""
    targets, html_rows, seen = [], [], set()
    counts = defaultdict(Counter)
    selected = set(r[0] for r in db.execute("SELECT id FROM documents WHERE genre='article'"))

    def append(target):
        article, text = target["article"], target["TARGET"]
        reason = sentence_exclusion(text)
        if reason is None and (article, text) in seen:
            reason = "duplicate_exact_target_within_article"
        if reason:
            counts[article][reason] += 1
            return False
        seen.add((article, text))
        counts[article]["admissible_targets"] += 1
        targets.append(target)
        return True

    for sid, article, section, text, path, line, sha in db.execute("""
        SELECT s.id,s.article,s.section,s.text,p.source_path,p.source_line,p.source_sha256
        FROM sentences s JOIN documents d ON d.id=s.article
        JOIN sentence_provenance p ON p.sentence_id=s.id
        WHERE d.genre='article' ORDER BY s.article,s.id"""):
        append(dict(id=sid, article=article, section=section, TARGET=text,
                    previous_entry="", next_entry="", source={"kind": "legacy_jsonl_sentence",
                    "path": path, "line": line, "sha256": sha, "paragraph_verified": False}))

    candidates = {r[0]: json.loads(r[1]) for r in db.execute("SELECT id,metadata_json FROM candidates ORDER BY id")}
    eligible = {a: c for a, c in candidates.items() if c.get("genre") == "article"
                and c.get("documentarySupported") is True
                and c.get("selectionStatus") == "selected_pending_sentence_review"}
    selected.update(eligible)
    provenance = {}
    if table_exists(db, "clean_block_provenance"):
        columns = [r[1] for r in db.execute("PRAGMA table_info(clean_block_provenance)")]
        provenance = {row[0]: dict(zip(columns, row)) for row in db.execute("SELECT * FROM clean_block_provenance")}
    for bid, article, page, bbox, text, pdf_sha, extraction_sha, status, replacement in db.execute("SELECT * FROM source_blocks ORDER BY candidate_id,id"):
        if article not in eligible:
            continue
        if status != "pending":
            counts[article]["source_block_" + status] += 1
            continue
        p = provenance.get(bid)
        require(p is not None, "Full preparation requires cleaned provenance for every pending PDF block")
        selected_pdf = mapping_field(eligible[article],"selectedPdfSource")
        require(selected_pdf.get("pdf_verified") is True and isinstance(selected_pdf.get("pdf_path"),str), "Pending PDF block lacks selected verified physical PDF")
        derivation = {k: p[k] for k in DERIVATION_KEYS}
        ranges = list(rubric.spans(text))
        for i, (start, end, sentence) in enumerate(ranges):
            if i == 0 and "leading_continuation" in json.loads(p["flags_json"]):
                counts[article]["leading_pdf_continuation_first_span"] += 1
                continue
            append(dict(id=f"{bid}:{start}:{end}", article=article, section="unknown", TARGET=sentence,
                previous_entry=ranges[i-1][2] if i else "", next_entry=ranges[i+1][2] if i+1 < len(ranges) else "",
                source={"kind": "pending_pdf_block_span", "block_id": bid, "page_pdf": page, "bbox": json.loads(bbox),
                        "pdf_path": selected_pdf["pdf_path"], "pdf_sha256": pdf_sha,
                        "extraction_sha256": extraction_sha, "start": start, "end": end,
                        "offset_unit": "unicode_codepoints", "paragraph_verified": False,
                        "extraction_review": "pending", "derivation": derivation}))

    for article, c in eligible.items():
        if mapping_field(c,"selectedPdfSource").get("pdf_verified") is True:
            continue
        language = mapping_field(c,"language_evidence")
        path = language.get("body_file")
        require(language.get("body_verified") is True and isinstance(path, str), "Selected article lacks verified PDF or HTML body")
        text, sha = Path(path).read_bytes().decode("utf-8"), file_sha(path)
        for bstart, bend, block, section, reason in html_blocks(text):
            if reason:
                counts[article][reason] += 1
                continue
            ranges = list(html_spans(block))
            for i, (start, end, sentence) in enumerate(ranges):
                absolute_start, absolute_end = bstart + start, bstart + end
                ident = f"html:{article}:{absolute_start}:{absolute_end}"
                target = dict(id=ident, article=article, section=section, TARGET=sentence,
                    previous_entry=ranges[i-1][2] if i else "", next_entry=ranges[i+1][2] if i+1 < len(ranges) else "",
                    source={"kind": "exact_span_file", "path": path, "sha256": sha,
                            "start": absolute_start, "end": absolute_end, "offset_unit": "unicode_codepoints",
                            "block_start": bstart, "block_end": bend, "paragraph_verified": False,
                            "extraction_review": "pending"})
                if append(target):
                    html_rows.append((ident, article, sentence, path, sha, absolute_start, absolute_end, section, "pending"))
    # Preserve every exact target and its already-addressed neighbors. Only
    # ordering changes: one target from each article before the next round.
    groups = defaultdict(list)
    for target in targets:
        groups[target["article"]].append(target)
    article_order = sorted(groups,key=lambda a:(digest(a.encode()),a))
    for group in groups.values():
        group.sort(key=lambda t:(digest(t["id"].encode()),t["id"]))
    targets = [groups[article][rank]
               for rank in range(max((len(g) for g in groups.values()),default=0))
               for article in article_order if rank < len(groups[article])]
    article_counts = {a: dict(counts[a]) for a in sorted(selected)}
    audit = {"selected_documents": len(selected), "target_documents": len({t['article'] for t in targets}),
             "documents_without_admissible_target": sorted(selected - {t['article'] for t in targets}),
             "counts_by_article": article_counts,
             "counts_total": dict(sum(counts.values(), Counter())), "filter": FILTER,
             "reserve_counts_units": "Sentence counts except source_block_* and reserve_* which count whole source blocks"}
    return targets, audit, html_rows


def verify_indexed_sources(db: sqlite3.Connection, jobs: list[dict], plan: dict) -> dict:
    """Verify all Unicode spans, logical index, files and derived PDF word origins.

    Does not mutate the DB; safe to call under the main import's write lock.
    Cached file reads and block segmentation keep verification linear in inputs.
    """
    root = Path(plan["jobs_path"]).resolve().parents[2]
    require(file_sha(root/"catalogue.json") == plan["signature"]["catalogue_sha256"], "Live catalogue changed")
    stored = db.execute("SELECT value FROM pilot_metadata WHERE key='catalogue_sha256'").fetchone()
    require(stored is not None and json.loads(stored[0]) == plan["signature"]["catalogue_sha256"], "Indexed catalogue identity differs")
    require(fingerprint_tables(db) == plan["signature"]["source_tables_sha256"], "Logical source tables changed")
    hashes, texts, jsonls, ranges_cache, checked_blocks = {}, {}, {}, {}, set()
    legacy_lines, html_cache, documentary_cache = {}, {}, {}
    counts = Counter()

    def check(path, sha):
        require(isinstance(path, str) and isinstance(sha, str), "Missing physical source identity")
        if path not in hashes:
            hashes[path] = file_sha(path)
        require(hashes[path] == sha, "Physical source file changed")

    def read(path):
        if path not in texts:
            texts[path] = Path(path).read_bytes().decode("utf-8")
        return texts[path]

    def indexed(path, key):
        cache_key = (path, key)
        if cache_key not in jsonls:
            rows = jsonl_records(read(path))
            jsonls[cache_key] = {str(row[key]): row for row in rows}
            require(len(jsonls[cache_key]) == len(rows), "Duplicate source JSONL identifiers")
        return jsonls[cache_key]

    def documentary_manifest(reference,clean):
        if reference is None:
            return None  # synthetic fixtures may omit documentary exclusions
        require(isinstance(reference,dict) and set(reference)=={"path","sha256"}, "Malformed documentary recipe reference")
        check(reference["path"],reference["sha256"])
        path = reference["path"]
        if path not in documentary_cache:
            manifest = clean.load_documentary_manifest(Path(path))
            require(manifest["path"] == path and manifest["sha256"] == reference["sha256"], "Loaded documentary manifest identity differs")
            # Check every cited region, including regions on reserved pages
            # without an admissible target. Word indices must match the raw
            # layout of the exact selected physical PDF in this full snapshot.
            for region in manifest["regions"]:
                row = db.execute("SELECT metadata_json FROM candidates WHERE id=?",(region["article_id"],)).fetchone()
                require(row is not None, "Documentary region cites unknown article")
                candidate = json.loads(row[0])
                selected = mapping_field(candidate,"selectedPdfSource")
                require(candidate.get("genre")=="article" and candidate.get("documentarySupported") is True
                        and candidate.get("selectionStatus")=="selected_pending_sentence_review"
                        and selected.get("pdf_verified") is True and selected.get("pdf_sha256")==region["pdf_sha256"],
                        "Documentary region is not linked to selected physical PDF")
                check(selected.get("pdf_path"),region["pdf_sha256"])
                provenance = db.execute("SELECT p.original_layout_path,p.original_layout_sha256 FROM clean_block_provenance p JOIN source_blocks b ON b.id=p.block_id WHERE b.candidate_id=? LIMIT 1",(region["article_id"],)).fetchone()
                require(provenance is not None, "Documentary region has no raw layout provenance")
                check(provenance[0],provenance[1])
                layout = indexed(provenance[0],"page_pdf").get(str(region["page_pdf"]))
                require(layout is not None,"Documentary physical page absent from raw layout")
                clean.verify_documentary_regions([region],layout["words"])
                matching = [r for r in manifest["regions"] if r["article_id"]==region["article_id"] and r["page_pdf"]==region["page_pdf"]]
                require(layout.get("documentary_reservation_regions",[])==matching,"Raw layout documentary regions differ from manifest")
            documentary_cache[path] = manifest
        return documentary_cache[path]

    def neighbors(block_key, block, start, end, target,segmenter=rubric.spans):
        if block_key not in ranges_cache:
            ranges = list(segmenter(block))
            ranges_cache[block_key] = {(a, b): (value, ranges[i-1][2] if i else "", ranges[i+1][2] if i+1<len(ranges) else "")
                                     for i, (a, b, value) in enumerate(ranges)}
        match = ranges_cache[block_key].get((start, end))
        require(match == (target["TARGET"], target["previous_entry"], target["next_entry"]), "Target or same-block neighbors cannot be reproduced")

    for job in jobs:
        t, source = job["target"], job["target"]["source"]
        require(source.get("paragraph_verified") is False, "Uncertified paragraph promotion")
        require(sentence_exclusion(t["TARGET"]) is None, "Target no longer satisfies full filter")
        require(job["payload"] == payload(t) and job["payload_sha256"] == digest(canonical(job["payload"]).encode()), "Payload or hash differs")
        kind = source["kind"]
        counts[kind] += 1
        if kind == "legacy_jsonl_sentence":
            row = db.execute("SELECT s.article,s.section,s.text,p.source_path,p.source_line,p.source_sha256 FROM sentences s JOIN sentence_provenance p ON p.sentence_id=s.id JOIN documents d ON d.id=s.article WHERE s.id=? AND d.genre='article'", (t["id"],)).fetchone()
            require(tuple(row or ()) == (t["article"],t["section"],t["TARGET"],source["path"],source["line"],source["sha256"]), "Legacy indexed provenance differs")
            check(source["path"], source["sha256"])
            if source["path"] not in legacy_lines:
                legacy_lines[source["path"]] = read(source["path"]).split("\n")
            lines = legacy_lines[source["path"]]
            line = source["line"]
            require(type(line) is int and 1 <= line <= len(lines) and json.loads(lines[line-1])["sent"] == t["TARGET"], "Legacy physical target differs")
            require(t["previous_entry"] == t["next_entry"] == "", "Invented historical neighbors")
            continue
        require(source.get("offset_unit") == "unicode_codepoints" and type(source.get("start")) is int and type(source.get("end")) is int, "Invalid Unicode offsets")
        meta_row = db.execute("SELECT metadata_json FROM candidates WHERE id=?", (t["article"],)).fetchone()
        require(meta_row is not None, "Unknown candidate article")
        c = json.loads(meta_row[0])
        require(c.get("genre") == "article" and c.get("documentarySupported") is True and c.get("selectionStatus") == "selected_pending_sentence_review", "Article no longer selected/documentarily supported")
        if kind == "exact_span_file":
            row = db.execute("SELECT candidate_id,text,path,sha256,start,end,section,review_status FROM source_md_blocks WHERE id=?", (t["id"],)).fetchone()
            require(tuple(row or ()) == (t["article"],t["TARGET"],source["path"],source["sha256"],source["start"],source["end"],t["section"],"pending"), "HTML indexed identity differs")
            language = mapping_field(c,"language_evidence")
            require(language.get("body_verified") is True and source["path"] == language.get("body_file"), "HTML is not the selected verified body")
            check(source["path"], source["sha256"])
            text = read(source["path"])
            start, end = source["start"], source["end"]
            require(0 <= start < end <= len(text) and text[start:end] == t["TARGET"] and t["id"] == f"html:{t['article']}:{start}:{end}", "HTML absolute target offsets differ")
            block_key = (source["path"],source["block_start"],source["block_end"])
            if source["path"] not in html_cache:
                html_cache[source["path"]] = {(b[0],b[1]): b for b in html_blocks(text)}
            block = html_cache[source["path"]].get((source["block_start"],source["block_end"]))
            require(block is not None and block[4] is None and block[3] == t["section"], "HTML body block became a reserve or changed section")
            neighbors(block_key, block[2], start-block[0], end-block[0], t,html_spans)
        elif kind == "pending_pdf_block_span":
            row = db.execute("SELECT candidate_id,page_pdf,bbox_json,text,pdf_sha256,extraction_sha256,review_status FROM source_blocks WHERE id=?", (source["block_id"],)).fetchone()
            require(row is not None, "PDF block absent")
            article,page,bbox,block,pdf_sha,extraction_sha,status = row
            selected = mapping_field(c,"selectedPdfSource")
            require(article == t["article"] and page == source["page_pdf"] and json.loads(bbox) == source["bbox"] and status == source.get("extraction_review") == "pending" and t["section"] == "unknown", "PDF indexed address or review status differs")
            require(source["pdf_path"] == selected.get("pdf_path") and source["pdf_sha256"] == pdf_sha == selected.get("pdf_sha256") and selected.get("pdf_verified") is True, "Selected physical PDF differs")
            check(source["pdf_path"],pdf_sha)
            start,end = source["start"],source["end"]
            require(0 <= start < end <= len(block) and block[start:end] == t["TARGET"] and t["id"] == f"{source['block_id']}:{start}:{end}", "PDF Unicode span differs")
            neighbors(source["block_id"],block,start,end,t)
            columns = [r[1] for r in db.execute("PRAGMA table_info(clean_block_provenance)")]
            p = dict(zip(columns, db.execute("SELECT * FROM clean_block_provenance WHERE block_id=?", (source["block_id"],)).fetchone() or ()))
            derivation = mapping_field(source,"derivation")
            require(all(p.get(k) == derivation.get(k) for k in DERIVATION_KEYS) and p.get("source_kind") == "derived_pdf_words_columns", "Derived PDF indexed provenance differs")
            require(extraction_sha == source["extraction_sha256"] == p["source_sha256"], "Derived extraction checksum differs")
            for path_key, hash_key in (("source_path","source_sha256"),("original_layout_path","original_layout_sha256"),("recipe_path","recipe_sha256")):
                check(p[path_key],p[hash_key])
            if source["block_id"] not in checked_blocks:
                raw_block = indexed(p["source_path"], "id").get(source["block_id"])
                require(raw_block is not None and raw_block["text"] == block and raw_block["bbox"] == source["bbox"], "Derived JSONL block differs")
                words = json.loads(p["source_words_json"])
                require(raw_block["source_words"] == words, "Indexed word provenance differs from extraction JSONL")
                # The extractor exports its exact recipe verifier. This validates
                # every original word tuple, ordered-column text and layout page.
                import quebecois_clean_extract as clean
                raw_layout = indexed(p["original_layout_path"], "page_pdf").get(str(page))
                require(raw_layout is not None and raw_block["candidate_id"] == article
                        and raw_block["page_pdf"] == page and raw_block["column_id"] == p["column_id"]
                        and raw_block["review_status"] == "pending" and raw_block["paragraph_verified"] is False
                        and canonical(raw_block["flags"]) == p["flags_json"]
                        and raw_block["pdf_path"] == source["pdf_path"] and raw_block["pdf_sha256"] == pdf_sha,
                        "Derived JSONL source address or status differs")
                recipe = json.loads(read(p["recipe_path"]))
                manifest = documentary_manifest(recipe.get("documentary_reservations"),clean)
                require(recipe == clean.recipe(manifest) and raw_block["recipe_version"] == recipe["version"], "Extraction replay recipe changed")
                expected_regions = [r for r in manifest["regions"] if r["article_id"]==article and r["page_pdf"]==page] if manifest else []
                require(raw_layout.get("documentary_reservation_regions",[])==expected_regions,"Derived page documentary scope differs")
                require(clean.replay(raw_block,raw_layout) == block, "Derived PDF words cannot be replayed")
                checked_blocks.add(source["block_id"])
        else:
            raise RunBlocked("Unsupported full source kind")
    counts["targets_verified"] = len(jobs)
    counts["source_files_hashed"] = len(hashes)
    counts["derived_pdf_blocks_verified"] = len(checked_blocks)
    counts["documentary_manifests_verified"] = len(documentary_cache)
    return dict(counts)


def dependencies() -> dict:
    paths = [Path(rubric.__file__), Path(shared.__file__), Path(direct.__file__),
             Path(__file__).with_name("quebecois_jev_full_run.py"), Path(__file__).with_name("quebecois_clean_extract.py")]
    return {str(p.resolve()): file_sha(p) for p in paths}


def prepare(root: Path) -> dict:
    root = root.resolve()
    transaction = json.loads((root/"transaction.json").read_text())
    auth = mapping_field(transaction,"full_authorization")
    require(transaction.get("id") == root.name and transaction.get("jev_execution") == "not_started" and auth.get("approved") is True and auth.get("scope") == "full", "Wrong or unapproved full transaction")
    require(not (root/PLAN_FILE).exists(), "Full plan already exists; do not rewrite a signed proposal")
    catalogue_sha = file_sha(root/"catalogue.json")
    require(transaction.get("catalogue_sha256") == catalogue_sha, "Transaction catalogue checksum differs")
    db = sqlite3.connect(root/DATABASE)
    try:
        require(db.execute("PRAGMA quick_check").fetchone()[0] == "ok", "Full source DB failed quick_check")
        targets, reserve_audit, html_rows = collect(db)
        require(targets, "No admissible full targets")
        db.execute("BEGIN IMMEDIATE")
        try:
            db.execute("CREATE TABLE IF NOT EXISTS source_md_blocks(id TEXT PRIMARY KEY,candidate_id TEXT NOT NULL,text TEXT NOT NULL,path TEXT NOT NULL,sha256 TEXT NOT NULL,start INTEGER NOT NULL,end INTEGER NOT NULL,section TEXT NOT NULL,review_status TEXT NOT NULL)")
            existing = [tuple(r) for r in db.execute("SELECT * FROM source_md_blocks ORDER BY id")]
            require(not existing or existing == sorted(html_rows), "Existing HTML source index differs; inspect before preparing")
            if not existing:
                db.executemany("INSERT INTO source_md_blocks VALUES(?,?,?,?,?,?,?,?,?)", html_rows)
            db.commit()
        except BaseException:
            db.rollback()
            raise
        jobs = [{"target":t,"payload":payload(t),"payload_sha256":digest(canonical(payload(t)).encode())} for t in targets]
        signature = {"scope":"full","provider":"typesafe-direct","model":MODEL,"endpoint":ENDPOINT,
            "schema":rubric.SCHEMA,"catalogue_sha256":catalogue_sha,"source_tables_sha256":fingerprint_tables(db),
            "rubric_sha256":digest(canonical([rubric.DIMENSIONS,rubric.INSTRUCTION]).encode()),
            "preparer_sha256":file_sha(__file__),"dependencies_sha256":dependencies(),"filter":FILTER,"target_order":TARGET_ORDER,
            "targets_sha256":digest(canonical(targets).encode()),"jobs_sha256":digest(canonical(jobs).encode())}
        key = digest(canonical(signature).encode())
        folder = root/"jev-full-proposal"/key
        total_bytes = sum(len(canonical(j["payload"]).encode()) for j in jobs)
        # Previous direct pilot: 1,095,898 payload bytes, 378,030 input tokens.
        # Add 30% for the different full target/context distribution; still a proxy.
        proxy = total_bytes * 378030 / 1095898 * .042 / 1_000_000 * 1.30
        plan = {"key":key,"signature":signature,"stage":"unexecuted_full_proposal","execution":"not_started","api_calls":0,
            "targets":len(jobs),"documents":len({t['article'] for t in targets}),"decision_questions":4*len(jobs),
            "jobs_path":str(folder/"jobs.jsonl"),"payload_utf8_bytes":total_bytes,"full_cost_proxy_usd":proxy,
            "cost_proxy_stop_threshold_usd":3,"cost_proxy_allows_execution":proxy <= 3,
            "cost_proxy_note":"Observed pilot input_tokens/payload bytes (378030/1095898), plus 30% margin, times documented price; estimate, neither token count nor invoice nor guarantee.",
            "cost_proxy_inputs":{"pilot_input_tokens":378030,"pilot_payload_utf8_bytes":1095898,"margin_multiplier":1.30},
            "input_usd_per_million":"0.042","output_usd_per_million":"0","pricing_source":"https://docs.typesafe.ai/models.md",
            "reference_eligible":False,"confidence_calibrated":False,"scientific_truth_validated":False,"reserve_audit":reserve_audit,
            "target_order":TARGET_ORDER,"target_order_note":"One target per article in each round; SHA-256 ordering of UTF-8 article and target IDs, literal ID tie-break. Targets, neighbors and deduplication are unchanged."}
        audit = verify_indexed_sources(db,jobs,plan)
        plan["source_verification_at_preparation"] = audit
        folder.mkdir(parents=True,exist_ok=False)
        (folder/"jobs.jsonl").write_text("".join(canonical(j)+"\n" for j in jobs))
        output = json.dumps(plan,ensure_ascii=False,indent=2)+"\n"
        (folder/"plan.json").write_text(output)
        (root/PLAN_FILE).write_text(output)
        return plan
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("transaction_directory",type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(prepare(args.transaction_directory),ensure_ascii=False,indent=2))
    except Exception as error:
        print(json.dumps({"status":"blocked","reason":str(error) if isinstance(error,RunBlocked) else type(error).__name__}))
        raise SystemExit(2)
