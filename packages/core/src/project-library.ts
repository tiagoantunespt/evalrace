import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import {
  parseDatasetItemMarkdown,
  parseGlobalRubricJudgeConfig,
  serializeDatasetItemMarkdown,
  upsertGlobalRubricJudgeConfig,
} from "./markdown-suite.js"
import {
  DEFAULT_OPENROUTER_PROVIDER,
  resolveConfiguredProviders,
} from "./providers.js"
import type {
  AgentTarget,
  AppInventory,
  DatasetItem,
  EvalRaceConfig,
  JudgeMode,
  ModelProviderConfig,
  RaceRun,
  RacerVariant,
  RubricCheck,
  SafetyGateConfig,
  ScenarioType,
  ValidationStatus,
} from "./types.js"
import { getItemValidationStatus } from "./types.js"
import {
  evalRaceDir,
  listDatasets,
  loadAppInventory,
  loadDatasetItems,
  loadGlobalRubric,
  loadWorkspaceConfig,
  sanitizeDatasetSlug,
  saveDatasetItems,
  saveWorkspaceConfig,
  suiteItemFilePath,
  writeDatasetItemMarkdown,
} from "./workspace.js"

export const PROMPTS_SUBDIR = "prompts"
export const EXPERIMENTS_SUBDIR = "experiments"
export const EVAL_PROPERTIES_FILENAME = "eval-properties.json"
const SYNC_STATE_FILENAME = ".library-sync.json"

function sha256Text(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex")
}

function loadLibrarySyncState(repoPath: string): Record<string, string> {
  const filePath = path.join(evalRaceDir(repoPath), SYNC_STATE_FILENAME)
  if (!fs.existsSync(filePath)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"))
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, string>)
      : {}
  } catch {
    return {}
  }
}

function saveLibrarySyncState(
  repoPath: string,
  state: Record<string, string>,
): void {
  const filePath = path.join(evalRaceDir(repoPath), SYNC_STATE_FILENAME)
  writeFileIfChanged(filePath, `${JSON.stringify(state, null, 2)}\n`)
}

export function sanitizeSlug(value: string | undefined | null, fallback: string): string {
  const cleaned = (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.\.+/g, "-")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
  if (!cleaned || cleaned === "." || cleaned === "..") return fallback
  return cleaned
}

/**
 * Inside a repository, the project library lives directly at `.evalrace/`
 * (flat layout: `eval-properties.json`, `project.md`, `rubric.md`,
 * `prompts/<suite>/*.md`, `experiments/<runId>.md`).
 * `tenantId` and `projectId` are stored as metadata inside `eval-properties.json`
 * rather than nested directories on disk.
 */
export function projectLibraryRoot(
  repoPath: string,
  _tenantId?: string,
  _projectId?: string,
): string {
  return evalRaceDir(repoPath)
}

export function resolveActiveTenantAndProject(config: EvalRaceConfig): {
  tenantId: string
  projectId: string
} {
  return {
    tenantId: sanitizeSlug(config.tenantId, "local"),
    projectId: sanitizeSlug(config.projectId || config.projectName, "default"),
  }
}

export type EvalPromptPropertyEntry = {
  promptFile: string
  scenarioType: ScenarioType
  area: string
  suiteKind: "regression" | "capability"
  validationStatus: ValidationStatus
  qualifying: boolean
  mustInclude: string[]
  mustNotInclude: string[]
  mustMatchRegex: string[]
  mustNotMatchRegex: string[]
  expectedTools: string[]
  forbiddenTools: string[]
  maxSteps?: number
  maxLatencyMs?: number
  maxCostUsd?: number
  rubric: RubricCheck[]
}

/**
 * Clean, IDE-editable JSON file containing all Eval properties for a project
 * (models, judge, budgets, safety gates, and per-prompt checks/tools/rubric)
 * while Markdown (.md) files stay cleanly authored by the coding agent harness.
 */
export type EvalPropertiesFile = {
  $comment: string
  version: 1
  tenantId: string
  projectId: string
  projectName: string
  domain: string
  executionMode: "adapter" | "openrouter-direct"
  activeSuite: string
  activeAgentId?: string
  agents?: AgentTarget[]
  defaultProviderId: string
  providers: ModelProviderConfig[]
  judgeMode: JudgeMode
  judgeModelId: string | null
  defaultBudgetUsd: number
  defaultTimeoutMs: number
  defaultConcurrency: number
  safetyGates: SafetyGateConfig
  models: Array<{
    id: string
    name: string
    modelId: string
    providerId?: string
    deploymentName?: string
    enabled: boolean
    isBaseline: boolean
    stripReasoning: boolean
    properties: RacerVariant["properties"]
    notes?: string
  }>
  suites: Record<string, Record<string, EvalPromptPropertyEntry>>
}

export type LibraryFileCategory =
  | "project"
  | "properties"
  | "rubric"
  | "prompt"
  | "experiment"

export type LibraryFileNode = {
  /** Path relative to `.evalrace/` (forward slashes), e.g. `eval-properties.json` or `prompts/smoke/q1.md`. */
  relPath: string
  filename: string
  title: string
  category: LibraryFileCategory
  suiteName?: string
  itemId?: string
  scenarioType?: string
  area?: string
  validationStatus?: "proposed" | "validated"
  runId?: string
  winnerName?: string | null
  winnerQuality?: number | null
  totalCostUsd?: number | null
  modelCount?: number
  promptCount?: number
  gitCommit?: string | null
  createdAt?: string | null
  updatedAt: string
  sizeBytes: number
}

