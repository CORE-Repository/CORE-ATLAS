# Industry 5.0 Job Posting Codebook

## Study Definition

A posting is Industry 5.0-related when it demonstrates measurable evidence
across at least two of four dimensions and receives a total score of 4 or
higher.

This codebook follows the paper's framework:

1. Human-Centricity
2. Sustainability Orientation
3. Resilience and Adaptability
4. Advanced Technological Integration

The collection target is 1,000 postings: 500 STEM roles and 500 non-STEM roles.

## Inclusion Criteria

Include a posting only when all conditions are met:

- Posting date is within the previous 12 months.
- The posting is a real job posting, not a report, article, training program,
  conference listing, or generic career page.
- The posting contains enough text to evaluate responsibilities, qualifications,
  skills, or employer expectations.
- The posting scores 4 or higher across the four dimensions.
- The posting contains evidence in at least two dimensions.
- The posting is not a duplicate of an already included posting.

## Exclusion Criteria

Exclude postings when:

- The posting is older than the study window or has no usable date after review.
- The role is generic digital work with no broader Industry 5.0 evidence.
- The role is purely administrative, sales, or support without relevant evidence.
- The page is a talent-community form, evergreen requisition, or staffing lead
  with no concrete role description.
- The source cannot be cited or retained in a compliant audit trail.

## Scoring Rubric

Score each dimension 0, 1, or 2.

### 0 - Not Present

No explicit or reasonably inferable evidence appears in the title,
responsibilities, qualifications, skills, certifications, or employer
expectations.

### 1 - Partial Evidence

The posting mentions the dimension, but the evidence is limited, generic, or
secondary to the job.

Examples:

- "support sustainability initiatives"
- "work with automation tools"
- "help improve employee experience"
- "support business continuity planning"

### 2 - Strong Evidence

The dimension is central to the role, appears in multiple parts of the posting,
or is tied to concrete responsibilities, required skills, metrics, systems, or
outcomes.

Examples:

- designing human-machine workflows or worker-centered AI systems
- owning ESG, circular economy, decarbonization, or lifecycle programs
- leading resilience, risk, adaptive operations, or business continuity strategy
- building or governing AI, robotics, cyber-physical systems, smart
  manufacturing, digital twins, or advanced analytics

## Dimension Guidance

### Human-Centricity

Evidence includes human-centered design, worker well-being, employee experience,
responsible AI, human-machine collaboration, accessibility, inclusion, learning
experience, workforce development, safety, ergonomics, and change management.

### Sustainability Orientation

Evidence includes ESG, climate, circular economy, decarbonization, lifecycle
assessment, sustainable manufacturing, energy efficiency, environmental
compliance, responsible sourcing, waste reduction, and social/environmental
impact.

### Resilience and Adaptability

Evidence includes operational resilience, business continuity, risk management,
supply chain resilience, crisis response, adaptive systems, scenario planning,
reliability, redundancy, cybersecurity resilience, and organizational
adaptability.

### Advanced Technological Integration

Evidence includes AI, machine learning, robotics, automation, cyber-physical
systems, digital twins, smart manufacturing, IoT, advanced analytics,
human-robot interaction, cloud platforms, cybersecurity architecture, and
industrial data systems.

## STEM vs Non-STEM Labeling

Classify by role function, not by employer or department alone.

### STEM

Roles where the primary work is technical, scientific, engineering, analytic,
or technology-building.

Examples:

- AI Product Manager
- Robotics Systems Engineer
- Sustainable Manufacturing Engineer
- Cybersecurity Architect
- Data Scientist
- Smart Systems Analyst
- Digital Twin Engineer

### Non-STEM

Roles where the primary work is strategy, learning, workforce, organizational,
policy, sustainability program management, change management, or institutional
implementation.

Examples:

- ESG Program Manager
- Learning Experience Designer
- Workforce Development Strategist
- Digital Transformation Consultant
- Sustainability Program Director
- Organizational Resilience Lead

### Boundary-Spanning Roles

For this first dataset, boundary-spanning roles must still be assigned to STEM
or Non-STEM. Record the rationale in `stem_nonstem_rationale`.

Default rule:

- If the role builds, configures, secures, analyzes, or engineers technical
  systems, label STEM.
- If the role manages adoption, governance, training, strategy, change, ESG, or
  workforce transformation without primary technical build responsibility, label
  Non-STEM.

## Human Validation

Use a 50-posting pilot before full coding. Two coders should independently
validate:

- inclusion/exclusion decision
- four dimension scores
- STEM/non-STEM label
- evidence snippets

Resolve disagreements through adjudication and update this codebook when
patterns of disagreement appear.

## LLM Prompt Reference

This section inventories the active LLM prompts in the project, where they are
defined, where they are invoked, and what each prompt is intended to produce.
Prompt text should be edited in the source files below; this table is the
reference map for audit and maintenance.

