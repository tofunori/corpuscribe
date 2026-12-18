"""Meaningful layout/provenance and isolated-copy tests; no API or corpus mutation."""
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

import pymupdf as fitz

import quebecois_clean_extract as clean


class CleanExtractionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def body_pdf(self, name="source.pdf"):
        doc = fitz.open(); page = doc.new_page()
        page.insert_text((50, 100), "La methode conserve les mots exacts et leur provenance", fontsize=10)
        page.insert_text((50, 113), "afin de verifier chaque phrase sans inventer une correction.", fontsize=10)
        page.insert_text((320, 100), "Une autre colonne de texte reste independante de la premiere.", fontsize=10)
        path = self.root/name; doc.save(path); doc.close()
        return path

    def test_short_body_lines_are_not_headings_or_interleaved(self):
        path = self.body_pdf()
        with fitz.open(path) as d:
            entries, raw, _ = clean.assemble_page(d[0], 1, "fixture")
        pending = [e for e in entries if e["review_status"] == "pending"]
        self.assertTrue(any("La methode" in e["text"] and "afin de verifier" in e["text"] for e in pending))
        self.assertFalse(any("La methode" in e["text"] and "Une autre colonne" in e["text"] for e in entries))
        self.assertEqual(sorted(w["index"] for e in entries for w in e["source_words"]), list(range(len(raw["words"]))))
        for entry in entries:
            self.assertEqual(clean.replay(entry, raw), entry["text"])

    def test_interleaved_raw_block_is_split_without_dehyphenation(self):
        words = [[50,100,100,110,"sensi-",0,0,0], [320,100,370,110,"ailleurs",0,1,0],
                 [50,113,100,123,"bilite.",0,2,0]]
        lines = clean.word_lines(words, 600)
        self.assertEqual([l["column"] for l in lines], ["left", "right", "left"])
        self.assertEqual([l["text"] for l in lines], ["sensi-", "ailleurs", "bilite."])

    def test_block_column_tolerance_keeps_short_final_line(self):
        words=[[50,100,302,110,"longue",0,0,0],[50,113,180,123,"suite.",0,1,0],
               [50,126,302,136,"paragraphe",0,2,0]]
        self.assertEqual([line["column"] for line in clean.word_lines(words,591.1)],["left"]*3)

    def test_discontinuous_column_run_never_rejoins_later_paragraph(self):
        doc=fitz.open();p=doc.new_page(width=600)
        p.insert_text((50,100),"La phrase scientifique assez longue finit avant la ligne de suite\nla suite courte.\nLe paragraphe suivant contient une phrase scientifique independante.",fontsize=10)
        entries,raw,_=clean.assemble_page(p,1,"runs")
        self.assertFalse(any("finit avant" in e["text"] and "paragraphe suivant" in e["text"] for e in entries))
        self.assertTrue(any("suite courte." in e["text"] for e in entries))
        for e in entries:clean.replay(e,raw)
        self.assertEqual(sorted(w["index"] for e in entries for w in e["source_words"]),list(range(len(raw["words"]))))
        doc.close()

    def test_table_cells_caption_and_body_separate(self):
        doc = fitz.open(); p = doc.new_page()
        p.insert_text((50,90), "Tableau 1. Donnees de la description.", fontsize=10)
        for y in (110,140,170): p.draw_line((50,y),(550,y))
        for x in (50,300,550): p.draw_line((x,110),(x,170))
        p.insert_text((60,130), "Annee", fontsize=10)
        p.insert_text((310,130), "Description de la repartition.", fontsize=10)
        p.insert_text((60,160), "1993", fontsize=10)
        p.insert_text((310,160), "Les cellules ne sont pas du corps.", fontsize=10)
        p.insert_text((50,220), "Cette phrase de corps reste utilisable et ne vient pas du tableau.", fontsize=10)
        entries, raw, _ = clean.assemble_page(p,1,"table")
        self.assertTrue(any(e["review_status"]=="reserve_table" and "Description" in e["text"] for e in entries))
        self.assertTrue(any(e["review_status"]=="reserve_caption" and "Tableau" in e["text"] for e in entries))
        self.assertTrue(any(e["review_status"]=="pending" and "Cette phrase" in e["text"] for e in entries))
        doc.close()

    def test_short_caption_continuation_does_not_swallow_body(self):
        def line(text,bbox,height,block):
            return {"text":text,"bbox":bbox,"block":block,"words":[{"raw":[bbox[0],bbox[1],bbox[2],bbox[1]+height,text,block,0,0]}]}
        heading=line("Figure 1. Repartition geographique des observations",[180,400,550,410],10,1)
        tail=line("16, Centre-du-Quebec",[290,412,450,422],10,2)
        body=line("Une phrase de corps commence ici.",[315,432,560,445],13,3)
        regions=clean.caption_regions([heading,tail,body])
        self.assertTrue(clean.intersects(tail["bbox"],regions[0]))
        self.assertFalse(clean.intersects(body["bbox"],regions[0]))

    def test_reference_heading_reserves_following_column_not_prior_body(self):
        doc=fitz.open(); p=doc.new_page()
        p.insert_text((50,100), "Cette phrase du corps demeure ici avant toutes les references.", fontsize=10)
        p.insert_text((320,100), "References", fontsize=10)
        p.insert_text((320,125), "Auteur, 2020. Article precedent et son titre.", fontsize=10)
        entries, _, started=clean.assemble_page(p,1,"refs")
        self.assertTrue(started)
        self.assertTrue(any(e["review_status"]=="pending" and "Cette phrase" in e["text"] for e in entries))
        self.assertTrue(any(e["review_status"]=="reserve_reference" and "Auteur" in e["text"] for e in entries))
        p2=doc.new_page(); p2.insert_text((50,100),"Autre auteur, 2021. Suite de la bibliographie.",fontsize=10)
        next_entries, _, _=clean.assemble_page(p2,2,"refs",started)
        self.assertTrue(all(e["review_status"]=="reserve_reference" for e in next_entries))
        doc.close()

    def test_numbered_reference_heading_with_negative_body_mentions(self):
        self.assertTrue(clean.is_reference_heading("10. RÉFÉRENCES"))
        self.assertTrue(clean.is_reference_heading("2.3 Bibliographie"))
        self.assertTrue(clean.is_reference_heading("IV. References"))
        self.assertFalse(clean.is_reference_heading("10. Références aux paysages étudiés."))
        self.assertFalse(clean.is_reference_heading("Selon les 10 références, la région est différente."))
        doc=fitz.open();p=doc.new_page()
        p.insert_text((50,100),"Une phrase de corps scientifique demeure avant la bibliographie.",fontsize=10)
        p.insert_text((320,100),"10. REFERENCES",fontsize=10)
        p.insert_text((320,125),"Auteur, 2020. Regionalisation et son titre precedent.",fontsize=10)
        es,_,started=clean.assemble_page(p,1,"numbered")
        self.assertTrue(started)
        self.assertTrue(any(e["review_status"]=="reserve_reference" and "Auteur" in e["text"] for e in es))
        self.assertTrue(any(e["review_status"]=="pending" and "Une phrase" in e["text"] for e in es))
        doc.close()

    def test_separate_inline_caption_label_and_bilingual_text(self):
        doc=fitz.open();p=doc.new_page(width=600)
        p.insert_text((50,200),"Figure 7.",fontsize=9)
        p.insert_text((100,200),"Comparaison des contaminants dans la region.",fontsize=9)
        p.insert_text((100,211),"Comparison of contaminants in the study area.",fontsize=9)
        p.insert_text((350,200),"La colonne voisine garde son propre texte.",fontsize=10)
        p.insert_text((50,250),"Cette phrase scientifique sous la figure reste dans le corps.",fontsize=10)
        es,raw,_=clean.assemble_page(p,1,"inline")
        self.assertTrue(any(e["review_status"]=="reserve_caption" and "Comparaison" in e["text"] for e in es))
        self.assertTrue(any(e["review_status"]=="reserve_caption" and "Comparison" in e["text"] for e in es))
        self.assertTrue(any(e["review_status"]=="pending" and "colonne voisine" in e["text"] for e in es))
        self.assertTrue(any(e["review_status"]=="pending" and "Cette phrase" in e["text"] for e in es))
        for e in es:clean.replay(e,raw)
        doc.close()

    def test_body_at_page_bottom_is_not_lost_as_footer(self):
        doc=fitz.open(); p=doc.new_page(height=786)
        p.insert_text((50,740),"Cette phrase scientifique au bas de page reste dans le corps.",fontsize=10)
        p.insert_text((320,765),"Le Naturaliste canadien, 2008",fontsize=8)
        entries,_,_=clean.assemble_page(p,1,"bottom")
        self.assertTrue(any(e["review_status"]=="pending" and "Cette phrase" in e["text"] for e in entries))
        self.assertTrue(any(e["review_status"]=="reserve_margin" and "Naturaliste" in e["text"] for e in entries))
        doc.close()

    def test_labelled_english_abstract_tail_and_filled_biographies_are_reserved(self):
        doc=fitz.open(); p=doc.new_page()
        p.insert_text((50,100), "Abstract\nThe regional ecological connectivity program uses many observations across the region.\nactions related to ecological connectivity.", fontsize=10)
        p.insert_text((50,155), "Keywords: ecological connectivity, conservation", fontsize=10)
        p.draw_rect(fitz.Rect(315,200,555,330), color=None, fill=(.95,.95,.95))
        p.insert_text((320,220), "Danielle est biologiste au ministere.", fontsize=10)
        p.insert_text((320,240), "Elle travaille sur la conservation des habitats.", fontsize=10)
        p.insert_text((50,220), "Cette phrase francaise du corps demeure\nutilisable dans sa propre colonne.", fontsize=10)
        entries, raw, _=clean.assemble_page(p,1,"abstract")
        self.assertTrue(any(e["review_status"]=="reserve_foreign_abstract" and "actions related" in e["text"] for e in entries))
        self.assertFalse(any(e["review_status"]=="pending" and ("actions related" in e["text"] or "biologiste" in e["text"]) for e in entries))
        self.assertTrue(any(e["review_status"]=="pending" and "Cette phrase" in e["text"] for e in entries))
        for e in entries:clean.replay(e,raw)
        doc.close()

    def test_documented_white_biography_requires_page_and_text_anchor(self):
        record={"physical_pages":[10,11],"affiliation_evidence":[{
            "context":"named current author biography", "page_issue_pdf":11,
            "bbox":[310,190,570,250], "text":"Yves est biologiste au ministere du Quebec."}]}
        regions=clean.biography_regions(record)
        self.assertEqual(regions[0]["page_pdf"],2)
        doc=fitz.open();p=doc.new_page()
        p.insert_text((320,220),"Yves est biologiste au ministere du Quebec.",fontsize=10)
        p.insert_text((50,220),"Cette phrase scientifique du corps garde ses propres sources.",fontsize=10)
        entries,raw,_=clean.assemble_page(p,2,"bio",metadata_regions=regions)
        self.assertTrue(any(e["review_status"]=="reserve_metadata" and "Yves" in e["text"] for e in entries))
        self.assertTrue(any(e["review_status"]=="pending" and "Cette phrase" in e["text"] for e in entries))
        self.assertTrue(raw["documented_metadata_regions"][0]["source_anchor_verified"])
        rejected=[{**regions[0],"text":"Une preuve inventee concerne un autre document absent."}]
        _,unbound=clean.anchored_metadata(rejected,raw["words"])
        self.assertFalse(unbound[0]["source_anchor_verified"])
        self.assertEqual(clean.biography_regions({"affiliation_evidence":[{"context":"biography","bbox":[1,2,3,4],"text":"a b c"}]}),[])
        doc.close()

    def test_generated_erudit_cover_reserved_without_affecting_article(self):
        doc=fitz.open();p=doc.new_page()
        p.insert_text((50,100), "Document genere le 29/09/2026\nDecouvrir la revue\nCiter cet article\nCet article est diffuse et preserve par Erudit.\nErudit est un consortium interuniversitaire.\nCe document est protege par la loi sur le droit auteur.\nReferences",fontsize=10)
        entries,raw,reference_prior=clean.assemble_page(p,1,"cover")
        self.assertTrue(raw["publisher_cover_detection"]["detected"])
        self.assertEqual(len(raw["publisher_cover_detection"]["matched_markers"]),5)
        self.assertTrue(all(e["review_status"]=="reserve_metadata" for e in entries))
        self.assertFalse(reference_prior)
        for marker in raw["publisher_cover_detection"]["matched_markers"]:
            self.assertTrue(all(w["raw"]==raw["words"][w["index"]] for w in marker["source_words"]))
        p2=doc.new_page();p2.insert_text((50,100),"Cette phrase scientifique du corps conserve toutes ses observations.",fontsize=10)
        before,_,_=clean.assemble_page(p2,2,"body",False)
        after,layout,_=clean.assemble_page(p2,2,"body",reference_prior)
        self.assertEqual(before,after)
        self.assertFalse(layout["publisher_cover_detection"]["detected"])
        self.assertTrue(any(e["review_status"]=="pending" for e in after))
        doc.close()

    def test_article_mentioning_erudit_is_not_a_generated_cover(self):
        doc=fitz.open();p=doc.new_page()
        p.insert_text((50,100),"Erudit est un consortium interuniversitaire sans but lucratif.\nCette recherche decrit les usages scientifiques de cette plateforme.",fontsize=10)
        entries,raw,_=clean.assemble_page(p,1,"mention")
        self.assertFalse(raw["publisher_cover_detection"]["detected"])
        self.assertTrue(any(e["review_status"]=="pending" and "Cette recherche" in e["text"] for e in entries))
        # A complete marker set later in the PDF cannot label an article page a cover.
        for i,text in enumerate(("Document genere le 29/09/2026","Decouvrir la revue","Citer cet article","Cet article est diffuse et preserve par Erudit.")):
            p.insert_text((50,170+i*20),text,fontsize=10)
        _,later,_=clean.assemble_page(p,2,"later")
        self.assertFalse(later["publisher_cover_detection"]["detected"])
        doc.close()

    def test_explicit_documentary_region_binds_pdf_words_and_preserves_other_body(self):
        doc=fitz.open();p=doc.new_page()
        p.insert_text((50,100),"Cette phrase francaise conserve ses sources.",fontsize=10)
        p.insert_text((320,100),"The English summary describes regional observations.",fontsize=10)
        path=self.root/"document.pdf";doc.save(path);doc.close()
        with fitz.open(path) as d:words=d[0].get_text("words",sort=False)
        bbox=[310,80,590,150]
        region={"article_id":"document","pdf_sha256":clean.sha(path),"page_pdf":1,"bbox":bbox,
                "review_status":"reserve_foreign_abstract","reason":"documented_english_summary",
                "source_words":[{"index":i,"raw":list(w)} for i,w in enumerate(words) if clean.inside_word(w,bbox)]}
        manifest_path=self.root/"reservations.json"
        manifest_path.write_text(json.dumps({"version":"documentary-reservations-v1","regions":[region]}))
        manifest=clean.load_documentary_manifest(manifest_path)
        result=clean.extract_document("document",path,clean.sha(path),self.root/"derived/document",documentary_manifest=manifest)
        self.assertTrue(any(e["review_status"]=="reserve_foreign_abstract" and "English summary" in e["text"] for e in result["records"]))
        self.assertTrue(any(e["review_status"]=="pending" and "Cette phrase" in e["text"] for e in result["records"]))
        self.assertEqual(result["audit"]["documentary_reservations"][0]["source_words"],region["source_words"])
        stored_recipe=json.loads(Path(result["audit"]["recipe_path"]).read_text())
        self.assertEqual(stored_recipe["documentary_reservations"]["sha256"],clean.sha(manifest_path))
        bad=json.loads(json.dumps(manifest));bad["regions"][0]["pdf_sha256"]="0"*64
        with self.assertRaises(ValueError):clean.extract_document("document",path,clean.sha(path),self.root/"bad/document",documentary_manifest=bad)
        bad_region=json.loads(json.dumps(region));bad_region["source_words"][0]["raw"][4]="invented"
        with self.assertRaises(ValueError):clean.verify_documentary_regions([bad_region],words)

    def test_scoped_foreign_region_and_tampered_provenance(self):
        path=self.body_pdf()
        with fitz.open(path) as d:
            entries, raw, _=clean.assemble_page(d[0],1,"scope",exclusions=[{"bbox":[310,80,590,150]}])
        right=[e for e in entries if "Une autre" in e["text"]]
        self.assertEqual(right[0]["review_status"],"excluded_source_region")
        entry=json.loads(json.dumps(entries[0])); entry["text"] += " correction"
        with self.assertRaises(ValueError): clean.replay(entry,raw)
        entry=json.loads(json.dumps(entries[0])); entry["source_words"][0]["index"]=-1
        with self.assertRaises(ValueError): clean.replay(entry,raw)

    def test_copy_only_keeps_original_raw_and_labels_unchanged(self):
        pdf=self.body_pdf(); ph=clean.sha(pdf)
        src=self.root/"quebecois-pilot.sqlite"
        with sqlite3.connect(src) as db:
            db.executescript('''CREATE TABLE candidates(id TEXT PRIMARY KEY,metadata_json TEXT);
            CREATE TABLE source_blocks(id TEXT PRIMARY KEY,candidate_id TEXT,page_pdf INTEGER,bbox_json TEXT,text TEXT,pdf_sha256 TEXT,extraction_sha256 TEXT,review_status TEXT,has_replacement INTEGER);
            CREATE TABLE sentences(id TEXT,text TEXT);
            CREATE TABLE jev_labels(id TEXT,label TEXT);
            CREATE TABLE pilot_jev_annotations(id TEXT);''')
            meta={"genre":"article","selectionStatus":"selected_pending_sentence_review","selectedPdfSource":{"pdf_verified":True,"pdf_path":str(pdf),"pdf_sha256":ph,"record":{}}}
            db.execute("INSERT INTO candidates VALUES(?,?)",("fixture",json.dumps(meta)))
            db.execute("INSERT INTO source_blocks VALUES(?,?,?,?,?,?,?,?,?)",("old","fixture",1,"{}","raw original",ph,"rawhash","pending",0))
            db.execute("INSERT INTO sentences VALUES('s','legacy exact')")
            db.execute("INSERT INTO jev_labels VALUES('s','old-label')")
            db.execute("INSERT INTO pilot_jev_annotations VALUES('old-annotation')")
        original=clean.sha(src)
        with self.assertRaises(ValueError): clean.clean_copy_database(src,self.root/"forbidden")
        dst=self.root/"quebecois-full.sqlite"; clean.backup_copy(src,dst)
        result=clean.clean_copy_database(dst,self.root/"derived")
        self.assertEqual(clean.sha(src),original)
        self.assertEqual(result["documents"],1)
        with sqlite3.connect(dst) as db:
            self.assertEqual(db.execute("SELECT text FROM source_blocks_before_cleanup").fetchone()[0],"raw original")
            self.assertEqual(db.execute("SELECT text FROM sentences").fetchone()[0],"legacy exact")
            self.assertEqual(db.execute("SELECT label FROM jev_labels").fetchone()[0],"old-label")
            self.assertEqual(db.execute("SELECT id FROM pilot_jev_annotations").fetchone()[0],"old-annotation")
            self.assertEqual(db.execute("PRAGMA quick_check").fetchone()[0],"ok")
            self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())
        with self.assertRaises(ValueError): clean.backup_copy(src,dst)


if __name__ == "__main__":
    unittest.main()
