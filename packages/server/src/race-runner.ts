import crypto from "node:crypto"
import path from "node:path"

import {
  buildBlindJudgmentQueue,
  buildHarnessJudgeOutcome,
  computeRaceAnalytics,
  computeReproducibilitySnapshot,
  defaultAuthStyleForKind,
  estimateModelCostUsd,
  evaluateDeterministicLayer,
  fetchOpenRouterCatalog,
  finalizeItemGrade,
  getItemValidationStatus,
  loadAppInventory,
  loadDatasetItems,
  loadWorkspaceConfig,
  readRepoEnvSecret,
  resolveProviderApiKey,
  resolveProviderForVariant,
  resolveWorkspaceAgents,
  runBinaryLlmJudge,
  runCustomVerifier,
  runProviderDirectChat,
  runStdioAdapter,
  syncProjectLibrary,
  type AdapterEvent,
  type BlindJudgmentItem,
  type DatasetItem,
  type EvalRaceConfig,
  type HarnessJudgmentSubmission,
  type JudgeMode,
  type OpenRouterModel,
  type RaceItemResult,
  type RaceRun,
  type RacerVariant,
  type ToolTraceEntry,
} from "@evalrace/core"

import type { EvalRaceDatabase } from "./db.js"
import type { EvalRaceEventBus } from "./event-bus.js"

export type StartRaceOptions = {
  agentId?: string
  datasetName?: string
  stage?: "qualifying" | "finalists" | "full"
  parentRunId?: string | null
  variantIds?: string[]
  itemIds?: string[]
  trials?: number
  budgetUsd?: number
  concurrency?: number
  judgeMode?: JudgeMode
  judgeModelId?: string | null
  useCache?: boolean
  /** When true, runs strictly human-validated regression tests (excludes unvalidated Proposed drafts). */
  validatedOnly?: boolean
}

function buildResponseCacheKey(input: {
  agentId?: string | null
  executionMode: string
  adapterCommand?: string
  gitCommit?: string | null
  worktreeHash?: string | null
  systemPrompt?: string
  providerId?: string
  providerKind?: string
  providerBaseUrl?: string
  variant: RacerVariant
  prompt: string
  trial: number
}): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        agentId: input.agentId ?? "",
        executionMode: input.executionMode,
        adapterCommand: input.adapterCommand ?? "",
        // In real-agent adapter mode, bust the response cache whenever repo code changes
        // (new git commit OR dirty working tree edits) so evolution runs always reflect fresh code!
        gitCommit:
          input.executionMode === "adapter" ? (input.gitCommit ?? "") : "",
        worktreeHash:
          input.executionMode === "adapter" ? (input.worktreeHash ?? "") : "",
        systemPrompt:
          input.variant.systemPromptOverride?.trim() ||
          input.systemPrompt ||
          "",
        providerId: input.providerId ?? "",
        providerKind: input.providerKind ?? "",
        providerBaseUrl: input.providerBaseUrl ?? "",
        modelId: input.variant.modelId,
        deploymentName: input.variant.deploymentName ?? "",
        stripReasoning: input.variant.stripReasoning,
        properties: input.variant.properties,
        customConfig: input.variant.customConfig ?? null,
        prompt: input.prompt,
        trial: input.trial,
      }),
    )
    .digest("hex")
}

function resolveOpenRouterApiKey(
  repoPath: string,
  config: EvalRaceConfig,
): string | null {
  return (
    config.openRouterApiKey?.trim() ||
    readRepoEnvSecret(repoPath, ["OPENROUTER_API_KEY", "INFERENCE_API_KEY"]) ||
    null
  )
}

export class RaceEngine {
  private readonly controllers = new Map<string, AbortController>()
  private readonly pendingRuns = new Map<string, Promise<RaceRun>>()

  constructor(
    private readonly repoPath: string,
    private readonly db: EvalRaceDatabase,
    private readonly bus: EvalRaceEventBus,
  ) {}

  stopRace(runId: string): boolean {
    const controller = this.controllers.get(runId)
    if (!controller) return false
    controller.abort()
    return true
  }