| Prompt identifier | Source definition | Used by | Purpose | User payload / context | Output |
| --- | --- | --- | --- | --- | --- |
| `LLM_SYSTEM_PROMPT` | `scripts/job_pipeline.py:304`, job-posting classifier prompt | `classify_posting_llm()` through `openai_chat_completion_json()` in `scripts/job_pipeline.py` | Classifies a job posting as STEM, Non-STEM, or Review and scores the four Industry 5.0 dimensions. | Employer, location, title, and up to `LLM_USER_TEXT_MAX_CHARS` characters of posting text. | JSON with `stem_nonstem_label`, rationale, four 0-2 dimension scores, and evidence strings. |
| `SERPAPI_QUERY_PLANNER_SYSTEM` | `scripts/job_pipeline.py:1477`, SerpAPI query planner system prompt | `plan_serpapi_queries_llm()` in `scripts/job_pipeline.py` | Generates additional Google Jobs role phrases for Industry 5.0 collection, with bias controls for STEM, Non-STEM, or balanced expansion. | `build_serpapi_query_planner_prompt()` in `scripts/job_pipeline.py:1559` supplies requested count, collection gap summary, canonical seed STEM and Non-STEM terms, existing roles to avoid, and optional `--prompt-note`. | JSON `roles` array with role phrase, target label, optional keywords, priority, and explanation. |
| `LLM_SYSTEM` | `scripts/industry5_esco_filter.py:245`, ESCO occupation relevance prompt | `llm_score()` in `scripts/industry5_esco_filter.py` | Refines keyword-filtered ESCO occupations by judging Industry 5.0 relevance and primary dimension. | Single ESCO occupation label as `Occupation label: ...`. | JSON with `relevance`, `primary_dimension`, and short `rationale`. |
| `SKILL_PROMPTS["profile"]` | `pipeline/fully_mapped_graph/core.py:61`, profile skill extraction prompt | `map_profiles()` -> `extract_skill_phrases()` in `pipeline/fully_mapped_graph/core.py` | Extracts concrete candidate-side skills from synthetic profile text for graph mapping. | Profile `llm_text`. | JSON `skill_phrases` list. |
| `SKILL_PROMPTS["job_posting"]` | `pipeline/fully_mapped_graph/core.py:72`, job skill extraction prompt | `map_jobs()` -> `extract_skill_phrases()` in `pipeline/fully_mapped_graph/core.py` | Extracts concrete required skills from strict-pass Industry 5.0 job postings. | Job posting `llm_text` for rows where `industry5_strict_pass = 1`. | JSON `skill_phrases` list. |
| `SKILL_PROMPTS["microcredential"]` | `pipeline/fully_mapped_graph/core.py:81`, microcredential skill extraction prompt | `map_courses()` -> `extract_skill_phrases()` in `pipeline/fully_mapped_graph/core.py` | Extracts taught skills from Coursera microcredential text. | Microcredential `llm_text`. | JSON `skill_phrases` list. |
| `OCCUPATION_PROMPT` | `pipeline/fully_mapped_graph/core.py:92`, ESCO occupation mapping prompt | `write_profile_occupation_map()` and `write_job_occupation_map()` through `map_occupations()` | Maps profile or job source text to up to three candidate ESCO occupations. | Shortened source text plus deterministic candidate occupation labels and URIs. | JSON `matches` array with candidate index, confidence, and rationale. |
| `SKILL_MAPPING_PROMPT` | `pipeline/fully_mapped_graph/core.py:103`, ESCO skill mapping prompt | `write_profile_skill_map()`, `write_job_skill_map()`, and `write_course_skill_map()` through `map_skill_phrases()` | Maps extracted skill phrases to candidate ESCO skills without allowing invented ESCO labels. | Extracted skill phrases plus deterministic candidate skill labels and URIs for each phrase. | JSON `mappings` array with phrase, candidate index or 0, confidence, and rationale. |
| Transition rationalization system prompt | `dashboard/src/app/api/transition-rationalize/route.ts:62` | Dashboard API route `POST /api/transition-rationalize` | Constrains the dashboard transition-review model to act as a concise labor-market and learning-path advisor and return JSON only. | Paired with the user prompt from `buildRationalizePrompt()`. | JSON validated by `rationalizeResponseSchema`. |
| `buildRationalizePrompt()` | `dashboard/src/lib/transitionRationalize.ts:46` | Dashboard API route `POST /api/transition-rationalize` | Reviews an automated ESCO occupation transition plan, annotates credential relevance, flags irrelevant skills, and provides caveats. | Source role, target role, ordered skill journey, greedy set-cover credential clusters, and uncovered skill labels. | JSON with `overview`, `journeySummary`, `stepAnnotations`, `irrelevantSkillLabels`, and `caveats`. |

The fully mapped graph pipeline records `PROMPT_VERSION =
"fully-mapped-graph-v1"` in LLM call caches and mapping tables for extraction,
occupation mapping, and skill mapping tasks. The job-posting classifier and
query-planner prompts are not separately versioned in their output files, so
changes to those prompt constants should be noted in this codebook or in a run
manifest when rerunning collection.
