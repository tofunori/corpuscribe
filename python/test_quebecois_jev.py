import unittest
from quebecois_jev import spans, payload


class JevPreparationTests(unittest.TestCase):
    def test_exact_offsets_and_french_abbreviations(self):
        text = "  Nous utilisons, p. ex. les données de J.-C. Dionne à 1.5 km.\n Ces résultats restent incertains.  "
        values = list(spans(text))
        self.assertEqual(len(values), 2)
        self.assertEqual(values[0][2], "Nous utilisons, p. ex. les données de J.-C. Dionne à 1.5 km.")
        for start, end, sentence in values:
            self.assertEqual(text[start:end], sentence)

    def test_target_identifier_matches_question_scope(self):
        target = dict(id="source:12",article="a",section="unknown",previous_entry="",TARGET="La neige fond.",next_entry="")
        value = payload(target)
        self.assertEqual(value["state"][0]["id"], "s0")
        self.assertEqual(value["state"][0]["source_id"], "source:12")
        self.assertEqual(set(value["questions"]), {"s0_role", "s0_posture", "s0_qualite", "s0_attribution"})
        self.assertTrue(all("indetermine" in q["criteria"] for q in value["questions"].values()))

    def test_temperature_and_french_closing_quote(self):
        for text in ["La température est de 8°C. La neige fond.",
                     "La température est de 8° C. La neige fond.",
                     "La température est de 1.5°C. La neige fond.",
                     "« La neige fond. » Cette observation reste incertaine."]:
            values = list(spans(text))
            self.assertEqual(len(values), 2)
            for start, end, sentence in values:
                self.assertEqual(text[start:end], sentence)
        self.assertEqual(list(spans("« La neige fond. » Cette observation reste incertaine."))[0][2], "« La neige fond. »")


if __name__ == "__main__":
    unittest.main()
