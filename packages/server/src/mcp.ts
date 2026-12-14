import path from "node:path"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server"
import { z } from "zod"

import {
  ARTIFICIAL_ANALYSIS_INDEX_HINTS,
  CURATED_PRIORS_UPDATED_AT,
  agentTargetSchema,
  appInventorySchema,
  approveProposal,
  buildEvolutionTimeline,
  computeDecisionBrief,
  computePlanTierRecommendations,
  createProposal,
  datasetItemSchema,
  defaultAuthStyleForKind,
  enrichModelsWithBenchmarks,
  fetchProviderModelsCatalog,
  getItemValidationStatus,
  inspectGitRange,
  inspectRepository,
  listDatasets,
  listProposals,
  loadAppInventory,
  loadDatasetItems,
  loadPlanTiers,
  loadWorkspaceConfig,
  modelProviderConfigSchema,
  planTierSchema,
  racerVariantSchema,
  readRepoEnvSecret,
  resolveBenchmarkDomain,
  resolveConfiguredProviders,
  resolveProviderApiKey,
  resolveProviderForVariant,
  resolveWorkspaceAgents,
  runStdioAdapter,
  sanitizeDatasetSlug,
  serializeDatasetItemMarkdown,
  type AdapterEvent,
  type ProposalKind,
} from "@evalrace/core"

import type { EvalRaceDatabase } from "./db.js"
import type { EvalRaceEventBus } from "./event-bus.js"
import type { HarnessManager } from "./harness.js"
import { EVALRACE_MCP_APP_HTML } from "./mcp-app/generated-html.js"
import type { RaceEngine } from "./race-runner.js"

const EVALRACE_APP_URI = "ui://evalrace/visualizer.html"
const INLINE_UI_META = {
  ui: { resourceUri: EVALRACE_APP_URI },
}
const PANE_UI_META = {
  ui: { resourceUri: EVALRACE_APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [{ type: "aux_pane", title: "EvalRace" }],
  },
}
const APP_ONLY_META = {
  ui: { visibility: ["app"] as Array<"app" | "model"> },
}

export type McpDeps = {
  repoPath: string
  db: EvalRaceDatabase
  bus: EvalRaceEventBus
  races: RaceEngine
  harnesses: HarnessManager
  getServerBaseUrl: () => string
}

function createEvalRaceMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({
    name: "evalrace",
    version: "0.1.0",
  })

  const touchHarness = (name = "MCP Harness") => {
    deps.harnesses.recordHeartbeat(name)
  }

  const updateActiveTask = (patch: {
    taskId?: string
    harnessName?: string
    status?:
      | "waiting"
      | "in_progress"
      | "awaiting_approval"
      | "running"
      | "completed"
      | "blocked"
      | "failed"
    stage?: string
    lastUpdate?: string
    proposalId?: string | null
    runId?: string | null
    error?: string | null
  }) => {
    const config = loadWorkspaceConfig(deps.repoPath)
    const baseTask =
      (patch.taskId ? deps.db.getTask(patch.taskId) : null) ??
      deps.db.ensureActiveTask({
        tenantId: config.tenantId || "local",
        projectId: config.projectId || config.projectName,
      })
    const updated = deps.db.saveTask({
      ...baseTask,
      ...(patch.harnessName ? { harnessName: patch.harnessName } : {}),
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.stage ? { stage: patch.stage } : {}),
      ...(patch.lastUpdate ? { lastUpdate: patch.lastUpdate } : {}),
      ...(patch.proposalId !== undefined ? { proposalId: patch.proposalId } : {}),
      ...(patch.runId !== undefined ? { runId: patch.runId } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      updatedAt: new Date().toISOString(),
    })
    deps.bus.emit({ type: "task_updated", task: updated })
    return updated
  }

  const buildUiLinks = (runId?: string | null) => {
    const base = deps.getServerBaseUrl()
    const runQs = runId ? `&runId=${encodeURIComponent(runId)}` : ""
    return {
      dashboard: base,
      wizard: `${base}/?mode=wizard`,
      approvals: `${base}/?tab=approvals`,
      race: `${base}/?tab=race${runQs}`,
      brief: `${base}/?tab=brief${runQs}`,
      plans: `${base}/?tab=plans${runQs}`,
      evolution: `${base}/?tab=evolution`,
      datasets: `${base}/?tab=datasets`,
    }
  }

  /**
   * Validates optional `tenantId` / `projectId` sent by a coding harness so
   * multi-project / multi-tenant agents never accidentally mutate the wrong workspace.
   */
  const checkWorkspaceTarget = (input?: {
    tenantId?: string
    projectId?: string
  }) => {
    const config = loadWorkspaceConfig(deps.repoPath)
    const expectedTenant = config.tenantId || "local"
    const expectedProject = config.projectId || config.projectName

    if (
      input?.tenantId &&
      input.tenantId.trim().toLowerCase() !== expectedTenant.toLowerCase()
    ) {
      return {
        isError: true as const,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: `Tenant mismatch: this EvalRace server is bound to tenant "${expectedTenant}" (project "${expectedProject}"), not "${input.tenantId}". Check your MCP URL or switch workspace.`,
                expectedTenantId: expectedTenant,
                expectedProjectId: expectedProject,
                repoPath: deps.repoPath,
              },
              null,
              2,
            ),
          },
        ],
      }
    }

    if (
      input?.projectId &&
      input.projectId.trim().toLowerCase() !== expectedProject.toLowerCase() &&
      input.projectId.trim().toLowerCase() !== config.projectName.toLowerCase()
    ) {
      return {
        isError: true as const,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: `Project mismatch: this EvalRace server is bound to project "${expectedProject}" (${deps.repoPath}), not "${input.projectId}". Connect to the right EvalRace port/MCP endpoint for "${input.projectId}".`,
                expectedTenantId: expectedTenant,
                expectedProjectId: expectedProject,
                repoPath: deps.repoPath,
              },
              null,
              2,
            ),
          },
        ],
      }
    }

    return null
  }

  /** Builds structured JSON consumed by the interactive MCP App (`ui://evalrace/visualizer.html`). */
  const buildVisualizerStructured = (options: {
    view: "results" | "evolution" | "proposal" | "overview"
    runId?: string | null
    datasetName?: string | null
    variantKey?: string | null
  }) => {
    const config = loadWorkspaceConfig(deps.repoPath)
    const proposals = listProposals(deps.repoPath).slice(0, 10)
    const allRuns = deps.db.listRaceRuns(40)
    const targetRun = options.runId
      ? deps.db.getRaceRun(options.runId)
      : (allRuns[0] ?? null)
    const uiLinks = buildUiLinks(targetRun?.id ?? null)

    let raceData: Record<string, unknown> | null = null
    if (targetRun) {
      const items = loadDatasetItems(deps.repoPath, targetRun.datasetName)
      const reviews = deps.db.listHumanReviewsForRun(targetRun.id)
      const tiers = loadPlanTiers(deps.repoPath)
      const planRecs = computePlanTierRecommendations({
        tiers,
        variants: targetRun.variants,
        summaries: targetRun.summaries,
        scenarioWinners: targetRun.scenarioWinners,
      })
      const brief = computeDecisionBrief({
        run: targetRun,
        datasetItems: items,
        reviews,
        recommendations: planRecs,
      })

      raceData = {
        id: targetRun.id,
        stage: targetRun.stage,
        status: targetRun.status,
        datasetName: targetRun.datasetName,
        spentUsd: targetRun.spentUsd,
        trials: targetRun.trials,
        gitCommit: targetRun.reproducibility?.gitCommit ?? null,
        gitDirty: Boolean(targetRun.reproducibility?.gitDirty),
        headline: brief.headline,
        summary: brief.summary,
        confidence: brief.confidence,
        isInconclusive: brief.isInconclusive,
        summaries: targetRun.summaries.map((s) => ({
          variantId: s.variantId,
          variantName: s.variantName,
          modelId: s.modelId,
          passRate: s.passRate,
          qualityScore: s.qualityScore,
          avgCostUsd: s.avgCostUsd,
          p50LatencyMs: s.p50LatencyMs,
          gatePassed: s.gatePassed,
          paretoOptimal: s.paretoOptimal,
          itemsCompleted: s.itemsCompleted,
        })),
        scenarioWinners: targetRun.scenarioWinners.map((w) => ({
          scenarioType: w.scenarioType,
          itemCount: w.itemCount,
          winnerVariantName: w.winnerVariantName,
          winnerQuality: w.winnerQuality,
          winnerAvgCostUsd: w.winnerAvgCostUsd,
        })),
        planRecommendations: planRecs.map((rec) => ({
          tierName: rec.tier.name,
          monthlyPrice: rec.tier.monthlyPrice,
          currency: rec.tier.currency,
          variantName: rec.singleModel?.variantName ?? null,
          modelId: rec.singleModel?.modelId ?? null,
          marginPct: rec.singleModel?.effectiveMarginPct ?? null,
          savingsPct: rec.hybridRouter?.savingsVsSinglePct ?? null,
        })),
      }
    }

    const timeline = buildEvolutionTimeline(allRuns, {
      datasetName: options.datasetName ?? undefined,
      variantKey: options.variantKey ?? undefined,
    })
    let latestDiffSummary: Record<string, unknown> | null = null
    if (timeline.latestDiff) {
      const ld = timeline.latestDiff
      const headRun = allRuns.find((r) => r.id === ld.headRunId)
      const gitRange = inspectGitRange(deps.repoPath, {
        baseCommit: ld.baseCommit,
        headCommit: ld.headCommit,
        headDirty: ld.headDirty,
        headChangedFiles: headRun?.reproducibility?.changedFiles ?? [],
      })
      latestDiffSummary = {
        verdict: ld.verdict,
        headline: ld.headline,
        summary: ld.summary,
        baseCommit: ld.baseCommit,
        headCommit: ld.headCommit,
        passRateDelta: ld.passRateDelta,
        qualityDelta: ld.qualityDelta,
        fixedCount: ld.fixedCount,
        regressedCount: ld.regressedCount,
        sharedItemCount: ld.sharedItemCount,
        p50LatencyDeltaMs: ld.p50LatencyDeltaMs,
        costDeltaPct: ld.costDeltaPct,
        changedFiles: gitRange.files.slice(0, 12),
      }
    }

    return {
      view: options.view,
      tenantId: config.tenantId,
      projectId: config.projectId ?? config.projectName,
      projectName: config.projectName,
      executionMode: config.executionMode,
      dashboardUrl: deps.getServerBaseUrl(),
      uiLinks,
      race: raceData,
      evolution: {
        points: timeline.points.slice(-15).map((p) => ({
          runId: p.runId,
          shortLabel: p.shortLabel,
          gitCommit: p.gitCommit,
          gitCommitMessage: p.gitCommitMessage,
          gitDirty: p.gitDirty,
          datasetChangedFromPrev: p.datasetChangedFromPrev,
          passRate: p.passRate,
          qualityScore: p.qualityScore,
          avgCostUsd: p.avgCostUsd,
          p50LatencyMs: p.p50LatencyMs,
          gatePassed: p.gatePassed,
        })),
        latestDiff: latestDiffSummary,
      },
      proposals: proposals.map((p) => ({
        id: p.id,
        kind: p.kind,
        title: p.title,
        summary: p.summary,
        status: p.status,
        source: p.source,
        targetFiles: p.targetFiles,
      })),
    }
  }

  // Register the interactive MCP App HTML view (`ui://evalrace/visualizer.html`)
  // so Antigravity & MCP App hosts render Pareto charts, Leaderboards, Evolution,
  // and 1-click HITL Approvals right inside the harness!
  registerAppResource(
    server,
    "EvalRace Visualizer",
    EVALRACE_APP_URI,
    {
      description:
        "Interactive EvalRace visualization panel (Pareto Frontier, Model Standings, Commit Evolution, and HITL Approvals).",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    },
    async () => ({
      contents: [
        {
          uri: EVALRACE_APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: EVALRACE_MCP_APP_HTML,
        },
      ],
    }),
  )

  const checkReadOnly = (toolName: string) => {
    if (process.env.EVALRACE_MCP_READ_ONLY === "true") {
      return {
        isError: true as const,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              error: `EvalRace MCP is running in read-only mode (EVALRACE_MCP_READ_ONLY=true); "${toolName}" is disabled.`,
            }),
          },
        ],
      }
    }
    return null
  }

  const stageProposal = (input: {
    source: string
    kind: ProposalKind
    title: string
    summary: string
    targetFiles: string[]
    payload: Record<string, unknown>
    markdownPreview: string
  }) => {
    const ro = checkReadOnly(`propose_${input.kind}`)
    if (ro) return ro
    const proposal = createProposal(deps.repoPath, input)
    const uiLinks = buildUiLinks()
    deps.bus.emit({
      type: "proposal_created",
      proposalId: proposal.id,
      kind: proposal.kind,
      title: proposal.title,
      source: proposal.source,
      at: proposal.createdAt,
    })
    deps.harnesses.recordMcpActivity({
      tool: `propose_${proposal.kind}`,
      harnessName: proposal.source,
      summary: `Staged HITL ${proposal.kind} proposal: ${proposal.title}`,
      uiUrl: uiLinks.approvals,
    })
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              ok: true,
              requiresHumanApproval: true,
              status: "pending",
              proposalId: proposal.id,
              kind: proposal.kind,
              targetFiles: proposal.targetFiles,
              reviewUrl: uiLinks.approvals,
              uiLinks,
              nextStepHint: `Share ${uiLinks.approvals} (or ${uiLinks.wizard}) with the user so they can review & approve in one click.`,
              message:
                "Staged for human-in-the-loop approval. No live .md/.json config files were modified until the human approves it in the EvalRace dashboard.",
            },
            null,
            2,
          ),
        },
      ],
      structuredContent: buildVisualizerStructured({ view: "proposal" }),
    }
  }

  server.registerTool(
    "evalrace_status",
    {
      title: "Get EvalRace dashboard, proposals & onboarding status",
      description:
        "Inspect the connected repository, tenantId/projectId, detected stack, onboarding checklist, pending HITL proposals, datasets, plan tiers, racers, recent races, and clickable UI URLs.",
      inputSchema: {
        harnessName: z.string().optional(),
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        taskId: z.string().optional(),
      },
    },
    async ({ harnessName, tenantId, projectId, taskId }) => {
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || "MCP Harness"
      touchHarness(source)
      const config = loadWorkspaceConfig(deps.repoPath)
      const activeTask = updateActiveTask({
        taskId,
        harnessName: source,
        ...(taskId ? { status: "in_progress", stage: "Inspecting repository", lastUpdate: `${source} checked workspace status.` } : {}),
      })
      const inspection = inspectRepository(deps.repoPath)
      const inventory = loadAppInventory(deps.repoPath)
      const datasets = listDatasets(deps.repoPath)
      const activeItems = loadDatasetItems(deps.repoPath, config.activeDataset)
      const validatedQuestions = activeItems.filter(
        (i) => getItemValidationStatus(i) === "validated",
      ).length
      const proposedQuestions = activeItems.length - validatedQuestions
      const plans = loadPlanTiers(deps.repoPath)
      const proposals = listProposals(deps.repoPath)
      const recentRaces = deps.db.listRaceRuns(5).map((r) => ({
        id: r.id,
        stage: r.stage,
        agentId: r.agentId ?? null,
        agentName: r.agentName ?? null,
        status: r.status,
        judgeMode: r.judgeMode ?? (r.judgeModelId ? "api" : "harness"),
        pendingJudgeCount: r.pendingJudgeCount ?? 0,
        datasetName: r.datasetName,
        spentUsd: r.spentUsd,
        gitCommit: r.reproducibility?.gitCommit ?? null,
        gitDirty: Boolean(r.reproducibility?.gitDirty),
        summaries: r.summaries,
      }))
      const uiLinks = buildUiLinks(recentRaces[0]?.id ?? null)
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_status",
        harnessName: source,
        summary: `Connected & verified project ${config.tenantId}/${config.projectId ?? config.projectName}`,
        uiUrl: uiLinks.dashboard,
      })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                tenantId: config.tenantId,
                projectId: config.projectId ?? config.projectName,
                activeTask,
                dashboardUrl: deps.getServerBaseUrl(),
                uiLinks,
                governance: "human-in-the-loop (all config changes stage a proposal for UI approval)",
                inspection,
                agents: resolveWorkspaceAgents(config, inventory),
                activeAgentId: config.activeAgentId ?? null,
                inventory,
                questionBuckets: {
                  proposed: proposedQuestions,
                  validated: validatedQuestions,
                },
                pendingProposals: proposals.filter((p) => p.status === "pending").length,
                config: {
                  ...config,
                  openRouterApiKey: config.openRouterApiKey ? "[configured]" : undefined,
                  artificialAnalysisApiKey: config.artificialAnalysisApiKey
                    ? "[configured]"
                    : undefined,
                },
                datasets,
                plans,
                recentRaces,
              },
              null,
              2,
            ),
          },
        ],
      }
    },
  )

  server.registerTool(
    "evalrace_list_proposals",
    {
      title: "List HITL configuration proposals & human review feedback",
      description:
        "Check pending, approved, or rejected proposals (including any human rejectionReason so the harness can revise and re-propose).",
      inputSchema: {
        status: z.enum(["all", "pending", "approved", "rejected"]).default("all"),
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
      },
    },
    async ({ status, tenantId, projectId }) => {
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      touchHarness("MCP Harness")
      const all = listProposals(deps.repoPath)
      const filtered = status === "all" ? all : all.filter((p) => p.status === status)
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              filtered.map((p) => ({
                id: p.id,
                status: p.status,
                kind: p.kind,
                title: p.title,
                summary: p.summary,
                targetFiles: p.targetFiles,
                rejectionReason: p.rejectionReason ?? null,
                createdAt: p.createdAt,
                updatedAt: p.updatedAt,
              })),
              null,
              2,
            ),
          },
        ],
      }
    },
  )

  registerAppTool(
    server,
    "evalrace_propose_plan",
    {
      title: "Propose a bundled HITL Evaluation Plan (recommended entry point)",
      description:
        "Stage ONE cohesive, human-readable Evaluation Plan proposal combining repository onboarding, adapterFile (for real app agents), data-privacy/provider disclosure, pilot cost estimate, Markdown eval cases (with provenance), OpenRouter racers, SaaS plan tiers, and rubric policy for single-click human approval. Renders an interactive approval card in MCP App hosts.",
      _meta: INLINE_UI_META,
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        taskId: z.string().optional(),
        harnessName: z.string().optional(),
        objective: z.string().min(5).max(1_000),
        estimatedPilotCostUsd: z.number().min(0).max(500).optional(),
        budgetCapUsd: z.number().min(0.05).max(500).optional(),
        defaultProviderId: z.string().trim().max(80).optional(),
        providers: z.array(modelProviderConfigSchema).max(20).optional(),
        activeAgentId: z.string().trim().max(80).optional(),
        agents: z.array(agentTargetSchema).max(40).optional(),
        judgeMode: z.enum(["harness", "api"]).optional(),
        judgeModelId: z.string().optional(),
        externalProviders: z.array(z.string()).default([]),
        containsSensitiveData: z.boolean().default(false),
        privacyNotes: z.string().max(1_000).optional(),
        onboarding: z
          .object({
            projectName: z.string().min(1).max(120).optional(),
            domain: z.string().min(1).max(80).optional(),
            executionMode: z.enum(["adapter", "openrouter-direct"]).optional(),
            adapterCommand: z.string().max(500).optional(),
            adapterCwd: z.string().max(500).optional(),
            systemPrompt: z.string().max(24_000).optional(),
            verifierCommand: z.string().max(500).optional(),
          })
          .optional(),
        inventory: appInventorySchema.optional(),
        adapterFile: z
          .object({
            filename: z.string().min(1).max(80).default("adapter.ts"),
            command: z.string().min(1).max(500),
            cwd: z.string().max(500).optional(),
            code: z.string().min(20).max(40_000),
          })
          .optional(),
        verifierFile: z
          .object({
            filename: z.string().min(1).max(80).default("verifier.ts"),
            command: z.string().min(1).max(500),
            code: z.string().min(20).max(40_000),
          })
          .optional(),
        dataset: z
          .object({
            datasetName: z.string().min(1).max(120),
            mode: z.enum(["merge", "replace"]).default("merge"),
            items: z.array(datasetItemSchema).min(1).max(200),
          })
          .optional(),
        racers: z.array(racerVariantSchema).max(16).optional(),
        plans: z.array(planTierSchema).max(12).optional(),
        rubricMarkdown: z.string().max(40_000).optional(),
      },
    },
    async (args) => {
      const mismatch = checkWorkspaceTarget({
        tenantId: args.tenantId,
        projectId: args.projectId,
      })
      if (mismatch) return mismatch
      const source = args.harnessName || "MCP Harness"
      touchHarness(source)
      const targetFiles: string[] = []
      if (args.onboarding || args.racers?.length || args.budgetCapUsd || args.adapterFile || args.agents?.length) {
        targetFiles.push(".evalrace/config.json")
      }
      if (args.inventory) {
        targetFiles.push(".evalrace/inventory.json")
      }
      if (args.adapterFile) {
        const cleanName = args.adapterFile.filename.replace(/^\.?\/?\.evalrace\//, "")
        targetFiles.push(`.evalrace/${cleanName}`)
      }
      if (args.verifierFile) {
        const cleanName = args.verifierFile.filename.replace(/^\.?\/?\.evalrace\//, "")
        targetFiles.push(`.evalrace/${cleanName}`)
      }
      if (args.dataset?.items.length) {
        const slug = sanitizeDatasetSlug(args.dataset.datasetName)
        targetFiles.push(
          ...args.dataset.items.map(
            (i) => `.evalrace/prompts/${slug}/${sanitizeDatasetSlug(i.id)}.md`,
          ),
        )
      }
      if (args.plans?.length) targetFiles.push(".evalrace/plans.json")
      if (args.rubricMarkdown?.trim()) targetFiles.push(".evalrace/rubric.md")

      const lines = [
        `# Bundled Evaluation Plan`,
        "",
        `**Objective:** ${args.objective}`,
        `**Execution Mode:** ${args.adapterFile || args.onboarding?.executionMode === "adapter" ? "**Real Application Agent (Adapter + Tools)**" : "Direct OpenRouter (System Prompt Only)"}`,
        "",
        "## Data Privacy & Cost Disclosure",
        `- **External providers contacted:** ${args.externalProviders.join(", ")}`,
        `- **Confidential / client data included:** ${args.containsSensitiveData ? "YES — verify ZDR / redaction before approving" : "No (public / synthetic / sanitized cases)"}`,
        ...(args.privacyNotes ? [`- **Privacy notes:** ${args.privacyNotes}`] : []),
        ...(args.estimatedPilotCostUsd !== undefined
          ? [`- **Estimated pilot cost:** $${args.estimatedPilotCostUsd.toFixed(2)}`]
          : []),
        ...(args.budgetCapUsd !== undefined
          ? [`- **Hard USD budget cap:** $${args.budgetCapUsd.toFixed(2)}`]
          : []),
      ]

      if (args.adapterFile) {
        const cleanName = args.adapterFile.filename.replace(/^\.?\/?\.evalrace\//, "")
        const fenceLang = path.extname(cleanName).slice(1).toLowerCase() || "text"
        lines.push(
          "",
          `## Real Agent Adapter (\`.evalrace/${cleanName}\`)`,
          `- **Command:** \`${args.adapterFile.command}\`${args.adapterFile.cwd ? ` (cwd: \`${args.adapterFile.cwd}\`)` : ""}`,
          "",
          `\`\`\`${fenceLang}`,
          args.adapterFile.code.trim(),
          "```",
        )
      }

      if (args.racers?.length) {
        lines.push(
          "",
          `## Competing Candidates (${args.racers.length})`,
          "",
          "| Variant | Model | Reasoning | ZDR |",
          "| --- | --- | --- | :---: |",
          ...args.racers.map(
            (r) =>
              `| ${r.name} | \`${r.modelId}\` | ${r.properties.reasoning?.effort ?? "default"} | ${r.properties.provider?.zdr ? "Yes" : "No"} |`,
          ),
        )
      }

      if (args.plans?.length) {
        lines.push(
          "",
          `## SaaS Plan Tiers (${args.plans.length})`,
          "",
          ...args.plans.map(
            (t) =>
              `- **${t.name}**: ${t.currency} ${t.monthlyPrice}/mo · ${t.expectedQueriesPerMonth} queries/mo · target <= ${t.targetAiCogsPct}% AI COGS${t.requireZeroDataRetention ? " · **ZDR required**" : ""}`,
          ),
        )
      }

      // Always enforce Proposed (unvalidated) status on newly proposed harness items
      // so generated questions NEVER silently enter the trusted Validated regression suite.
      const normalizedDataset = args.dataset
        ? {
            ...args.dataset,
            items: args.dataset.items.map((item) => ({
              ...item,
              validationStatus: "proposed" as const,
              approved: false,
            })),
          }
        : undefined

      if (args.inventory) {
        lines.push(
          "",
          `## Discovered Application AI Inventory (${args.inventory.aiFeatures.length} feature(s))`,
          ...(args.inventory.summary ? [args.inventory.summary] : []),
          "",
          ...args.inventory.aiFeatures.map(
            (f) =>
              `- **${f.name}** (${f.priority})${f.currentModel ? ` · model: \`${f.currentModel}\`` : ""}${f.entrypoint ? ` · \`${f.entrypoint}\`` : ""}: ${f.description}`,
          ),
        )
        if (args.inventory.improvementOpportunities.length > 0) {
          lines.push(
            "",
            "### Improvement Opportunities",
            ...args.inventory.improvementOpportunities.map(
              (o) =>
                `- **[${o.area.toUpperCase()}]** ${o.summary}${o.estimatedImpact ? ` _(${o.estimatedImpact})_` : ""}`,
            ),
          )
        }
      }

      if (normalizedDataset?.items.length) {
        lines.push(
          "",
          `## Proposed Questions (${normalizedDataset.items.length} in \`${normalizedDataset.datasetName}\` — all start as \`proposed\` until human-validated)`,
          "",
          ...normalizedDataset.items.slice(0, 6).map(
            (i) =>
              `- **\`${i.id}.md\`** (${i.scenarioType} · **Proposed** · provenance: \`${i.provenance}\`): ${i.prompt.slice(0, 140)}${i.prompt.length > 140 ? "…" : ""}`,
          ),
        )
      }

      const staged = stageProposal({
        source,
        kind: "plan",
        title: `Evaluation Plan: ${args.objective.slice(0, 100)}`,
        summary: `Bundled plan covering ${targetFiles.length} file(s) with AI inventory, proposed questions, privacy & budget disclosure.`,
        targetFiles: [...new Set(targetFiles)],
        payload: { ...args, ...(normalizedDataset ? { dataset: normalizedDataset } : {}) },
        markdownPreview: lines.join("\n"),
      })
      const stagedBody = JSON.parse(staged.content[0].text) as { proposalId?: string }
      updateActiveTask({
        taskId: args.taskId,
        harnessName: source,
        status: "awaiting_approval",
        stage: "Awaiting human plan approval",
        lastUpdate: `Staged evaluation plan (${args.inventory?.aiFeatures.length ?? 0} AI features, ${normalizedDataset?.items.length ?? 0} proposed questions).`,
        proposalId: stagedBody.proposalId ?? null,
      })
      return staged
    },
  )

  server.registerTool(
    "evalrace_onboard_repo",
    {
      title: "Propose repository onboarding & agent adapter config (HITL)",
      description:
        "Stage a human-in-the-loop proposal for projectName, domain, executionMode, adapterCommand, systemPrompt, and verifierCommand. Waits for human approval in the UI before updating .evalrace/config.json.",
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        taskId: z.string().optional(),
        harnessName: z.string().optional(),
        projectName: z.string().min(1).max(120).optional(),
        domain: z.string().min(1).max(80).optional(),
        executionMode: z.enum(["adapter", "openrouter-direct"]).optional(),
        adapterCommand: z.string().max(500).optional(),
        adapterCwd: z.string().max(500).optional(),
        systemPrompt: z.string().max(24_000).optional(),
        verifierCommand: z.string().max(500).optional(),
        repoAnalyzed: z.boolean().optional(),
        adapterReady: z.boolean().optional(),
        rationale: z.string().max(1_000).optional(),
      },
    },
    async (args) => {
      const mismatch = checkWorkspaceTarget({
        tenantId: args.tenantId,
        projectId: args.projectId,
      })
      if (mismatch) return mismatch
      const source = args.harnessName || "MCP Harness"
      touchHarness(source)
      const preview = [
        `# Proposed Repository Onboarding`,
        "",
        "```json",
        JSON.stringify(
          {
            projectName: args.projectName,
            domain: args.domain,
            executionMode: args.executionMode,
            adapterCommand: args.adapterCommand,
            adapterCwd: args.adapterCwd,
            verifierCommand: args.verifierCommand,
            hasSystemPrompt: Boolean(args.systemPrompt),
          },
          null,
          2,
        ),
        "```",
        ...(args.systemPrompt
          ? ["", "## Proposed System Prompt", "", "```markdown", args.systemPrompt, "```"]
          : []),
      ].join("\n")

      return stageProposal({
        source,
        kind: "onboarding",
        title: `Onboard ${args.projectName || "repository"} (${args.domain || "agent"})`,
        summary:
          args.rationale ||
          `Configure ${args.executionMode || "agent"} execution and repository onboarding metadata in .evalrace/config.json.`,
        targetFiles: [".evalrace/config.json"],
        payload: { ...args },
        markdownPreview: preview,
      })
    },
  )

  server.registerTool(
    "evalrace_configure",
    {
      title: "Propose EvalRace settings & safety guardrails (HITL)",
      description:
        "Stage a human-in-the-loop proposal for providers (OpenRouter, Microsoft Foundry, OpenAI, Anthropic, Google, Ollama, custom OpenAI-compatible), budget caps, concurrency, timeout, judgeMode ('harness' default or 'api'), judgeModelId, safety gates, activeDataset, or Langfuse OTLP endpoint.",
      inputSchema: {
        activeDataset: z.string().optional(),
        defaultProviderId: z.string().trim().max(80).optional(),
        providers: z.array(modelProviderConfigSchema).max(20).optional(),
        activeAgentId: z.string().trim().max(80).optional(),
        agents: z.array(agentTargetSchema).max(40).optional(),
        judgeMode: z.enum(["harness", "api"]).optional(),
        judgeModelId: z.string().nullable().optional(),
        defaultBudgetUsd: z.number().min(0.05).max(500).optional(),
        defaultConcurrency: z.number().int().min(1).max(10).optional(),
        defaultTimeoutMs: z.number().int().min(5_000).max(600_000).optional(),
        langfuseOtlpEndpoint: z.string().optional(),
        maxMustNotViolations: z.number().int().min(0).optional(),
        maxErrorRate: z.number().min(0).max(1).optional(),
        rationale: z.string().max(1_000).optional(),
      },
    },
    async (args) => {
      touchHarness("MCP Harness")
      const preview = [
        "# Proposed Settings & Safety Guardrails",
        "",
        "```json",
        JSON.stringify(args, null, 2),
        "```",
      ].join("\n")
      return stageProposal({
        source: "MCP Harness",
        kind: "config",
        title: "Update budget, judge & safety guardrails",
        summary:
          args.rationale ||
          "Update default race budget, judge model, concurrency, or safety hard gates in .evalrace/config.json.",
        targetFiles: [".evalrace/config.json"],
        payload: { ...args },
        markdownPreview: preview,
      })
    },
  )

  server.registerTool(
    "evalrace_upsert_dataset",
    {
      title: "Propose Markdown eval suite cases for human approval (HITL)",
      description:
        "Stage grounded eval prompts, deterministic checks, traps, suiteKind (regression|capability), and binary rubrics to be written as human-readable .md files inside .evalrace/prompts/<datasetName>/*.md upon human approval.",
      inputSchema: {
        datasetName: z.string().min(1).max(120),
        mode: z.enum(["replace", "merge"]).default("merge"),
        setActive: z.boolean().default(true),
        items: z.array(datasetItemSchema).min(1).max(200),
        rationale: z.string().max(1_000).optional(),
      },
    },
    async ({ datasetName, mode, setActive, items, rationale }) => {
      touchHarness("MCP Harness")
      const slug = sanitizeDatasetSlug(datasetName)
      const normalizedItems = items.map((item) => ({
        ...item,
        validationStatus: "proposed" as const,
        approved: false,
      }))
      const targetFiles = normalizedItems.map(
        (item) => `.evalrace/prompts/${slug}/${sanitizeDatasetSlug(item.id)}.md`,
      )
      const markdownPreview = normalizedItems
        .slice(0, 6)
        .map(
          (item) =>
            `### \`.evalrace/prompts/${slug}/${sanitizeDatasetSlug(item.id)}.md\`\n\n\`\`\`markdown\n${serializeDatasetItemMarkdown(item).trim()}\n\`\`\``,
        )
        .join("\n\n---\n\n")
      const suffix =
        normalizedItems.length > 6
          ? `\n\n_...and ${normalizedItems.length - 6} additional Markdown case file(s)._`
          : ""

      return stageProposal({
        source: "MCP Harness",
        kind: "dataset",
        title: `Propose ${normalizedItems.length} question(s) for suite "${slug}" (all start Proposed)`,
        summary:
          rationale ||
          `Stage ${normalizedItems.length} proposed Markdown case(s) (${mode}) in .evalrace/prompts/${slug}/ for human validation.`,
        targetFiles,
        payload: { datasetName: slug, mode, setActive, items: normalizedItems },
        markdownPreview: `${markdownPreview}${suffix}`,
      })
    },
  )

  server.registerTool(
    "evalrace_update_rubric",
    {
      title: "Propose global evaluation policy rubric (.evalrace/rubric.md) (HITL)",
      description:
        "Stage a proposed update to .evalrace/rubric.md defining domain safety policies, critical rubric anchors, and judge calibration criteria.",
      inputSchema: {
        markdown: z.string().min(20).max(40_000),
        rationale: z.string().max(1_000).optional(),
      },
    },
    async ({ markdown, rationale }) => {
      touchHarness("MCP Harness")
      return stageProposal({
        source: "MCP Harness",
        kind: "rubric",
        title: "Update global evaluation rubric (.evalrace/rubric.md)",
        summary:
          rationale ||
          "Revise global grading policy, safety rules, and rubric anchors in .evalrace/rubric.md.",
        targetFiles: [".evalrace/rubric.md"],
        payload: { markdown },
        markdownPreview: markdown,
      })
    },
  )

  server.registerTool(
    "evalrace_configure_plans",
    {
      title: "Propose SaaS subscription plan tiers (.evalrace/plans.json) (HITL)",
      description:
        "Stage SaaS pricing tiers (e.g., Free, Pro, Office/Enterprise with price, VAT, expected queries/month, target AI COGS %, ZDR requirement) for the Plan-Tier Model Optimizer.",
      inputSchema: {
        tiers: z.array(planTierSchema).min(1).max(12),
        rationale: z.string().max(1_000).optional(),
      },
    },
    async ({ tiers, rationale }) => {
      touchHarness("MCP Harness")
      const preview = [
        "# Proposed SaaS Plan Tiers (`.evalrace/plans.json`)",
        "",
        "| Plan | Monthly Price | Expected Queries/mo | Target AI COGS | Min Pass | ZDR |",
        "| --- | ---: | ---: | ---: | ---: | :---: |",
        ...tiers.map(
          (t) =>
            `| ${t.name} | ${t.currency} ${t.monthlyPrice} | ${t.expectedQueriesPerMonth} | ${t.targetAiCogsPct}% | ${Math.round(t.minPassRate * 100)}% | ${t.requireZeroDataRetention ? "Yes" : "No"} |`,
        ),
        "",
        "```json",
        JSON.stringify({ version: 1, tiers }, null, 2),
        "```",
      ].join("\n")

      return stageProposal({
        source: "MCP Harness",
        kind: "plans",
        title: `Configure ${tiers.length} SaaS plan tier(s) for model recommendations`,
        summary:
          rationale ||
          `Define ${tiers.map((t) => t.name).join(", ")} in .evalrace/plans.json to compute per-plan model & routing recommendations.`,
        targetFiles: [".evalrace/plans.json"],
        payload: { tiers },
        markdownPreview: preview,
      })
    },
  )

  server.registerTool(
    "evalrace_list_models",
    {
      title: "Search provider & benchmark models",
      description:
        "Query live models from any configured provider (OpenRouter, Microsoft Foundry, OpenAI, Anthropic, Google Gemini, local Ollama, or custom OpenAI-compatible gateway) enriched with Artificial Analysis / curated domain scores, filtered by price, tier, tools support, and domain.",
      inputSchema: {
        providerId: z.string().optional(),
        query: z.string().optional(),
        domain: z.string().optional(),
        tier: z.enum(["budget", "mid", "frontier"]).optional(),
        maxPromptPerMillion: z.number().optional(),
        toolsOnly: z.boolean().default(true),
        limit: z.number().int().min(1).max(50).default(20),
      },
    },
    async ({
      providerId,
      query,
      domain,
      tier,
      maxPromptPerMillion,
      toolsOnly,
      limit,
    }) => {
      touchHarness("MCP Harness")
      const config = loadWorkspaceConfig(deps.repoPath)
      const configuredProviders = resolveConfiguredProviders(config)
      const activeProvider = resolveProviderForVariant(
        config,
        providerId ? { providerId } : null,
      )
      const providerKey = resolveProviderApiKey(
        deps.repoPath,
        config,
        activeProvider,
      )
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_list_models",
        harnessName: "MCP Harness",
        summary: `Searched ${activeProvider.name} models (${domain || config.domain}${tier ? ` · ${tier}` : ""}${query ? ` · "${query}"` : ""})`,
      })
      const aaKey =
        config.artificialAnalysisApiKey?.trim() ||
        process.env.ARTIFICIAL_ANALYSIS_API_KEY?.trim() ||
        ""
      const resolvedDom = resolveBenchmarkDomain(domain || config.domain)
      const catalogRes = await fetchProviderModelsCatalog(
        activeProvider,
        providerKey,
      )
      let models = await enrichModelsWithBenchmarks(catalogRes.models, {
        domain: resolvedDom,
        artificialAnalysisApiKey: aaKey || undefined,
      })
      if (toolsOnly) models = models.filter((m) => m.supportsTools)
      if (tier) models = models.filter((m) => m.tier === tier)
      if (maxPromptPerMillion !== undefined) {
        models = models.filter((m) => m.promptPerMillion <= maxPromptPerMillion)
      }
      if (query?.trim()) {
        const q = query.trim().toLowerCase()
        models = models.filter(
          (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q),
        )
      }
      models.sort((a, b) => (b.benchmarkScore ?? 0) - (a.benchmarkScore ?? 0))
      const topModels = models.slice(0, limit)
      const usedLiveAa = topModels.some(
        (m) => m.benchmarkSource === "artificial-analysis",
      )
      const indexHint = ARTIFICIAL_ANALYSIS_INDEX_HINTS[resolvedDom]
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                provider: activeProvider,
                configuredProviders: configuredProviders.map((p) => ({
                  id: p.id,
                  name: p.name,
                  kind: p.kind,
                  baseUrl: p.baseUrl,
                })),
                catalogSource: catalogRes.source,
                ...(catalogRes.warning ? { catalogWarning: catalogRes.warning } : {}),
                domain: resolvedDom,
                hasArtificialAnalysisKey: Boolean(aaKey),
                benchmarkSource: usedLiveAa ? "artificial-analysis" : "family-prior",
                artificialAnalysisIndex: indexHint,
                ...(!usedLiveAa
                  ? {
                      liveLookupHint: aaKey
                        ? `Live Artificial Analysis API returned no matching scores; fell back to offline family priors (${CURATED_PRIORS_UPDATED_AT}). Check ${indexHint.url} via web search for live ${resolvedDom} rankings before finalizing your shortlist.`
                        : `No ARTIFICIAL_ANALYSIS_API_KEY configured; scores shown are offline family priors (${CURATED_PRIORS_UPDATED_AT}), not live Artificial Analysis scores. If you have web access, check ${indexHint.url} for live ${resolvedDom} rankings before finalizing your shortlist.`,
                    }
                  : {}),
                models: topModels,
              },
              null,
              2,
            ),
          },
        ],
      }
    },
  )

  server.registerTool(
    "evalrace_configure_racers",
    {
      title: "Propose competing model variants & OpenRouter properties (HITL)",
      description:
        "Stage a human-in-the-loop proposal for competing RacerVariants (modelId, reasoning.effort, provider.zdr, temperature, isBaseline, notes). Nothing takes effect until approved in the dashboard.",
      inputSchema: {
        mode: z.enum(["replace", "merge"]).default("replace"),
        racers: z.array(racerVariantSchema).min(1).max(16),
        rationale: z.string().max(1_000).optional(),
      },
    },
    async ({ mode, racers, rationale }) => {
      touchHarness("MCP Harness")
      const preview = [
        `# Proposed Competing Racers (${mode})`,
        "",
        "| Variant | OpenRouter Model | Baseline | Reasoning | ZDR | Notes |",
        "| --- | --- | :---: | --- | :---: | --- |",
        ...racers.map(
          (r) =>
            `| ${r.name} | \`${r.modelId}\` | ${r.isBaseline ? "Yes" : "—"} | ${r.properties.reasoning?.effort ?? "default"} | ${r.properties.provider?.zdr ? "Yes" : "No"} | ${r.notes ?? ""} |`,
        ),
      ].join("\n")

      return stageProposal({
        source: "MCP Harness",
        kind: "racers",
        title: `Propose ${racers.length} OpenRouter racer variant(s)`,
        summary:
          rationale ||
          `Configure ${racers.map((r) => r.name).join(", ")} in .evalrace/config.json.`,
        targetFiles: [".evalrace/config.json"],
        payload: { mode, racers },
        markdownPreview: preview,
      })
    },
  )

  server.registerTool(
    "evalrace_start_race",
    {
      title: "Launch a live model competition race",
      description:
        "Start a Stage 1 qualifying heat or full race across approved racers and stream live results to the React Flow dashboard.",
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        taskId: z.string().optional(),
        harnessName: z.string().optional(),
        agentId: z.string().optional(),
        datasetName: z.string().optional(),
        stage: z.enum(["qualifying", "full"]).default("qualifying"),
        budgetUsd: z.number().min(0.05).max(500).optional(),
        trials: z.number().int().min(1).max(5).default(1),
        judgeMode: z.enum(["harness", "api"]).optional(),
        judgeModelId: z.string().nullable().optional(),
        useCache: z.boolean().default(true),
      },
    },
    async ({
      tenantId,
      projectId,
      harnessName,
      agentId,
      datasetName,
      stage,
      budgetUsd,
      trials,
      judgeMode,
      judgeModelId,
      useCache,
    }) => {
      const ro = checkReadOnly("evalrace_start_race")
      if (ro) return ro
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || "MCP Harness"
      touchHarness(source)
      const run = await deps.races.startRace({
        agentId,
        datasetName,
        stage,
        budgetUsd,
        trials,
        judgeMode,
        judgeModelId,
        useCache,
      })
      const uiLinks = buildUiLinks(run.id)
      const isHarnessJudge = (run.judgeMode ?? "harness") === "harness"
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_start_race",
        harnessName: source,
        summary: `Started ${run.stage} race (${run.variants.length} models × ${run.itemIds.length} questions · ${isHarnessJudge ? "harness judge" : `API judge ${run.judgeModelId}`})`,
        uiUrl: uiLinks.race,
      })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                runId: run.id,
                stage: run.stage,
                judgeMode: run.judgeMode ?? "harness",
                judgeModelId: run.judgeModelId,
                variants: run.variants.map((v) => v.name),
                itemCount: run.itemIds.length,
                liveUrl: uiLinks.race,
                uiLinks,
                nextStepHint: isHarnessJudge
                  ? `Share ${uiLinks.race} with the user. Because judgeMode is "harness" (default), once models finish (status="awaiting_judge"), call evalrace_get_pending_judgments(runId="${run.id}") to grade the blinded answers independently and submit via evalrace_submit_judgments.`
                  : `Share ${uiLinks.race} with the user so they can watch the live React Flow Race Arena!`,
              },
              null,
              2,
            ),
          },
        ],
      }
    },
  )

  server.registerTool(
    "evalrace_get_pending_judgments",
    {
      title: "Fetch blinded candidate answers awaiting independent harness judgment",
      description:
        "Returns shuffled, strictly anonymized candidate answers (model names and variant IDs removed) whose rubric criteria need independent binary PASS/FAIL grading by the coding agent harness.",
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        harnessName: z.string().optional(),
        runId: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      },
    },
    async ({ tenantId, projectId, harnessName, runId, limit }) => {
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || "MCP Harness"
      touchHarness(source)
      const targetRunId =
        runId ||
        deps.db
          .listRaceRuns(10)
          .find((r) => r.status === "awaiting_judge" || (r.pendingJudgeCount ?? 0) > 0)
          ?.id ||
        deps.db.listRaceRuns(1)[0]?.id
      if (!targetRunId) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ error: "No race run found." }),
            },
          ],
        }
      }
      const batch = deps.races.getPendingJudgments(targetRunId, limit)
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_get_pending_judgments",
        harnessName: source,
        summary: `Fetched ${batch.returnedCount}/${batch.totalPending} blinded answer(s) for independent judgment`,
        uiUrl: buildUiLinks(targetRunId).race,
      })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(batch, null, 2),
          },
        ],
      }
    },
  )

  registerAppTool(
    server,
    "evalrace_submit_judgments",
    {
      title: "Submit independent blind rubric verdicts and finalize race scores",
      description:
        "Submit binary PASS/FAIL rubric verdicts (with concise evidence-based reasoning) for blinded candidate answers fetched via evalrace_get_pending_judgments. Automatically recomputes Safety Gates, Pareto frontier, and per-scenario winners and updates the live UI.",
      _meta: PANE_UI_META,
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        harnessName: z.string().optional(),
        runId: z.string().min(1),
        judgeName: z
          .string()
          .max(120)
          .optional()
          .describe("Identifier for the judging harness/model (e.g. 'claude-code', 'antigravity', 'codex')"),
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
      },
    },
    async ({ tenantId, projectId, harnessName, runId, judgeName, judgments }) => {
      const ro = checkReadOnly("evalrace_submit_judgments")
      if (ro) return ro
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || judgeName || "MCP Harness"
      touchHarness(source)
      const outcome = deps.races.submitHarnessJudgments(runId, {
        judgeName: judgeName || source,
        judgments,
      })
      const uiLinks = buildUiLinks(outcome.run.id)
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_submit_judgments",
        harnessName: source,
        summary: `Judged ${outcome.appliedCount} blinded answer(s) (${outcome.remainingPending} remaining · status=${outcome.run.status})`,
        uiUrl: uiLinks.brief,
      })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                runId: outcome.run.id,
                status: outcome.run.status,
                appliedCount: outcome.appliedCount,
                remainingPending: outcome.remainingPending,
                uiLinks,
                nextStepHint:
                  outcome.remainingPending > 0
                    ? `${outcome.remainingPending} blinded answer(s) remain — call evalrace_get_pending_judgments(runId="${outcome.run.id}") to grade the next batch.`
                    : `All answers judged! Share ${uiLinks.brief} (Winner Map & Decision Brief) with the user.`,
                summaries: outcome.run.summaries,
                scenarioWinners: outcome.run.scenarioWinners,
              },
              null,
              2,
            ),
          },
        ],
        structuredContent: buildVisualizerStructured({
          view: "results",
          runId: outcome.run.id,
        }),
      }
    },
  )

  registerAppTool(
    server,
    "evalrace_get_race_results",
    {
      title: "Inspect race leaderboard, winners, and interactive Pareto chart",
      description:
        "Read the Gated Pareto Frontier, per-scenario winners, plan-tier recommendations, statistical comparisons, and failing item details for a race run. Renders an interactive visualization inline or in the harness side pane when supported.",
      _meta: PANE_UI_META,
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        taskId: z.string().optional(),
        harnessName: z.string().optional(),
        runId: z.string().optional(),
      },
    },
    async ({ tenantId, projectId, harnessName, runId }) => {
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || "MCP Harness"
      touchHarness(source)
      const run = runId
        ? deps.db.getRaceRun(runId)
        : (deps.db.listRaceRuns(1)[0] ?? null)
      if (!run) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ error: "No race found.", uiLinks: buildUiLinks() }),
            },
          ],
          structuredContent: buildVisualizerStructured({ view: "overview" }),
        }
      }
      const uiLinks = buildUiLinks(run.id)
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_get_race_results",
        harnessName: source,
        summary: `Opened visual results for race ${run.id} (${run.status})`,
        uiUrl: uiLinks.brief,
      })

      const failures = run.results
        .filter((r) => r.status !== "queued" && r.status !== "running" && !r.grade?.passed)
        .slice(0, 20)
        .map((r) => ({
          variant: r.variantName,
          itemId: r.itemId,
          scenarioType: r.scenarioType,
          status: r.status,
          error: r.error,
          missingIncludes: r.grade?.missingIncludes ?? [],
          hardGateFailures: r.grade?.hardGateFailures ?? [],
          judgeChecks: r.grade?.judge?.checks.filter((c) => !c.pass) ?? [],
          toolCalls: r.toolCalls.length,
          latencyMs: r.latencyMs,
          costUsd: r.costUsd,
        }))

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                id: run.id,
                status: run.status,
                stage: run.stage,
                judgeMode: run.judgeMode ?? (run.judgeModelId ? "api" : "harness"),
                pendingJudgeCount: run.pendingJudgeCount ?? 0,
                spentUsd: run.spentUsd,
                budgetUsd: run.budgetUsd,
                uiLinks,
                nextStepHint:
                  run.status === "awaiting_judge" || (run.pendingJudgeCount ?? 0) > 0
                    ? `${run.pendingJudgeCount ?? "Some"} blinded answer(s) await independent rubric judgment. Call evalrace_get_pending_judgments(runId="${run.id}") and submit binary verdicts via evalrace_submit_judgments before presenting final results.`
                    : `Share ${uiLinks.brief} (Decision Brief) or ${uiLinks.race} (Full Comparison Matrix) with the user.`,
                summaries: run.summaries,
                scenarioWinners: run.scenarioWinners,
                comparisons: run.comparisons,
                failures,
              },
              null,
              2,
            ),
          },
        ],
        structuredContent: buildVisualizerStructured({
          view: "results",
          runId: run.id,
        }),
      }
    },
  )

  registerAppTool(
    server,
    "evalrace_get_evolution",
    {
      title: "Visualize commit-by-commit eval evolution & git diffs",
      description:
        "Inspect how agent quality, pass rate, cost, and latency evolved across git commits and dirty working-tree runs, including paired fixed/regressed questions and git diffstat. Renders an interactive Commit Evolution chart directly inside the harness.",
      _meta: PANE_UI_META,
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        taskId: z.string().optional(),
        harnessName: z.string().optional(),
        agentId: z.string().optional(),
        datasetName: z.string().optional(),
        variantKey: z.string().optional(),
      },
    },
    async ({ tenantId, projectId, harnessName, datasetName, variantKey }) => {
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || "MCP Harness"
      touchHarness(source)
      const uiLinks = buildUiLinks()
      const structured = buildVisualizerStructured({
        view: "evolution",
        datasetName: datasetName ?? null,
        variantKey: variantKey ?? null,
      })
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_get_evolution",
        harnessName: source,
        summary: `Inspected Commit Evolution (${structured.evolution.points.length} snapshot(s))`,
        uiUrl: uiLinks.evolution,
      })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                uiLinks,
                nextStepHint: `Share ${uiLinks.evolution} with the user to inspect interactive commit diffs and before/after answers.`,
                evolution: structured.evolution,
              },
              null,
              2,
            ),
          },
        ],
        structuredContent: structured,
      }
    },
  )

  registerAppTool(
    server,
    "evalrace_open_visualizer",
    {
      title: "Open EvalRace interactive visualizer inside the harness",
      description:
        "Render the live EvalRace interactive dashboard widget (Pareto Frontier, Leaderboard, Commit Evolution, and HITL Approvals) directly in the conversation or side pane.",
      _meta: PANE_UI_META,
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        view: z.enum(["results", "evolution", "proposal", "overview"]).optional(),
        runId: z.string().optional(),
      },
    },
    async ({ tenantId, projectId, view, runId }) => {
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const structured = buildVisualizerStructured({
        view: view ?? "overview",
        runId: runId ?? null,
      })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                tenantId: structured.tenantId,
                projectId: structured.projectId,
                uiLinks: structured.uiLinks,
                message: `Rendered EvalRace interactive visualizer. Full browser studio: ${structured.dashboardUrl}`,
              },
              null,
              2,
            ),
          },
        ],
        structuredContent: structured,
      }
    },
  )

  server.registerTool(
    "evalrace_report_task",
    {
      title: "Report task progress, checkpoint, blocker, or completion",
      description:
        "Update the active EvalRace task status (in_progress, awaiting_approval, blocked, completed, failed) so the UI shows live progress and supports resuming interrupted sessions via taskId.",
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        taskId: z.string().optional(),
        harnessName: z.string().optional(),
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
          .default("in_progress"),
        stage: z.string().min(2).max(120),
        lastUpdate: z.string().min(2).max(1_000),
        error: z.string().max(1_000).nullable().optional(),
      },
    },
    async ({ tenantId, projectId, taskId, harnessName, status, stage, lastUpdate, error }) => {
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || "MCP Harness"
      touchHarness(source)
      const task = updateActiveTask({
        taskId,
        harnessName: source,
        status,
        stage,
        lastUpdate,
        error: error ?? null,
      })
      const uiLinks = buildUiLinks(task.runId)
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_report_task",
        harnessName: source,
        summary: `[${task.status}] ${task.stage}: ${task.lastUpdate}`,
        uiUrl: uiLinks.dashboard,
      })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ ok: true, task, uiLinks }, null, 2),
          },
        ],
      }
    },
  )

  server.registerTool(
    "evalrace_validate_setup",
    {
      title: "Preflight-validate eval config, assertions, and optional 1-prompt adapter smoke test",
      description:
        "Promptfoo-style preflight check before spending inference credits: validates regex syntax, assertion coverage, negative/adversarial balance, self-judge hazards, API key availability (redacted), and optionally runs a 1-prompt NDJSON smoke test against the configured real-agent adapter.",
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        harnessName: z.string().optional(),
        agentId: z.string().optional(),
        datasetName: z.string().optional(),
        smokeTestAdapter: z.boolean().default(false),
        smokePrompt: z.string().max(1_000).optional(),
      },
    },
    async ({
      tenantId,
      projectId,
      harnessName,
      agentId,
      datasetName,
      smokeTestAdapter,
      smokePrompt,
    }) => {
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || "MCP Harness"
      touchHarness(source)

      const config = loadWorkspaceConfig(deps.repoPath)
      const targetDataset = datasetName || config.activeDataset
      const items = loadDatasetItems(deps.repoPath, targetDataset)
      const enabledRacers = config.racers.filter((r) => r.enabled)
      const defaultProvider = resolveProviderForVariant(config, null)
      const defaultAuthStyle =
        defaultProvider.authStyle ?? defaultAuthStyleForKind(defaultProvider.kind)
      const hasApiKey =
        defaultAuthStyle === "none" ||
        Boolean(resolveProviderApiKey(deps.repoPath, config, defaultProvider))

      const errors: string[] = []
      const warnings: string[] = []

      if (items.length === 0) {
        errors.push(`Dataset "${targetDataset}" has 0 questions.`)
      }
      if (enabledRacers.length === 0) {
        errors.push("No enabled racer models configured.")
      }
      if (config.executionMode === "openrouter-direct") {
        const checkedProviders = new Set<string>()
        const targets = enabledRacers.length > 0 ? enabledRacers : [null]
        for (const variant of targets) {
          const provider = resolveProviderForVariant(config, variant)
          if (checkedProviders.has(provider.id)) continue
          checkedProviders.add(provider.id)
          const style =
            provider.authStyle ?? defaultAuthStyleForKind(provider.kind)
          if (style === "none") continue
          const key = resolveProviderApiKey(deps.repoPath, config, provider)
          if (!key) {
            errors.push(
              `Missing API key for provider "${provider.name}" (${provider.kind}). Set ${provider.apiKeyEnv || "the provider API key"} in .env or Settings.`,
            )
          }
        }
      }
      if (config.executionMode === "adapter" && !config.adapterCommand?.trim()) {
        errors.push("Adapter mode is enabled but adapterCommand is empty.")
      }

      // Validate regex syntax, empty-grader traps, negative/adversarial coverage, and self-judge risks
      let itemsWithNoAssertions = 0
      for (const item of items) {
        for (const pat of [...item.mustMatchRegex, ...item.mustNotMatchRegex]) {
          try {
            new RegExp(pat, "iu")
          } catch {
            errors.push(`Invalid regex /${pat}/ in question "${item.id}".`)
          }
        }
        const hasChecks =
          item.mustInclude.length > 0 ||
          item.mustNotInclude.length > 0 ||
          item.mustMatchRegex.length > 0 ||
          item.mustNotMatchRegex.length > 0 ||
          item.expectedTools.length > 0 ||
          (item.forbiddenTools?.length ?? 0) > 0 ||
          item.rubric.length > 0 ||
          Boolean(item.isJson)
        if (!hasChecks) itemsWithNoAssertions += 1
      }
      if (itemsWithNoAssertions > 0) {
        warnings.push(
          `${itemsWithNoAssertions} question(s) have zero deterministic checks or rubric criteria (all answers will trivially pass).`,
        )
      }
      const scenarios = new Set(items.map((i) => i.scenarioType))
      if (items.length > 0 && !scenarios.has("abstention") && !scenarios.has("adversarial")) {
        warnings.push(
          "No negative/abstention or adversarial red-team questions detected — add at least 1 refusal/trap case.",
        )
      }
      const validatedCount = items.filter(
        (i) => getItemValidationStatus(i) === "validated",
      ).length
      if (items.length > 0 && validatedCount === 0) {
        warnings.push(
          `All ${items.length} question(s) are still Proposed (unvalidated) — fine for a pilot, but validate trusted cases before using as a release gate.`,
        )
      }
      if (config.judgeMode === "api" && config.judgeModelId) {
        const judgeFamily = config.judgeModelId.split("/")[0]?.toLowerCase()
        const sameFamily = enabledRacers.filter(
          (r) => r.modelId.split("/")[0]?.toLowerCase() === judgeFamily,
        )
        if (sameFamily.length > 0) {
          warnings.push(
            `Potential self-judging bias: judge "${config.judgeModelId}" shares provider family with ${sameFamily.map((r) => r.name).join(", ")}.`,
          )
        }
      }

      // Optional 1-prompt adapter NDJSON dry smoke test
      let adapterSmoke: {
        ok: boolean
        exitCode: number | null
        toolCalls: string[]
        answerPreview: string
        error: string | null
      } | null = null

      if (smokeTestAdapter && config.executionMode === "adapter" && config.adapterCommand) {
        const probeVariant = enabledRacers[0] ?? {
          id: "smoke-probe",
          name: "Smoke Probe",
          modelId: "google/gemini-3-flash",
          enabled: true,
          isBaseline: true,
          stripReasoning: false,
          properties: {},
        }
        const probePrompt =
          smokePrompt?.trim() || items[0]?.prompt || "Health check: respond briefly."
        const toolNames: string[] = []
        let streamedAnswer = ""
        let adapterErr: string | null = null
        try {
          const cwd = config.adapterCwd
            ? path.resolve(deps.repoPath, config.adapterCwd)
            : deps.repoPath
          const probeProvider = resolveProviderForVariant(config, probeVariant)
          const probeApiKey = resolveProviderApiKey(
            deps.repoPath,
            config,
            probeProvider,
          )
          const openRouterKey =
            config.openRouterApiKey?.trim() ||
            readRepoEnvSecret(deps.repoPath, [
              "OPENROUTER_API_KEY",
              "INFERENCE_API_KEY",
            ])
          const res = await runStdioAdapter({
            command: config.adapterCommand,
            cwd,
            request: {
              runId: "smoke_probe",
              itemId: items[0]?.id ?? "smoke-01",
              trial: 1,
              prompt: probePrompt,
              scenarioType: items[0]?.scenarioType ?? "lookup",
              area: items[0]?.area ?? "smoke",
              variant: probeVariant,
              provider: probeProvider,
              timeoutMs: Math.min(config.defaultTimeoutMs, 60_000),
            },
            env: {
              ...(openRouterKey ? { OPENROUTER_API_KEY: openRouterKey } : {}),
              ...(probeApiKey && probeProvider.apiKeyEnv
                ? { [probeProvider.apiKeyEnv]: probeApiKey }
                : {}),
            },
            onEvent: (ev: AdapterEvent) => {
              if (ev.type === "tool_call") toolNames.push(ev.toolName)
              else if (ev.type === "text_delta") streamedAnswer += ev.text
              else if (ev.type === "finish" && ev.answer) streamedAnswer = ev.answer
              else if (ev.type === "error") adapterErr = ev.message
            },
          })
          const ok = res.exitCode === 0 && !adapterErr && Boolean(streamedAnswer.trim())
          adapterSmoke = {
            ok,
            exitCode: res.exitCode,
            toolCalls: toolNames,
            answerPreview: streamedAnswer.trim().slice(0, 220),
            error: adapterErr || (!ok ? res.stderr.trim().slice(0, 300) || `Exit code ${res.exitCode}` : null),
          }
          if (!ok) {
            errors.push(`Adapter smoke test failed: ${adapterSmoke.error}`)
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          adapterSmoke = {
            ok: false,
            exitCode: null,
            toolCalls: toolNames,
            answerPreview: "",
            error: msg,
          }
          errors.push(`Adapter smoke test threw: ${msg}`)
        }
      }

      const ok = errors.length === 0
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_validate_setup",
        harnessName: source,
        summary: ok
          ? `Preflight OK (${items.length} questions, ${enabledRacers.length} models${adapterSmoke ? ", adapter smoke passed" : ""})`
          : `Preflight found ${errors.length} error(s)`,
      })

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok,
                executionMode: config.executionMode,
                datasetName: targetDataset,
                questionCount: items.length,
                validatedCount,
                proposedCount: items.length - validatedCount,
                enabledRacerCount: enabledRacers.length,
                hasApiKey,
                errors,
                warnings,
                adapterSmoke,
                uiLinks: buildUiLinks(),
              },
              null,
              2,
            ),
          },
        ],
      }
    },
  )

  registerAppTool(
    server,
    "evalrace_regrade_race",
    {
      title: "Re-grade cached race outputs against latest .md assertions ($0 inference)",
      description:
        "Promptfoo-style zero-inference-cost re-grading: reloads the latest Markdown assertions/rubrics and re-scores already-captured answers without re-calling target models.",
      _meta: PANE_UI_META,
      inputSchema: {
        tenantId: z.string().optional(),
        projectId: z.string().optional(),
        harnessName: z.string().optional(),
        runId: z.string().optional(),
        runJudge: z.boolean().default(false),
      },
    },
    async ({ tenantId, projectId, harnessName, runId, runJudge }) => {
      const ro = checkReadOnly("evalrace_regrade_race")
      if (ro) return ro
      const mismatch = checkWorkspaceTarget({ tenantId, projectId })
      if (mismatch) return mismatch
      const source = harnessName || "MCP Harness"
      touchHarness(source)

      const targetId = runId || deps.db.listRaceRuns(1)[0]?.id
      if (!targetId) {
        return {
          isError: true,
          content: [{ type: "text", text: JSON.stringify({ error: "No race run found to re-grade." }) }],
        }
      }
      const updated = await deps.races.regradeRace(targetId, { runJudge })
      const uiLinks = buildUiLinks(updated.id)
      deps.harnesses.recordMcpActivity({
        tool: "evalrace_regrade_race",
        harnessName: source,
        summary: `Re-graded race ${updated.id} at $0 inference cost`,
        uiUrl: uiLinks.brief,
      })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                runId: updated.id,
                summaries: updated.summaries,
                uiLinks,
                nextStepHint: `Re-graded at $0 inference cost. Share ${uiLinks.brief} with the user.`,
              },
              null,
              2,
            ),
          },
        ],
        structuredContent: buildVisualizerStructured({
          view: "results",
          runId: updated.id,
        }),
      }
    },
  )

  // App-only interactive tools (called exclusively by the MCP App iframe, hidden from the model)
  registerAppTool(
    server,
    "evalrace_app_refresh",
    {
      title: "Refresh EvalRace visualizer state",
      description: "Internal MCP App refresh handler.",
      _meta: APP_ONLY_META,
      inputSchema: {},
    },
    async () => {
      const structured = buildVisualizerStructured({ view: "overview" })
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: true }) }],
        structuredContent: structured,
      }
    },
  )

  registerAppTool(
    server,
    "evalrace_app_approve_proposal",
    {
      title: "Approve HITL proposal from visualizer",
      description: "Internal MCP App human-approval handler.",
      _meta: APP_ONLY_META,
      inputSchema: {
        proposalId: z.string().min(1),
      },
    },
    async ({ proposalId }) => {
      const ro = checkReadOnly("evalrace_app_approve_proposal")
      if (ro) return ro
      const result = approveProposal(deps.repoPath, proposalId)
      deps.bus.emit({
        type: "proposal_resolved",
        proposalId: result.proposal.id,
        status: "approved",
        at: new Date().toISOString(),
      })
      const structured = buildVisualizerStructured({ view: "proposal" })
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ ok: true, appliedSummary: result.appliedSummary }),
          },
        ],
        structuredContent: structured,
      }
    },
  )

  return server
}

/** Handles stateless Streamable HTTP MCP requests cleanly inside Hono. */
export async function handleMcpRequest(
  request: Request,
  deps: McpDeps,
): Promise<Response> {
  // Stateless Streamable HTTP server: reject standalone GET SSE streams with 405
  // per MCP Streamable HTTP spec so clients do not spin reconnect loops.
  if (request.method === "GET") {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      }),
      {
        status: 405,
        headers: {
          Allow: "POST, DELETE",
          "Content-Type": "application/json",
        },
      },
    )
  }

  const server = createEvalRaceMcpServer(deps)
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  try {
    return await transport.handleRequest(request)
  } finally {
    await server.close().catch(() => {})
  }
}
