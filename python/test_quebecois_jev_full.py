"""Offline full-source fixtures; no real corpus mutation or provider request."""
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import quebecois_clean_extract as clean
import quebecois_jev_full as full
import quebecois_jev_full_run as run


def fixture(root: Path,count=2,before_prepare=None,legacy_articles=1):
    root.mkdir(parents=True,exist_ok=True)
    (root/"catalogue.json").write_text('{"fixture":true}\n')
    transaction = {"id":root.name,"database":full.DATABASE,"jev_execution":"not_started",
        "catalogue_sha256":full.file_sha(root/"catalogue.json"),"prior_pilot_calculated_cost_usd":"0.015877260",
        "prior_openrouter_uncertainty_hold_usd":"0.10",
        "full_authorization":{"approved":True,"approved_by":"user","scope":"full","budget_usd":5}}
    (root/"transaction.json").write_text(json.dumps(transaction))
    texts = [f"Les données françaises permettent de décrire précisément cette variation numéro {i}." for i in range(count)]
    legacy = root/"phrases.jsonl"
    legacy.write_text("".join(full.canonical({"sent":s})+"\n" for s in texts))
    html = root/"body.md"
    html.write_text("Avant le corps : ééé.\n\n## Corps de l’article\n\n## Introduction\n\nIls permettent de décrire précisément ces variations. La température atteint 2 ° C.\n\nTableau 1\n\n**Cette légende française ne constitue pas une phrase du corps.**\n\n| Colonne | Valeur |\n| --- | --- |\n\n## Références bibliographiques\n\nCette référence française reste hors du corps.\n")
    pdf = root/"document.pdf"
    pdf.write_bytes(b"%PDF-1.7\nfixture source only\n")
    blocktext = "La variation atteint 2 ° C. Ils permettent de décrire précisément ces variations."
    words = blocktext.split(" ")
    raw_words = [[i*10,1,i*10+8,12,w,0,0,i] for i,w in enumerate(words)]
    word_records = [{"index":i,"raw":w} for i,w in enumerate(raw_words)]
    layout = root/"words-layout.jsonl"
    layout.write_text(full.canonical({"page_pdf":1,"width":600,"height":800,"rotation":0,"words":raw_words})+"\n")
    recipe = root/"recipe.json"
    recipe.write_text(full.canonical(clean.recipe())+"\n")
    bid = f"PDF:clean{clean.VERSION.rsplit('v',1)[1]}:p1:cleft:b1"
    entry = {"id":bid,"candidate_id":"PDF","page_pdf":1,"column_id":"left","bbox":{"xMin":0,"yMin":1,"xMax":(len(words)-1)*10+8,"yMax":12},
        "text":blocktext,"source_words":word_records,"lines":[list(range(len(raw_words)))],"original_block":0,
        "review_status":"pending","flags":[],"paragraph_verified":False,"pdf_path":str(pdf),"pdf_sha256":full.file_sha(pdf),
        "extraction_kind":"derived_pdf_words_columns","recipe_version":clean.VERSION}
    blocks = root/"blocks.jsonl"
    blocks.write_text(full.canonical(entry)+"\n")
    cbase = {"genre":"article","documentarySupported":True,"selectionStatus":"selected_pending_sentence_review"}
    chtml = dict(cbase,selectedPdfSource=None,language_evidence={"body_file":str(html),"body_verified":True})
    cpdf = dict(cbase,selectedPdfSource={"pdf_verified":True,"pdf_path":str(pdf),"pdf_sha256":full.file_sha(pdf)})
    db = sqlite3.connect(root/full.DATABASE)
    try:
        db.executescript("""
            CREATE TABLE pilot_metadata(key TEXT PRIMARY KEY,value TEXT);
            CREATE TABLE documents(id TEXT PRIMARY KEY,genre TEXT);
            CREATE TABLE sentences(id TEXT PRIMARY KEY,article TEXT,section TEXT,text TEXT);
            CREATE TABLE sentence_provenance(sentence_id TEXT PRIMARY KEY,source_path TEXT,source_line INTEGER,source_sha256 TEXT);
            CREATE TABLE candidates(id TEXT PRIMARY KEY,metadata_json TEXT);
            CREATE TABLE source_blocks(id TEXT PRIMARY KEY,candidate_id TEXT,page_pdf INTEGER,bbox_json TEXT,text TEXT,pdf_sha256 TEXT,extraction_sha256 TEXT,review_status TEXT,has_replacement INTEGER);
            CREATE TABLE clean_block_provenance(block_id TEXT PRIMARY KEY,source_kind TEXT,source_path TEXT,source_sha256 TEXT,column_id TEXT,source_words_json TEXT,flags_json TEXT,original_layout_path TEXT,original_layout_sha256 TEXT,recipe_path TEXT,recipe_sha256 TEXT);
            CREATE TABLE source_blocks_before_cleanup(id TEXT PRIMARY KEY,text TEXT);
        """)
        db.execute("INSERT INTO pilot_metadata VALUES('catalogue_sha256',?)",(json.dumps(full.file_sha(root/'catalogue.json')),))
        article_ids=['LEGACY'] if legacy_articles==1 else [f'LEGACY{i:03d}' for i in range(legacy_articles)]
        db.executemany("INSERT INTO documents VALUES(?,'article')",[(a,) for a in article_ids])
        for i,text in enumerate(texts):
            ident=f"legacy:{i:06d}"
            db.execute("INSERT INTO sentences VALUES(?,?,?,?)",(ident,article_ids[i%len(article_ids)],"unknown",text))
            db.execute("INSERT INTO sentence_provenance VALUES(?,?,?,?)",(ident,str(legacy),i+1,full.file_sha(legacy)))
        db.executemany("INSERT INTO candidates VALUES(?,?)",[("HTML",full.canonical(chtml)),("PDF",full.canonical(cpdf))])
        db.execute("INSERT INTO source_blocks VALUES(?,?,?,?,?,?,?,?,?)",(bid,"PDF",1,full.canonical(entry['bbox']),blocktext,full.file_sha(pdf),full.file_sha(blocks),"pending",0))
        db.execute("INSERT INTO clean_block_provenance VALUES(?,?,?,?,?,?,?,?,?,?,?)",(bid,"derived_pdf_words_columns",str(blocks),full.file_sha(blocks),"left",full.canonical(word_records),"[]",str(layout),full.file_sha(layout),str(recipe),full.file_sha(recipe)))
        db.commit()
    finally:
        db.close()
    if before_prepare is not None:
        before_prepare(root)
    plan = full.prepare(root)
    transaction["typesafe_approval"] = {"approved":True,"approved_by":"user","approved_at":"2026-09-29T00:00:00Z","scope":"full",
        "currency":"USD","budget_usd":5,"plan_key":plan["key"],"endpoint":full.ENDPOINT,"model":full.MODEL,"targets":plan["targets"]}
    (root/"transaction.json").write_text(json.dumps(transaction))
    return plan


