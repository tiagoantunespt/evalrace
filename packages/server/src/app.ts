import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { streamSSE } from "hono/streaming"
import { z } from "zod"

import {
  ARTIFICIAL_ANALYSIS_INDEX_HINTS,
  appInventorySchema,
  appliedPolicySchema,
  approveProposal,
  buildEvolutionTimeline,
  buildRoutingCodeSnippet,
  compareRaceRuns,
  computeDecisionBrief,
  computeJudgeCalibration,
  computePlanTierRecommendations,
  createProposal,
  datasetItemSchema,
  enrichModelsWithBenchmarks,
  estimatePreflightRaceCost,
  evalRaceDir,
  fetchOpenRouterCatalog,
  fetchProviderModelsCatalog,
  humanReviewSchema,
  inspectGitRange,
  inspectRepository,
  listDatasets,
  listProjectLibrary,
  listProposals,
  loadAppInventory,
  loadDatasetItems,
  loadGlobalRubric,
  loadPlanTiers,
  loadWorkspaceConfig,
  modelProviderConfigSchema,
  planTierSchema,
  racerVariantSchema,
  readDatasetItemMarkdown,
  readProjectMarkdownFile,
  readRepoEnvSecret,
  rejectProposal,
  renderRaceCsv,
  renderRaceDpoJsonl,
  renderRaceHtmlSnapshot,
  renderRaceMarkdown,
  resolveBenchmarkDomain,
  resolveConfiguredProviders,
  resolveProviderApiKey,
  resolveProviderForVariant,
  resolveWorkspaceAgents,
  sanitizeSlug,
  saveAppInventory,
  saveDatasetItems,
  saveGlobalRubric,
  savePlanTiers,
  saveWorkspaceConfig,
  setProjectPromptValidation,
  syncProjectLibrary,
  writeDatasetItemMarkdown,
  type AppInventory,
  type DatasetItem,
  type EvalRaceConfig,
} from "@evalrace/core"

import { EvalRaceDatabase } from "./db.js"
import { EvalRaceEventBus } from "./event-bus.js"
import { detectInstalledHarnesses, HarnessManager } from "./harness.js"
import { handleMcpRequest } from "./mcp.js"
import { RaceEngine } from "./race-runner.js"

export type CreateAppOptions = {
  repoPath: string
  port: number
  staticWebDir?: string | null
}

function redactConfigForClient(repoPath: string, config: EvalRaceConfig) {
  const configuredProviders = resolveConfiguredProviders(config)
  const providerKeyStatus: Record<string, boolean> = {}
  for (const p of configuredProviders) {
    providerKeyStatus[p.id] =
      p.authStyle === "none" ||
      Boolean(resolveProviderApiKey(repoPath, config, p))
  }
  return {
    ...config,
    providers: configuredProviders,
    defaultProviderId:
      config.defaultProviderId || configuredProviders[0]?.id || "openrouter",
    providerKeyStatus,
    hasOpenRouterKey: Boolean(
      config.openRouterApiKey?.trim() ||
        readRepoEnvSecret(repoPath, ["OPENROUTER_API_KEY", "INFERENCE_API_KEY"]),
    ),
    hasAnyProviderKey: Object.values(providerKeyStatus).some(Boolean),
    hasArtificialAnalysisKey: Boolean(
      config.artificialAnalysisApiKey?.trim() ||
        readRepoEnvSecret(repoPath, ["ARTIFICIAL_ANALYSIS_API_KEY"]),
    ),
    openRouterApiKey: config.openRouterApiKey ? "••••••••" : "",
    artificialAnalysisApiKey: config.artificialAnalysisApiKey ? "••••••••" : "",
  }
}

