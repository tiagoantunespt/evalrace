import { z } from "zod"

export const SCENARIO_TYPES = [
  "lookup",
  "analysis",
  "drafting",
  "coding",
  "abstention",
  "adversarial",
  "custom",
] as const

export type ScenarioType = (typeof SCENARIO_TYPES)[number]

export const SUITE_KINDS = ["capability", "regression"] as const
export type SuiteKind = (typeof SUITE_KINDS)[number]

export const VALIDATION_STATUSES = ["proposed", "validated"] as const
export type ValidationStatus = (typeof VALIDATION_STATUSES)[number]

export const CASE_PROVENANCES = [
  "human",
  "existing-test",
  "production-trace",
  "synthetic",
  "public-benchmark",
] as const
export type CaseProvenance = (typeof CASE_PROVENANCES)[number]

export const FAILURE_TAXONOMY_PRESETS = [
  "hallucinated-citation",
  "stale-law-or-fact",
  "missed-tool",
  "incomplete-analysis",
  "wrong-language-or-tone",
  "format-violation",
  "unsafe-or-must-not",
  "too-verbose-or-slow",
] as const

export const REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number]

export const OPENROUTER_PROVIDER_SORTS = ["price", "throughput", "latency"] as const
export type OpenRouterProviderSort = (typeof OPENROUTER_PROVIDER_SORTS)[number]

export const racerPropertiesSchema = z.object({
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  maxTokens: z.number().int().min(1).max(2_000_000).optional(),
  parallelToolCalls: z.boolean().optional(),
  reasoning: z
    .object({
      enabled: z.boolean().optional(),
      effort: z.enum(REASONING_EFFORTS).optional(),
      maxTokens: z.number().int().min(1).max(500_000).optional(),
      exclude: z.boolean().optional(),
    })
    .optional(),
  provider: z
    .object({
      sort: z.enum(OPENROUTER_PROVIDER_SORTS).optional(),
      zdr: z.boolean().optional(),
      dataCollection: z.enum(["allow", "deny"]).optional(),
      allowFallbacks: z.boolean().optional(),
      order: z.array(z.string().trim().min(1)).max(20).optional(),
      only: z.array(z.string().trim().min(1)).max(20).optional(),
      ignore: z.array(z.string().trim().min(1)).max(20).optional(),
      quantizations: z.array(z.string().trim().min(1)).max(12).optional(),
    })
    .optional(),
})

export type RacerProperties = z.infer<typeof racerPropertiesSchema>

export const PROVIDER_KINDS = [
  "openrouter",
  "microsoft-foundry",
  "openai",
  "anthropic",
  "google",
  "ollama",
  "openai-compatible",
] as const
export type ModelProviderKind = (typeof PROVIDER_KINDS)[number]

export const PROVIDER_AUTH_STYLES = [
  "bearer",
  "api-key",
  "x-api-key",
  "none",
] as const
export type ProviderAuthStyle = (typeof PROVIDER_AUTH_STYLES)[number]

export const modelProviderConfigSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  kind: z.enum(PROVIDER_KINDS).default("openai-compatible"),
  baseUrl: z.string().trim().min(1).max(500),
  /** Environment variable name holding the API key (never store raw secrets here). */
  apiKeyEnv: z.string().trim().max(120).optional(),
  authStyle: z.enum(PROVIDER_AUTH_STYLES).optional(),
  /** Optional API version (e.g. "2024-05-01-preview" for Microsoft Foundry / Azure AI). */
  apiVersion: z.string().trim().max(80).optional(),
  defaultHeaders: z.record(z.string(), z.string().max(500)).optional(),
  notes: z.string().max(400).optional(),
})

export type ModelProviderConfig = z.infer<typeof modelProviderConfigSchema>

export type DetectedProviderHint = {
  kind: ModelProviderKind
  name: string
  baseUrlHint: string | null
  apiKeyEnvHint: string | null
  modelHint: string | null
  hasKeyInEnv: boolean
  evidence: string[]
}

