# Paper Package

**CORE-ATLAS: An ESCO-linked Industry 5.0 skill and credential mapping framework**

This package reflects the current paper-facing state of CORE-ATLAS, the ESCO-linked mapping layer within the broader **Credential Outcome Recognition Ecosystem (CORE)** application family.

This folder was rebuilt against the current canonical graph at `data/fully-mapped-graph` and aligned to the current manuscript structure.

## Current state snapshot

- Canonical job postings: 16,022 unique rows from 16,116 source occurrences
- Broad thematic Industry 5.0 jobs: 1,666 postings (10.4% of canonical jobs)
- Strict Industry 5.0 job subset before STEM filtering: 695 postings (4.3% of canonical jobs)
- Strict I5 STEM / Non-STEM / Review: 454 / 232 / 9
- Strict I5 jobs with ESCO occupation match: 583
- Strict I5 jobs with at least one ESCO skill match: 684
- Final paper STEM analytic subset: 454 postings
- STEM job-skill phrases: 4,731 extracted / 2,956 ESCO-mapped
- STEM demanded ESCO skills: 734
- STEM demanded skills with credential coverage: 645 (87.9%)
- STEM gap skills without credential coverage: 89
- Broader strict-set demanded ESCO skills: 1,055
- Broader strict-set demanded skills with visible credential overlap: 897
- Microcredentials with at least one mapped ESCO skill: 5,224 of 5,411
- Canonical graph size: 19,600 nodes / 106,309 edges
- Paper overlap graph size: 6,247 nodes / 23,120 links

## 24-hour LLM operations snapshot

- Total requests: 12,951
- Total tokens: 39,557,602
- Spend: $41.48 of $50.00
- Credit balance at capture: $21.67
- Average tokens per request: 3,054.4
- Average cost per processed entity: $0.0068

## Important caveat

The SerpAPI and ATS collections were recall-first. The broad thematic Industry 5.0 pool is therefore larger than the strict dated subset, and the submitted paper's final analytic subset is the STEM portion of that strict set. Jobs only enter the strict subset if they meet the score-and-dimension threshold and also survive the frozen 12-month study window with a usable posting date. The final paper subset (`454` STEM postings) is therefore materially smaller than both the broad thematic pool (`1,666`) and the full strict dated subset (`695`).

## Source composition

- Public ATS raw rows: 6,929 -> broad thematic I5: 1,008 -> strict subset: 473
- SerpAPI raw rows: 2,859 -> broad thematic I5: 570 -> strict subset: 222
- LinkedIn raw rows: 6,328 -> broad thematic I5: 88 -> strict subset: 0

## Files

- `paper_summary_stats.json`: machine-readable current-state counts, quality metrics, rankings, and insights
- `llm_operations_24h_snapshot.json`: user-supplied operational cost/request snapshot plus derived metrics
- `job_postings_required_skills_esco.csv`: strict Industry 5.0 jobs flattened to posting + primary occupation + skill mapping rows
- `credentials_skills_esco.csv`: microcredentials flattened to course + skill mapping rows
- `insight_graph.json`: paper-focused occupation-skill-credential overlap graph derived from the canonical store
- `paper_graph.sqlite`: SQLite form of `insight_graph.json` for reviewers who prefer tabular graph inspection
- `build_paper_ready_artifacts.py`: rebuild script for all generated artifacts in this directory