export function createEvalRaceApp(options: CreateAppOptions) {
  const repoPath = path.resolve(options.repoPath)
  const serverBaseUrl = `http://127.0.0.1:${options.port}`

  // Keep fresh repositories genuinely blank (zero unapproved config or fake prompts)
  // until the human approves a harness plan or runs `evalrace init`.
  const db = new EvalRaceDatabase(repoPath)
  const bus = new EvalRaceEventBus()
  const races = new RaceEngine(repoPath, db, bus)
  const harnesses = new HarnessManager(repoPath, db, bus, () => serverBaseUrl)

  // Live file watcher on `.evalrace/` so external edits to `.md`/`.json` hot-reload the UI.
  let watcher: fs.FSWatcher | null = null
  let watchTimer: NodeJS.Timeout | null = null
  const pendingChangedFiles = new Set<string>()
  try {
    watcher = fs.watch(
      evalRaceDir(repoPath),
      { recursive: true },
      (_eventType, filename) => {
        if (!filename) return
        if (
          filename.endsWith(".tmp") ||
          filename.includes(".library-sync.json") ||
          filename.includes(".secrets.json") ||
          filename.includes(".sqlite") ||
          filename.includes("-wal") ||
          filename.includes("-shm")
        ) {
          return
        }
        pendingChangedFiles.add(filename)
        if (watchTimer) clearTimeout(watchTimer)
        watchTimer = setTimeout(() => {
          const changed = [...pendingChangedFiles]
          pendingChangedFiles.clear()
          const needsLibrarySync = changed.some(
            (f) => f.endsWith("eval-properties.json") || f.endsWith("rubric.md"),
          )
          if (needsLibrarySync) {
            try {
              syncProjectLibrary(repoPath, db.listRaceRuns(100))
              bus.emit({
                type: "config_updated",
                source: "fs",
                at: new Date().toISOString(),
              })
            } catch {
              // Ignore transient mid-save state
            }
          }
          bus.emit({
            type: "files_changed",
            path: changed[changed.length - 1] ?? filename,
            at: new Date().toISOString(),
          })
        }, 250)
      },
    )
    watcher.on("error", () => {})
  } catch {
    // Some filesystems do not support recursive watch; SSE mutations still work.
  }

  const originalDbClose = db.close.bind(db)
  db.close = () => {
    if (watchTimer) clearTimeout(watchTimer)
    watcher?.close()
    originalDbClose()
  }

  const app = new Hono()

  app.onError((err, c) => {
    if (err instanceof z.ZodError) {
      return c.json(
        {
          error: "Validation error",
          issues: err.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
        400,
      )
    }
    if (err instanceof SyntaxError) {
      return c.json({ error: "Invalid JSON request body" }, 400)
    }
    return c.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      500,
    )
  })

  app.use(
    "/api/*",
    cors({
      origin: [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        `http://localhost:${options.port}`,
        `http://127.0.0.1:${options.port}`,
      ],
    }),
  )

  // MCP Streamable HTTP endpoint for Claude Code / Codex / Gemini / Antigravity
  app.all("/mcp", (c) =>
    handleMcpRequest(c.req.raw, {
      repoPath,
      db,
      bus,
      races,
      harnesses,
      getServerBaseUrl: () => serverBaseUrl,
    }),
  )

  // Live SSE feed driving React Flow animation & instant harness config sync
  app.get("/api/events", (c) =>
    streamSSE(c, async (stream) => {
      let open = true
      const unsubscribe = bus.subscribe((event) => {
        if (!open) return
        void stream.writeSSE({
          event: event.type,
          data: JSON.stringify(event),
        })
      })
      const keepAlive = setInterval(() => {
        if (!open) return
        void stream.writeSSE({ event: "ping", data: "{}" })
      }, 15_000)

      stream.onAbort(() => {
        open = false
        clearInterval(keepAlive)
        unsubscribe()
      })

      await stream.writeSSE({
        event: "connected",
        data: JSON.stringify({ serverBaseUrl, at: new Date().toISOString() }),
      })

      while (open) {
        await new Promise((r) => setTimeout(r, 1_000))
      }
    }),
  )

  // Workspace status & onboarding overview
  app.get("/api/status", (c) => {
    const config = loadWorkspaceConfig(repoPath)
    const inventory = loadAppInventory(repoPath)
    const proposals = listProposals(repoPath)
    return c.json({
      serverBaseUrl,
      mcpUrl: `${serverBaseUrl}/mcp`,
      inspection: inspectRepository(repoPath),
      inventory,
      agents: resolveWorkspaceAgents(config, inventory),
      config: redactConfigForClient(repoPath, config),
      harnesses: detectInstalledHarnesses(serverBaseUrl),
      datasets: listDatasets(repoPath),
      plans: loadPlanTiers(repoPath),
      pendingProposalCount: proposals.filter((p) => p.status === "pending").length,
      responseCacheCount: db.getResponseCacheCount(),
      activeRaceCount: db
        .listRaceRuns(10)
        .filter((r) => r.status === "running").length,
      activeTask: db.ensureActiveTask({
        tenantId: config.tenantId || "local",
        projectId: config.projectId || config.projectName,
      }),
      tasks: db.listTasks(10),
      mcpActivity: harnesses.listMcpActivity(),
    })
  })

  // Resumable Evaluation Tasks (stable task IDs across interrupted harness sessions)
  app.get("/api/tasks", (c) => {
    const config = loadWorkspaceConfig(repoPath)
    const activeTask = db.ensureActiveTask({
      tenantId: config.tenantId || "local",
      projectId: config.projectId || config.projectName,
    })
    return c.json({ activeTask, tasks: db.listTasks(20) })
  })

  app.post("/api/tasks", async (c) => {
    const config = loadWorkspaceConfig(repoPath)
    const body = (await c.req.json().catch(() => ({}))) as {
      kind?: "onboard" | "compete" | "investigate_regression" | "reevaluate" | "custom"
      objective?: string
      runId?: string | null
    }
    const now = new Date().toISOString()
    const task = db.saveTask({
      id: `task_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
      tenantId: config.tenantId || "local",
      projectId: config.projectId || config.projectName,
      kind: body.kind ?? "onboard",
      objective: body.objective?.trim() || "Evaluate and optimize this AI application",
      status: "waiting",
      stage: "Waiting for coding agent",
      lastUpdate: "Task created — paste the prompt into your coding agent.",
      proposalId: null,
      runId: body.runId ?? null,
      error: null,
      createdAt: now,
      updatedAt: now,
    })
    bus.emit({ type: "task_updated", task })
    return c.json({ task }, 201)
  })

  // Explicit HITL approval to record a race's recommended model/tier routing as the Applied Configuration
  app.post("/api/races/:id/apply-recommendation", async (c) => {
    const run = db.getRaceRun(c.req.param("id"))
    if (!run) return c.json({ error: "Race not found" }, 404)
    const body = (await c.req.json().catch(() => ({}))) as {
      approvedBy?: string
      summary?: string
      mode?: "single" | "hybrid"
    }
    const tiers = loadPlanTiers(repoPath)
    const recommendations = computePlanTierRecommendations({
      tiers,
      variants: run.variants,
      summaries: run.summaries,
      scenarioWinners: run.scenarioWinners,
    })
    const bestGatePassed = run.summaries
      .filter((s) => s.gatePassed && s.itemsCompleted > 0)
      .sort((a, b) => b.qualityScore - a.qualityScore)[0]

    const tierRows =
      recommendations.length > 0
        ? recommendations
            .filter((r) => r.singleModel)
            .map((r) => ({
              tierId: r.tier.id,
              tierName: r.tier.name,
              variantName: r.singleModel!.variantName,
              modelId: r.singleModel!.modelId,
              mode:
                body.mode === "hybrid" &&
                r.hybridRouter &&
                r.hybridRouter.savingsVsSinglePct > 0
                  ? ("hybrid" as const)
                  : ("single" as const),
            }))
        : bestGatePassed
          ? [
              {
                tierId: "default",
                tierName: "Default",
                variantName: bestGatePassed.variantName,
                modelId: bestGatePassed.modelId,
                mode: "single" as const,
              },
            ]
          : []

    if (tierRows.length === 0) {
      return c.json(
        { error: "No gate-passing candidate is available to approve and apply." },
        400,
      )
    }

    const appliedPolicy = appliedPolicySchema.parse({
      runId: run.id,
      datasetName: run.datasetName,
      gitCommit: run.reproducibility?.gitCommit ?? null,
      approvedAt: new Date().toISOString(),
      approvedBy: body.approvedBy?.trim() || "human",
      summary:
        body.summary?.trim() ||
        tierRows.map((t) => `${t.tierName}: ${t.variantName}`).join(" · "),
      tiers: tierRows,
    })

    const current = loadWorkspaceConfig(repoPath)
    const saved = saveWorkspaceConfig(repoPath, {
      ...current,
      appliedPolicy,
    })
    bus.emit({
      type: "config_updated",
      source: "ui",
      at: new Date().toISOString(),
    })
    return c.json({ ok: true, appliedPolicy, config: redactConfigForClient(repoPath, saved) })
  })

  // Discovered Application AI Inventory (`.evalrace/inventory.json`)
  app.get("/api/inventory", (c) => {
    return c.json({ inventory: loadAppInventory(repoPath) })
  })

  app.put("/api/inventory", async (c) => {
    const body = (await c.req.json()) as { inventory?: unknown }
    const raw = body.inventory ?? body
    const parsed = appInventorySchema.parse(raw)
    const saved = saveAppInventory(repoPath, parsed)
    bus.emit({
      type: "inventory_updated",
      source: "ui",
      at: new Date().toISOString(),
    })
    return c.json({ ok: true, inventory: saved })
  })

  // Config updates (optimistic UI & harness)
  app.patch("/api/config", async (c) => {
    const body = (await c.req.json()) as Record<string, unknown>
    const current = loadWorkspaceConfig(repoPath)

    // Preserve masked API keys unless user explicitly sends a new non-masked value.
    const nextOpenRouterKey =
      typeof body.openRouterApiKey === "string"
        ? body.openRouterApiKey.includes("••••")
          ? current.openRouterApiKey
          : body.openRouterApiKey.trim() || undefined
        : current.openRouterApiKey
    const nextAaKey =
      typeof body.artificialAnalysisApiKey === "string"
        ? body.artificialAnalysisApiKey.includes("••••")
          ? current.artificialAnalysisApiKey
          : body.artificialAnalysisApiKey.trim() || undefined
        : current.artificialAnalysisApiKey

    const next = saveWorkspaceConfig(repoPath, {
      ...current,
      ...body,
      openRouterApiKey: nextOpenRouterKey,
      artificialAnalysisApiKey: nextAaKey,
      safetyGates: {
        ...current.safetyGates,
        ...((body.safetyGates as Record<string, unknown> | undefined) ?? {}),
      },
      onboarding: {
        ...current.onboarding,
        ...((body.onboarding as Record<string, unknown> | undefined) ?? {}),
      },
    } as EvalRaceConfig)

    bus.emit({ type: "config_updated", source: "ui", at: new Date().toISOString() })
    return c.json({ config: redactConfigForClient(repoPath, next) })
  })

  // Datasets CRUD (Human-in-the-Loop Dataset Review Gate)
  app.get("/api/datasets", (c) => {
    return c.json({ datasets: listDatasets(repoPath) })
  })

  app.get("/api/datasets/:name", (c) => {
    const name = c.req.param("name")
    return c.json({ name, items: loadDatasetItems(repoPath, name) })
  })

  app.put("/api/datasets/:name", async (c) => {
    const name = c.req.param("name")
    const parsed = z
      .object({ items: z.array(datasetItemSchema) })
      .parse(await c.req.json())
    const saved = saveDatasetItems(repoPath, name, parsed.items)
    bus.emit({
      type: "dataset_updated",
      datasetName: name,
      source: "ui",
      at: new Date().toISOString(),
    })
    return c.json({ name, items: saved })
  })

  app.patch("/api/datasets/:name/items/:itemId", async (c) => {
    const name = c.req.param("name")
    const itemId = c.req.param("itemId")
    const patch = (await c.req.json()) as Record<string, unknown>
    const items = loadDatasetItems(repoPath, name)
    const idx = items.findIndex((i) => i.id === itemId)
    if (idx === -1) return c.json({ error: "Item not found" }, 404)
    const updated = datasetItemSchema.parse({ ...items[idx], ...patch, id: itemId })
    items[idx] = updated
    saveDatasetItems(repoPath, name, items)
    bus.emit({
      type: "dataset_updated",
      datasetName: name,
      source: "ui",
      at: new Date().toISOString(),
    })
    return c.json({ item: updated })
  })

  // Multi-provider Model Discovery (OpenRouter, Microsoft Foundry, OpenAI, Anthropic, Google, Ollama, custom)
  app.get("/api/models", async (c) => {
    const config = loadWorkspaceConfig(repoPath)
    const domain = c.req.query("domain") || config.domain
    const query = c.req.query("q")?.trim().toLowerCase() || ""
    const tier = c.req.query("tier") || ""
    const toolsOnly = c.req.query("toolsOnly") !== "false"
    const reasoningOnly = c.req.query("reasoningOnly") === "true"
    const maxPrice = c.req.query("maxPrice") ? Number(c.req.query("maxPrice")) : null
    const requestedProviderId = c.req.query("providerId")?.trim() || undefined

    const configuredProviders = resolveConfiguredProviders(config)
    const activeProvider = resolveProviderForVariant(
      config,
      requestedProviderId ? { providerId: requestedProviderId } : null,
    )
    const providerApiKey = resolveProviderApiKey(repoPath, config, activeProvider)

    const resolvedDomain = resolveBenchmarkDomain(domain)
    const aaKey =
      config.artificialAnalysisApiKey?.trim() ||
      process.env.ARTIFICIAL_ANALYSIS_API_KEY?.trim() ||
      ""
    const catalogRes = await fetchProviderModelsCatalog(
      activeProvider,
      providerApiKey,
    )
    let models = await enrichModelsWithBenchmarks(catalogRes.models, {
      domain: resolvedDomain,
      artificialAnalysisApiKey: aaKey || undefined,
    })

    if (toolsOnly) models = models.filter((m) => m.supportsTools)
    if (reasoningOnly) models = models.filter((m) => m.supportsReasoning)
    if (tier && ["budget", "mid", "frontier"].includes(tier)) {
      models = models.filter((m) => m.tier === tier)
    }
    if (maxPrice !== null && Number.isFinite(maxPrice)) {
      models = models.filter((m) => m.promptPerMillion <= maxPrice)
    }
    if (query) {
      models = models.filter(
        (m) =>
          m.id.toLowerCase().includes(query) ||
          m.name.toLowerCase().includes(query) ||
          m.providerSlug.toLowerCase().includes(query),
      )
    }

    models.sort((a, b) => {
      const scoreDiff = (b.benchmarkScore ?? -1) - (a.benchmarkScore ?? -1)
      if (scoreDiff !== 0) return scoreDiff
      return a.promptPerMillion - b.promptPerMillion
    })

    const sliced = models.slice(0, 120)
    const usedLiveAa = sliced.some((m) => m.benchmarkSource === "artificial-analysis")

    return c.json({
      provider: activeProvider,
      providers: configuredProviders,
      catalogSource: catalogRes.source,
      catalogWarning: catalogRes.warning ?? null,
      domain: resolvedDomain,
      hasArtificialAnalysisKey: Boolean(aaKey),
      benchmarkSource: usedLiveAa ? "artificial-analysis" : "family-prior",
      artificialAnalysisIndex: ARTIFICIAL_ANALYSIS_INDEX_HINTS[resolvedDomain],
      total: models.length,
      models: sliced,
    })
  })

  // Inference providers CRUD (OpenRouter, Microsoft Foundry, OpenAI, Anthropic, Google, Ollama, custom)
  app.put("/api/providers", async (c) => {
    const parsed = z
      .object({
        providers: z.array(modelProviderConfigSchema).min(1).max(20),
        defaultProviderId: z.string().trim().min(1).max(80).optional(),
      })
      .parse(await c.req.json())
    const current = loadWorkspaceConfig(repoPath)
    const defaultId =
      parsed.defaultProviderId &&
      parsed.providers.some((p) => p.id === parsed.defaultProviderId)
        ? parsed.defaultProviderId
        : parsed.providers[0]!.id
    const updated = saveWorkspaceConfig(repoPath, {
      ...current,
      providers: parsed.providers,
      defaultProviderId: defaultId,
    })
    syncProjectLibrary(repoPath, db.listRaceRuns(100))
    bus.emit({ type: "config_updated", source: "ui", at: new Date().toISOString() })
    return c.json({ config: redactConfigForClient(repoPath, updated) })
  })

  // Racers management (optimistic UI & harness)
  app.put("/api/racers", async (c) => {
    const parsed = z
      .object({ racers: z.array(racerVariantSchema) })
      .parse(await c.req.json())
    const current = loadWorkspaceConfig(repoPath)
    const updated = saveWorkspaceConfig(repoPath, {
      ...current,
      racers: parsed.racers,
      onboarding: {
        ...current.onboarding,
        racersSelected: parsed.racers.some((r) => r.enabled),
      },
    })
    bus.emit({ type: "config_updated", source: "ui", at: new Date().toISOString() })
    return c.json({ racers: updated.racers })
  })

  // Pre-flight cost estimation
  app.post("/api/races/estimate", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      datasetName?: string
      stage?: "qualifying" | "full"
      trials?: number
      variantIds?: string[]
    }
    const config = loadWorkspaceConfig(repoPath)
    const datasetName = body.datasetName || config.activeDataset
    const allItems = loadDatasetItems(repoPath, datasetName)
    const items =
      (body.stage ?? "qualifying") === "qualifying"
        ? allItems.filter((i) => i.approved && i.qualifying)
        : allItems.filter((i) => i.approved)
    const variants = body.variantIds?.length
      ? config.racers.filter((r) => body.variantIds?.includes(r.id))
      : config.racers.filter((r) => r.enabled)

    const catalog = await fetchOpenRouterCatalog().catch(() => [])
    const estimate = estimatePreflightRaceCost({
      variants,
      itemCount: Math.max(items.length, 1),
      trials: body.trials ?? 1,
      catalog,
      judgeMode: config.judgeMode,
      judgeModelId: config.judgeModelId,
      hasRubricItems: items.some((i) => i.rubric.length > 0),
    })
    return c.json({ estimate, itemCount: items.length, variantCount: variants.length })
  })

  // Races CRUD & execution
  app.get("/api/races", (c) => {
    return c.json({ races: db.listRaceRuns(30) })
  })

  app.get("/api/races/:id", (c) => {
    const run = db.getRaceRun(c.req.param("id"))
    if (!run) return c.json({ error: "Race not found" }, 404)
    return c.json({ race: run })
  })

  app.post("/api/races", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      agentId?: string
      datasetName?: string
      stage?: "qualifying" | "full"
      variantIds?: string[]
      itemIds?: string[]
      trials?: number
      budgetUsd?: number
      concurrency?: number
      judgeMode?: "harness" | "api"
      judgeModelId?: string | null
      useCache?: boolean
      validatedOnly?: boolean
    }
    try {
      // Absorb any recent IDE edits to eval-properties.json or rubric.md before starting the race
      syncProjectLibrary(repoPath, db.listRaceRuns(100))
      const race = await races.startRace(body)
      return c.json({ race }, 201)
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  // Blind Harness-as-a-Judge endpoints (fetch anonymized answers & submit binary verdicts)
  app.get("/api/races/:id/pending-judgments", (c) => {
    const limitRaw = c.req.query("limit")
    const limit = limitRaw ? Number(limitRaw) : 20
    try {
      const batch = races.getPendingJudgments(
        c.req.param("id"),
        Number.isFinite(limit) ? limit : 20,
      )
      return c.json(batch)
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        404,
      )
    }
  })

  app.post("/api/races/:id/judgments", async (c) => {
    const parsed = z
      .object({
        judgeName: z.string().max(120).optional(),
        judgments: z
          .array(
            z.object({
              blindId: z.string().min(1),
              checks: z
                .array(
                  z.object({
                    id: z.string().min(1),
                    reasoning: z.string().min(1).max(2_000),
                    pass: z.boolean(),
                  }),
                )
                .min(1),
            }),
          )
          .min(1)
          .max(100),
      })
      .parse(await c.req.json())
    try {
      const outcome = races.submitHarnessJudgments(c.req.param("id"), parsed)
      return c.json(outcome)
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  // Deterministic response cache management (Promptfoo-style zero-cost re-grading)
  app.delete("/api/cache", (c) => {
    const cleared = db.clearResponseCache()
    return c.json({ ok: true, cleared })
  })

  // Tenant -> Project Markdown (.md) & eval-properties.json Read-Only Library
  // (.md authoring stays exclusively with the coding-agent harness; users edit eval-properties.json in their IDE)
  app.get("/api/library", (c) => {
    const index = listProjectLibrary(repoPath, db.listRaceRuns(100))
    return c.json(index)
  })

  app.get("/api/library/file", (c) => {
    const relPath = c.req.query("path") || ""
    if (!relPath.trim()) {
      return c.json({ error: "Missing ?path= query parameter" }, 400)
    }
    try {
      // Sync first so recent IDE edits to eval-properties.json reflect immediately
      syncProjectLibrary(repoPath, db.listRaceRuns(100))
      const file = readProjectMarkdownFile(repoPath, relPath)
      return c.json({ file })
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  app.post("/api/library/prompts/validate", async (c) => {
    const body = z
      .object({
        path: z.string().min(1).max(400),
        validationStatus: z.enum(["proposed", "validated"]),
      })
      .parse(await c.req.json())
    try {
      const file = setProjectPromptValidation(
        repoPath,
        body.path,
        body.validationStatus,
        db.listRaceRuns(100),
      )
      bus.emit({
        type: "files_changed",
        path: body.path,
        at: new Date().toISOString(),
      })
      if (file.suiteName) {
        bus.emit({
          type: "dataset_updated",
          datasetName: file.suiteName,
          source: "ui",
          at: new Date().toISOString(),
        })
      }
      return c.json({ file })
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  app.post("/api/library/project", async (c) => {
    const body = z
      .object({
        tenantId: z.string().min(1).max(80).default("local"),
        projectId: z.string().min(1).max(120),
        projectName: z.string().min(1).max(120).optional(),
      })
      .parse(await c.req.json())
    const config = loadWorkspaceConfig(repoPath)
    const next = saveWorkspaceConfig(repoPath, {
      ...config,
      tenantId: sanitizeSlug(body.tenantId, "local"),
      projectId: sanitizeSlug(body.projectId, "default"),
      ...(body.projectName?.trim() ? { projectName: body.projectName.trim() } : {}),
    })
    syncProjectLibrary(repoPath, db.listRaceRuns(100))
    bus.emit({
      type: "config_updated",
      source: "ui",
      at: new Date().toISOString(),
    })
    bus.emit({
      type: "files_changed",
      path: ".evalrace/config.json",
      at: new Date().toISOString(),
    })
    return c.json({
      config: redactConfigForClient(repoPath, next),
      library: listProjectLibrary(repoPath, db.listRaceRuns(100)),
    })
  })

  // Human-in-the-Loop (HITL) Proposals Inbox (`.evalrace/proposals/`)
  app.get("/api/proposals", (c) => {
    const proposals = listProposals(repoPath)
    return c.json({
      proposals,
      pendingCount: proposals.filter((p) => p.status === "pending").length,
    })
  })

  app.post("/api/proposals", async (c) => {
    const parsed = z
      .object({
        source: z.string().min(1).max(80).default("CLI Harness"),
        kind: z.enum([
          "plan",
          "onboarding",
          "config",
          "dataset",
          "racers",
          "plans",
          "rubric",
        ]),
        title: z.string().min(1).max(200),
        summary: z.string().max(2_000).default(""),
        targetFiles: z.array(z.string()).default([]),
        payload: z.record(z.string(), z.unknown()),
        markdownPreview: z.string().default(""),
      })
      .parse(await c.req.json())

    const proposal = createProposal(repoPath, parsed)
    bus.emit({
      type: "proposal_created",
      proposalId: proposal.id,
      kind: proposal.kind,
      title: proposal.title,
      source: proposal.source,
      at: proposal.createdAt,
    })
    return c.json({ ok: true, proposal }, 201)
  })

  app.post("/api/proposals/:id/approve", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      acceptedItemIds?: string[]
      validatedItemIds?: string[]
      editedItems?: Record<string, Partial<DatasetItem>>
      editedInventory?: AppInventory
    }
    try {
      const result = approveProposal(repoPath, c.req.param("id"), {
        ...(Array.isArray(body.acceptedItemIds)
          ? { acceptedItemIds: body.acceptedItemIds }
          : {}),
        ...(Array.isArray(body.validatedItemIds)
          ? { validatedItemIds: body.validatedItemIds }
          : {}),
        ...(body.editedItems && typeof body.editedItems === "object"
          ? { editedItems: body.editedItems }
          : {}),
        ...(body.editedInventory && typeof body.editedInventory === "object"
          ? { editedInventory: body.editedInventory }
          : {}),
      })
      bus.emit({
        type: "proposal_resolved",
        proposalId: result.proposal.id,
        status: "approved",
        at: new Date().toISOString(),
      })
      return c.json({ ok: true, ...result })
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  app.post("/api/proposals/:id/reject", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string }
    try {
      const proposal = rejectProposal(repoPath, c.req.param("id"), body.reason)
      bus.emit({
        type: "proposal_resolved",
        proposalId: proposal.id,
        status: "rejected",
        at: new Date().toISOString(),
      })
      return c.json({ ok: true, proposal })
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  // Direct Markdown viewer & editor for `.evalrace/suites/<name>/<id>.md`
  app.get("/api/datasets/:name/items/:id/markdown", (c) => {
    const found = readDatasetItemMarkdown(
      repoPath,
      c.req.param("name"),
      c.req.param("id"),
    )
    if (!found) return c.json({ error: "Case not found" }, 404)
    return c.json(found)
  })

  app.put("/api/datasets/:name/items/:id/markdown", async (c) => {
    const body = (await c.req.json()) as { markdown?: string }
    if (typeof body.markdown !== "string") {
      return c.json({ error: "markdown string is required" }, 400)
    }
    try {
      const item = writeDatasetItemMarkdown(
        repoPath,
        c.req.param("name"),
        c.req.param("id"),
        body.markdown,
      )
      bus.emit({
        type: "dataset_updated",
        datasetName: c.req.param("name"),
        source: "ui",
        at: new Date().toISOString(),
      })
      return c.json({ ok: true, item })
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  // Global Rubric Markdown (`.evalrace/rubric.md`)
  app.get("/api/rubric", (c) => {
    return c.json({
      filePath: ".evalrace/rubric.md",
      markdown: loadGlobalRubric(repoPath),
    })
  })

  app.put("/api/rubric", async (c) => {
    const body = (await c.req.json()) as { markdown?: string }
    if (typeof body.markdown !== "string") {
      return c.json({ error: "markdown string is required" }, 400)
    }
    const markdown = saveGlobalRubric(repoPath, body.markdown)
    bus.emit({
      type: "rubric_updated",
      source: "ui",
      at: new Date().toISOString(),
    })
    return c.json({ ok: true, markdown })
  })

  // SaaS Plan Tiers (`.evalrace/plans.json`) & Model Tier Recommendations
  app.get("/api/plans", (c) => {
    return c.json({ tiers: loadPlanTiers(repoPath) })
  })

  app.put("/api/plans", async (c) => {
    const body = (await c.req.json()) as { tiers?: unknown[] }
    const tiers = z.array(planTierSchema).min(1).max(12).parse(body.tiers ?? [])
    const saved = savePlanTiers(repoPath, tiers)
    bus.emit({
      type: "plans_updated",
      source: "ui",
      at: new Date().toISOString(),
    })
    return c.json({ ok: true, tiers: saved })
  })

  app.get("/api/races/:id/plan-recommendations", (c) => {
    const run = db.getRaceRun(c.req.param("id"))
    if (!run) return c.json({ error: "Race not found" }, 404)
    const tiers = loadPlanTiers(repoPath)
    const items = loadDatasetItems(repoPath, run.datasetName)
    const reviews = db.listHumanReviewsForRun(run.id)
    const recommendations = computePlanTierRecommendations({
      tiers,
      variants: run.variants,
      summaries: run.summaries,
      scenarioWinners: run.scenarioWinners,
    })
    const brief = computeDecisionBrief({
      run,
      datasetItems: items,
      reviews,
      recommendations,
    })
    return c.json({
      runId: run.id,
      recommendations,
      routingCode: buildRoutingCodeSnippet(recommendations, {
        runId: run.id,
        datasetName: run.datasetName,
        gitCommit: run.reproducibility?.gitCommit ?? null,
        datasetHash: run.reproducibility?.datasetHash ?? null,
        confidence: brief.confidence,
      }),
    })
  })

  // Executive Plain-Language Decision Brief + Honest Uncertainty + Calibration
  app.get("/api/races/:id/brief", (c) => {
    const run = db.getRaceRun(c.req.param("id"))
    if (!run) return c.json({ error: "Race not found" }, 404)
    const tiers = loadPlanTiers(repoPath)
    const items = loadDatasetItems(repoPath, run.datasetName)
    const reviews = db.listHumanReviewsForRun(run.id)
    const calibration = computeJudgeCalibration(run.results, reviews)
    const recommendations = computePlanTierRecommendations({
      tiers,
      variants: run.variants,
      summaries: run.summaries,
      scenarioWinners: run.scenarioWinners,
    })
    const brief = computeDecisionBrief({
      run,
      datasetItems: items,
      reviews,
      recommendations,
    })
    return c.json({
      runId: run.id,
      brief,
      calibration,
      recommendations,
      routingCode: buildRoutingCodeSnippet(recommendations, {
        runId: run.id,
        datasetName: run.datasetName,
        gitCommit: run.reproducibility?.gitCommit ?? null,
        datasetHash: run.reproducibility?.datasetHash ?? null,
        confidence: brief.confidence,
      }),
    })
  })

  // Human Reviews + Axial Error Coding + Judge Calibration (Cohen's Kappa)
  app.get("/api/races/:id/reviews", (c) => {
    const run = db.getRaceRun(c.req.param("id"))
    if (!run) return c.json({ error: "Race not found" }, 404)
    const reviews = db.listHumanReviewsForRun(run.id)
    const calibration = computeJudgeCalibration(run.results, reviews)
    return c.json({ reviews, calibration })
  })

  app.put("/api/races/:id/reviews/:resultId", async (c) => {
    const run = db.getRaceRun(c.req.param("id"))
    if (!run) return c.json({ error: "Race not found" }, 404)
    const resultId = c.req.param("resultId")
    const slot = run.results.find((r) => r.id === resultId)
    if (!slot) return c.json({ error: "Result not found in race" }, 404)

    const existing = db
      .listHumanReviewsForRun(run.id)
      .find((r) => r.resultId === resultId)

    const body = (await c.req.json()) as {
      verdict?: "pass" | "fail" | null
      highlighted?: boolean
      failureTags?: string[]
      notes?: string
    }
    const nextVerdict =
      body.verdict === null
        ? undefined
        : body.verdict !== undefined
          ? body.verdict
          : existing?.verdict

    const review = humanReviewSchema.parse({
      resultId,
      runId: run.id,
      itemId: slot.itemId,
      variantId: slot.variantId,
      ...(nextVerdict ? { verdict: nextVerdict } : {}),
      highlighted:
        body.highlighted !== undefined
          ? body.highlighted
          : (existing?.highlighted ?? false),
      failureTags: body.failureTags ?? existing?.failureTags ?? [],
      notes: body.notes ?? existing?.notes ?? "",
      updatedAt: new Date().toISOString(),
    })
    db.upsertHumanReview(review)
    const reviews = db.listHumanReviewsForRun(run.id)
    const calibration = computeJudgeCalibration(run.results, reviews)
    bus.emit({
      type: "review_updated",
      runId: run.id,
      resultId,
      at: review.updatedAt,
    })
    return c.json({ ok: true, review, reviews, calibration })
  })

  app.post("/api/races/:id/regrade", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { runJudge?: boolean }
    try {
      const race = await races.regradeRace(c.req.param("id"), {
        runJudge: Boolean(body.runJudge),
      })
      return c.json({ ok: true, race })
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  app.post("/api/races/:id/stop", (c) => {
    const stopped = races.stopRace(c.req.param("id"))
    return c.json({ stopped })
  })

  app.post("/api/races/:id/promote", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      trials?: number
      budgetUsd?: number
    }
    try {
      const race = await races.promoteFinalists(c.req.param("id"), body)
      return c.json({ race }, 201)
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : String(error) },
        400,
      )
    }
  })

  app.get("/api/races/:id/export/:format", (c) => {
    const run = db.getRaceRun(c.req.param("id"))
    if (!run) return c.json({ error: "Race not found" }, 404)
    const format = c.req.param("format")
    const safeRunId = run.id.replace(/[^a-zA-Z0-9._-]+/g, "_")
    const reviews = db.listHumanReviewsForRun(run.id)
    if (format === "markdown" || format === "md") {
      return c.text(renderRaceMarkdown(run), 200, {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="evalrace-${safeRunId}.md"`,
      })
    }
    if (format === "html") {
      const config = loadWorkspaceConfig(repoPath)
      const datasetItems = loadDatasetItems(repoPath, run.datasetName)
      const plans = loadPlanTiers(repoPath)
      return c.html(
        renderRaceHtmlSnapshot(run, {
          projectName: config.projectName,
          tenantId: config.tenantId,
          projectId: config.projectId,
          datasetItems,
          reviews,
          plans,
          safetyGates: config.safetyGates,
        }),
        200,
        {
          "Content-Disposition": `inline; filename="evalrace-${safeRunId}.html"`,
        },
      )
    }
    if (format === "csv") {
      return c.text(renderRaceCsv(run, reviews), 200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="evalrace-${safeRunId}.csv"`,
      })
    }
    if (format === "dpo" || format === "jsonl") {
      return c.text(renderRaceDpoJsonl(run, reviews), 200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Content-Disposition": `attachment; filename="evalrace-${safeRunId}-dpo.jsonl"`,
      })
    }
    return c.json({ run, reviews })
  })

  // Git-tracked Commit Evolution & Run-to-Run Diff
  app.get("/api/evolution", (c) => {
    const dataset = c.req.query("dataset") || undefined
    const variant = c.req.query("variant") || undefined
    const runs = db.listRaceRuns(80)
    const timeline = buildEvolutionTimeline(runs, {
      datasetName: dataset,
      variantKey: variant,
    })

    let latestDiff = timeline.latestDiff
    if (latestDiff) {
      const headRun = runs.find((r) => r.id === latestDiff!.headRunId)
      const gitRange = inspectGitRange(repoPath, {
        baseCommit: latestDiff.baseCommit,
        headCommit: latestDiff.headCommit,
        headDirty: latestDiff.headDirty,
        headChangedFiles: headRun?.reproducibility?.changedFiles ?? [],
      })
      latestDiff = { ...latestDiff, gitRange }
    }

    return c.json({
      points: timeline.points,
      variantTracks: timeline.variantTracks,
      datasets: timeline.datasets,
      latestDiff,
    })
  })

  app.get("/api/evolution/diff", (c) => {
    const baseRunId = c.req.query("baseRunId")?.trim()
    const headRunId = c.req.query("headRunId")?.trim()
    const variant = c.req.query("variant") || undefined

    if (!baseRunId || !headRunId) {
      return c.json(
        { error: "baseRunId and headRunId query parameters are required." },
        400,
      )
    }

    const baseRun = db.getRaceRun(baseRunId)
    const headRun = db.getRaceRun(headRunId)
    if (!baseRun || !headRun) {
      return c.json({ error: "One or both race runs were not found." }, 404)
    }

    const diff = compareRaceRuns(baseRun, headRun, { variantKey: variant })
    const gitRange = inspectGitRange(repoPath, {
      baseCommit: diff.baseCommit,
      headCommit: diff.headCommit,
      headDirty: diff.headDirty,
      headChangedFiles: headRun.reproducibility?.changedFiles ?? [],
    })

    return c.json({ diff: { ...diff, gitRange } })
  })

  // Harness MCP bridge status & live ping (EvalRace never spawns background CLIs)
  app.get("/api/harness/sessions", (c) => {
    return c.json({
      harnesses: detectInstalledHarnesses(serverBaseUrl),
      sessions: harnesses.listSessions(),
    })
  })

  app.post("/api/harness/ping", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { name?: string }
    harnesses.recordHeartbeat(body.name?.trim() || "Connected Harness")
    return c.json({ ok: true })
  })

  // Explicit 404 JSON for unknown /api/* endpoints instead of falling through to SPA HTML
  app.all("/api/*", (c) => c.json({ error: "API route not found" }, 404))

  // Serve built Vite SPA in unified production/CLI mode
  if (options.staticWebDir && fs.existsSync(options.staticWebDir)) {
    const staticRoot = path.resolve(options.staticWebDir)
    const mimeTypes: Record<string, string> = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".json": "application/json",
      ".woff2": "font/woff2",
    }

    app.get("*", (c) => {
      const reqPath = c.req.path === "/" ? "/index.html" : c.req.path
      const relPath = reqPath.replace(/^\/+/, "")
      const candidate = path.resolve(staticRoot, relPath)
      if (
        candidate !== staticRoot &&
        !candidate.startsWith(staticRoot + path.sep)
      ) {
        return c.text("Forbidden", 403)
      }
      const target =
        fs.existsSync(candidate) && fs.statSync(candidate).isFile()
          ? candidate
          : path.join(staticRoot, "index.html")
      if (!fs.existsSync(target)) return c.text("UI build not found.", 404)
      const ext = path.extname(target)
      return c.body(fs.readFileSync(target), 200, {
        "Content-Type": mimeTypes[ext] ?? "application/octet-stream",
        "Cache-Control":
          ext === ".html"
            ? "no-store, must-revalidate"
            : "public, max-age=31536000, immutable",
      })
    })
  }

  return { app, db, bus, races, harnesses }
}
