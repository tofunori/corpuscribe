"""Persistent local syntax worker. No network, source files or model downloads."""
import json
import sys
import hashlib
import importlib.metadata

try:
    import spacy
    nlp = spacy.load("en_core_web_sm", disable=["ner"])
except Exception:
    print(json.dumps({"startup_error": "Install spaCy and en_core_web_sm in the configured Python environment."}), flush=True)
    raise SystemExit(1)

nlp.max_length = 30001
dependencies = {name: importlib.metadata.version(name) for name in ("spacy", "thinc", "numpy", "srsly", "blis")}
dependency_fingerprint = hashlib.sha256(json.dumps({"packages": dependencies, "python": list(sys.version_info[:3]), "config": nlp.config.to_str()}, sort_keys=True).encode()).hexdigest()
for line in sys.stdin:
    request = None
    try:
        request = json.loads(line)
        text = request["text"]
        if not isinstance(text, str) or not 0 < len(text) <= 30000:
            raise ValueError("bounded text required")
        doc = nlp(text)
        words = [t for t in doc if t.is_alpha or t.like_num]
        sentences = []
        for sentence in doc.sents:
            root = sentence.root
            clauses = sum(t.dep_ in {"ROOT", "advcl", "ccomp", "relcl", "conj"} and t.pos_ in {"VERB", "AUX"} for t in sentence)
            # Python indices are Unicode codepoints; explicitly convert to UTF-16.
            start = len(text[:sentence.start_char].encode("utf-16-le")) // 2
            end = len(text[:sentence.end_char].encode("utf-16-le")) // 2
            sentences.append({"start": start, "end": end, "rootLemma": root.lemma_,
                "passive": any(t.dep_ in {"auxpass", "nsubjpass"} for t in sentence),
                "clauseCandidates": clauses})
        result = {"engine": "spacy", "engineVersion": spacy.__version__, "model": "en_core_web_sm",
            "modelVersion": nlp.meta.get("version"), "rulesVersion": "syntax-v1", "dependencyFingerprint": dependency_fingerprint,
            "words": len(words), "adverbs": sum(t.pos_ == "ADV" for t in words),
            "sentences": sentences,
            "limitations": ["POS and dependencies are model predictions, not semantic validation.",
                "Use identical preprocessing and worker versions for reference and draft; historical metrics are incompatible."]}
        print(json.dumps({"id": request["id"], "result": result}), flush=True)
    except Exception:
        print(json.dumps({"id": request.get("id") if isinstance(request, dict) else None,
            "error": "Linguistic analysis failed; input and exception details are not logged."}), flush=True)