export type ProjectLibraryProject = {
  tenantId: string
  projectId: string
  displayName: string
  domain: string
  rootRelPath: string
  evalPropertiesRelPath: string
  isActive: boolean
  files: {
    overview: LibraryFileNode[]
    promptsBySuite: Record<string, LibraryFileNode[]>
    experiments: LibraryFileNode[]
  }
  counts: {
    prompts: number
    validatedPrompts: number
    proposedPrompts: number
    experiments: number
  }
}

export type ProjectLibraryIndex = {
  activeTenantId: string
  activeProjectId: string
  tenants: Array<{
    tenantId: string
    projects: ProjectLibraryProject[]
  }>
}

function writeFileIfChanged(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath, "utf8")
    if (existing === content) return
  }
  const tmp = `${filePath}.tmp`
  fs.writeFileSync(tmp, content, "utf8")
  fs.renameSync(tmp, filePath)
}

function extractPreservedNotes(existingMarkdown: string | null): string {
  if (!existingMarkdown) return ""
  const match = /\n## Notes\s*\n([\s\S]*)$/i.exec(existingMarkdown)
  return match ? match[1].trim() : ""
}

function formatPctSimple(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—"
  return `${Math.round(n * 1000) / 10}%`
}

function formatUsdSimple(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—"
  if (n < 0.01) return `$${n.toFixed(4)}`
  return `$${n.toFixed(2)}`
}

export function buildEvalPropertiesFile(input: {
  tenantId: string
  projectId: string
  config: EvalRaceConfig
  suitesWithItems: Array<{ name: string; items: DatasetItem[] }>
}): EvalPropertiesFile {
  const { tenantId, projectId, config, suitesWithItems } = input
  const suites: EvalPropertiesFile["suites"] = {}

  for (const suite of suitesWithItems) {
    const suiteSlug = sanitizeDatasetSlug(suite.name)
    const map: Record<string, EvalPromptPropertyEntry> = {}
    for (const item of suite.items) {
      map[item.id] = {
        promptFile: `${PROMPTS_SUBDIR}/${suiteSlug}/${sanitizeDatasetSlug(item.id)}.md`,
        scenarioType: item.scenarioType,
        area: item.area,
        suiteKind: item.suiteKind,
        validationStatus: getItemValidationStatus(item),
        qualifying: item.qualifying,
        mustInclude: item.mustInclude,
        mustNotInclude: item.mustNotInclude,
        mustMatchRegex: item.mustMatchRegex,
        mustNotMatchRegex: item.mustNotMatchRegex,
        expectedTools: item.expectedTools,
        forbiddenTools: item.forbiddenTools ?? [],
        ...(item.maxSteps !== undefined ? { maxSteps: item.maxSteps } : {}),
        ...(item.maxLatencyMs !== undefined
          ? { maxLatencyMs: item.maxLatencyMs }
          : {}),
        ...(item.maxCostUsd !== undefined ? { maxCostUsd: item.maxCostUsd } : {}),
        rubric: item.rubric,
      }
    }
    suites[suiteSlug] = map
  }

  const configuredProviders = resolveConfiguredProviders(config)
  const activeProviderId =
    config.defaultProviderId &&
    configuredProviders.some((p) => p.id === config.defaultProviderId)
      ? config.defaultProviderId
      : (configuredProviders[0]?.id ?? DEFAULT_OPENROUTER_PROVIDER.id)

  return {
    $comment:
      "IDE-friendly Eval properties for this project. Edit providers (OpenRouter, Microsoft Foundry, OpenAI, Anthropic, Google, Ollama, custom gateways), models, safetyGates, judge, or per-prompt checks right in your IDE — EvalRace auto-syncs changes on save.",
    version: 1,
    tenantId,
    projectId,
    projectName: config.projectName,
    domain: config.domain,
    executionMode: config.executionMode,
    activeSuite: config.activeDataset,
    ...(config.activeAgentId ? { activeAgentId: config.activeAgentId } : {}),
    ...(config.agents && config.agents.length > 0
      ? { agents: config.agents }
      : {}),
    defaultProviderId: activeProviderId,
    providers: configuredProviders,
    judgeMode: config.judgeMode ?? "harness",
    judgeModelId: config.judgeModelId ?? null,
    defaultBudgetUsd: config.defaultBudgetUsd,
    defaultTimeoutMs: config.defaultTimeoutMs,
    defaultConcurrency: config.defaultConcurrency,
    safetyGates: config.safetyGates,
    models: config.racers.map((r) => ({
      id: r.id,
      name: r.name,
      modelId: r.modelId,
      ...(r.providerId ? { providerId: r.providerId } : {}),
      ...(r.deploymentName ? { deploymentName: r.deploymentName } : {}),
      enabled: r.enabled,
      isBaseline: r.isBaseline,
      stripReasoning: r.stripReasoning,
      properties: r.properties,
      ...(r.notes ? { notes: r.notes } : {}),
    })),
    suites,
  }
}

/**
 * If the developer edited `eval-properties.json` directly in their IDE since
 * EvalRace last generated it (detected reliably via SHA-256 content hash,
 * immune to filesystem mtime drift), apply those property updates cleanly back
 * to workspace config & prompt suites before regenerating mirrors.
 */
