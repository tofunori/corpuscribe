# Preferred reference identity audit

Observed against the local index on 2026-09-20; this is an index matching audit, not
publisher verification or proof that all source versions are equivalent. The preferred
set is not yet automatically activated. No external bibliography or skill was changed.

| Historical selection | Current index match | Disposition |
|---|---|---|
| Andreae 2006 | No match by historical title in this query | Missing or different metadata; inspect exact DOI/text |
| Cho 2025 | doi:10.1016/j.scitotenv.2025.178423 | Exact DOI/title match |
| Draeger 2026 | doi:10.1029/2025jf008740 | Exact DOI/title match |
| Hartl 2025 | doi:10.5194/tc-19-3329-2025 | Same title, historical profile used EGUsphere preprint; version choice required |
| Kaspari 2014 | No match by historical title in this query | Missing or different metadata; historical DOI is a preprint |
| Malmros 2018 | doi:10.1016/j.rse.2018.02.072 | Exact DOI/title match |
| Moore 2009 | doi:10.1002/hyp.7162 | Exact DOI/title; historical online/publication year discrepancy retained |
| Palomaki 2025 | doi:10.1016/j.rse.2025.114742 | Exact DOI/title match; multiple source rows require source-version audit |
| Phelps 2025 | doi:10.1017/s0022143025100531 | Exact DOI/title match |
| Sierra-Hernandez 2022 | doi:10.1029/2021jd035668 | DOI/title match; historical slug year is not authoritative |
| Xiao 2023 | doi:10.1016/j.scitotenv.2022.160945 | Exact DOI/title; historical slug year differs |
| Xin/Sheng | No match by historical title in this query | Historical SSRN identity unresolved |

The index provenance points to saved JSON extraction blocks with page, block, bounding
box and text. These artifacts permit source-span alignment without reopening or changing
PDFs. An extraction block is not automatically a verified paragraph. Keep unknown
section/paragraph flags until boundaries have been checked. Do not regenerate adjacent
sentences from legacy `para_pos` or read unrelated source paths from untrusted manifests.