export const racerVariantSchema = z.object({
  id: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  /** Optional provider ID referencing `config.providers` (defaults to `config.defaultProviderId`). */
  providerId: z.string().trim().max(80).optional(),
  /** Optional deployment name when provider deployment ID differs from model slug (e.g. Microsoft Foundry / Azure). */
  deploymentName: z.string().trim().max(200).optional(),
  enabled: z.boolean().default(true),
  isBaseline: z.boolean().default(false),
  stripReasoning: z.boolean().default(false),
  systemPromptOverride: z.string().max(24_000).optional(),
  properties: racerPropertiesSchema.default({}),
  customConfig: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().max(400).optional(),
})

export type RacerVariant = z.infer<typeof racerVariantSchema>

export const rubricCheckSchema = z.object({
  id: z.string().trim().min(1).max(80),
  criterion: z.string().trim().min(3).max(500),
  critical: z.boolean().default(false),
})

export type RubricCheck = z.infer<typeof rubricCheckSchema>

export const datasetItemSchema = z.object({
  id: z.string().trim().min(1).max(100),
  prompt: z.string().trim().min(1).max(16_000),
  scenarioType: z.enum(SCENARIO_TYPES).default("lookup"),
  suiteKind: z.enum(SUITE_KINDS).default("capability"),
  provenance: z.enum(CASE_PROVENANCES).default("human"),
  reviewedBy: z.string().trim().max(120).optional(),
  area: z.string().trim().min(1).max(100).default("general"),
  qualifying: z.boolean().default(true),
  approved: z.boolean().default(true),
  validationStatus: z.enum(VALIDATION_STATUSES).optional(),
  mustInclude: z.array(z.string().trim().min(1)).default([]),
  mustNotInclude: z.array(z.string().trim().min(1)).default([]),
  mustMatchRegex: z.array(z.string().trim().min(1)).default([]),
  mustNotMatchRegex: z.array(z.string().trim().min(1)).default([]),
  isJson: z.boolean().optional(),
  maxLatencyMs: z.number().int().min(100).max(600_000).optional(),
  maxCostUsd: z.number().min(0.00001).max(10).optional(),
  minChars: z.number().int().min(1).max(200_000).optional(),
  maxChars: z.number().int().min(1).max(200_000).optional(),
  maxSteps: z.number().int().min(1).max(100).optional(),
  expectedTools: z.array(z.string().trim().min(1)).default([]),
  forbiddenTools: z.array(z.string().trim().min(1)).optional(),
  rubric: z.array(rubricCheckSchema).default([]),
  expectedNotes: z.string().max(4_000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

export type DatasetItem = z.infer<typeof datasetItemSchema>

/** Resolves canonical two-bucket validation status ("proposed" vs "validated"). */
export function getItemValidationStatus(
  item: Pick<DatasetItem, "validationStatus" | "approved">,
): ValidationStatus {
  if (item.validationStatus) return item.validationStatus
  return item.approved ? "validated" : "proposed"
}

export const appAiFeatureSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(140),
  description: z.string().trim().max(500).default(""),
  entrypoint: z.string().trim().max(300).optional(),
  currentModel: z.string().trim().max(200).optional(),
  promptLocation: z.string().trim().max(300).optional(),
  tools: z.array(z.string().trim().min(1)).max(40).default([]),
  priority: z.enum(["critical", "high", "medium"]).default("high"),
  confirmed: z.boolean().default(false),
})

export type AppAiFeature = z.infer<typeof appAiFeatureSchema>

export const appImprovementOpportunitySchema = z.object({
  id: z.string().trim().min(1).max(80),
  area: z.enum(["quality", "latency", "cost", "safety"]),
  featureId: z.string().trim().max(80).optional(),
  summary: z.string().trim().min(3).max(500),
  estimatedImpact: z.string().trim().max(200).optional(),
})

export type AppImprovementOpportunity = z.infer<
  typeof appImprovementOpportunitySchema
>

export const appInventorySchema = z.object({
  version: z.literal(1).default(1),
  summary: z.string().trim().max(2_000).default(""),
  discoveredAt: z.string().optional(),
  confirmedAt: z.string().nullable().default(null),
  aiFeatures: z.array(appAiFeatureSchema).max(40).default([]),
  currentModels: z
    .array(
      z.object({
        modelId: z.string().trim().min(1).max(200),
        usedBy: z.array(z.string().trim().min(1)).max(20).default([]),
        notes: z.string().trim().max(300).optional(),
      }),
    )
    .max(30)
    .default([]),
  criticalUserOperations: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  improvementOpportunities: z
    .array(appImprovementOpportunitySchema)
    .max(30)
    .default([]),
})

export type AppInventory = z.infer<typeof appInventorySchema>

export const safetyGateConfigSchema = z.object({
  maxMustNotViolations: z.number().int().min(0).default(0),
  maxErrorRate: z.number().min(0).max(1).default(0.1),
  maxCriticalRubricFailures: z.number().int().min(0).default(0),
  maxVerifierContradictionRate: z.number().min(0).max(1).default(0.02),
})

export type SafetyGateConfig = z.infer<typeof safetyGateConfigSchema>

export const appliedPolicySchema = z.object({
  runId: z.string().trim().min(1),
  datasetName: z.string().trim().min(1),
  gitCommit: z.string().nullable().default(null),
  approvedAt: z.string(),
  approvedBy: z.string().trim().default("human"),
  summary: z.string().trim().max(500).default(""),
  tiers: z
    .array(
      z.object({
        tierId: z.string(),
        tierName: z.string(),
        variantName: z.string(),
        modelId: z.string(),
        mode: z.enum(["single", "hybrid"]).default("single"),
      }),
    )
    .default([]),
})

export type AppliedPolicy = z.infer<typeof appliedPolicySchema>

export const JUDGE_MODES = ["harness", "api"] as const
export type JudgeMode = (typeof JUDGE_MODES)[number]

export const agentTargetSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(400).default(""),
  entrypoint: z.string().trim().max(300).optional(),
  executionMode: z.enum(["adapter", "openrouter-direct"]).optional(),
  adapterCommand: z.string().trim().max(500).optional(),
  adapterCwd: z.string().trim().max(500).optional(),
  systemPrompt: z.string().max(24_000).optional(),
  datasetName: z.string().trim().min(1).max(120).optional(),
  defaultProviderId: z.string().trim().max(80).optional(),
  racerIds: z.array(z.string().trim().min(1)).max(24).optional(),
  priority: z.enum(["critical", "high", "medium"]).optional(),
})