  async startRace(options: StartRaceOptions = {}): Promise<RaceRun> {
    const baseConfig = loadWorkspaceConfig(this.repoPath)
    const inventory = loadAppInventory(this.repoPath)
    const workspaceAgents = resolveWorkspaceAgents(baseConfig, inventory)
    const requestedAgentId = options.agentId ?? baseConfig.activeAgentId
    const targetAgent =
      requestedAgentId && requestedAgentId !== "all"
        ? (workspaceAgents.find((a) => a.id === requestedAgentId) ?? null)
        : null

    const config: EvalRaceConfig = targetAgent
      ? {
          ...baseConfig,
          executionMode: targetAgent.executionMode ?? baseConfig.executionMode,
          adapterCommand: targetAgent.adapterCommand ?? baseConfig.adapterCommand,
          adapterCwd: targetAgent.adapterCwd ?? baseConfig.adapterCwd,
          systemPrompt: targetAgent.systemPrompt ?? baseConfig.systemPrompt,
          defaultProviderId:
            targetAgent.defaultProviderId ?? baseConfig.defaultProviderId,
        }
      : baseConfig

    const datasetName =
      options.datasetName || targetAgent?.datasetName || config.activeDataset
    const allItems = loadDatasetItems(this.repoPath, datasetName)
    if (allItems.length === 0) {
      throw new Error(`Dataset "${datasetName}" has no items. Add or approve prompts first.`)
    }

    const stage = options.stage ?? "qualifying"
    const pool = options.validatedOnly
      ? allItems.filter((i) => getItemValidationStatus(i) === "validated")
      : allItems
    if (options.validatedOnly && pool.length === 0) {
      throw new Error(
        `Dataset "${datasetName}" has no Validated questions yet. Promote Proposed questions to Validated in Test Cases first.`,
      )
    }
    let selectedItems: DatasetItem[]
    if (options.itemIds?.length) {
      const idSet = new Set(options.itemIds)
      selectedItems = pool.filter((i) => idSet.has(i.id))
    } else if (stage === "qualifying") {
      const qual = pool.filter((i) => i.qualifying)
      selectedItems = qual.length > 0 ? qual : pool.slice(0, 6)
    } else {
      selectedItems = pool
    }

    const enabledVariants = config.racers.filter((r) => r.enabled)
    const agentScopedVariants =
      targetAgent?.racerIds && targetAgent.racerIds.length > 0
        ? enabledVariants.filter((r) => targetAgent.racerIds?.includes(r.id))
        : []
    const selectedVariants: RacerVariant[] = options.variantIds?.length
      ? config.racers.filter((r) => options.variantIds?.includes(r.id))
      : agentScopedVariants.length > 0
        ? agentScopedVariants
        : enabledVariants

    if (selectedVariants.length === 0) {
      throw new Error("Select at least one enabled racer variant before starting a race.")
    }

    const apiKey = resolveOpenRouterApiKey(this.repoPath, config)
    if (config.executionMode === "openrouter-direct") {
      for (const variant of selectedVariants) {
        const provider = resolveProviderForVariant(config, variant)
        const authStyle =
          provider.authStyle ?? defaultAuthStyleForKind(provider.kind)
        if (authStyle === "none") continue
        const providerKey = resolveProviderApiKey(this.repoPath, config, provider)
        if (!providerKey) {
          throw new Error(
            `API key required for provider "${provider.name}" (${provider.kind}). Set ${provider.apiKeyEnv || "the provider API key"} in .env or configure it in Settings.`,
          )
        }
      }
    }
    if (config.executionMode === "adapter" && !config.adapterCommand?.trim()) {
      throw new Error(
        "Adapter mode is enabled, but no adapter command is configured. Complete setup or switch to Direct API mode.",
      )
    }

    const trials = Math.max(1, Math.min(options.trials ?? 1, 5))
    const budgetUsd = options.budgetUsd ?? config.defaultBudgetUsd
    const concurrency = Math.max(
      1,
      Math.min(options.concurrency ?? config.defaultConcurrency, 8),
    )
    const judgeMode: JudgeMode =
      options.judgeMode ??
      (options.judgeModelId ? "api" : (config.judgeMode ?? "harness"))
    const judgeModelId =
      judgeMode === "api"
        ? options.judgeModelId !== undefined
          ? options.judgeModelId
          : (config.judgeModelId ?? null)
        : null

    const runId = `race_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`

    const results: RaceItemResult[] = []
    for (let trial = 1; trial <= trials; trial += 1) {
      for (const item of selectedItems) {
        for (const variant of selectedVariants) {
          results.push({
            id: `${runId}:${variant.id}:${item.id}:t${trial}`,
            runId,
            variantId: variant.id,
            variantName: variant.name,
            modelId: variant.modelId,
            itemId: item.id,
            prompt: item.prompt,
            scenarioType: item.scenarioType,
            area: item.area,
            trial,
            status: "queued",
            error: null,
            answer: "",
            steps: 0,
            toolCalls: [],
            latencyMs: 0,
            ttftMs: null,
            usage: {},
            costUsd: null,
            costSource: "unknown",
            upstreamProviders: [],
            finishReason: null,
            stoppedBy: null,
            grade: null,
          })
        }
      }
    }

    const run: RaceRun = {
      id: runId,
      stage,
      parentRunId: options.parentRunId ?? null,
      datasetName,
      agentId: targetAgent?.id ?? null,
      agentName: targetAgent?.name ?? null,
      status: "running",
      createdAt: new Date().toISOString(),
      finishedAt: null,
      budgetUsd,
      spentUsd: 0,
      trials,
      judgeMode,
      judgeModelId,
      pendingJudgeCount: 0,
      reproducibility: computeReproducibilitySnapshot(
        this.repoPath,
        config,
        selectedItems,
      ),
      variants: selectedVariants,
      itemIds: selectedItems.map((i) => i.id),
      results,
      summaries: [],
      scenarioWinners: [],
      comparisons: [],
    }

    const analytics = computeRaceAnalytics({
      variants: selectedVariants,
      results,
      safetyGates: config.safetyGates,
      trials,
    })
    run.summaries = analytics.summaries
    run.scenarioWinners = analytics.scenarioWinners
    run.comparisons = analytics.comparisons

    this.db.saveRaceRun(run)
    this.bus.emit({ type: "race_started", runId, stage })

    const controller = new AbortController()
    this.controllers.set(runId, controller)

    // Execute race asynchronously in background so HTTP responds immediately,
    // while CLI callers can await completion via `waitForRace(runId)`.
    const loopPromise = this.executeRaceLoop({
      run,
      config,
      items: selectedItems,
      apiKey,
      concurrency,
      controller,
      useCache: options.useCache !== false,
    })
      .then(() => this.db.getRaceRun(runId) ?? run)
      .finally(() => {
        this.pendingRuns.delete(runId)
      })
    this.pendingRuns.set(runId, loopPromise)

    return run
  }