function importIdeEditsFromEvalProperties(
  repoPath: string,
  propsFilePath: string,
  syncKey: string,
  config: EvalRaceConfig,
): {
  config: EvalRaceConfig
  imported: boolean
  preserveRawPropsFile: boolean
} {
  if (!fs.existsSync(propsFilePath)) {
    return { config, imported: false, preserveRawPropsFile: false }
  }

  const raw = fs.readFileSync(propsFilePath, "utf8")
  const currentHash = sha256Text(raw)
  const syncState = loadLibrarySyncState(repoPath)
  const lastWrittenHash = syncState[syncKey]
  if (!lastWrittenHash || currentHash === lastWrittenHash) {
    return { config, imported: false, preserveRawPropsFile: false }
  }

  try {
    const parsed = JSON.parse(raw) as Partial<EvalPropertiesFile>
    if (parsed.version !== 1) {
      return { config, imported: false, preserveRawPropsFile: false }
    }

    // Apply workspace-level eval properties safely
    const nextConfig = saveWorkspaceConfig(repoPath, {
      ...config,
      ...(typeof parsed.projectName === "string" && parsed.projectName.trim()
        ? { projectName: parsed.projectName.trim() }
        : {}),
      ...(typeof parsed.domain === "string" && parsed.domain.trim()
        ? { domain: parsed.domain.trim() }
        : {}),
      ...(parsed.executionMode === "adapter" ||
      parsed.executionMode === "openrouter-direct"
        ? { executionMode: parsed.executionMode }
        : {}),
      ...(typeof parsed.activeSuite === "string" && parsed.activeSuite.trim()
        ? { activeDataset: sanitizeDatasetSlug(parsed.activeSuite) }
        : {}),
      ...(Array.isArray(parsed.agents) ? { agents: parsed.agents } : {}),
      ...(typeof parsed.activeAgentId === "string"
        ? { activeAgentId: parsed.activeAgentId.trim() || undefined }
        : {}),
      ...(Array.isArray(parsed.providers) && parsed.providers.length > 0
        ? { providers: parsed.providers }
        : {}),
      ...(typeof parsed.defaultProviderId === "string" &&
      parsed.defaultProviderId.trim()
        ? { defaultProviderId: parsed.defaultProviderId.trim() }
        : {}),
      ...(parsed.judgeMode === "harness" || parsed.judgeMode === "api"
        ? { judgeMode: parsed.judgeMode }
        : {}),
      ...(parsed.judgeModelId !== undefined
        ? {
            judgeModelId:
              typeof parsed.judgeModelId === "string" &&
              parsed.judgeModelId.trim()
                ? parsed.judgeModelId.trim()
                : undefined,
          }
        : {}),
      ...(typeof parsed.defaultBudgetUsd === "number" &&
      parsed.defaultBudgetUsd > 0
        ? { defaultBudgetUsd: parsed.defaultBudgetUsd }
        : {}),
      ...(typeof parsed.defaultTimeoutMs === "number" &&
      parsed.defaultTimeoutMs >= 5_000
        ? { defaultTimeoutMs: parsed.defaultTimeoutMs }
        : {}),
      ...(typeof parsed.defaultConcurrency === "number" &&
      parsed.defaultConcurrency >= 1
        ? { defaultConcurrency: Math.round(parsed.defaultConcurrency) }
        : {}),
      ...(parsed.safetyGates ? { safetyGates: parsed.safetyGates } : {}),
      ...(Array.isArray(parsed.models) && parsed.models.length > 0
        ? {
            racers: parsed.models.map((m) => ({
              id: m.id,
              name: m.name,
              modelId: m.modelId,
              ...(m.providerId ? { providerId: m.providerId } : {}),
              ...(m.deploymentName ? { deploymentName: m.deploymentName } : {}),
              enabled: m.enabled ?? true,
              isBaseline: m.isBaseline ?? false,
              stripReasoning: m.stripReasoning ?? false,
              properties: m.properties ?? {},
              ...(m.notes ? { notes: m.notes } : {}),
            })),
          }
        : {}),
    })

    // Apply per-prompt eval properties back into suite .md frontmatter
    if (parsed.suites && typeof parsed.suites === "object") {
      for (const [suiteSlug, promptPropsMap] of Object.entries(parsed.suites)) {
        if (!promptPropsMap || typeof promptPropsMap !== "object") continue
        const existingItems = loadDatasetItems(repoPath, suiteSlug)
        if (existingItems.length === 0) continue

        let changed = false
        const updatedItems = existingItems.map((item) => {
          const patch = promptPropsMap[item.id]
          if (!patch) return item
          changed = true
          const vStatus: ValidationStatus =
            patch.validationStatus === "validated" ||
            patch.validationStatus === "proposed"
              ? patch.validationStatus
              : getItemValidationStatus(item)
          return {
            ...item,
            scenarioType: patch.scenarioType ?? item.scenarioType,
            area: patch.area ?? item.area,
            suiteKind: patch.suiteKind ?? item.suiteKind,
            validationStatus: vStatus,
            approved: vStatus === "validated",
            qualifying:
              typeof patch.qualifying === "boolean"
                ? patch.qualifying
                : item.qualifying,
            mustInclude: Array.isArray(patch.mustInclude)
              ? patch.mustInclude
              : item.mustInclude,
            mustNotInclude: Array.isArray(patch.mustNotInclude)
              ? patch.mustNotInclude
              : item.mustNotInclude,
            mustMatchRegex: Array.isArray(patch.mustMatchRegex)
              ? patch.mustMatchRegex
              : item.mustMatchRegex,
            mustNotMatchRegex: Array.isArray(patch.mustNotMatchRegex)
              ? patch.mustNotMatchRegex
              : item.mustNotMatchRegex,
            expectedTools: Array.isArray(patch.expectedTools)
              ? patch.expectedTools
              : item.expectedTools,
            forbiddenTools: Array.isArray(patch.forbiddenTools)
              ? patch.forbiddenTools
              : item.forbiddenTools,
            maxSteps: "maxSteps" in patch ? patch.maxSteps : undefined,
            maxLatencyMs:
              "maxLatencyMs" in patch ? patch.maxLatencyMs : undefined,
            maxCostUsd: "maxCostUsd" in patch ? patch.maxCostUsd : undefined,
            rubric: Array.isArray(patch.rubric) ? patch.rubric : item.rubric,
          }
        })
        if (changed) {
          saveDatasetItems(repoPath, suiteSlug, updatedItems)
        }
      }
    }

    return { config: nextConfig, imported: true, preserveRawPropsFile: false }
  } catch {
    // Do NOT overwrite the developer's file if they saved mid-edit with invalid JSON!
    return { config, imported: false, preserveRawPropsFile: true }
  }
}