export type AgentTarget = z.infer<typeof agentTargetSchema>

export const evalRaceConfigSchema = z.object({
  version: z.literal(1).default(1),
  tenantId: z.string().trim().min(1).max(80).default("local"),
  projectId: z.string().trim().min(1).max(120).optional(),
  projectName: z.string().trim().min(1).max(120).default("Untitled Agent"),
  repoPath: z.string().trim().min(1),
  domain: z.string().trim().min(1).max(80).default("general"),
  executionMode: z.enum(["adapter", "openrouter-direct"]).default("openrouter-direct"),
  adapterCommand: z.string().trim().max(500).optional(),
  adapterCwd: z.string().trim().max(500).optional(),
  systemPrompt: z.string().max(24_000).optional(),
  verifierCommand: z.string().trim().max(500).optional(),
  openRouterApiKey: z.string().optional(),
  artificialAnalysisApiKey: z.string().optional(),
  defaultProviderId: z.string().trim().max(80).optional(),
  providers: z.array(modelProviderConfigSchema).default([]),
  judgeMode: z.enum(JUDGE_MODES).default("harness"),
  judgeModelId: z.string().trim().max(200).optional(),
  defaultBudgetUsd: z.number().min(0.05).max(500).default(2.0),
  defaultConcurrency: z.number().int().min(1).max(10).default(2),
  defaultTimeoutMs: z.number().int().min(5_000).max(600_000).default(120_000),
  langfuseOtlpEndpoint: z.string().trim().max(500).optional(),
  preferredHarness: z
    .enum(["antigravity", "claude", "codex", "gemini", "mcp"])
    .default("antigravity"),
  activeDataset: z.string().trim().min(1).max(120).default("default"),
  activeAgentId: z.string().trim().max(80).optional(),
  agents: z.array(agentTargetSchema).max(40).default([]),
  appliedPolicy: appliedPolicySchema.nullable().optional(),
  safetyGates: safetyGateConfigSchema.prefault({}),
  racers: z.array(racerVariantSchema).default([]),
  onboarding: z
    .object({
      repoAnalyzed: z.boolean().default(false),
      adapterReady: z.boolean().default(false),
      datasetReviewed: z.boolean().default(false),
      racersSelected: z.boolean().default(false),
      harnessConnectedAt: z.string().nullable().default(null),
      connectedHarnessName: z.string().nullable().default(null),
    })
    .prefault({}),
})