  async waitForRace(runId: string): Promise<RaceRun | null> {
    const running = this.pendingRuns.get(runId)
    if (running) return running
    return this.db.getRaceRun(runId)
  }

  async promoteFinalists(
    parentRunId: string,
    options: { trials?: number; budgetUsd?: number } = {},
  ): Promise<RaceRun> {
    const parent = this.db.getRaceRun(parentRunId)
    if (!parent) throw new Error(`Race "${parentRunId}" not found.`)

    const finalists = parent.summaries
      .filter((s) => s.gatePassed && s.paretoOptimal)
      .map((s) => s.variantId)
    const fallbackFinalists =
      finalists.length > 0
        ? finalists
        : parent.summaries.filter((s) => s.gatePassed).slice(0, 2).map((s) => s.variantId)

    if (fallbackFinalists.length === 0) {
      throw new Error("No gate-passing finalists available to promote.")
    }

    return this.startRace({
      agentId: parent.agentId ?? undefined,
      datasetName: parent.datasetName,
      stage: "finalists",
      parentRunId,
      variantIds: fallbackFinalists,
      trials: options.trials ?? 2,
      budgetUsd: options.budgetUsd,
      judgeMode: parent.judgeMode,
      judgeModelId: parent.judgeModelId,
    })
  }

  /**
   * Returns strictly blinded, shuffled candidate answers awaiting independent
   * rubric judgment from the coding agent harness (model names stripped).
   */
  getPendingJudgments(
    runId: string,
    limit = 20,
  ): {
    runId: string
    status: RaceRun["status"]
    judgeMode: JudgeMode
    totalPending: number
    returnedCount: number
    instructions: string
    items: BlindJudgmentItem[]
  } {
    const run = this.db.getRaceRun(runId)
    if (!run) throw new Error(`Race "${runId}" not found.`)
    const items = loadDatasetItems(this.repoPath, run.datasetName)
    const { queue } = buildBlindJudgmentQueue(run, items)
    const sliced = queue.slice(0, Math.max(1, Math.min(limit, 50)))

    return {
      runId: run.id,
      status: run.status,
      judgeMode: run.judgeMode ?? (run.judgeModelId ? "api" : "harness"),
      totalPending: queue.length,
      returnedCount: sliced.length,
      instructions:
        "You are an independent, blind rubric judge. Candidate identities are hidden. Evaluate EVERY rubric criterion strictly against the prompt, expectedNotes, and actual candidate answer (ignore length, formatting polish, or tone). Cite exact evidence in `reasoning` before setting `pass: true | false`, then submit via `evalrace_submit_judgments`.",
      items: sliced,
    }
  }

