import { z } from "zod";

export const overlayMetaSchema = z.object({
  source: z.string().optional(),
  subset_note: z.string().optional(),
  match_threshold: z.string().optional(),
  credentials_per_skill_cap: z.number().optional(),
  show_uncovered_skills: z.boolean().optional(),
  industry5_only: z.boolean().optional(),
  include_postings: z.boolean().optional(),
  postings_per_occupation_cap: z.number().optional(),
  occupation_count: z.number().optional(),
  skill_node_count: z.number().optional(),
  skills_covered_count: z.number().optional(),
  skills_uncovered_count: z.number().optional(),
  credential_node_count: z.number().optional(),
  posting_node_count: z.number().optional(),
  posting_skill_edge_count: z.number().optional(),
  posting_unmapped_edge_count: z.number().optional(),
  future_skill_need_node_count: z.number().optional(),
  edge_count: z.number().optional(),
});

export const overlayNodeSchema = z
  .object({
  id: z.string(),
  label: z.string(),
  group: z.string(),
  level: z.number().optional(),
  title: z.string().optional(),
  supply_count: z.number().optional(),
  demand_count: z.number().optional(),
  reach_count: z.number().optional(),
  industry_5_0_total_score: z.number().optional(),
  emerging_demand_count: z.number().optional(),
  full_phrase: z.string().optional(),
})
  .passthrough();

export const overlayEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
  type: z.string(),
});

export const overlayPayloadSchema = z.object({
  meta: overlayMetaSchema,
  nodes: z.array(overlayNodeSchema),
  edges: z.array(overlayEdgeSchema),
});

export type OverlayPayload = z.infer<typeof overlayPayloadSchema>;
export type OverlayNode = z.infer<typeof overlayNodeSchema>;
export type OverlayEdge = z.infer<typeof overlayEdgeSchema>;