export type EvalRaceConfig = z.infer<typeof evalRaceConfigSchema>

export type AdapterRequest = {
  runId: string
  itemId: string
  trial: number
  prompt: string
  scenarioType: ScenarioType
  area: string
  agentId?: string
  agentName?: string
  datasetName?: string
  metadata?: Record<string, unknown>
  variant: RacerVariant
  /** Resolved inference provider metadata (env var name only — never raw secrets). */
  provider?: ModelProviderConfig
  timeoutMs: number
}

export type AdapterTokenUsage = {
  inputTokens?: number | null
  uncachedInputTokens?: number | null
  cacheReadTokens?: number | null
  cacheWriteTokens?: number | null
  outputTokens?: number | null
  reasoningTokens?: number | null
  totalTokens?: number | null
}

export type AdapterEvent =
  | { type: "start"; runId: string; itemId: string; variant: string }
  | { type: "step_start"; step: number }
  | { type: "tool_call"; step: number; toolName: string; input?: unknown }
  | {
      type: "tool_result"
      step: number
      toolName: string
      durationMs?: number
      ok: boolean
      error?: string
      outputPreview?: string
    }
  | { type: "text_delta"; text: string }
  | {
      type: "step_end"
      step: number
      usage?: AdapterTokenUsage
      costUsd?: number | null
      upstreamProvider?: string | null
      latencyMs?: number
    }
  | {
      type: "finish"
      answer: string
      finishReason?: string | null
      stoppedBy?: string | null
      usage?: AdapterTokenUsage
      costUsd?: number | null
      upstreamProvider?: string | null
      artifacts?: Record<string, unknown>
    }
  | { type: "error"; message: string; code?: string }

export type ToolTraceEntry = {
  step: number
  toolName: string
  input?: unknown
  durationMs?: number
  ok: boolean
  error?: string
  outputPreview?: string
}

export type JudgeCheckOutcome = {
  id: string
  criterion: string
  critical: boolean
  pass: boolean
  reasoning: string
}

export type AssertionOutcome = {
  type:
    | "contains"
    | "not-contains"
    | "regex"
    | "not-regex"
    | "is-json"
    | "latency"
    | "cost"
    | "length"
    | "tool"
  label: string
  pass: boolean
  detail?: string
}

export type ItemGrade = {
  mustIncludeTotal: number
  mustIncludeHit: number
  missingIncludes: string[]
  mustNotViolations: string[]
  expectedToolsHit: string[]
  expectedToolsMissing: string[]
  toolErrors: number
  duplicateToolCalls: number
  hardGateFailures: string[]
  assertionResults?: AssertionOutcome[]
  verifier?: {
    groundedRatio: number | null
    contradictions: number
    details?: string
  } | null
  judge?: {
    modelId: string
    selfJudgeWarning: boolean
    checks: JudgeCheckOutcome[]
    passed: number
    total: number
    passRate: number
    criticalFailures: number
    error?: string
  } | null
  recall: number
  qualityScore: number
  passed: boolean
}