  /**
   * Applies blinded binary rubric judgments submitted by the coding agent harness,
   * re-runs deterministic + rubric finalization, recomputes analytics/Pareto/Safety Gates,
   * and finalizes the race to `completed` once all pending items are judged.
   */
  submitHarnessJudgments(
    runId: string,
    input: {
      judgeName?: string
      judgments: HarnessJudgmentSubmission[]
    },
  ): {
    run: RaceRun
    appliedCount: number
    remainingPending: number
  } {
    const run = this.db.getRaceRun(runId)
    if (!run) throw new Error(`Race "${runId}" not found.`)

    const config = loadWorkspaceConfig(this.repoPath)
    const items = loadDatasetItems(this.repoPath, run.datasetName)
    const itemById = new Map(items.map((i) => [i.id, i]))
    const { blindIdToResultId } = buildBlindJudgmentQueue(run, items)
    const slotById = new Map(run.results.map((r) => [r.id, r]))
    const judgeName = input.judgeName?.trim() || "coding-agent"

    let appliedCount = 0
    for (const submission of input.judgments) {
      const targetResultId =
        blindIdToResultId[submission.blindId] ?? submission.blindId
      const slot = slotById.get(targetResultId)
      if (!slot || slot.status !== "ok") continue
      const item = itemById.get(slot.itemId)
      if (!item || item.rubric.length === 0) continue

      const layer1 = evaluateDeterministicLayer(item, slot)
      const verifier = slot.grade?.verifier ?? null
      const judge = buildHarnessJudgeOutcome({
        judgeName,
        competitorModelId: slot.modelId,
        item,
        checks: submission.checks,
      })
      slot.grade = finalizeItemGrade(layer1, verifier, judge)
      appliedCount += 1
    }

    const remainingPending = buildBlindJudgmentQueue(run, items).queue.length
    run.pendingJudgeCount = remainingPending

    const analytics = computeRaceAnalytics({
      variants: run.variants,
      results: run.results,
      safetyGates: config.safetyGates,
      trials: run.trials,
    })
    run.summaries = analytics.summaries
    run.scenarioWinners = analytics.scenarioWinners
    run.comparisons = analytics.comparisons

    if (remainingPending === 0 && run.status === "awaiting_judge") {
      run.status = "completed"
      run.finishedAt = new Date().toISOString()
    }

    this.db.saveRaceRun(run)
    try {
      syncProjectLibrary(this.repoPath, this.db.listRaceRuns(100))
    } catch {
      // Best-effort Markdown experiment mirror
    }
    this.bus.emit({
      type: "race_updated",
      runId: run.id,
      spentUsd: run.spentUsd,
      status: run.status,
    })
    if (run.status === "completed" && remainingPending === 0) {
      this.bus.emit({
        type: "race_finished",
        runId: run.id,
        status: run.status,
      })
    }

    return { run, appliedCount, remainingPending }
  }

