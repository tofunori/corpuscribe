import csv
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from quebecois_catalogue import consolidate, norm


class CatalogueTests(unittest.TestCase):
    def test_versions_quotas_dates_and_pending_text_are_distinct(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "transaction"
            root.mkdir()
            (root / "agents" / "worker").mkdir(parents=True)
            baseline = Path(tmp) / "baseline"
            baseline.mkdir()
            with (baseline / "manifeste.csv").open("w") as f:
                w = csv.DictWriter(f, fieldnames=["slug", "titre", "auteurs", "genre", "statut", "url_doi"])
                w.writeheader()
                w.writerow(dict(slug="a", titre="Original", auteurs="Dupont, É.; Autre, A.",
                                genre="article", statut="inclus", url_doi="https://doi.org/10.7202/1ar"))
            state = {"id": root.name, "production_import": "not_started", "target_articles": 200,
                     "baseline_directory": str(baseline), "baseline_sha256": {
                         "manifeste.csv": hashlib.sha256((baseline / "manifeste.csv").read_bytes()).hexdigest()}}
            (root / "transaction.json").write_text(json.dumps(state))
            pdf = root / "source.pdf"
            pdf.write_bytes(b"%PDF-fixture")
            digest = hashlib.sha256(pdf.read_bytes()).hexdigest()

            def candidate(ident, title, author="Dupont, Émilie", year=2010):
                return dict(id=ident, title=title, first_author=author, year=year, genre="article",
                            status="pdf_body_fr_and_qc_affiliation_verified_pending_extraction_review",
                            body_language="fr", affiliation_evidence={"author": author, "institution": "Laval"},
                            pdf_path=str(pdf), pdf_sha256=digest)

            first = candidate("b", "Nouvel article", "Auteur provisoire", 2003)
            first["doi"] = "https://doi.org/10.7202/2ar"
            first["body_language"] = "en"
            duplicate = dict(first, id="second-copy", doi="10.7202/2AR", body_language="fr",
                             first_author="Dupont, Émilie", year=2010, title="Titre confirmé")
            quota = candidate("c", "Troisième document")
            invalid = candidate("d", "Date OCR incompréhensible", "Autre, André", 5)
            pending = dict(candidate("e", "Résumé seulement", "Autre, André"), body_language="en")
            archive = candidate("f", "Archive", "Autre, André", 2003)
            bilingual = dict(candidate("g", "Publication parallèle", "Bédard, Yvan"),
                             status="documented_bilingual_source_pending_original_language",
                             reference_original_language_pending=True)
            (root / "candidates-root.json").write_text(json.dumps([first, quota, invalid, pending, archive, bilingual]))
            (root / "agents" / "worker" / "candidates.json").write_text(json.dumps([duplicate]))
            report = consolidate(root)
            self.assertEqual(report["total_selected_articles"], 2)
            statuses = {r["id"]: r["selection_status"] for r in report["records"]}
            self.assertEqual(statuses["c"], "reserve_first_author_cap")
            self.assertEqual(statuses["d"], "pending_valid_publication_year")
            self.assertEqual(statuses["e"], "pending_documentary_evidence")
            self.assertEqual(statuses["f"], "separate_archive")
            self.assertEqual(statuses["g"], "reserve_bilingual_original_language")
            self.assertTrue(next(r for r in report["records"] if r["id"]=="g")["documentary_supported"])
            self.assertEqual(len(report["records"][0]["versions"]), 2)
            self.assertEqual(report["records"][0]["title"], "Titre confirmé")
            self.assertEqual(report["records"][0]["first_author"], "Dupont, Émilie")
            self.assertEqual(report["records"][0]["year"], 2010)
            self.assertEqual(report["records"][0]["group"], "historical")
            self.assertTrue(all(not r["reference_eligible"] for r in report["records"]))
            pdf.write_bytes(b"%PDF-changed")
            with self.assertRaisesRegex(ValueError, "PDF hash mismatch"):
                consolidate(root)

    def test_ligatures_preserve_french_title_identity(self):
        self.assertEqual(norm("L'œuvre québécoise"), norm("L'oeuvre quebecoise"))


if __name__ == "__main__":
    unittest.main()