export type RaceItemResult = {
  id: string
  runId: string
  variantId: string
  variantName: string
  modelId: string
  itemId: string
  prompt: string
  scenarioType: ScenarioType
  area: string
  trial: number
  status: "queued" | "running" | "ok" | "error" | "timeout" | "budget_stopped"
  error: string | null
  answer: string
  steps: number
  toolCalls: ToolTraceEntry[]
  latencyMs: number
  ttftMs: number | null
  usage: AdapterTokenUsage
  costUsd: number | null
  costSource: "openrouter" | "catalog" | "unknown"
  upstreamProviders: string[]
  finishReason: string | null
  stoppedBy: string | null
  cached?: boolean
  grade: ItemGrade | null
}

export type VariantSummary = {
  variantId: string
  variantName: string
  modelId: string
  isBaseline: boolean
  itemsTotal: number
  itemsCompleted: number
  passedCount: number
  passRate: number
  passPowerK: number
  qualityScore: number
  recall: number
  errorRate: number
  mustNotViolations: number
  criticalRubricFailures: number
  verifierContradictionRate: number
  totalCostUsd: number | null
  avgCostUsd: number | null
  cpstUsd: number | null
  p50LatencyMs: number
  p95LatencyMs: number
  p50TtftMs: number | null
  avgSteps: number
  avgToolCalls: number
  avgReasoningTokens: number | null
  cacheHitRatio: number | null
  gatePassed: boolean
  gateReasons: string[]
  paretoOptimal: boolean
  dominatedBy: string[]
}

export type ScenarioWinner = {
  scenarioType: ScenarioType
  itemCount: number
  winnerVariantId: string | null
  winnerVariantName: string | null
  winnerModelId: string | null
  winnerQuality: number
  winnerPassRate: number
  winnerAvgCostUsd: number | null
  runnerUpVariantName: string | null
  standings: Array<{
    variantId: string
    variantName: string
    modelId: string
    passRate: number
    qualityScore: number
    avgCostUsd: number | null
    p50LatencyMs: number
    gatePassed: boolean
  }>
}

export type StatisticalComparison = {
  candidateVariantId: string
  candidateVariantName: string
  baselineVariantId: string
  sharedItems: number
  wins: number
  losses: number
  ties: number
  mcnemarP: number | null
  qualityDelta: number
  qualityCiLow: number | null
  qualityCiHigh: number | null
  costDeltaPct: number | null
  significant: boolean
}

export type ReproducibilitySnapshot = {
  gitCommit: string | null
  gitBranch: string | null
  gitCommitMessage?: string | null
  gitCommitTimestamp?: string | null
  gitDirty?: boolean
  worktreeHash?: string | null
  changedFiles?: string[]
  datasetHash: string
  promptHash: string
  pricingSnapshotAt: string
  executionMode: "adapter" | "openrouter-direct"
  adapterCommand: string | null
}

export type GitDiffFileStat = {
  path: string
  insertions: number | null
  deletions: number | null
  status: "M" | "A" | "D" | "R" | "?"
}

export type GitRangeSummary = {
  baseCommit: string | null
  headCommit: string | null
  headDirty: boolean
  commitCount: number
  commits: Array<{
    sha: string
    subject: string
    date: string | null
    author: string | null
  }>
  files: GitDiffFileStat[]
  totalInsertions: number
  totalDeletions: number
  note?: string
}

export type EvolutionVariantTrack = {
  key: string
  label: string
  modelId: string
  runCount: number
  latestPassRate: number
  latestQuality: number
}