  /**
   * Promptfoo-style zero-cost re-grading: reloads the latest Markdown eval cases
   * and re-evaluates Layer 1 assertions (contains, regex, JSON, latency, cost, tools)
   * + optional Layer 2/3 verifier/judge against already-captured answers without
   * spending inference credits re-running target models.
   */
  async regradeRace(
    runId: string,
    options: { runJudge?: boolean } = {},
  ): Promise<RaceRun> {
    const run = this.db.getRaceRun(runId)
    if (!run) throw new Error(`Race "${runId}" not found.`)

    const config = loadWorkspaceConfig(this.repoPath)
    const apiKey = resolveOpenRouterApiKey(this.repoPath, config)
    const items = loadDatasetItems(this.repoPath, run.datasetName)
    const itemById = new Map(items.map((i) => [i.id, i]))

    for (const slot of run.results) {
      if (slot.status === "queued" || slot.status === "running") continue
      const item = itemById.get(slot.itemId)
      if (!item) continue

      const layer1 = evaluateDeterministicLayer(item, slot)
      const verifier =
        slot.status === "ok" && config.verifierCommand?.trim()
          ? await runCustomVerifier({
              command: config.verifierCommand.trim(),
              cwd: this.repoPath,
              item,
              result: slot,
            })
          : (slot.grade?.verifier ?? null)

      const judgeProvider = resolveProviderForVariant(config, null)
      const judgeApiKey =
        resolveProviderApiKey(this.repoPath, config, judgeProvider) ?? apiKey
      const judge =
        options.runJudge &&
        slot.status === "ok" &&
        run.judgeModelId &&
        (judgeApiKey || judgeProvider.authStyle === "none") &&
        item.rubric.length > 0
          ? await runBinaryLlmJudge({
              apiKey: judgeApiKey ?? "",
              judgeModelId: run.judgeModelId,
              competitorModelId: slot.modelId,
              item,
              answer: slot.answer,
              provider: judgeProvider,
            })
          : (slot.grade?.judge ?? null)

      slot.grade = finalizeItemGrade(layer1, verifier, judge)
    }

    const analytics = computeRaceAnalytics({
      variants: run.variants,
      results: run.results,
      safetyGates: config.safetyGates,
      trials: run.trials,
    })
    run.summaries = analytics.summaries
    run.scenarioWinners = analytics.scenarioWinners
    run.comparisons = analytics.comparisons

    this.db.saveRaceRun(run)
    this.bus.emit({
      type: "race_updated",
      runId: run.id,
      spentUsd: run.spentUsd,
      status: run.status,
    })
    return run
  }

