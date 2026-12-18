import { expect, it } from "vitest";
import { parseText } from "../src/text.js";
import { editorialScan } from "../src/editorial-rules.js";
import { Corrections } from "../src/corrections.js";

it("covers inflections while keeping embedded words and technical nouns intact", () => {
  const words = "lies occur occurred occurring occurrence occurrences estimate estimated estimating estimation comprise comprises comprised comprising accounts accounted accounting compute computed recomputing retained eligibility eligible".split(" ");
  const s = words.join(" ") + " underestimate estimator computation ineligible";
  expect(editorialScan(parseText(s)).alerts.map(a => s.slice(a.start, a.end))).toEqual(words);
});

it("checks headings, captions and tables without changing offsets or cited titles", () => {
  const s = String.raw`🧊 \section{Estimates} \label{occur} \cite{retained} $estimate$
\caption{Computed} % occurs
\begin{tabular}{l}eligible\end{tabular}
\begin{thebibliography}{2}\bibitem{key} Estimates occur.\end{thebibliography}`;
  expect(editorialScan(parseText(s, "latex")).alerts.map(a => s.slice(a.start, a.end))).toEqual(["Estimates", "Computed", "eligible"]);
});

it("keeps ambiguous expressions separate from categorical preferences", () => {
  const s = "Across regions shares resulting under a model under snow stemming colored modelled centred analyze";
  const { alerts } = editorialScan(parseText(s));
  expect(alerts.map(a => s.slice(a.start, a.end))).toEqual(["Across","shares","resulting","under a model","stemming","colored"]);
  expect(alerts.every(a => a.kind === "contextual_wording_review")).toBe(true);
});

it("retrieves only literal historical phrases, without attaching memory by default", () => {
  const entry = {before:"(AB) provided values", after:"(AB) provided measurements", source:"fixture", note:"Verify source."};
  const memory = new Corrections([entry]);
  expect(memory.review("(AB) provided\nVALUES.").matches).toEqual([entry]);
  expect(memory.review("(AB) provided valuesXYZ").matches).toEqual([]);
  expect(memory.review(entry.after).matches).toEqual([]);
  expect(new Corrections().review(entry.before).size).toBe(0);
});