export function renderProjectOverviewMarkdown(input: {
  tenantId: string
  projectId: string
  config: EvalRaceConfig
  inventory: AppInventory | null
  datasetCounts: Array<{ name: string; count: number }>
  experimentCount: number
  existingNotes?: string
}): string {
  const {
    tenantId,
    projectId,
    config,
    inventory,
    datasetCounts,
    experimentCount,
    existingNotes,
  } = input

  const lines: string[] = [
    "---",
    `tenantId: ${tenantId}`,
    `projectId: ${projectId}`,
    `projectName: "${config.projectName.replace(/"/g, '\\"')}"`,
    `domain: ${config.domain}`,
    `executionMode: ${config.executionMode}`,
    `activeSuite: ${config.activeDataset}`,
    `experimentCount: ${experimentCount}`,
    "---",
    "",
    `# ${config.projectName}`,
    "",
    inventory?.summary
      ? inventory.summary
      : `EvalRace workspace for **${config.projectName}** (\`${tenantId}/${projectId}\`, domain: \`${config.domain}\`).`,
    "",
    "## Setup At a Glance",
    "",
    `- **Tenant / Project:** \`${tenantId}\` / \`${projectId}\``,
    `- **Evaluation Mode:** ${config.executionMode === "adapter" ? "Real Application Agent + Tools" : "Direct Model API"}`,
    `- **Model Sources:** ${resolveConfiguredProviders(config).map((p) => `${p.name} (\`${p.kind}\`)`).join(", ")}`,
    `- **Active Prompt Suite:** \`${config.activeDataset}\``,
    `- **Eval Properties JSON (IDE-editable):** \`${EVAL_PROPERTIES_FILENAME}\``,
    `- **Configured Models:** ${config.racers.filter((r) => r.enabled).length} enabled (${config.racers.map((r) => r.name).join(", ") || "none yet"})`,
    `- **Judge:** ${config.judgeMode === "api" && config.judgeModelId ? `External API (\`${config.judgeModelId}\`)` : "Coding Agent Harness (default — independent blind judge)"}`,
    `- **Saved Experiments:** ${experimentCount}`,
    "",
  ]

  if (datasetCounts.length > 0) {
    lines.push("## Prompt Suites", "")
    for (const ds of datasetCounts) {
      lines.push(`- \`prompts/${ds.name}/\` — ${ds.count} prompt${ds.count === 1 ? "" : "s"}`)
    }
    lines.push("")
  }

  if (inventory && inventory.aiFeatures.length > 0) {
    lines.push("## Discovered AI Features", "")
    for (const f of inventory.aiFeatures) {
      lines.push(`- **${f.name}** (${f.priority})${f.entrypoint ? ` — \`${f.entrypoint}\`` : ""}`)
      if (f.description) lines.push(`  - ${f.description}`)
    }
    lines.push("")
  }

  if (inventory && inventory.criticalUserOperations.length > 0) {
    lines.push("## Critical User Operations", "")
    for (const op of inventory.criticalUserOperations) {
      lines.push(`- ${op}`)
    }
    lines.push("")
  }

  lines.push("## Notes", "")
  lines.push(
    existingNotes && existingNotes.length > 0
      ? existingNotes
      : "Ask your coding agent harness to update this overview or project prompts whenever your app changes.",
  )
  lines.push("")

  return lines.join("\n")
}

export function renderExperimentMarkdown(input: {
  tenantId: string
  projectId: string
  run: RaceRun
  existingNotes?: string
}): string {
  const { tenantId, projectId, run, existingNotes } = input
  const sorted = [...run.summaries].sort((a, b) => {
    if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
    return b.qualityScore - a.qualityScore || b.passRate - a.passRate
  })
  const top = sorted[0] ?? null
  const commit = run.reproducibility?.gitCommit ?? null

  const lines: string[] = [
    "---",
    `runId: ${run.id}`,
    `tenantId: ${tenantId}`,
    `projectId: ${projectId}`,
    `suite: ${run.datasetName}`,
    `stage: ${run.stage}`,
    `status: ${run.status}`,
    `createdAt: ${run.createdAt}`,
    `executionMode: ${run.reproducibility?.executionMode ?? "openrouter-direct"}`,
    `gitCommit: ${commit ?? "none"}`,
    `trials: ${run.trials}`,
    `promptCount: ${run.itemIds.length}`,
    `modelCount: ${run.variants.length}`,
    `totalCostUsd: ${run.spentUsd}`,
    `judgeMode: ${run.judgeMode ?? (run.judgeModelId ? "api" : "harness")}`,
    `judgeModelId: ${run.judgeModelId ?? (run.judgeMode === "api" ? "none" : "harness")}`,
    `winnerModel: "${(top?.variantName ?? "Pending").replace(/"/g, '\\"')}"`,
    `winnerModelId: ${top?.modelId ?? "none"}`,
    `winnerQuality: ${top ? Math.round(top.qualityScore * 1000) / 10 : 0}`,
    "---",
    "",
    `# Experiment: ${run.datasetName} (${run.stage})`,
    "",
    `- **Run ID:** \`${run.id}\``,
    `- **Date:** ${run.createdAt}`,
    `- **Mode:** ${run.reproducibility?.executionMode === "adapter" ? "Real Agent + Tools" : "Direct OpenRouter"}`,
    `- **Git Commit:** ${commit ? `\`${commit}\`${run.reproducibility?.gitDirty ? " *(uncommitted edits)*" : ""}` : "—"}`,
    `- **Total Spend:** ${formatUsdSimple(run.spentUsd)} across ${run.results.length} answers (${run.itemIds.length} prompts × ${run.variants.length} models)`,
    `- **Top Model:** ${top ? `**${top.variantName}** (\`${top.modelId}\`) — ${formatPctSimple(top.qualityScore)} quality, ${top.passedCount}/${top.itemsCompleted} passed${top.gatePassed ? "" : ` *(Safety Gate: ${top.gateReasons.join(", ")})*`}` : "Pending"}`,
    "",
    "## Model Standings",
    "",
    "| Rank | Model | Passed | Quality | Typical Speed | Avg Tools | Safety Gate |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ]

  sorted.forEach((s, idx) => {
    const speed = s.p50LatencyMs > 0 ? `${(s.p50LatencyMs / 1000).toFixed(1)}s` : "—"
    const gate = s.gatePassed
      ? "Pass"
      : `Fail (${s.gateReasons.join(", ") || "safety"})`
    lines.push(
      `| #${idx + 1} | **${s.variantName}** (\`${s.modelId}\`) | ${s.passedCount}/${s.itemsCompleted} | ${formatPctSimple(s.qualityScore)} | ${speed} | ${s.avgToolCalls.toFixed(1)} | ${gate} |`,
    )
  })
  lines.push("")

  if (run.scenarioWinners.length > 0) {
    lines.push("## Winners by Task Type", "")
    for (const sw of run.scenarioWinners) {
      lines.push(
        `- **${sw.scenarioType}** (${sw.itemCount} prompt${sw.itemCount === 1 ? "" : "s"}): **${sw.winnerVariantName ?? "—"}** — ${formatPctSimple(sw.winnerQuality)} quality${sw.runnerUpVariantName ? ` *(runner-up: ${sw.runnerUpVariantName})*` : ""}`,
      )
    }
    lines.push("")
  }

  lines.push("## Evaluated Models & Properties", "")
  for (const v of run.variants) {
    const propNotes: string[] = []
    if (v.isBaseline) propNotes.push("baseline")
    if (v.properties.reasoning?.effort) {
      propNotes.push(`reasoning=${v.properties.reasoning.effort}`)
    }
    if (v.properties.provider?.zdr) propNotes.push("ZDR")
    if (v.notes) propNotes.push(v.notes)
    lines.push(
      `- **${v.name}** (\`${v.modelId}\`)${propNotes.length ? ` — ${propNotes.join(" · ")}` : ""}`,
    )
  }
  lines.push("")

  lines.push("## Notes", "")
  lines.push(
    existingNotes && existingNotes.length > 0
      ? existingNotes
      : "Experiment summary generated automatically by EvalRace.",
  )
  lines.push("")

  return lines.join("\n")
}

