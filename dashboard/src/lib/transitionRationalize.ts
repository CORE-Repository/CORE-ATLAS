import { z } from "zod";

export const rationalizeRequestSchema = z.object({
  fromLabel: z.string(),
  toLabel: z.string(),
  skillJourney: z.array(
    z.object({
      uri: z.string(),
      label: z.string(),
      hopsFromSource: z.number().nullable(),
    }),
  ),
  credentialSteps: z.array(
    z.object({
      clusterId: z.string(),
      label: z.string(),
      covers: z.array(z.object({ uri: z.string(), label: z.string() })),
    }),
  ),
  uncoveredLabels: z.array(z.string()),
});

export type RationalizeRequest = z.infer<typeof rationalizeRequestSchema>;

export const rationalizeResponseSchema = z.object({
  overview: z.string(),
  /** One paragraph on how the ordered skills form a plausible learning path. */
  journeySummary: z.string(),
  /** One entry per credential step; keep=false means the step looks tangential or misleading. */
  stepAnnotations: z
    .array(
      z.object({
        credentialClusterId: z.string(),
        keep: z.boolean(),
        rationale: z.string(),
      }),
    )
    .default([]),
  /** Skill labels from the gap list that seem unrelated to this specific transition. */
  irrelevantSkillLabels: z.array(z.string()).default([]),
  caveats: z.array(z.string()).default([]),
});

export type RationalizeResponse = z.infer<typeof rationalizeResponseSchema>;

export function buildRationalizePrompt(input: RationalizeRequest): string {
  const lines: string[] = [
    "You review an automated career transition plan between two ESCO occupation titles.",
    "The skill list is ordered by graph distance from the source role's essential skills (lower hops = closer in the ESCO co-occurrence graph).",
    "Credentials were chosen by greedy set cover: they are not guaranteed to be narratively ideal.",
    "",
    `Source role: ${input.fromLabel}`,
    `Target role: ${input.toLabel}`,
    "",
    "Skills to acquire (journey order):",
    ...input.skillJourney.map(
      (s) =>
        `- ${s.label}${s.hopsFromSource == null ? " (no graph path from source essentials)" : ` (hops=${s.hopsFromSource})`}`,
    ),
    "",
    "Proposed credential clusters:",
    ...input.credentialSteps.map(
      (c, i) =>
        `${i + 1}. [${c.clusterId}] ${c.label} — covers: ${c.covers.map((x) => x.label).join("; ") || "(none)"}`,
    ),
    "",
    "Still uncovered (no microcredential in our snapshot):",
    ...(input.uncoveredLabels.length
      ? input.uncoveredLabels.map((l) => `- ${l}`)
      : ["- (none)"]),
    "",
    "Return ONLY valid JSON matching this TypeScript shape:",
    `{ "overview": string, "journeySummary": string, "stepAnnotations": { "credentialClusterId": string, "keep": boolean, "rationale": string }[], "irrelevantSkillLabels": string[], "caveats": string[] }`,
    "Include one stepAnnotations entry per credential cluster listed above (reuse each credentialClusterId exactly).",
    "Use credentialClusterId values exactly as given in brackets. For keep, false means recommend hiding or deprioritizing that credential for this specific transition narrative.",
  ];
  return lines.join("\n");
}