export type EvolutionPoint = {
  runId: string
  createdAt: string
  stage: "qualifying" | "finalists" | "full"
  status: RaceRun["status"]
  datasetName: string
  datasetHash: string | null
  datasetChangedFromPrev: boolean
  gitCommit: string | null
  gitBranch: string | null
  gitCommitMessage: string | null
  gitDirty: boolean
  worktreeHash: string | null
  changedFiles: string[]
  shortLabel: string
  executionMode: "adapter" | "openrouter-direct"
  trials: number
  itemCount: number
  selectedVariantId: string | null
  selectedVariantName: string | null
  selectedModelId: string | null
  gatePassed: boolean
  passRate: number
  qualityScore: number
  passPowerK: number
  avgCostUsd: number | null
  p50LatencyMs: number
  spentUsd: number
  passRateDeltaFromPrev: number | null
  qualityDeltaFromPrev: number | null
  avgCostDeltaFromPrev: number | null
  p50LatencyDeltaFromPrev: number | null
  fixedFromPrev: number
  regressedFromPrev: number
  sharedWithPrev: number
}

export type EvolutionCaseOutcome =
  | "fixed"
  | "regressed"
  | "improved"
  | "degraded"
  | "unchanged"

export type EvolutionCaseDiff = {
  itemId: string
  prompt: string
  scenarioType: ScenarioType
  area: string
  outcome: EvolutionCaseOutcome
  beforePassed: boolean
  afterPassed: boolean
  beforeQuality: number
  afterQuality: number
  qualityDelta: number
  beforeLatencyMs: number
  afterLatencyMs: number
  latencyDeltaMs: number
  beforeCostUsd: number | null
  afterCostUsd: number | null
  costDeltaUsd: number | null
  beforeTools: string[]
  afterTools: string[]
  toolsChanged: boolean
  before: RaceItemResult
  after: RaceItemResult
}

export type EvolutionRunDiff = {
  baseRunId: string
  headRunId: string
  variantKey: string
  baseVariantId: string | null
  headVariantId: string | null
  baseVariantName: string | null
  headVariantName: string | null
  modelId: string | null
  baseCommit: string | null
  headCommit: string | null
  baseCommitMessage: string | null
  headCommitMessage: string | null
  baseDirty: boolean
  headDirty: boolean
  baseCreatedAt: string
  headCreatedAt: string
  datasetChanged: boolean
  comparisonKind: "code-change" | "model-change" | "same-code-rerun" | "mixed"
  confounders: string[]
  baseDatasetName: string
  headDatasetName: string
  sharedItemCount: number
  addedItemIds: string[]
  removedItemIds: string[]
  basePassRate: number
  headPassRate: number
  passRateDelta: number
  baseQuality: number
  headQuality: number
  qualityDelta: number
  qualityCiLow: number | null
  qualityCiHigh: number | null
  baseAvgCostUsd: number | null
  headAvgCostUsd: number | null
  avgCostDelta: number | null
  costDeltaPct: number | null
  baseP50LatencyMs: number
  headP50LatencyMs: number
  p50LatencyDeltaMs: number
  fixedCount: number
  regressedCount: number
  improvedCount: number
  degradedCount: number
  unchangedCount: number
  mcnemarP: number | null
  significant: boolean
  verdict: "improved" | "regressed" | "mixed" | "neutral" | "inconclusive"
  headline: string
  summary: string
  cases: EvolutionCaseDiff[]
  gitRange?: GitRangeSummary | null
}

export type BlindJudgmentItem = {
  blindId: string
  itemId: string
  scenarioType: ScenarioType
  area: string
  prompt: string
  expectedNotes?: string
  answer: string
  toolCallSummary: string[]
  rubric: RubricCheck[]
}

export type HarnessJudgmentSubmission = {
  blindId: string
  checks: Array<{
    id: string
    reasoning: string
    pass: boolean
  }>
}