/**
 * Synchronizes active workspace prompts, rubric, `eval-properties.json`,
 * project overview, and experiment runs directly inside `.evalrace/`
 * (flat repo-native layout — no redundant `tenants/<id>/projects/<id>/` nesting).
 */
export function syncProjectLibrary(
  repoPath: string,
  runs: RaceRun[],
): { tenantId: string; projectId: string; rootDir: string } {
  let config = loadWorkspaceConfig(repoPath)
  const { tenantId, projectId } = resolveActiveTenantAndProject(config)
  const rootDir = projectLibraryRoot(repoPath)
  const promptsDir = path.join(rootDir, PROMPTS_SUBDIR)
  const experimentsDir = path.join(rootDir, EXPERIMENTS_SUBDIR)
  const propsPath = path.join(rootDir, EVAL_PROPERTIES_FILENAME)

  fs.mkdirSync(promptsDir, { recursive: true })
  fs.mkdirSync(experimentsDir, { recursive: true })

  // 0a. If user or harness edited `.evalrace/rubric.md` frontmatter (judgeMode / judgeModelId), absorb first
  const rubricPath = path.join(rootDir, "rubric.md")
  const rubricSyncKey = "rubric.md"
  if (fs.existsSync(rubricPath)) {
    const rubricRaw = fs.readFileSync(rubricPath, "utf8")
    const rubricHash = sha256Text(rubricRaw)
    const syncState = loadLibrarySyncState(repoPath)
    if (syncState[rubricSyncKey] && syncState[rubricSyncKey] !== rubricHash) {
      const judgeCfg = parseGlobalRubricJudgeConfig(rubricRaw)
      if (
        judgeCfg.judgeMode !== undefined ||
        judgeCfg.judgeModelId !== undefined
      ) {
        config = saveWorkspaceConfig(repoPath, {
          ...config,
          ...(judgeCfg.judgeMode ? { judgeMode: judgeCfg.judgeMode } : {}),
          ...(judgeCfg.judgeModelId !== undefined
            ? { judgeModelId: judgeCfg.judgeModelId || undefined }
            : {}),
        })
      }
    }
  }

  // 0b. If user edited `.evalrace/eval-properties.json` directly in their IDE, absorb those updates
  const syncKey = EVAL_PROPERTIES_FILENAME
  const ideImport = importIdeEditsFromEvalProperties(
    repoPath,
    propsPath,
    syncKey,
    config,
  )
  config = ideImport.config
  const inventory = loadAppInventory(repoPath)

  // 1. Ensure `.evalrace/rubric.md` exists and carries synchronized YAML frontmatter judge settings
  const rubricContent = upsertGlobalRubricJudgeConfig(
    loadGlobalRubric(repoPath),
    {
      judgeMode: config.judgeMode ?? "harness",
      judgeModelId: config.judgeModelId ?? null,
    },
  )
  writeFileIfChanged(rubricPath, rubricContent)
  {
    const syncState = loadLibrarySyncState(repoPath)
    const nextRubricHash = sha256Text(rubricContent)
    if (syncState[rubricSyncKey] !== nextRubricHash) {
      syncState[rubricSyncKey] = nextRubricHash
      saveLibrarySyncState(repoPath, syncState)
    }
  }

  // 2. Ensure every suite's .md prompt files live canonically under `.evalrace/prompts/<suite>/<item>.md`
  const datasets = listDatasets(repoPath)
  const datasetCounts: Array<{ name: string; count: number }> = []
  const suitesWithItems: Array<{ name: string; items: DatasetItem[] }> = []

  for (const ds of datasets) {
    const suiteSlug = sanitizeDatasetSlug(ds.name)
    const items = loadDatasetItems(repoPath, ds.name)
    datasetCounts.push({ name: suiteSlug, count: items.length })
    suitesWithItems.push({ name: suiteSlug, items })
    const targetSuiteDir = path.join(promptsDir, suiteSlug)
    fs.mkdirSync(targetSuiteDir, { recursive: true })

    for (const item of items) {
      const filename = `${sanitizeDatasetSlug(item.id)}.md`
      const targetPath = path.join(targetSuiteDir, filename)
      if (!fs.existsSync(targetPath)) {
        const sourcePath = suiteItemFilePath(repoPath, ds.name, item.id)
        const md = fs.existsSync(sourcePath)
          ? fs.readFileSync(sourcePath, "utf8")
          : serializeDatasetItemMarkdown(item)
        writeFileIfChanged(targetPath, md)
      }
    }
  }

  // 3. Write clean IDE-editable `.evalrace/eval-properties.json` containing ALL Eval properties
  if (!ideImport.preserveRawPropsFile) {
    const evalPropsObj = buildEvalPropertiesFile({
      tenantId,
      projectId,
      config,
      suitesWithItems,
    })
    const evalPropsJson = `${JSON.stringify(evalPropsObj, null, 2)}\n`
    writeFileIfChanged(propsPath, evalPropsJson)
    const syncState = loadLibrarySyncState(repoPath)
    const nextHash = sha256Text(evalPropsJson)
    if (syncState[syncKey] !== nextHash) {
      syncState[syncKey] = nextHash
      saveLibrarySyncState(repoPath, syncState)
    }
  }

  // 4. Sync every experiment run into `.evalrace/experiments/<runId>.md` (preserving ## Notes)
  for (const run of runs) {
    const filename = `${sanitizeDatasetSlug(run.id)}.md`
    const expPath = path.join(experimentsDir, filename)
    const existing = fs.existsSync(expPath) ? fs.readFileSync(expPath, "utf8") : null
    const existingNotes = extractPreservedNotes(existing)
    const md = renderExperimentMarkdown({
      tenantId,
      projectId,
      run,
      existingNotes,
    })
    writeFileIfChanged(expPath, md)
  }

  // 5. Sync `.evalrace/project.md` overview (preserving ## Notes)
  const projectMdPath = path.join(rootDir, "project.md")
  const existingProjectMd = fs.existsSync(projectMdPath)
    ? fs.readFileSync(projectMdPath, "utf8")
    : null
  const projectMd = renderProjectOverviewMarkdown({
    tenantId,
    projectId,
    config,
    inventory,
    datasetCounts,
    experimentCount: runs.length,
    existingNotes: extractPreservedNotes(existingProjectMd),
  })
  writeFileIfChanged(projectMdPath, projectMd)

  return { tenantId, projectId, rootDir }
}

