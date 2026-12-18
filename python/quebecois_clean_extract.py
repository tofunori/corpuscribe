"""Source-addressed geometric PDF extraction into an explicitly separate full DB.

No network, labels, sentences, spelling correction or dehyphenation. All PDF words
are retained exactly once, including reserved objects. The derivative is replayable
from raw PyMuPDF word tuples, explicit line membership and a hashed recipe.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import statistics
import unicodedata

import pymupdf as fitz

VERSION = "pdf-words-columns-v3"
CAPTION = re.compile(r"^(?:figure|fig\.?|tableau|table|carte)\s*\d+[\s.:]", re.I)
REFERENCE_HEADINGS = {"references", "references bibliographiques", "bibliographie",
                      "literature cited", "references citees", "bibliography"}
METADATA_HEADINGS = {"auteurs", "authors", "auteurs / authors", "remerciements",
                     "acknowledgements", "acknowledgments", "about the authors"}
SECTION_HEADINGS = {"introduction", "conclusion", "conclusions", "discussion", "methode",
                    "methodes", "resultats", "resultats et discussion", "echantillonnage",
                    "identification", "conservation", "analyses", "historique"}


def canonical(value) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def folded(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text)
                   if not unicodedata.combining(c)).strip().lower().rstrip(":.")


def box(words) -> list[float]:
    return [min(w["raw"][0] for w in words), min(w["raw"][1] for w in words),
            max(w["raw"][2] for w in words), max(w["raw"][3] for w in words)]


def intersects(a, b) -> bool:
    return a[2] > b[0] and a[0] < b[2] and a[3] > b[1] and a[1] < b[3]


def inside_word(raw, rect) -> bool:
    return rect[0] <= (raw[0] + raw[2]) / 2 <= rect[2] and rect[1] <= (raw[1] + raw[3]) / 2 <= rect[3]


def recipe(documentary_manifest=None) -> dict:
    return {"version": VERSION, "pymupdf_version": fitz.VersionBind,
            "extractor_source_sha256": sha(Path(__file__)),
            "words_api": "page.get_text('words', sort=False)",
            "raw_word_tuple": ["x0", "y0", "x1", "y1", "text", "block", "line", "word"],
            "line_rule": "original block+line, split at horizontal gap > max(18pt,1.5*median word height)",
            "column_rule": "original block wholly in half-page plus 2.5% width tolerance has stable left/right column; otherwise per-line midpoint split; never merge original blocks",
            "block_rule": "consecutive lines within original block, same column/status and gap <=1.8*median height; never rejoin across another column/status; short heading only if original block has one line",
            "text_rule": "space between source words in each line, newline between ordered lines; no other normalization",
            "tables": "PyMuPDF vector-line table rectangles; unknown table caption reserves the whole page",
            "caption_continuation": "extend label to adjacent inline text on same baseline within 2*height; then footprint/vertical continuity with word heights 0.75–1.15; avoid neighbouring column and larger body font",
            "margin_heading": "top <30pt; bottom 18pt or identifiable journal footer within bottom 80pt; upper <75pt all-caps/spaced header; known section title or short original single-line block",
            "continuation_flags": "pending text starting lowercase or not ending terminal punctuation is flagged; no page/column boundary is silently joined",
            "references": "exact normalized heading, optionally explicit Arabic/Roman section-number prefix; reading-order following columns/pages reserved",
            "english_abstract": "reserve original Abstract block and its column/width region until Keywords, French resume or known section heading; no language inference from a short tail",
            "filled_panels": "nonwhite vector filled rectangles between 0.5% and 70% page area are reserved conservatively, including author panels; possible body loss audited",
            "documented_biographies": "reserve explicitly typed biography/correspondence bboxes only with explicit article-page mapping and >=75% source text token anchor in current raw words",
            "publisher_cover": "page 1 only: require Document genere le, Citer cet article, Decouvrir la revue plus Erudit diffusion or consortium marker; reserve complete generated cover, keep article pages unchanged",
            "documentary_reservations": ({"path": documentary_manifest["path"], "sha256": documentary_manifest["sha256"]} if documentary_manifest else None),
            "prose_admission": "pending is provisional geometric body, never a calibrated reference or certified paragraph"}


def word_lines(words: list, width: float) -> list[dict]:
    groups = defaultdict(list)
    heights = [w[3] - w[1] for w in words if w[3] > w[1]]
    gap = max(18.0, 1.5 * statistics.median(heights)) if heights else 18.0
    for index, raw in enumerate(words):
        groups[(raw[5], raw[6])].append({"index": index, "raw": list(raw)})
    lines = []
    for (block_id, line_id), values in groups.items():
        values.sort(key=lambda w: (w["raw"][0], w["index"]))
        parts = [[]]
        for word in values:
            if parts[-1] and word["raw"][0] - parts[-1][-1]["raw"][2] > gap:
                parts.append([])
            parts[-1].append(word)
        for part in parts:
            bbox = box(part)
            column = "left" if bbox[2] <= width / 2 + 3 else "right" if bbox[0] >= width / 2 - 3 else "full"
            lines.append({"block": block_id, "line": line_id, "words": part,
                          "bbox": bbox, "column": column,
                          "text": " ".join(w["raw"][4] for w in part)})
    # Printed gutters need not coincide exactly with the page midpoint. A stable
    # original single-column block must not shed its short final lines elsewhere.
    by_block = defaultdict(list)
    for line in lines:
        by_block[line["block"]].append(line)
    tolerance = max(3.0, 0.025*width)
    for members in by_block.values():
        x0 = min(l["bbox"][0] for l in members)
        x1 = max(l["bbox"][2] for l in members)
        stable = "left" if x1 <= width/2+tolerance and x0 < width/2-tolerance else "right" if x0 >= width/2-tolerance and x1 > width/2+tolerance else None
        if stable:
            for line in members:
                line["column"] = stable
    return lines


def caption_regions(lines: list[dict]) -> list[list[float]]:
    regions = []
    for first in lines:
        if not CAPTION.match(first["text"]):
            continue
        rect = list(first["bbox"])
        height = max(5.0, rect[3] - rect[1])
        for line in sorted(lines, key=lambda x:x["bbox"][0]):
            b = line["bbox"]
            h = statistics.median(w["raw"][3]-w["raw"][1] for w in line["words"])
            if line is first or not re.search(r"[A-Za-zÀ-ÿ]", line["text"]):
                continue
            if (abs((b[1]+b[3])/2-(first["bbox"][1]+first["bbox"][3])/2) <= 0.25*height
                and 0.75*height <= h <= 1.15*height and 0 <= b[0]-rect[2] <= 2*height):
                rect = [rect[0], min(rect[1],b[1]), b[2], max(rect[3],b[3])]
        footprint = list(rect)
        # Keep the heading's horizontal footprint, allowing centred continuation.
        for line in sorted(lines, key=lambda x: x["bbox"][1]):
            b = line["bbox"]
            if b[1] < first["bbox"][1] or line is first:
                continue
            if b[0] < footprint[0] - 35 or (b[0]+b[2])/2 > footprint[2]+15:
                continue
            line_height = statistics.median(w["raw"][3]-w["raw"][1] for w in line["words"])
            if not 0.75*height <= line_height <= 1.15*height:
                continue
            if not re.search(r"[A-Za-zÀ-ÿ]", line["text"]):
                continue
            if b[1] - rect[3] > height * 1.4:
                break
            if b[1] <= rect[3] + height * 1.4 and b[0] < rect[2] and b[2] > rect[0]:
                rect = [min(rect[0], b[0]), rect[1], max(rect[2], b[2]), max(rect[3], b[3])]
        regions.append(rect)
    return regions


def is_reference_heading(text: str) -> bool:
    value = folded(text)
    if value in REFERENCE_HEADINGS:
        return True
    numbered = re.fullmatch(r"(?:\d+(?:\.\d+)*(?:[.)]\s*|\s+)|[ivxlcdm]{1,8}[.)]\s*)(.+)", value)
    return bool(numbered and numbered.group(1) in REFERENCE_HEADINGS)


def scoped_regions(record: dict) -> tuple[dict, dict | None]:
    if not record.get("requires_region_scoped_extraction"):
        return {}, None
    path = Path(record["pages_file"])
    expected = record.get("pages_file_sha256")
    if not expected or sha(path) != expected:
        raise ValueError("Page-region manifest absent or changed")
    regions = {}
    for line in path.read_text().splitlines():
        row = json.loads(line)
        regions[row["page_pdf"]] = row.get("excluded_nonarticle_regions", []) + row.get("excluded_source_regions", [])
    if not any(regions.values()):
        raise ValueError("Scoped extraction without explicit exclusion regions")
    return regions, {"path": str(path.resolve()), "sha256": expected}


def biography_regions(record: dict) -> list[dict]:
    """Collect source-documented metadata regions, never guess a page number."""
    evidence = record.get("affiliation_evidence", [])
    if isinstance(evidence, dict):
        evidence = [evidence]
    if not isinstance(evidence, list):
        return []
    regions = []
    for item in evidence:
        if not isinstance(item, dict):
            continue
        description = folded(str(item.get("basis", "")) + " " + str(item.get("method", "")) + " " + str(item.get("context", "")))
        if "biograph" not in description:
            continue
        items = [(item, "documented_author_biography")]
        correspondence = item.get("correspondence_evidence")
        if isinstance(correspondence, dict):
            items.append((correspondence, "documented_author_correspondence"))
        for value, reason in items:
            bbox = value.get("bbox")
            text = value.get("full_block_text") or value.get("text") or value.get("excerpt")
            page_no = value.get("pdf_page") or value.get("page_pdf")
            issue_page = value.get("page_issue_pdf")
            if issue_page is not None:
                physical = record.get("physical_pages", [])
                if issue_page in physical:
                    page_no = physical.index(issue_page) + 1
                elif type(record.get("page_issue_pdf_first")) is int:
                    page_no = issue_page - record["page_issue_pdf_first"] + 1
                else:
                    page_no = None
            if type(page_no) is not int or page_no < 1 or not isinstance(bbox, list) or len(bbox) != 4 or not text:
                continue
            regions.append({"page_pdf": page_no, "bbox": bbox, "text": text, "reason": reason})
    return regions


def text_tokens(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", folded(text))


def publisher_cover(words: list, page_no: int) -> dict:
    """Identify a generated Erudit metadata cover by several exact markers."""
    proof = {"detected": False, "publisher": "Erudit", "page_pdf": page_no,
             "matched_markers": [], "rule": "generated+citation+journal-discovery+(diffusion|consortium), first physical page only"}
    if page_no != 1:
        return proof
    tokens, word_indices = [], []
    for index, word in enumerate(words):
        values = text_tokens(word[4])
        tokens.extend(values); word_indices.extend([index]*len(values))
    markers = {
        "generated": "Document généré le",
        "citation": "Citer cet article",
        "journal_discovery": "Découvrir la revue",
        "diffusion": "Cet article est diffusé et préservé par Érudit",
        "consortium": "Érudit est un consortium interuniversitaire",
    }
    found = set()
    for name, text in markers.items():
        expected = text_tokens(text)
        for start in range(len(tokens)-len(expected)+1):
            if tokens[start:start+len(expected)] == expected:
                indices = sorted(set(word_indices[start:start+len(expected)]))
                source = [{"index": index, "raw": list(words[index])} for index in indices]
                proof["matched_markers"].append({"marker": name, "source_words": source,
                                                "bbox": box(source)})
                found.add(name)
                break
    proof["detected"] = {"generated", "citation", "journal_discovery"}.issubset(found) and bool({"diffusion", "consortium"} & found)
    return proof


def load_documentary_manifest(path: Path) -> dict:
    value = json.loads(path.read_text())
    if value.get("version") != "documentary-reservations-v1" or not isinstance(value.get("regions"),list):
        raise ValueError("Invalid documentary reservation manifest")
    for region in value["regions"]:
        bbox = region.get("bbox",[])
        if (not re.fullmatch(r"[A-Za-z0-9_.-]+",region.get("article_id",""))
            or not re.fullmatch(r"[0-9a-f]{64}",region.get("pdf_sha256",""))
            or type(region.get("page_pdf")) is not int or region["page_pdf"] < 1
            or len(bbox) != 4 or not all(type(x) in (int,float) and x==x and abs(x)<1e6 for x in bbox)
            or bbox[0] >= bbox[2] or bbox[1] >= bbox[3]
            or region.get("review_status") not in {"reserve_foreign_abstract","reserve_metadata","reserve_caption","reserve_reference"}
            or not region.get("source_words") or not region.get("reason")):
            raise ValueError("Incomplete documentary source reservation")
    return {"path":str(path.resolve()),"sha256":sha(path),"regions":value["regions"]}


def verify_documentary_regions(regions: list, words: list) -> None:
    for region in regions:
        located = [{"index":i,"raw":list(w)} for i,w in enumerate(words) if inside_word(w,region["bbox"])]
        if located != region["source_words"]:
            raise ValueError("Documentary reservation words differ from exact source region")


def anchored_metadata(regions, words) -> tuple[list[dict], list[dict]]:
    accepted, rejected = [], []
    for region in regions:
        tokens = text_tokens(region["text"])
        located = Counter(text_tokens(" ".join(w[4] for w in words if inside_word(w, region["bbox"]))))
        expected = Counter(tokens)
        count = sum((expected & located).values())
        anchored = bool(tokens) and count / len(tokens) >= 0.75 and (len(tokens) >= 3 or "@" in region["text"])
        proof = {**region, "text_token_recall": count / len(tokens) if tokens else 0,
                 "source_anchor_verified": anchored}
        (accepted if anchored else rejected).append(proof)
    return accepted, rejected


def abstract_regions(lines, width: float, height: float) -> tuple[set, list[list[float]]]:
    """Keep a short final English line with its original labelled abstract."""
    blocks, regions = set(), []
    for heading in lines:
        if folded(heading["text"]) != "abstract":
            continue
        blocks.add(heading["block"])
        col = heading["column"]
        # Original abstract block geometry is safer than the narrow heading itself.
        members = [line for line in lines if line["block"] == heading["block"]]
        original = [min(l["bbox"][0] for l in members), min(l["bbox"][1] for l in members),
                    max(l["bbox"][2] for l in members), max(l["bbox"][3] for l in members)]
        if original[0] < width/2-3 and original[2] > width/2+3:
            col = "full"
        left, right = (0, width) if col == "full" else (0,width/2+3) if col == "left" else (width/2-3,width)
        boundaries = []
        for line in lines:
            if line["bbox"][1] <= heading["bbox"][1]+1:
                continue
            if col != "full" and line["column"] not in (col,"full"):
                continue
            title = folded(line["text"])
            if title.startswith("keywords") or title == "resume" or title in SECTION_HEADINGS:
                boundaries.append(line["bbox"][1])
        bottom = min(boundaries) if boundaries else height
        regions.append([left, heading["bbox"][1]-1, right, bottom])
    return blocks, regions


def assemble_page(page, page_no: int, article: str, reference_prior=False, exclusions=(), metadata_regions=(), documentary_regions=()) -> tuple[list[dict], dict, bool]:
    words = page.get_text("words", sort=False)
    raw_layout = {"page_pdf": page_no, "width": page.rect.width, "height": page.rect.height,
                  "rotation": page.rotation, "words": [list(w) for w in words]}
    cover = publisher_cover(words, page_no)
    raw_layout["publisher_cover_detection"] = cover
    verify_documentary_regions(documentary_regions,words)
    raw_layout["documentary_reservation_regions"] = list(documentary_regions)
    lines = word_lines(words, page.rect.width)
    metadata, rejected_metadata = anchored_metadata(metadata_regions, words)
    raw_layout["documented_metadata_regions"] = metadata
    raw_layout["unbound_metadata_regions"] = rejected_metadata
    english_blocks, english_regions = abstract_regions(lines, page.rect.width, page.rect.height)
    original_block_line_counts = Counter(line["block"] for line in lines)
    try:
        tables = [list(t.bbox) for t in page.find_tables().tables]
        table_failure = False
    except Exception:
        tables, table_failure = [], True
    captions = caption_regions(lines)
    unknown_table = any(re.match(r"^(?:tableau|table)\s*\d", l["text"], re.I)
                        and not any(intersects(l["bbox"], [r[0], r[1]-45, r[2], r[3]]) for r in tables)
                        for l in lines)
    images = []
    for image in page.get_image_info():
        rect = list(image["bbox"])
        area = (rect[2]-rect[0]) * (rect[3]-rect[1])
        if 0.005 * page.rect.get_area() < area < 0.7 * page.rect.get_area():
            images.append(rect)
    filled_panels = []
    for drawing in page.get_drawings():
        fill = drawing.get("fill")
        rect = list(drawing["rect"])
        area = (rect[2]-rect[0]) * (rect[3]-rect[1])
        if fill and min(fill) < 0.985 and 0.005*page.rect.get_area() < area < 0.7*page.rect.get_area():
            if rect not in filled_panels:
                filled_panels.append(rect)
    ranks = {"full": -1, "left": 0, "right": 1}
    ref_heads = [(ranks[l["column"]], l["bbox"][1]) for l in lines if is_reference_heading(l["text"])]
    meta_heads = [(ranks[l["column"]], l["bbox"][1]) for l in lines if folded(l["text"]) in METADATA_HEADINGS]
    decorated = []
    for line in lines:
        b, text, col = line["bbox"], line["text"], line["column"]
        flags = []
        if page.rotation or table_failure or unknown_table:
            flags.append("rotated_page" if page.rotation else "table_detection_failed" if table_failure else "unlocated_table")
        rank = ranks[col]
        in_ref = reference_prior or any(rank > r or (rank == r and b[1] >= y-1) for r,y in ref_heads)
        in_meta = any(rank > r or (rank == r and b[1] >= y-1) for r,y in meta_heads)
        # Per-word decisions avoid copying text from a neighbouring table into body.
        parts = []
        for word in line["words"]:
            raw = word["raw"]
            reasons = list(flags)
            status = "pending"
            if any(intersects(raw[:4], r["bbox"]) for r in exclusions):
                status = "excluded_source_region"; reasons.append("explicit_source_scope")
            elif cover["detected"]:
                status = "reserve_metadata"; reasons.append("generated_erudit_publisher_cover")
            elif any(inside_word(raw,r["bbox"]) for r in documentary_regions):
                region = next(r for r in documentary_regions if inside_word(raw,r["bbox"]))
                status = region["review_status"]; reasons.append(region["reason"])
            elif any(inside_word(raw, r) for r in tables):
                status = "reserve_table"; reasons.append("table_rectangle")
            elif flags:
                status = "reserve_layout"
            elif any(inside_word(raw, r) for r in captions):
                status = "reserve_caption"; reasons.append("caption_region")
            elif in_ref:
                status = "reserve_reference"; reasons.append("reference_reading_order")
            elif in_meta:
                status = "reserve_metadata"; reasons.append("metadata_reading_order")
            elif any(inside_word(raw, r["bbox"]) for r in metadata):
                status = "reserve_metadata"; reasons.append("documented_author_region")
            elif line["block"] in english_blocks or any(inside_word(raw,r) for r in english_regions):
                status = "reserve_foreign_abstract"; reasons.append("explicit_abstract_region")
            elif folded(text).startswith(("keywords", "mots-cles", "mots cles")):
                status = "reserve_metadata"; reasons.append("keyword_line")
            elif any(inside_word(raw, r) for r in filled_panels):
                status = "reserve_layout"; reasons.append("filled_vector_panel")
            elif any(inside_word(raw, r) for r in images):
                status = "reserve_layout"; reasons.append("graphic_image_region")
            elif b[1] < 30 or b[1] > page.rect.height-18 or (b[1] > page.rect.height-80 and
                any(s in folded(text).replace(" ", "") for s in ("naturalistecanadien", "societeprovancher"))) or (b[1] < 75 and
                (text.isupper() or sum(len(w["raw"][4]) == 1 for w in line["words"]) > 0.6*len(line["words"]))):
                status = "reserve_margin"; reasons.append("margin_or_running_header")
            elif not re.search(r"[A-Za-zÀ-ÿ]", text):
                status = "reserve_layout"; reasons.append("numeric_axis_or_symbol_line")
            elif folded(text) in SECTION_HEADINGS or (original_block_line_counts[line["block"]] == 1 and len(line["words"]) <= 8 and not re.search(r"[.!?…][\"»”’\)\]]*$", text)):
                status = "reserve_heading"; reasons.append("short_nonterminal_line")
            if not parts or parts[-1]["status"] != status:
                parts.append({"status": status, "words": [], "flags": reasons})
            parts[-1]["words"].append(word)
        # A line split by an exclusion cannot create an artificial complete sentence.
        if len(parts) > 1:
            for part in parts:
                if part["status"] == "pending":
                    part["status"] = "reserve_layout"; part["flags"].append("partially_excluded_line")
        for part in parts:
            decorated.append({**line, **part, "bbox": box(part["words"])})
    grouped = defaultdict(list)
    for line in decorated:
        grouped[line["block"]].append(line)
    entries = []
    for raw_block, values in sorted(grouped.items()):
        values.sort(key=lambda l:(l["bbox"][1], l["bbox"][0], l["line"]))
        parts = [[]]
        for line in values:
            if parts[-1]:
                previous = parts[-1][-1]
                h = statistics.median([max(1, w["raw"][3]-w["raw"][1]) for w in previous["words"]])
                if (line["column"] != previous["column"] or line["status"] != previous["status"]
                    or line["bbox"][1] - previous["bbox"][3] > 1.8*h):
                    parts.append([])
            parts[-1].append(line)
        for part in parts:
            col, status = part[0]["column"], part[0]["status"]
            source_words = [w for l in part for w in l["words"]]
            text = "\n".join(" ".join(w["raw"][4] for w in l["words"]) for l in part)
            flags = sorted({f for l in part for f in l["flags"]})
            if status == "pending":
                first_letter = next((c for c in text if c.isalpha()), "")
                if first_letter.islower():
                    flags.append("leading_continuation")
                if not re.search(r"[.!?…][\"»”’\)\]]*$", text):
                    flags.append("trailing_continuation")
            entries.append({"candidate_id": article, "page_pdf": page_no, "column_id": col,
                            "bbox": dict(zip(("xMin","yMin","xMax","yMax"), box(source_words))),
                            "text": text, "source_words": source_words,
                            "lines": [[w["index"] for w in l["words"]] for l in part],
                            "original_block": raw_block, "review_status": status,
                            "flags": flags, "paragraph_verified": False})
    for number, entry in enumerate(entries, 1):
        entry["id"] = f"{article}:clean3:p{page_no}:c{entry['column_id']}:b{number}"
    indices = [w["index"] for entry in entries for w in entry["source_words"]]
    if sorted(indices) != list(range(len(words))):
        raise ValueError("Words omitted or duplicated by page assembly")
    return entries, raw_layout, bool(reference_prior or (ref_heads and not cover["detected"]))


def replay(entry: dict, raw_layout: dict) -> str:
    words = raw_layout["words"]
    if entry["page_pdf"] != raw_layout["page_pdf"] or not entry["source_words"]:
        raise ValueError("Source page mismatch or empty derivative")
    seen = set()
    for source in entry["source_words"]:
        i = source["index"]
        if type(i) is not int or not 0 <= i < len(words) or i in seen:
            raise ValueError("Invalid or duplicated source-word index")
        seen.add(i)
        if source["raw"] != words[source["index"]]:
            raise ValueError("Source word differs from original layout")
    if entry["bbox"] != dict(zip(("xMin","yMin","xMax","yMax"), box(entry["source_words"]))):
        raise ValueError("Derivative bbox differs from source words")
    expected = [i for line in entry["lines"] for i in line]
    if expected != [w["index"] for w in entry["source_words"]]:
        raise ValueError("Line membership differs from source-word sequence")
    text = "\n".join(" ".join(words[i][4] for i in line) for line in entry["lines"])
    if text != entry["text"]:
        raise ValueError("Derived text is not replayable")
    return text


def extract_document(article: str, pdf_path: Path, pdf_sha: str, folder: Path, source_record=None, documentary_manifest=None) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", article):
        raise ValueError("Unsafe article identifier")
    if sha(pdf_path) != pdf_sha:
        raise ValueError("PDF hash mismatch: " + article)
    folder.mkdir(parents=True, exist_ok=False)
    recipe_path = folder.parent / "recipe.json"
    if documentary_manifest and sha(Path(documentary_manifest["path"])) != documentary_manifest["sha256"]:
        raise ValueError("Documentary reservation manifest changed")
    documentary = [r for r in documentary_manifest["regions"] if r["article_id"] == article] if documentary_manifest else []
    if any(r["pdf_sha256"] != pdf_sha for r in documentary):
        raise ValueError("Documentary reservation PDF hash mismatch")
    value = canonical(recipe(documentary_manifest)) + "\n"
    if recipe_path.exists() and recipe_path.read_text() != value:
        raise ValueError("Extraction recipe changed")
    recipe_path.write_text(value)
    exclusions, scope = scoped_regions(source_record or {})
    metadata_regions = biography_regions(source_record or {})
    records, layouts = [], []
    referenced = False
    with fitz.open(pdf_path) as document:
        for pn, page in enumerate(document, 1):
            entries, raw, referenced = assemble_page(page, pn, article, referenced, exclusions.get(pn, []),
                                                    [r for r in metadata_regions if r["page_pdf"] == pn],
                                                    [r for r in documentary if r["page_pdf"] == pn])
            for entry in entries:
                replay(entry, raw)
                entry.update(pdf_path=str(pdf_path.resolve()), pdf_sha256=pdf_sha,
                             extraction_kind="derived_pdf_words_columns", recipe_version=VERSION)
            records.extend(entries); layouts.append(raw)
    if sha(pdf_path) != pdf_sha:
        raise ValueError("PDF changed during extraction")
    if any(r["page_pdf"] > len(layouts) for r in documentary):
        raise ValueError("Documentary reservation page absent")
    if documentary_manifest and sha(Path(documentary_manifest["path"])) != documentary_manifest["sha256"]:
        raise ValueError("Documentary reservation manifest changed during extraction")
    layout_path = folder / "words-layout.jsonl"
    layout_path.write_text("".join(canonical(r)+"\n" for r in layouts))
    blocks_path = folder / "blocks.jsonl"
    blocks_path.write_text("".join(canonical(r)+"\n" for r in records))
    report = {"article": article, "pdf_path": str(pdf_path.resolve()), "pdf_sha256": pdf_sha,
              "pages": len(layouts), "words": sum(len(r["words"]) for r in layouts),
              "blocks": len(records), "status_counts": dict(Counter(r["review_status"] for r in records)),
              "blocks_path": str(blocks_path.resolve()), "blocks_sha256": sha(blocks_path),
              "original_layout_path": str(layout_path.resolve()), "original_layout_sha256": sha(layout_path),
              "recipe_path": str(recipe_path.resolve()), "recipe_sha256": sha(recipe_path),
              "explicit_scope_manifest": scope, "source_words_partition_complete": True,
              "documented_metadata_regions": sum(len(p["documented_metadata_regions"]) for p in layouts),
              "unbound_metadata_regions": [{"page_pdf": p["page_pdf"], **r} for p in layouts for r in p["unbound_metadata_regions"]],
              "word_status_counts": dict(Counter(e["review_status"] for e in records for _ in e["source_words"])),
              "publisher_cover_detections": [p["publisher_cover_detection"] for p in layouts if p["publisher_cover_detection"]["detected"]],
              "documentary_reservations": [{"page_pdf":p["page_pdf"], **r} for p in layouts for r in p["documentary_reservation_regions"]],
              "derived_text_replay_verified": True, "reference_eligible": False}
    (folder / "audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n")
    return {"audit": report, "records": records}


def selected_sources(db: sqlite3.Connection) -> list[dict]:
    sources = []
    for ident, raw in db.execute("SELECT id,metadata_json FROM candidates ORDER BY id"):
        meta = json.loads(raw)
        if meta.get("genre") != "article" or meta.get("selectionStatus") != "selected_pending_sentence_review":
            continue
        selected = meta.get("selectedPdfSource") or {}
        if selected.get("pdf_verified") and selected.get("pdf_path") and selected.get("pdf_sha256"):
            sources.append({"id": ident, "pdf_path": selected["pdf_path"], "pdf_sha256": selected["pdf_sha256"],
                            "record": selected.get("record", {})})
    return sources


def backup_copy(source: Path, destination: Path) -> None:
    if destination.name != "quebecois-full.sqlite" or destination.exists() or source.resolve() == destination.resolve():
        raise ValueError("Destination must be a new quebecois-full.sqlite")
    destination.parent.mkdir(parents=True, exist_ok=True)
    original = sha(source)
    with sqlite3.connect(source.resolve().as_uri()+"?mode=ro", uri=True) as src, sqlite3.connect(destination) as dest:
        src.backup(dest)
    if sha(source) != original:
        raise ValueError("Source changed during SQLite backup")


def clean_copy_database(database: Path, output_root: Path, only_articles=None, documentary_regions_path=None) -> dict:
    if database.resolve().name != "quebecois-full.sqlite" or not database.is_file():
        raise ValueError("Cleanup accepts an existing explicitly named quebecois-full.sqlite copy only")
    output_root.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(database.resolve().as_uri()+"?mode=ro", uri=True) as src:
        sources = selected_sources(src)
    if only_articles:
        sources = [s for s in sources if s["id"] in only_articles]
        if set(s["id"] for s in sources) != set(only_articles):
            raise ValueError("Requested article lacks a selected verified PDF")
    documentary_manifest = load_documentary_manifest(documentary_regions_path) if documentary_regions_path else None
    extracted = [extract_document(s["id"], Path(s["pdf_path"]), s["pdf_sha256"], output_root/s["id"], s["record"],documentary_manifest) for s in sources]
    if documentary_manifest and sha(Path(documentary_manifest["path"])) != documentary_manifest["sha256"]:
        raise ValueError("Documentary reservation manifest changed before copy transaction")
    with sqlite3.connect(database) as db:
        db.execute("PRAGMA foreign_keys=ON")
        if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("Copy failed SQLite quick_check")
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS source_blocks_before_cleanup AS SELECT * FROM source_blocks")
        db.execute("""CREATE TABLE IF NOT EXISTS clean_block_provenance(
          block_id TEXT PRIMARY KEY REFERENCES source_blocks(id),source_kind TEXT NOT NULL,
          source_path TEXT NOT NULL,source_sha256 TEXT NOT NULL,column_id TEXT NOT NULL,
          source_words_json TEXT NOT NULL,flags_json TEXT NOT NULL,original_layout_path TEXT NOT NULL,
          original_layout_sha256 TEXT NOT NULL,recipe_path TEXT NOT NULL,recipe_sha256 TEXT NOT NULL)""")
        for document in extracted:
            a = document["audit"]
            if db.execute("SELECT 1 FROM clean_block_provenance p JOIN source_blocks b ON b.id=p.block_id WHERE b.candidate_id=?",(a["article"],)).fetchone():
                raise ValueError("Already cleaned article; preserve its immutable extraction")
            db.execute("DELETE FROM source_blocks WHERE candidate_id=?", (a["article"],))
            for e in document["records"]:
                db.execute("INSERT INTO source_blocks VALUES(?,?,?,?,?,?,?,?,?)", (
                    e["id"], e["candidate_id"], e["page_pdf"], canonical(e["bbox"]), e["text"],
                    a["pdf_sha256"], a["blocks_sha256"], e["review_status"], int("\ufffd" in e["text"])))
                db.execute("INSERT INTO clean_block_provenance VALUES(?,?,?,?,?,?,?,?,?,?,?)", (
                    e["id"], "derived_pdf_words_columns", a["blocks_path"], a["blocks_sha256"],
                    e["column_id"], canonical(e["source_words"]), canonical(e["flags"]),
                    a["original_layout_path"], a["original_layout_sha256"], a["recipe_path"], a["recipe_sha256"]))
        if db.execute("PRAGMA foreign_key_check").fetchall():
            raise ValueError("Cleanup introduced invalid foreign keys")
        db.commit()
    summary = {"extractor": VERSION, "database_copy": str(database.resolve()), "documents": len(extracted),
               "blocks": sum(d["audit"]["blocks"] for d in extracted),
               "status_counts": dict(sum((Counter(d["audit"]["status_counts"]) for d in extracted), Counter())),
               "extractions": [d["audit"] for d in extracted], "labels_or_sentences_added": 0,
               "reference_eligible": False, "raw_backup_table": "source_blocks_before_cleanup"}
    (output_root/"manifest.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2)+"\n")
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database_copy", type=Path)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--backup-from", type=Path)
    parser.add_argument("--only-article", action="append")
    parser.add_argument("--documentary-regions", type=Path, required=True,
                        help="Hashed source-proven reservation manifest, required for full CLI")
    args = parser.parse_args()
    if args.backup_from:
        backup_copy(args.backup_from, args.database_copy)
    summary = clean_copy_database(args.database_copy, args.output_root, set(args.only_article or []),args.documentary_regions)
    print(json.dumps({k:v for k,v in summary.items() if k != "extractions"}, ensure_ascii=False))


if __name__ == "__main__":
    main()