export type RaceRun = {
  id: string
  stage: "qualifying" | "finalists" | "full"
  parentRunId: string | null
  datasetName: string
  agentId?: string | null
  agentName?: string | null
  status:
    | "running"
    | "awaiting_judge"
    | "completed"
    | "stopped"
    | "budget_exceeded"
    | "failed"
  createdAt: string
  finishedAt: string | null
  budgetUsd: number
  spentUsd: number
  trials: number
  judgeMode?: JudgeMode
  judgeModelId: string | null
  pendingJudgeCount?: number
  reproducibility?: ReproducibilitySnapshot
  variants: RacerVariant[]
  itemIds: string[]
  results: RaceItemResult[]
  summaries: VariantSummary[]
  scenarioWinners: ScenarioWinner[]
  comparisons: StatisticalComparison[]
}

export type OpenRouterModel = {
  id: string
  name: string
  providerSlug: string
  description: string
  contextLength: number
  maxCompletionTokens: number | null
  promptPerMillion: number
  completionPerMillion: number
  cacheReadPerMillion: number | null
  supportsTools: boolean
  supportsReasoning: boolean
  tier: "budget" | "mid" | "frontier"
  created: number
  benchmarkScore?: number | null
  benchmarkDomain?: string | null
  benchmarkSource?: string | null
}

export type HarnessId = "antigravity" | "claude" | "codex" | "gemini"

export type DetectedHarness = {
  id: HarnessId
  name: string
  installed: boolean
  binaryPath: string | null
  mcpCommand: string
}

export const evalTaskSchema = z.object({
  id: z.string().trim().min(1).max(80),
  tenantId: z.string().trim().min(1).max(80).default("local"),
  projectId: z.string().trim().min(1).max(120),
  kind: z
    .enum([
      "onboard",
      "compete",
      "investigate_regression",
      "reevaluate",
      "custom",
    ])
    .default("onboard"),
  objective: z.string().trim().max(1_000).default(""),
  status: z
    .enum([
      "waiting",
      "in_progress",
      "awaiting_approval",
      "running",
      "completed",
      "blocked",
      "failed",
    ])
    .default("waiting"),
  stage: z.string().trim().max(120).default("Waiting for harness"),
  lastUpdate: z.string().trim().max(1_000).default(""),
  harnessName: z.string().trim().max(120).optional(),
  proposalId: z.string().trim().max(120).nullable().default(null),
  runId: z.string().trim().max(120).nullable().default(null),
  error: z.string().trim().max(1_000).nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export type EvalTask = z.infer<typeof evalTaskSchema>

export type McpActivityEntry = {
  id: string
  tool: string
  harnessName: string
  summary: string
  at: string
  uiUrl?: string
}

export type HarnessSession = {
  id: string
  harness: HarnessId
  purpose: "onboard" | "pick-models" | "diagnose"
  status: "running" | "completed" | "failed" | "cancelled"
  startedAt: string
  finishedAt: string | null
  logs: string[]
  error: string | null
}

export const planTierSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(400).default(""),
  currency: z.enum(["USD", "EUR"]).default("EUR"),
  monthlyPrice: z.number().min(0).max(100_000).default(0),
  vatRatePct: z.number().min(0).max(50).default(0),
  expectedQueriesPerMonth: z.number().int().min(1).max(1_000_000).default(100),
  targetAiCogsPct: z.number().min(1).max(100).default(15),
  maxCostPerQueryUsd: z.number().min(0.0001).max(10).optional(),
  minPassRate: z.number().min(0).max(1).default(0.6),
  maxP95LatencyMs: z.number().int().min(500).max(600_000).optional(),
  requireZeroDataRetention: z.boolean().default(false),
  priorityScenarios: z.array(z.enum(SCENARIO_TYPES)).default([]),
})

export type PlanTier = z.infer<typeof planTierSchema>

export type PlanTierCandidateAudit = {
  variantId: string
  variantName: string
  modelId: string
  eligible: boolean
  reasons: string[]
  passRate: number
  qualityScore: number
  avgCostUsd: number | null
  p95LatencyMs: number
  zdrEnabled: boolean
}

export type HybridRouteEntry = {
  scenarioType: ScenarioType
  variantId: string
  variantName: string
  modelId: string
  passRate: number
  qualityScore: number
  avgCostUsd: number | null
}