function parseSimpleFrontmatter(raw: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)
  if (!match) return {}
  const out: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":")
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    let val = line.slice(idx + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

function toPosixRel(root: string, filePath: string): string {
  return path.relative(root, filePath).split(path.sep).join("/")
}

/** Lists the repository's `.evalrace/` project files (`eval-properties.json`, `.md` overviews, prompts, and experiments). */
export function listProjectLibrary(
  repoPath: string,
  runs: RaceRun[],
): ProjectLibraryIndex {
  const { tenantId: activeTenantId, projectId: activeProjectId, rootDir } =
    syncProjectLibrary(repoPath, runs)
  const config = loadWorkspaceConfig(repoPath)

  if (!fs.existsSync(rootDir)) {
    return { activeTenantId, activeProjectId, tenants: [] }
  }

  const overview: LibraryFileNode[] = []
  let displayName = config.projectName || activeProjectId
  let domain = config.domain || "general"

  // 1. project.md
  const projectMdPath = path.join(rootDir, "project.md")
  if (fs.existsSync(projectMdPath)) {
    const stat = fs.statSync(projectMdPath)
    const raw = fs.readFileSync(projectMdPath, "utf8")
    const fm = parseSimpleFrontmatter(raw)
    if (fm.projectName) displayName = fm.projectName
    if (fm.domain) domain = fm.domain
    overview.push({
      relPath: toPosixRel(rootDir, projectMdPath),
      filename: "project.md",
      title: `${displayName} Overview`,
      category: "project",
      updatedAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
    })
  }

  // 2. eval-properties.json (IDE-editable Eval Properties)
  const propsPath = path.join(rootDir, EVAL_PROPERTIES_FILENAME)
  if (fs.existsSync(propsPath)) {
    const stat = fs.statSync(propsPath)
    overview.push({
      relPath: toPosixRel(rootDir, propsPath),
      filename: EVAL_PROPERTIES_FILENAME,
      title: "Eval Properties (JSON)",
      category: "properties",
      updatedAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
    })
  }

  // 3. rubric.md
  const rubricPath = path.join(rootDir, "rubric.md")
  if (fs.existsSync(rubricPath)) {
    const stat = fs.statSync(rubricPath)
    overview.push({
      relPath: toPosixRel(rootDir, rubricPath),
      filename: "rubric.md",
      title: "Global Grading Rubric",
      category: "rubric",
      updatedAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
    })
  }

  // Prompts grouped by suite under `.evalrace/prompts/<suite>/*.md`
  const promptsBySuite: Record<string, LibraryFileNode[]> = {}
  let promptCount = 0
  let validatedPrompts = 0
  let proposedPrompts = 0
  const promptsRoot = path.join(rootDir, PROMPTS_SUBDIR)
  if (fs.existsSync(promptsRoot)) {
    const suites = fs
      .readdirSync(promptsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
    for (const suiteName of suites) {
      const sDir = path.join(promptsRoot, suiteName)
      const nodes: LibraryFileNode[] = []
      const mdFiles = fs
        .readdirSync(sDir)
        .filter((f) => f.endsWith(".md"))
        .sort()
      for (const filename of mdFiles) {
        const fp = path.join(sDir, filename)
        const stat = fs.statSync(fp)
        const raw = fs.readFileSync(fp, "utf8")
        let parsedItem: DatasetItem | null = null
        try {
          parsedItem = parseDatasetItemMarkdown(raw)
        } catch {
          parsedItem = null
        }
        const vStatus = parsedItem
          ? getItemValidationStatus(parsedItem)
          : "proposed"
        promptCount += 1
        if (vStatus === "validated") validatedPrompts += 1
        else proposedPrompts += 1

        nodes.push({
          relPath: toPosixRel(rootDir, fp),
          filename,
          title: parsedItem?.id ?? filename.replace(/\.md$/i, ""),
          category: "prompt",
          suiteName,
          itemId: parsedItem?.id ?? filename.replace(/\.md$/i, ""),
          scenarioType: parsedItem?.scenarioType ?? "analysis",
          area: parsedItem?.area ?? "general",
          validationStatus: vStatus,
          updatedAt: stat.mtime.toISOString(),
          sizeBytes: stat.size,
        })
      }
      if (nodes.length > 0) promptsBySuite[suiteName] = nodes
    }
  }

  // Experiments (.md) under `.evalrace/experiments/*.md`
  const experiments: LibraryFileNode[] = []
  const expRoot = path.join(rootDir, EXPERIMENTS_SUBDIR)
  if (fs.existsSync(expRoot)) {
    const mdFiles = fs
      .readdirSync(expRoot)
      .filter((f) => f.endsWith(".md"))
      .sort()
    for (const filename of mdFiles) {
      const fp = path.join(expRoot, filename)
      const stat = fs.statSync(fp)
      const raw = fs.readFileSync(fp, "utf8")
      const fm = parseSimpleFrontmatter(raw)
      const qualityNum = fm.winnerQuality ? Number(fm.winnerQuality) / 100 : null
      const costNum = fm.totalCostUsd ? Number(fm.totalCostUsd) : null
      experiments.push({
        relPath: toPosixRel(rootDir, fp),
        filename,
        title: fm.suite
          ? `${fm.suite} (${fm.stage || "run"})`
          : filename.replace(/\.md$/i, ""),
        category: "experiment",
        suiteName: fm.suite || undefined,
        runId: fm.runId || filename.replace(/\.md$/i, ""),
        winnerName: fm.winnerModel || null,
        winnerQuality:
          qualityNum !== null && Number.isFinite(qualityNum) ? qualityNum : null,
        totalCostUsd:
          costNum !== null && Number.isFinite(costNum) ? costNum : null,
        modelCount: fm.modelCount ? Number(fm.modelCount) : undefined,
        promptCount: fm.promptCount ? Number(fm.promptCount) : undefined,
        gitCommit: fm.gitCommit && fm.gitCommit !== "none" ? fm.gitCommit : null,
        createdAt: fm.createdAt || stat.mtime.toISOString(),
        updatedAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
      })
    }
    experiments.sort((a, b) =>
      (b.createdAt ?? b.updatedAt).localeCompare(a.createdAt ?? a.updatedAt),
    )
  }

  const project: ProjectLibraryProject = {
    tenantId: activeTenantId,
    projectId: activeProjectId,
    displayName,
    domain,
    rootRelPath: "",
    evalPropertiesRelPath: EVAL_PROPERTIES_FILENAME,
    isActive: true,
    files: {
      overview,
      promptsBySuite,
      experiments,
    },
    counts: {
      prompts: promptCount,
      validatedPrompts,
      proposedPrompts,
      experiments: experiments.length,
    },
  }

  return {
    activeTenantId,
    activeProjectId,
    tenants: [{ tenantId: activeTenantId, projects: [project] }],
  }
}

function normalizeLibraryRelPath(relPath: string): string {
  const cleaned = relPath.replace(/^\/+/, "").replace(/\\/g, "/")
  // Gracefully strip legacy `<tenant>/projects/<project>/` prefix from cached browser tabs
  const legacyMatch = /^[^/]+\/projects\/[^/]+\/(.+)$/.exec(cleaned)
  return legacyMatch ? legacyMatch[1] : cleaned
}

function resolveSafeLibraryPath(repoPath: string, relPath: string): string {
  const root = path.resolve(evalRaceDir(repoPath))
  const normalized = normalizeLibraryRelPath(relPath)
  const lower = normalized.toLowerCase()
  const isAllowed =
    lower === EVAL_PROPERTIES_FILENAME ||
    lower === "project.md" ||
    lower === "rubric.md" ||
    ((lower.startsWith(`${PROMPTS_SUBDIR}/`) ||
      lower.startsWith(`${EXPERIMENTS_SUBDIR}/`)) &&
      lower.endsWith(".md"))
  if (!isAllowed) {
    throw new Error(
      "Only project.md, rubric.md, eval-properties.json, prompts/**/*.md, and experiments/*.md can be read in the Project Library.",
    )
  }
  const abs = path.resolve(root, normalized)
  if (!abs.startsWith(root + path.sep)) {
    throw new Error("Invalid file path outside .evalrace/.")
  }
  return abs
}

export type LibraryFileContent = {
  relPath: string
  filename: string
  category: LibraryFileCategory
  /** Raw file text (Markdown for .md files, formatted JSON for eval-properties.json). */
  markdown: string
  frontmatter: Record<string, string>
  parsedPrompt: DatasetItem | null
  parsedProperties: EvalPropertiesFile | null
  runId: string | null
  suiteName: string | null
  updatedAt: string
}

export function readProjectMarkdownFile(
  repoPath: string,
  relPath: string,
): LibraryFileContent {
  const normalized = normalizeLibraryRelPath(relPath)
  const abs = resolveSafeLibraryPath(repoPath, normalized)
  if (!fs.existsSync(abs)) {
    throw new Error(`Project file not found: ${normalized}`)
  }
  const stat = fs.statSync(abs)
  const raw = fs.readFileSync(abs, "utf8")
  const parts = normalized.split("/")
  const filename = parts[parts.length - 1] ?? "file.md"

  let category: LibraryFileCategory = "project"
  let suiteName: string | null = null
  let parsedPrompt: DatasetItem | null = null
  let parsedProperties: EvalPropertiesFile | null = null
  let runId: string | null = null
  const frontmatter = filename.endsWith(".md") ? parseSimpleFrontmatter(raw) : {}

  if (filename === EVAL_PROPERTIES_FILENAME) {
    category = "properties"
    try {
      parsedProperties = JSON.parse(raw) as EvalPropertiesFile
    } catch {
      parsedProperties = null
    }
  } else if (parts.includes(PROMPTS_SUBDIR)) {
    category = "prompt"
    const pIdx = parts.indexOf(PROMPTS_SUBDIR)
    suiteName = parts[pIdx + 1] ?? null
    try {
      parsedPrompt = parseDatasetItemMarkdown(raw)
    } catch {
      parsedPrompt = null
    }
  } else if (parts.includes(EXPERIMENTS_SUBDIR)) {
    category = "experiment"
    runId = frontmatter.runId ?? filename.replace(/\.md$/i, "")
    suiteName = frontmatter.suite ?? null
  } else if (filename === "rubric.md") {
    category = "rubric"
  }

  return {
    relPath: normalized,
    filename,
    category,
    markdown: raw,
    frontmatter,
    parsedPrompt,
    parsedProperties,
    runId,
    suiteName,
    updatedAt: stat.mtime.toISOString(),
  }
}

/**
 * Lightweight human-governance helper: toggles Proposed <-> Validated on a
 * prompt file without exposing raw Markdown editing in the web UI.
 */
export function setProjectPromptValidation(
  repoPath: string,
  relPath: string,
  validationStatus: ValidationStatus,
  runs: RaceRun[],
): LibraryFileContent {
  const file = readProjectMarkdownFile(repoPath, relPath)
  if (file.category !== "prompt" || !file.parsedPrompt || !file.suiteName) {
    throw new Error("Validation status can only be toggled on prompt .md files.")
  }
  const updatedItem: DatasetItem = {
    ...file.parsedPrompt,
    validationStatus,
    approved: validationStatus === "validated",
  }
  const nextMd = serializeDatasetItemMarkdown(updatedItem)
  writeDatasetItemMarkdown(repoPath, file.suiteName, updatedItem.id, nextMd)
  syncProjectLibrary(repoPath, runs)
  return readProjectMarkdownFile(repoPath, relPath)
}