def documentary_fixture_sources(root: Path,wrong_word=False):
    """Document a reserved page with no target, proving full-region checking."""
    layout_path,blocks_path,recipe_path = root/'words-layout.jsonl',root/'blocks.jsonl',root/'recipe.json'
    raw=[[0,1,9,12,'English',0,0,0],[10,1,19,12,'reserved',0,0,1],[20,1,29,12,'text.',0,0,2]]
    words=[{'index':i,'raw':w}for i,w in enumerate(raw)]
    region={'article_id':'PDF','pdf_sha256':full.file_sha(root/'document.pdf'),'page_pdf':2,'bbox':[-1,0,30,13],
        'review_status':'reserve_foreign_abstract','reason':'documented English region on reserved page','source_words':words}
    if wrong_word:
        region['source_words']=[{'index':i,'raw':list(w)}for i,w in enumerate(raw)]
        region['source_words'][0]['raw'][4]='unattested'
    manifest_path=root/'documentary-regions.json'
    manifest_path.write_text(full.canonical({'version':'documentary-reservations-v1','regions':[region]})+'\n')
    manifest=clean.load_documentary_manifest(manifest_path)
    layout_path.write_bytes(layout_path.read_bytes()+(full.canonical({'page_pdf':2,'width':600,'height':800,'rotation':0,'words':raw,
        'documentary_reservation_regions':[region]})+'\n').encode())
    entry={'id':f"PDF:clean{clean.VERSION.rsplit('v',1)[1]}:p2:cleft:b1",'candidate_id':'PDF','page_pdf':2,'column_id':'left',
        'bbox':{'xMin':0,'yMin':1,'xMax':29,'yMax':12},'text':'English reserved text.','source_words':words,'lines':[[0,1,2]],
        'original_block':0,'review_status':'reserve_foreign_abstract','flags':[],'paragraph_verified':False,
        'pdf_path':str(root/'document.pdf'),'pdf_sha256':full.file_sha(root/'document.pdf'),
        'extraction_kind':'derived_pdf_words_columns','recipe_version':clean.VERSION}
    blocks_path.write_bytes(blocks_path.read_bytes()+(full.canonical(entry)+'\n').encode())
    recipe_path.write_text(full.canonical(clean.recipe(manifest))+'\n')
    db=sqlite3.connect(root/full.DATABASE)
    try:
        db.execute('UPDATE source_blocks SET extraction_sha256=?',(full.file_sha(blocks_path),))
        db.execute('UPDATE clean_block_provenance SET source_sha256=?,original_layout_sha256=?,recipe_sha256=?',
            (full.file_sha(blocks_path),full.file_sha(layout_path),full.file_sha(recipe_path)))
        db.execute('INSERT INTO source_blocks VALUES(?,?,?,?,?,?,?,?,?)',(entry['id'],'PDF',2,full.canonical(entry['bbox']),entry['text'],
            entry['pdf_sha256'],full.file_sha(blocks_path),'reserve_foreign_abstract',0))
        db.execute('INSERT INTO clean_block_provenance VALUES(?,?,?,?,?,?,?,?,?,?,?)',(entry['id'],'derived_pdf_words_columns',str(blocks_path),
            full.file_sha(blocks_path),'left',full.canonical(words),'[]',str(layout_path),full.file_sha(layout_path),str(recipe_path),full.file_sha(recipe_path)))
        db.commit()
    finally:
        db.close()


class FullSourceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)/"full-fixture"

    def tearDown(self):
        self.tmp.cleanup()

    def test_all_targets_above_pilot_limit_with_three_source_kinds(self):
        plan = fixture(self.root,204)
        actual,jobs,audit = run.preflight(self.root)
        self.assertEqual(plan,actual)
        self.assertEqual(plan['documents'],3)
        self.assertEqual(plan['targets'],208)
        self.assertEqual(audit['targets_verified'],208)
        self.assertEqual(audit['derived_pdf_blocks_verified'],1)
        self.assertEqual(set(j['target']['source']['kind'] for j in jobs),{'exact_span_file','pending_pdf_block_span','legacy_jsonl_sentence'})

    def test_html_absolute_unicode_offsets_and_reserves(self):
        plan = fixture(self.root)
        _,jobs,_ = run.preflight(self.root)
        text=(self.root/'body.md').read_text()
        for j in jobs:
            t=j['target'];s=t['source']
            if s['kind']=='exact_span_file':
                self.assertEqual(t['TARGET'],text[s['start']:s['end']])
                self.assertGreater(s['start'],text.index('## Introduction'))
                self.assertFalse(s['paragraph_verified'])
        audit=plan['reserve_audit']['counts_by_article']['HTML']
        self.assertEqual(audit['reserve_caption'],2)
        self.assertEqual(audit['reserve_table'],1)
        self.assertNotIn('référence',str([j['target']['TARGET'] for j in jobs]))

    def test_null_selected_pdf_source_uses_verified_html_body(self):
        fixture(self.root)
        _,jobs,_=run.preflight(self.root)
        html=[j for j in jobs if j['target']['article']=='HTML']
        self.assertEqual(len(html),2)
        self.assertTrue(all(j['target']['source']['kind']=='exact_span_file' for j in html))
        self.assertEqual(full.mapping_field({'selectedPdfSource':None},'selectedPdfSource'),{})

    def test_null_body_evidence_is_not_documentary_proof(self):
        def missing_proof(root):
            db=sqlite3.connect(root/full.DATABASE)
            try:
                row=db.execute("SELECT metadata_json FROM candidates WHERE id='HTML'").fetchone()
                metadata=json.loads(row[0])
                metadata['language_evidence']=None
                db.execute("UPDATE candidates SET metadata_json=? WHERE id='HTML'",(full.canonical(metadata),))
                db.commit()
            finally:
                db.close()
        with self.assertRaisesRegex(run.RunBlocked,'lacks verified PDF or HTML body'):
            fixture(self.root,before_prepare=missing_proof)

    def test_html_citation_abbreviations_preserve_complete_exact_spans(self):
        text='Ces études décrivent des variations importantes (e.g. ASSANI _et\u00a0al_. 2006a). Ils comparent les observations aux valeurs simulées.'
        spans=list(full.html_spans(text))
        self.assertEqual(len(spans),2)
        self.assertEqual(spans[0][2],'Ces études décrivent des variations importantes (e.g. ASSANI _et\u00a0al_. 2006a).')
        for start,end,target in spans:
            self.assertEqual(text[start:end],target)
        def citations(root):
            path=root/'body.md'
            original=path.read_bytes().decode('utf8')
            path.write_bytes(original.replace('Tableau 1',text+'\n\nTableau 1').encode('utf8'))
        fixture(self.root,before_prepare=citations)
        _,jobs,_=run.preflight(self.root)
        chosen=[j['target']['TARGET'] for j in jobs if j['target']['article']=='HTML']
        self.assertIn(spans[0][2],chosen)
        self.assertFalse(any(t.endswith(('e.g.','al_.')) for t in chosen))

    def test_html_table_notes_end_at_explicit_navigation(self):
        text='## Corps de l’article\n\n## Méthode\n\nCette méthode décrit les données analysées.\n\nTableau 2\n\n**Description des valeurs.**\n\n| Valeur | Test |\n| --- | --- |\n\n1. Valeurs des degrés de liberté du test F.\n\nLes valeurs statistiquement significatives apparaissent en gras.\n\n[Voir la liste des tableaux](https://example.invalid)\n\nLes observations permettent de décrire ces variations.\n\n## Références bibliographiques\n\nLa référence suivante reste hors du corps.'
        blocks=list(full.html_blocks(text))
        notes=[b for b in blocks if b[4]=='reserve_table_note']
        self.assertEqual(len(notes),2)
        admitted=[span[2] for b in blocks if b[4] is None for span in full.html_spans(b[2]) if full.sentence_exclusion(span[2]) is None]
        self.assertEqual(admitted,['Cette méthode décrit les données analysées.','Les observations permettent de décrire ces variations.'])

    def test_rounds_cover_30_articles_without_changing_targets(self):
        plan=fixture(self.root,62,legacy_articles=31)
        _,jobs,_=run.preflight(self.root)
        targets=[j['target'] for j in jobs]
        self.assertEqual(plan['targets'],66)
        self.assertEqual(plan['documents'],33)
        self.assertEqual(len({t['article'] for t in targets[:30]}),30)
        self.assertEqual(len({t['article'] for t in targets[:33]}),33)
        self.assertEqual({t['article'] for t in targets[:33]},{t['article'] for t in targets[33:]})
        articles=sorted({t['article'] for t in targets},key=lambda a:(full.digest(a.encode()),a))
        self.assertEqual([t['article'] for t in targets[:33]],articles)
        for article in articles:
            members=[t for t in targets if t['article']==article]
            self.assertEqual(members,sorted(members,key=lambda t:(full.digest(t['id'].encode()),t['id'])))
        self.assertEqual(plan['target_order'],full.TARGET_ORDER)
        self.assertEqual({t['TARGET'] for t in targets if t['source']['kind']=='legacy_jsonl_sentence'},
            {line['sent'] for line in full.jsonl_records((self.root/'phrases.jsonl').read_bytes().decode('utf8'))})

    def test_french_short_complete_and_long_reserve(self):
        self.assertIsNone(full.sentence_exclusion('Ils permettent de décrire ces variations.'))
        self.assertIsNone(full.sentence_exclusion('Les universités contribuent à ces analyses scientifiques.'))
        self.assertEqual(full.sentence_exclusion(' '.join(['données']*181)+'.'),'length_above_180')
        self.assertEqual(full.sentence_exclusion('The results of this analysis were consistent with the model.'),'obvious_english_dominant')

    def test_html_crlf_offsets_are_literal_file_codepoints(self):
        def crlf(root):
            path=root/'body.md'
            path.write_bytes(path.read_bytes().replace(b'\n',b'\r\n'))
        fixture(self.root,before_prepare=crlf)
        _,jobs,_=run.preflight(self.root)
        text=(self.root/'body.md').read_bytes().decode('utf-8')
        for job in jobs:
            source=job['target']['source']
            if source['kind']=='exact_span_file':
                self.assertEqual(text[source['start']:source['end']],job['target']['TARGET'])

    def test_annotation_table_does_not_change_logical_sources(self):
        fixture(self.root)
        db=sqlite3.connect(self.root/full.DATABASE)
        try:
            before=full.fingerprint_tables(db)
            db.execute('CREATE TABLE full_jev_annotations(id TEXT,result TEXT)')
            db.execute("INSERT INTO full_jev_annotations VALUES('fixture','annotation')")
            db.commit()
            self.assertEqual(before,full.fingerprint_tables(db))
            db.execute("UPDATE source_blocks_before_cleanup SET text='changed'")
            db.execute("INSERT INTO source_blocks_before_cleanup VALUES('b','changed')")
            db.commit()
            self.assertNotEqual(before,full.fingerprint_tables(db))
        finally:
            db.close()

    def test_physical_file_change_blocks_preflight(self):
        fixture(self.root)
        with (self.root/'words-layout.jsonl').open('a') as f:
            f.write(' ')
        with self.assertRaises(run.RunBlocked):
            run.preflight(self.root)

    def test_jsonl_unicode_line_separators_remain_inside_exact_sources_and_jobs(self):
        def unicode_sources(root):
            legacy=root/'phrases.jsonl'
            rows=full.jsonl_records(legacy.read_bytes().decode('utf8'))
            rows[0]['sent']=rows[0]['sent'].replace('données françaises','données\u2028françaises')
            legacy.write_text(''.join(full.canonical(r)+'\n' for r in rows))
            blocks=root/'blocks.jsonl';layout=root/'words-layout.jsonl'
            entry=full.jsonl_records(blocks.read_bytes().decode('utf8'))[0]
            raw=full.jsonl_records(layout.read_bytes().decode('utf8'))[0]
            raw['words'][1][4]='variation\u2028spatiale'
            entry['source_words'][1]['raw'][4]='variation\u2028spatiale'
            entry['text']='\n'.join(' '.join(raw['words'][i][4] for i in line)for line in entry['lines'])
            blocks.write_text(full.canonical(entry)+'\n');layout.write_text(full.canonical(raw)+'\n')
            db=sqlite3.connect(root/full.DATABASE)
            try:
                db.execute("UPDATE sentences SET text=? WHERE id='legacy:000000'",(rows[0]['sent'],))
                db.execute('UPDATE sentence_provenance SET source_sha256=?',(full.file_sha(legacy),))
                db.execute('UPDATE source_blocks SET text=?,extraction_sha256=?',(entry['text'],full.file_sha(blocks)))
                db.execute('UPDATE clean_block_provenance SET source_words_json=?,source_sha256=?,original_layout_sha256=?',
                    (full.canonical(entry['source_words']),full.file_sha(blocks),full.file_sha(layout)))
                db.commit()
            finally:
                db.close()
        plan=fixture(self.root,before_prepare=unicode_sources)
        _,jobs,audit=run.preflight(self.root)
        self.assertEqual(plan['targets'],6)
        self.assertEqual(audit['targets_verified'],6)
        targets=[j['target']['TARGET']for j in jobs]
        self.assertTrue(any('données\u2028françaises'in t for t in targets))
        self.assertTrue(any('variation\u2028spatiale'in t for t in targets))
        # The generated jobs contain literal U+2028, and the LF-only loader
        # preserves it both in source target and API payload/state.
        raw_jobs=Path(plan['jobs_path']).read_bytes().decode('utf8')
        self.assertIn('\u2028',raw_jobs)
        self.assertEqual(len(full.jsonl_records(raw_jobs)),6)
        self.assertEqual(full.jsonl_records(full.canonical({'text':'a\u2029b'})+'\n')[0]['text'],'a\u2029b')

    def test_documentary_manifest_and_reserved_page_words_are_verified(self):
        fixture(self.root,before_prepare=documentary_fixture_sources)
        _,jobs,audit=run.preflight(self.root)
        self.assertEqual(audit['documentary_manifests_verified'],1)
        self.assertFalse(any(j['target']['source'].get('page_pdf')==2 for j in jobs))

    def test_documentary_manifest_tamper_blocks_preflight(self):
        fixture(self.root,before_prepare=documentary_fixture_sources)
        path=self.root/'documentary-regions.json'
        with path.open('a') as out:
            out.write(' ')
        with self.assertRaisesRegex(run.RunBlocked,'Physical source file changed'):
            run.preflight(self.root)

    def test_documentary_region_words_must_match_raw_reserved_page(self):
        with self.assertRaisesRegex(ValueError,'Documentary reservation words differ'):
            fixture(self.root,before_prepare=lambda r:documentary_fixture_sources(r,wrong_word=True))

    def test_context_change_blocks_preflight(self):
        plan=fixture(self.root)
        folder=self.root/'jev-full-proposal'/plan['key']
        jobs=full.jsonl_records((folder/'jobs.jsonl').read_bytes().decode('utf8'))
        jobs[0]['target']['previous_entry']='Invented paragraph.'
        (folder/'jobs.jsonl').write_text(''.join(full.canonical(j)+'\n' for j in jobs))
        with self.assertRaises(run.RunBlocked):
            run.preflight(self.root)

    def test_replay_word_mismatch_is_rejected(self):
        fixture(self.root)
        entry=json.loads((self.root/'blocks.jsonl').read_text())
        layout=json.loads((self.root/'words-layout.jsonl').read_text())
        entry['source_words'][0]['raw'][4]='changed'
        with self.assertRaises(ValueError):
            clean.replay(entry,layout)

    def test_prepare_refuses_rewriting_signed_full_plan(self):
        fixture(self.root)
        with self.assertRaises(run.RunBlocked):
            full.prepare(self.root)


if __name__=='__main__':
    unittest.main()