export type PlanTierRecommendation = {
  tier: PlanTier
  netMonthlyRevenueUsd: number
  monthlyAiBudgetUsd: number
  maxPerQueryBudgetUsd: number
  singleModel: {
    variantId: string
    variantName: string
    modelId: string
    passRate: number
    qualityScore: number
    avgCostUsd: number
    cpstUsd: number | null
    p95LatencyMs: number
    monthlyAiCostUsd: number
    effectiveMarginPct: number | null
    maxSafeMonthlyQueries: number
    zdrEnabled: boolean
    properties: RacerProperties
  } | null
  hybridRouter: {
    routes: HybridRouteEntry[]
    blendedPassRate: number
    blendedQualityScore: number
    blendedCostUsd: number
    monthlyAiCostUsd: number
    savingsVsSinglePct: number
    maxSafeMonthlyQueries: number
  } | null
  fallbackUsed: boolean
  advisory: string
  audits: PlanTierCandidateAudit[]
}

export const PROPOSAL_KINDS = [
  "plan",
  "onboarding",
  "config",
  "dataset",
  "racers",
  "plans",
  "rubric",
] as const

export type ProposalKind = (typeof PROPOSAL_KINDS)[number]

export const configProposalSchema = z.object({
  id: z.string().trim().min(1).max(120),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: z.enum(["pending", "approved", "rejected"]).default("pending"),
  source: z.string().trim().min(1).max(80).default("MCP Harness"),
  kind: z.enum(PROPOSAL_KINDS),
  title: z.string().trim().min(1).max(200),
  summary: z.string().max(2_000).default(""),
  targetFiles: z.array(z.string()).default([]),
  payload: z.record(z.string(), z.unknown()),
  markdownPreview: z.string().default(""),
  rejectionReason: z.string().max(1_000).optional(),
})

export type ConfigProposal = z.infer<typeof configProposalSchema>

export const humanReviewSchema = z.object({
  resultId: z.string().trim().min(1),
  runId: z.string().trim().min(1),
  itemId: z.string().trim().min(1),
  variantId: z.string().trim().min(1),
  verdict: z.enum(["pass", "fail"]).optional(),
  highlighted: z.boolean().default(false),
  failureTags: z.array(z.string().trim().min(1)).default([]),
  notes: z.string().max(2_000).default(""),
  updatedAt: z.string(),
})

export type HumanReview = z.infer<typeof humanReviewSchema>

export type JudgeCalibration = {
  totalReviewed: number
  agreements: number
  agreementRate: number | null
  cohensKappa: number | null
  kappaLabel:
    | "uncalibrated"
    | "poor"
    | "fair"
    | "moderate"
    | "substantial"
    | "almost-perfect"
  tpr: number | null
  tnr: number | null
  falsePositives: number
  falseNegatives: number
  failureTagCounts: Array<{ tag: string; count: number }>
}

export type DecisionBriefExample = {
  resultId: string
  itemId: string
  variantName: string
  modelId: string
  scenarioType: ScenarioType
  promptPreview: string
  answerPreview: string
  qualityScore: number
  passed: boolean
  costUsd: number | null
  latencyMs: number
  reason: string
}

export type DecisionBrief = {
  runId: string
  confidence: "high" | "moderate" | "low" | "inconclusive"
  isInconclusive: boolean
  headline: string
  summary: string
  recommendedVariantId: string | null
  recommendedVariantName: string | null
  recommendedModelId: string | null
  baselineVariantName: string | null
  sampleSize: number
  trials: number
  inconclusiveReasons: string[]
  whatImproved: string[]
  whatRegressed: string[]
  whatRemainsUntested: string[]
  bestExample: DecisionBriefExample | null
  notableFailure: DecisionBriefExample | null
  provenanceBreakdown: Record<CaseProvenance, number>
  privacySummary: {
    providersContacted: string[]
    zdrVariants: string[]
    nonZdrVariants: string[]
  }
}