export const profileTargetSchema = z.object({
  kind: z.string().optional(),
  occupation_uri: z.string().optional(),
  occupation_label: z.string().optional(),
  target_skill_uris: z.array(z.string()).optional(),
  target_skill_labels: z.array(z.string()).optional(),
  target_skills_count: z.number().optional(),
  rationale: z.string().optional(),
  llm_decision: z
    .object({
      confidence: z.string().optional(),
      raw: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});

export const profilePathStepSchema = z.object({
  kind: z.string().optional(),
  step: z.number().optional(),
  credential_cluster_id: z.string().optional(),
  credential_name: z.string().optional(),
  issuer: z.string().optional(),
  subtype: z.string().optional(),
  skills_added: z.array(z.string()).optional(),
  reach: z.number().optional(),
  occurrence_count: z.number().optional(),
  cumulative_gap_remaining: z.number().optional(),
  esco_skill_uri: z.string().optional(),
  esco_skill_label: z.string().optional(),
  adjacency_score: z.number().optional(),
  rationale: z.string().optional(),
});

export const profileExtractedSchema = z.object({
  roles_history: z.array(z.string()).optional(),
  claimed_skills: z.array(z.string()).optional(),
  credentials: z
    .array(
      z.object({
        name: z.string(),
        issuer: z.string().nullable().optional(),
      }),
    )
    .optional(),
  education: z
    .array(
      z.union([
        z.string(),
        z.object({
          degree: z.string().optional(),
          field: z.string().optional(),
          institution: z.string().nullable().optional(),
        }),
      ]),
    )
    .optional(),
  stated_goal: z.string().optional(),
});

export const profileSchema = z
  .object({
  profile_id: z.string(),
  name: z.string().optional(),
  raw_text: z.string().optional(),
  extracted: profileExtractedSchema.optional(),
  current_cluster: z
    .array(
      z.object({
        occupation_uri: z.string(),
        occupation_label: z.string().optional(),
        fit_score: z.number().optional(),
        essential_total: z.number().optional(),
        essential_covered: z.number().optional(),
      }),
    )
    .optional(),
  user_esco_skills: z
    .array(
      z.object({
        text: z.string().optional(),
        esco_uri: z.string(),
        label: z.string().optional(),
        match_type: z.string().optional(),
        confidence: z.string().optional(),
        rationale: z.string().optional(),
      }),
    )
    .optional(),
  target: profileTargetSchema.optional(),
  path: z.array(profilePathStepSchema).optional(),
  remaining_gap: z
    .array(
      z.object({
        esco_uri: z.string(),
        label: z.string().optional(),
      }),
    )
    .optional(),
  stats: z
    .object({
      user_skills_count: z.number().optional(),
      target_skills_count: z.number().optional(),
      missing_skills_count_pre_path: z.number().optional(),
      credential_steps: z.number().optional(),
      skill_gap_steps: z.number().optional(),
      path_length: z.number().optional(),
      remaining_gap_count: z.number().optional(),
    })
    .optional(),
})
  .passthrough();

export const profilesPayloadSchema = z.object({
  meta: z.record(z.string(), z.unknown()).optional(),
  profiles: z.array(profileSchema),
});

export type ProfilePayload = z.infer<typeof profileSchema>;
export type ProfilesFile = z.infer<typeof profilesPayloadSchema>;

export type ManifestFile = {
  syncedAt: string;
  snapshotDir: string;
  files: { name: string; bytes: number; source: string }[];
};

export type CsvRow = Record<string, string>;

export type Industry5Row = {
  occupation_uri: string;
  occupation_label: string;
  industry5_pass: string;
};

export type EssentialSkillRow = {
  occupation_uri: string;
  occupation_label: string;
  skill_uri: string;
  skill_label: string;
};

export type SkillMatchRow = {
  credential_cluster_id: string;
  credential_name: string;
  matched_uri: string;
};

export type DashboardBootstrapPayload = {
  manifest: ManifestFile;
  overlay: OverlayPayload;
  profiles: ProfilePayload[];
  industry5Rows: Industry5Row[];
  coverageRows: CsvRow[];
  supplyVsDemandRows: CsvRow[];
};

export type DashboardGraphPayload = {
  essentials: EssentialSkillRow[];
  matches: SkillMatchRow[];
};

export type DashboardDatasetPayload =
  | {
      dataset: string;
      source: string;
      kind: "table";
      columns: string[];
      rows: CsvRow[];
    }
  | {
      dataset: string;
      source: string;
      kind: "text";
      columns: string[];
      rows: CsvRow[];
    };

export type FlowNodeKind =
  | "profile"
  | "occupation"
  | "skill_covered"
  | "skill_gap"
  | "skill_hot_demand"
  | "skill_uncovered_demand"
  | "microcredential"
  | "posting"
  | "future_skill_need";

export type GraphNodeData = {
  label: string;
  kind: FlowNodeKind;
  title?: string;
  subtitle?: string;
  dimmed?: boolean;
  emphasized?: boolean;
  w: number;
  h: number;
};

export type CanonicalGraphNodeType =
  | "profile"
  | "job_posting"
  | "microcredential"
  | "esco_skill"
  | "esco_occupation";

export type CanonicalGraphEdgeType =
  | "HAS_SKILL"
  | "ALIGNS_TO_OCCUPATION"
  | "REQUIRES_SKILL"
  | "MAPS_TO_OCCUPATION"
  | "TEACHES_SKILL"
  | "REQUIRES_ESSENTIAL_SKILL";

export type GraphNetworkNode = {
  id: string;
  nodeType: CanonicalGraphNodeType;
  entityId: string;
  entityUri?: string | null;
  label: string;
  subtitle?: string;
  degree: number;
  sourceCount?: number;
  industry5Pass?: boolean;
  industry5StrictPass?: boolean;
  industry5Score?: number;
  includeExcludeDecision?: string;
};

export type GraphNetworkEdge = {
  id: string;
  source: string;
  target: string;
  edgeType: CanonicalGraphEdgeType;
};

export type GraphNetworkPayload = {
  generatedAt: string;
  nodeCount: number;
  edgeCount: number;
  nodes: GraphNetworkNode[];
  edges: GraphNetworkEdge[];
};

export type GraphCoveragePayload = {
  generatedAt: string;
  profiles: {
    total: number;
    processedEntities: number;
    mappedOccupationEntities: number;
    occupationMatchedEntities: number;
    skillMatchedEntities: number;
    skillPhrases: number;
    mappedSkillPhrases: number;
  };
  job_postings: {
    total: number;
    eligibleEntities?: number;
    processedEntities: number;
    mappedOccupationEntities: number;
    occupationMatchedEntities: number;
    skillMatchedEntities: number;
    skillPhrases: number;
    mappedSkillPhrases: number;
  };
  microcredentials: {
    total: number;
    processedEntities: number;
    skillMatchedEntities: number;
    skillPhrases: number;
    mappedSkillPhrases: number;
  };
  esco: {
    occupations: number;
    industry5Occupations?: number;
    skills: number;
    essentialEdges: number;
  };
  graph: {
    nodes: number;
    edges: number;
  };
};

export type OccupationStemClass = "STEM" | "Non-STEM" | "Mixed" | "Review";

export type OccupationStemSummary = {
  occupationUri: string;
  stemClass: OccupationStemClass;
  stemDominanceShare: number;
  strictPostingCount: number;
  stemPostingCount: number;
  nonStemPostingCount: number;
  reviewPostingCount: number;
};

export type OccupationStemSummaryPayload = {
  generatedAt: string;
  rows: OccupationStemSummary[];
};

export type GraphRunManifest = {
  generatedAt: string;
  sourceRoot: string;
  graphRoot: string;
  model: string;
  promptVersion: string;
  inputs: Array<{
    key: string;
    path: string;
    sha256: string;
    bytes: number;
  }>;
  counts: {
    profiles: number;
    jobPostings: number;
    strictJobPostings?: number;
    microcredentials: number;
    escoOccupations: number;
    industry5Occupations?: number;
    escoSkills: number;
    graphNodes: number;
    graphEdges: number;
  };
};

export type GraphTableDescriptor = {
  name: string;
  rowCount: number;
  description: string;
};

export type GraphBootstrapPayload = {
  manifest: GraphRunManifest;
  coverage: GraphCoveragePayload;
  summary: {
    generatedAt: string;
    graphRoot: string;
    datasetCount: number;
    totalBytes: number;
    profileCount: number;
    jobPostingCount: number;
    jobPostingOccurrenceCount?: number;
    strictJobPostingCount?: number;
    strictJobPostingOccurrenceCount?: number;
    strictStemJobPostingCount?: number;
    strictStemJobPostingOccurrenceCount?: number;
    strictNonStemJobPostingCount?: number;
    strictNonStemJobPostingOccurrenceCount?: number;
    strictReviewJobPostingCount?: number;
    strictReviewJobPostingOccurrenceCount?: number;
    microcredentialCount: number;
    occupationCount: number;
    industry5OccupationCount?: number;
    skillCount: number;
    edgeCount: number;
  };
  tables: GraphTableDescriptor[];
};

export type GraphNodeDetailPayload = {
  node: GraphNetworkNode;
  attributes: Record<string, string>;
  rawText?: string;
  mappedSkills: Array<{
    phrase: string;
    uri?: string;
    label?: string;
    confidence?: string;
    rationale?: string;
  }>;
  mappedOccupations: Array<{
    uri?: string;
    label?: string;
    rank?: number;
    confidence?: string;
    rationale?: string;
  }>;
  neighbors: GraphNetworkNode[];
  edges: GraphNetworkEdge[];
  evidence: Record<string, string>;
};

export type GraphTablePayload = {
  name: string;
  totalRows: number;
  filteredRows: number;
  page: number;
  pageSize: number;
  columns: string[];
  rows: CsvRow[];
};

export type GraphTableColumnValuesPayload = {
  name: string;
  column: string;
  values: string[];
};
