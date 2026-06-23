# CORE-ATLAS-project

Paper-focused Industry 5.0 workforce-to-credential pipeline.

The live tree has been simplified around one active workflow:

- **Inputs:** `data/origin-source-data`
- **Generated outputs:** `data/fully-mapped-graph`
- **Pipeline:** `pipeline/fully_mapped_graph`
- **Dashboard:** `dashboard/`
- **Paper package:** `paper-package`

## Framework name

The graph-backed mapping layer is referred to as **CORE-ATLAS**:

- **CORE**: `Credential Outcome Recognition Ecosystem`
- **ATLAS**: `Alignment Through Labor-market Analysis and Skills`

CORE-ATLAS is the project’s workflow for collecting workforce demand, screening for Industry 5.0 relevance, extracting and normalizing skills with GPT plus ESCO candidate shortlists, and comparing those demand signals against the microcredential supply landscape. Within the broader `CORE` application family, CORE-ATLAS is the mapping and graph-analysis component rather than the prior-learning-assessment component.

## Methodology diagrams

### End-to-end system

```mermaid
flowchart LR
    A["Source inputs<br/>16,116 raw job rows<br/>5,411 Coursera credentials<br/>20 synthetic profiles<br/>ESCO skills + occupations"] --> B["Canonical staging<br/>16,022 deduped job postings<br/>SQLite graph mart"]
    B --> C["Industry 5.0 screening<br/>4 dimensions:<br/>human-centricity<br/>sustainability<br/>resilience<br/>technology"]
    C --> D["Paper job universes<br/>1,666 broad thematic I5<br/>695 strict dated I5<br/>454 final STEM analytic postings"]
    D --> E["LLM extraction<br/>GPT skill phrase extraction<br/>profile, job, and credential texts"]
    E --> F["ESCO alignment<br/>deterministic candidate shortlist<br/>LLM skill mapping<br/>LLM occupation mapping"]
    F --> G["Canonical graph<br/>19,600 nodes<br/>106,309 edges"]
    G --> H["Paper STEM outputs<br/>734 demanded ESCO skills<br/>645 covered skills<br/>89 gap skills"]
    G --> I["Dashboard + paper package<br/>single graph dataset<br/>paper-facing stats and narrative"]
```

### Strict Industry 5.0 job funnel

```mermaid
flowchart LR
    A["Raw job sources<br/>ATS 6,929<br/>SerpAPI 2,859<br/>LinkedIn 6,328"] --> B["Canonical dedupe<br/>16,022 unique postings"]
    B --> C["Broad thematic I5 screen<br/>score >= 4<br/>dimension_count >= 2<br/>1,666 postings"]
    C --> D["Strict dated gate<br/>usable date<br/>inside frozen 12-month window<br/>695 postings"]
    D --> E["Final STEM analytic subset<br/>454 postings"]
    E --> F["LLM job extraction<br/>4,731 STEM skill phrases"]
    F --> G["ESCO mapping<br/>2,956 mapped phrases<br/>734 demanded ESCO skills"]
    G --> H["Credential comparison<br/>645 covered skills<br/>89 gap skills<br/>87.9% coverage"]
```

## Current workflow

### 1. Canonical graph pipeline

Run the canonical pipeline from repo root:

```bash
python3 -m pipeline.fully_mapped_graph stage
python3 -m pipeline.fully_mapped_graph map
python3 -m pipeline.fully_mapped_graph build-graph
python3 -m pipeline.fully_mapped_graph export-dashboard
```

Or run the full sequence:

```bash
python3 -m pipeline.fully_mapped_graph run
```

### 2. Full-corpus strict Industry 5.0 mapping

Run shard workers against the strict Industry 5.0 job subset. The submitted
paper reports the STEM portion of this set as the final analytic sample.

```bash
python3 scripts/run_full_mapping_shards.py --concurrency 4 2>&1 | tee strict-i5-shards.log
```

Merge shard results back into the canonical graph:

```bash
python3 scripts/merge_full_mapping_shards.py
```

### 3. Dashboard

```bash
cd dashboard
npm install
npm run dev
```

The dashboard reads the canonical graph directly from `../data/fully-mapped-graph`.

### 4. Paper package

Rebuild the paper-facing package from the canonical graph:

```bash
python3 paper-package/build_paper_ready_artifacts.py
```

## Live repo surface

### Data and generated artifacts

- `data/origin-source-data/ESCO` (citations and acquisition pointers only)
- `data/origin-source-data/job-postings` (citations and acquisition pointers only)
- `data/origin-source-data/coursera-data-kaggle` (citations and acquisition pointers only)
- `data/origin-source-data/user_profiles` (synthetic profiles plus citation metadata)
- `paper-package/` (paper-ready derived artifacts)
- `data/fully-mapped-graph` (local generated canonical graph; ignored in git)
- `data/fully-mapped-graph-shards/jobs-i5-strict-*` (local generated shards; ignored in git)
- `data/fully-mapped-graph-shards/courses-i5-strict-*` (local generated shards; ignored in git)

### Code kept live

- `pipeline/fully_mapped_graph/`
- `scripts/job_pipeline.py`
- `scripts/industry5_esco_filter.py`
- `scripts/run_full_mapping_shards.py`
- `scripts/merge_full_mapping_shards.py`
- `dashboard/src/`
- `tests/test_fully_mapped_graph.py`

### Config kept live

- `config/search_terms.json`
- `config/public_ats_sources.json`
- `config/serpapi_queries.json`

### Paper materials kept live

- `industry_5_0_codebook.md`
- `paper-package/`

## Key paper counts

Current canonical graph state is documented in:

- `paper-package/paper_summary_stats.json`
- `paper-package/job_postings_required_skills_esco.csv`
- `paper-package/credentials_skills_esco.csv`
- `paper-package/insight_graph.json`
- `paper-package/paper_graph.sqlite`

Important distinction used throughout the paper:

- **Broad thematic Industry 5.0 jobs:** `1,666`
- **Strict dated Industry 5.0 subset before STEM filtering:** `695`
- **Final STEM analytic paper subset:** `454`
- **STEM demanded ESCO skills:** `734`
- **STEM demanded skills covered by Coursera credentials:** `645` (`87.9%`)
- **STEM gap skills without Coursera credential coverage:** `89`

The gap between the broad and strict sets is caused by the strict score threshold
plus the frozen date-window protocol, not by ESCO mapping alone. The final paper
then narrows the strict dated subset to STEM postings for demand-supply coverage
analysis.

## Source-data policy

Keep the `data/origin-source-data` directory structure and citation files in git, but do
not track the licensed or external source payload files. The one exception is the
synthetic profile fixture at `data/origin-source-data/user_profiles/synthetic/profiles.jsonl`,
which stays live for reproducibility of the profile-mapping workflow.