  private async executeRaceLoop(input: {
    run: RaceRun
    config: EvalRaceConfig
    items: DatasetItem[]
    apiKey: string | null
    concurrency: number
    controller: AbortController
    useCache: boolean
  }): Promise<void> {
    const { run, config, items, apiKey, concurrency, controller, useCache } = input
    const itemMap = new Map(items.map((i) => [i.id, i]))
    const variantMap = new Map(run.variants.map((v) => [v.id, v]))

    let catalogById = new Map<string, OpenRouterModel>()
    try {
      const catalog = await fetchOpenRouterCatalog()
      catalogById = new Map(catalog.map((m) => [m.id, m]))
    } catch {
      // Catalog fallback stays empty; exact OpenRouter costs still work.
    }

    let nextIdx = 0
    let budgetExceeded = false

    const refreshAndBroadcast = () => {
      const analytics = computeRaceAnalytics({
        variants: run.variants,
        results: run.results,
        safetyGates: config.safetyGates,
        trials: run.trials,
      })
      run.summaries = analytics.summaries
      run.scenarioWinners = analytics.scenarioWinners
      run.comparisons = analytics.comparisons
      this.db.saveRaceRun(run)
      this.bus.emit({
        type: "race_updated",
        runId: run.id,
        spentUsd: run.spentUsd,
        status: run.status,
      })
    }

    const worker = async () => {
      while (nextIdx < run.results.length) {
        const idx = nextIdx++
        const slot = run.results[idx]

        if (controller.signal.aborted) {
          slot.status = "budget_stopped"
          slot.error = "Race stopped by user."
          continue
        }
        if (run.spentUsd >= run.budgetUsd) {
          budgetExceeded = true
          slot.status = "budget_stopped"
          slot.error = `Hard budget cap ($${run.budgetUsd.toFixed(2)}) reached.`
          continue
        }

        const item = itemMap.get(slot.itemId)
        const variant = variantMap.get(slot.variantId)
        if (!item || !variant) continue

        slot.status = "running"
        this.bus.emit({
          type: "race_lane_event",
          runId: run.id,
          variantId: variant.id,
          itemId: item.id,
          trial: slot.trial,
          eventType: "running",
        })

        const startedAt = performance.now()
        const providers = new Set<string>()
        let exactCostSum = 0
        let hasExactCost = false
        let maxStep = 0
        let streamedText = ""
        const toolCalls: ToolTraceEntry[] = []
        let ttftMs: number | null = null

        const handleEvent = (event: AdapterEvent) => {
          if (event.type === "step_start") {
            maxStep = Math.max(maxStep, event.step)
            slot.steps = maxStep
            this.bus.emit({
              type: "race_lane_event",
              runId: run.id,
              variantId: variant.id,
              itemId: item.id,
              trial: slot.trial,
              eventType: "step_start",
              detail: { step: event.step },
            })
          } else if (event.type === "tool_call") {
            toolCalls.push({
              step: event.step,
              toolName: event.toolName,
              input: event.input,
              ok: true,
            })
            slot.toolCalls = [...toolCalls]
            this.bus.emit({
              type: "race_lane_event",
              runId: run.id,
              variantId: variant.id,
              itemId: item.id,
              trial: slot.trial,
              eventType: "tool_call",
              detail: { step: event.step, toolName: event.toolName },
            })
          } else if (event.type === "tool_result") {
            const match = [...toolCalls]
              .reverse()
              .find((t) => t.toolName === event.toolName && t.step === event.step)
            if (match) {
              match.ok = event.ok
              match.durationMs = event.durationMs
              match.error = event.error
              match.outputPreview = event.outputPreview
            } else {
              toolCalls.push({
                step: event.step,
                toolName: event.toolName,
                ok: event.ok,
                durationMs: event.durationMs,
                error: event.error,
                outputPreview: event.outputPreview,
              })
            }
            slot.toolCalls = [...toolCalls]
          } else if (event.type === "text_delta") {
            if (ttftMs === null) ttftMs = Math.round(performance.now() - startedAt)
            streamedText += event.text
          } else if (event.type === "step_end") {
            if (typeof event.costUsd === "number") {
              exactCostSum += event.costUsd
              hasExactCost = true
            }
            if (event.upstreamProvider) providers.add(event.upstreamProvider)
            if (event.usage) {
              slot.usage = { ...slot.usage, ...event.usage }
            }
          } else if (event.type === "finish") {
            if (event.answer) streamedText = event.answer
            slot.finishReason = event.finishReason ?? "stop"
            slot.stoppedBy = event.stoppedBy ?? null
            if (event.usage) slot.usage = { ...slot.usage, ...event.usage }
            if (typeof event.costUsd === "number") {
              exactCostSum = event.costUsd
              hasExactCost = true
            }
            if (event.upstreamProvider) providers.add(event.upstreamProvider)
          } else if (event.type === "error") {
            slot.error = event.message
          }
        }

        const variantProvider = resolveProviderForVariant(config, variant)
        const cacheKey = buildResponseCacheKey({
          agentId: run.agentId ?? null,
          executionMode: config.executionMode,
          adapterCommand: config.adapterCommand,
          gitCommit: run.reproducibility?.gitCommit ?? null,
          worktreeHash: run.reproducibility?.worktreeHash ?? null,
          systemPrompt: config.systemPrompt,
          providerId: variantProvider.id,
          providerKind: variantProvider.kind,
          providerBaseUrl: variantProvider.baseUrl,
          variant,
          prompt: item.prompt,
          trial: slot.trial,
        })
        const cachedHit = useCache ? this.db.getCachedResponse(cacheKey) : null

        if (cachedHit) {
          slot.answer = cachedHit.answer
          slot.steps = cachedHit.steps
          slot.toolCalls = cachedHit.toolCalls
          slot.latencyMs = cachedHit.latencyMs
          slot.ttftMs = cachedHit.ttftMs
          slot.usage = cachedHit.usage
          slot.costUsd = cachedHit.costUsd
          slot.costSource = cachedHit.costSource
          slot.upstreamProviders = cachedHit.upstreamProviders
          slot.finishReason = cachedHit.finishReason
          slot.stoppedBy = cachedHit.stoppedBy
          slot.status = "ok"
          slot.cached = true
        } else {
          const variantApiKey = resolveProviderApiKey(
            this.repoPath,
            config,
            variantProvider,
          )
          try {
            if (config.executionMode === "adapter" && config.adapterCommand) {
              const adapterCwd = config.adapterCwd
                ? path.resolve(this.repoPath, config.adapterCwd)
                : this.repoPath
              const res = await runStdioAdapter({
                command: config.adapterCommand,
                cwd: adapterCwd,
                request: {
                  runId: run.id,
                  itemId: item.id,
                  trial: slot.trial,
                  prompt: item.prompt,
                  scenarioType: item.scenarioType,
                  area: item.area,
                  ...(run.agentId ? { agentId: run.agentId } : {}),
                  ...(run.agentName ? { agentName: run.agentName } : {}),
                  datasetName: run.datasetName,
                  metadata: item.metadata,
                  variant,
                  provider: variantProvider,
                  timeoutMs: config.defaultTimeoutMs,
                },
                env: {
                  ...(apiKey ? { OPENROUTER_API_KEY: apiKey } : {}),
                  ...(variantApiKey && variantProvider.apiKeyEnv
                    ? { [variantProvider.apiKeyEnv]: variantApiKey }
                    : {}),
                },
                signal: controller.signal,
                onEvent: handleEvent,
              })

              slot.answer = streamedText.trim()
              if ((res.exitCode !== 0 || Boolean(slot.error)) && !slot.answer) {
                slot.status = "error"
                slot.error =
                  slot.error ||
                  res.stderr.trim().slice(0, 300) ||
                  `Adapter exited with code ${res.exitCode}`
              } else if (!slot.answer && res.stderr.trim()) {
                slot.status = "error"
                slot.error = res.stderr.trim().slice(0, 300)
              } else {
                slot.status = "ok"
              }
            } else {
              const direct = await runProviderDirectChat({
                provider: variantProvider,
                apiKey: variantApiKey,
                variant,
                prompt: item.prompt,
                systemPrompt:
                  variant.systemPromptOverride?.trim() || config.systemPrompt,
                sessionId: `${run.id}-${variant.id}-${item.id}`,
                timeoutMs: config.defaultTimeoutMs,
                signal: controller.signal,
                catalogModel: catalogById.get(variant.modelId) ?? null,
                onEvent: handleEvent,
              })
              slot.answer = direct.answer
              slot.usage = direct.usage
              slot.finishReason = direct.finishReason
              ttftMs = direct.ttftMs
              if (typeof direct.costUsd === "number") {
                exactCostSum = direct.costUsd
                hasExactCost = true
              }
              if (direct.upstreamProvider) providers.add(direct.upstreamProvider)
              slot.status = "ok"
            }
          } catch (error) {
            const isTimeout = error instanceof Error && error.name === "TimeoutError"
            const isAbort = error instanceof Error && error.name === "AbortError"
            slot.status = isAbort ? "budget_stopped" : isTimeout ? "timeout" : "error"
            slot.error = error instanceof Error ? error.message : String(error)
          }

          slot.latencyMs = Math.round(performance.now() - startedAt)
          slot.ttftMs = ttftMs
          slot.steps = Math.max(maxStep, slot.status === "ok" ? 1 : 0)
          slot.toolCalls = toolCalls
          slot.upstreamProviders = [...providers]
          slot.cached = false

          if (hasExactCost) {
            slot.costUsd = Math.round(exactCostSum * 1_000_000) / 1_000_000
            slot.costSource = "openrouter"
          } else {
            const est = estimateModelCostUsd(
              slot.usage,
              catalogById.get(variant.modelId) ?? null,
            )
            slot.costUsd = est
            slot.costSource = est !== null ? "catalog" : "unknown"
          }

          if (slot.costUsd !== null) {
            run.spentUsd = Math.round((run.spentUsd + slot.costUsd) * 1_000_000) / 1_000_000
          }

          if (slot.status === "ok" && slot.answer) {
            this.db.setCachedResponse(cacheKey, {
              answer: slot.answer,
              steps: slot.steps,
              toolCalls: slot.toolCalls,
              latencyMs: slot.latencyMs,
              ttftMs: slot.ttftMs,
              usage: slot.usage,
              costUsd: slot.costUsd,
              costSource: slot.costSource,
              upstreamProviders: slot.upstreamProviders,
              finishReason: slot.finishReason,
              stoppedBy: slot.stoppedBy,
              cachedAt: new Date().toISOString(),
            })
          }
        }

        // Run 3-layer grading
        const layer1 = evaluateDeterministicLayer(item, slot)
        const verifier =
          slot.status === "ok" && config.verifierCommand?.trim()
            ? await runCustomVerifier({
                command: config.verifierCommand.trim(),
                cwd: this.repoPath,
                item,
                result: slot,
              })
            : null
        const judgeProvider = resolveProviderForVariant(config, null)
        const judgeApiKey =
          resolveProviderApiKey(this.repoPath, config, judgeProvider) ?? apiKey
        const judge =
          slot.status === "ok" &&
          run.judgeMode === "api" &&
          run.judgeModelId &&
          (judgeApiKey || judgeProvider.authStyle === "none") &&
          item.rubric.length > 0
            ? await runBinaryLlmJudge({
                apiKey: judgeApiKey ?? "",
                judgeModelId: run.judgeModelId,
                competitorModelId: variant.modelId,
                item,
                answer: slot.answer,
                provider: judgeProvider,
              })
            : null
        slot.grade = finalizeItemGrade(layer1, verifier, judge)

        this.bus.emit({
          type: "race_lane_event",
          runId: run.id,
          variantId: variant.id,
          itemId: item.id,
          trial: slot.trial,
          eventType: "item_done",
          detail: {
            status: slot.status,
            passed: slot.grade.passed,
            qualityScore: slot.grade.qualityScore,
            costUsd: slot.costUsd,
          },
        })
        refreshAndBroadcast()
      }
    }

    try {
      await Promise.all(
        Array.from({ length: Math.min(concurrency, run.results.length) }, worker),
      )
      const pendingCount =
        run.judgeMode === "harness"
          ? buildBlindJudgmentQueue(run, items).queue.length
          : 0
      run.pendingJudgeCount = pendingCount
      run.status = controller.signal.aborted
        ? "stopped"
        : budgetExceeded
          ? "budget_exceeded"
          : pendingCount > 0
            ? "awaiting_judge"
            : "completed"
    } catch {
      run.status = "failed"
    } finally {
      if (run.status !== "awaiting_judge") {
        run.finishedAt = new Date().toISOString()
      }
      this.controllers.delete(run.id)
      refreshAndBroadcast()
      try {
        syncProjectLibrary(this.repoPath, this.db.listRaceRuns(100))
      } catch {
        // Best-effort Markdown experiment mirror
      }
      this.bus.emit({
        type: "race_finished",
        runId: run.id,
        status: run.status,
      })
    }
  }
}
