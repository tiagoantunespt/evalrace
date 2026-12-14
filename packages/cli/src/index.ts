#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

import {
  buildEvolutionTimeline,
  buildRoutingCodeSnippet,
  compareRaceRuns,
  computeDecisionBrief,
  computeJudgeCalibration,
  computePlanTierRecommendations,
  ensureStarterDataset,
  ensureWorkspaceFiles,
  evalRaceDir,
  inspectGitRange,
  inspectRepository,
  listDatasets,
  listProposals,
  loadDatasetItems,
  loadPlanTiers,
  loadWorkspaceConfig,
  readRepoEnvSecret,
  renderDecisionBriefMarkdown,
  renderRaceCsv,
  renderRaceDpoJsonl,
  renderRaceHtmlSnapshot,
  renderRaceMarkdown,
  saveWorkspaceConfig,
} from "@evalrace/core"
import {
  detectInstalledHarnesses,
  EvalRaceDatabase,
  EvalRaceEventBus,
  RaceEngine,
  startEvalRaceServer,
} from "@evalrace/server"

const cliDir = path.dirname(fileURLToPath(import.meta.url))
const packagedWebDir = path.resolve(cliDir, "../web-dist")
const workspaceWebDir = path.resolve(cliDir, "../../web/dist")
const cliPkgPath = path.resolve(cliDir, "../package.json")

function readCliVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(cliPkgPath, "utf8")) as {
      version?: string
    }
    return pkg.version ?? "0.1.0"
  } catch {
    return "0.1.0"
  }
}

function parseNumberFlag(
  raw: string | undefined,
  flagName: string,
  fallback: number,
  bounds?: { min?: number; max?: number; integer?: boolean },
): number {
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid value for ${flagName}: "${raw}" (expected a number)`)
  }
  if (bounds?.integer && !Number.isInteger(n)) {
    throw new Error(`Invalid value for ${flagName}: "${raw}" (expected an integer)`)
  }
  if (bounds?.min !== undefined && n < bounds.min) {
    throw new Error(`Invalid value for ${flagName}: ${n} (must be >= ${bounds.min})`)
  }
  if (bounds?.max !== undefined && n > bounds.max) {
    throw new Error(`Invalid value for ${flagName}: ${n} (must be <= ${bounds.max})`)
  }
  return n
}

function printHelp() {
  console.log(`EvalRace — Agent-Driven Model Selection & Plan-Tier Decision Studio

Usage:
  evalrace [--repo <path>] [--port <4310>]            Start Studio UI, API & MCP server
  evalrace init [--repo <path>] [--json]              Initialize .evalrace/ config, .md suite, plans & rubric
  evalrace doctor [--repo <path>] [--json]            Verify environment, credentials (redacted), harnesses & files
  evalrace inspect [--repo <path>] [--json]           Inspect target repo, .md suites, provenance, racers & plans
  evalrace run [options]                              Run an experiment headlessly (terminal / CI)
    --dataset <name>     Suite name (defaults to activeDataset)
    --stage <mode>       qualifying | full (default: qualifying)
    --trials <n>         Trials per prompt, 1-5 (default: 1)
    --budget <usd>       Hard USD budget cap (default: config.defaultBudgetUsd)
    --no-cache           Bypass local SHA-256 response cache
    --json               Emit machine-readable JSON brief & leaderboard
  evalrace report [runId] [--format brief|md|html|csv|dpo|json]
                                                      Print Decision Brief or export report from SQLite
  evalrace diff [baseRunId] [headRunId] [--variant <id>] [--json]
                                                      Compare two runs across git commits (defaults to previous -> latest)
  evalrace export-policy [runId] [--format ts|json]   Export versioned SaaS plan-tier & scenario routing policy
  evalrace --version, -v                              Show CLI version
  evalrace --help, -h                                 Show help

Environment:
  OPENROUTER_API_KEY                           OpenRouter key for model racing & judging
  ARTIFICIAL_ANALYSIS_API_KEY                  Optional key for Artificial Analysis benchmarks
  EVALRACE_REPO                                Target repository path (defaults to cwd)
  EVALRACE_PORT                                Server port (default 4310)
`)
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      repo: { type: "string" },
      port: { type: "string" },
      dataset: { type: "string" },
      stage: { type: "string" },
      trials: { type: "string" },
      budget: { type: "string" },
      variant: { type: "string" },
      format: { type: "string" },
      json: { type: "boolean", default: false },
      "no-cache": { type: "boolean", default: false },
      version: { type: "boolean", short: "v", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: true,
  })

  if (values.help) {
    printHelp()
    return
  }

  if (values.version) {
    console.log(readCliVersion())
    return
  }

  const repoPath = path.resolve(
    values.repo ?? process.env.EVALRACE_REPO ?? process.cwd(),
  )
  const port = parseNumberFlag(
    values.port ?? process.env.EVALRACE_PORT,
    "--port",
    4310,
    { min: 1, max: 65535, integer: true },
  )
  const command = positionals[0]

  const knownCommands = new Set([
    "init",
    "doctor",
    "inspect",
    "run",
    "report",
    "diff",
    "export-policy",
  ])
  if (command && !knownCommands.has(command)) {
    console.error(`Unknown command: "${command}"\n`)
    printHelp()
    process.exitCode = 1
    return
  }

  if (command === "init") {
    const config = loadWorkspaceConfig(repoPath)
    saveWorkspaceConfig(repoPath, config)
    const items = ensureStarterDataset(repoPath)
    ensureWorkspaceFiles(repoPath)
    const out = {
      ok: true,
      evalRaceDir: evalRaceDir(repoPath),
      projectName: config.projectName,
      domain: config.domain,
      starterCases: items.length,
    }
    if (values.json) {
      console.log(JSON.stringify(out, null, 2))
    } else {
      console.log(`Initialized EvalRace in ${out.evalRaceDir}`)
      console.log(`  Project: ${out.projectName} (${out.domain})`)
      console.log(`  Markdown cases: ${out.starterCases}`)
      console.log(`  Plans & Rubric: .evalrace/plans.json, .evalrace/rubric.md`)
    }
    return
  }

  if (command === "doctor") {
    const config = loadWorkspaceConfig(repoPath)
    const hasOpenRouterKey = Boolean(
      config.openRouterApiKey?.trim() ||
        readRepoEnvSecret(repoPath, ["OPENROUTER_API_KEY", "INFERENCE_API_KEY"]),
    )
    const hasArtificialAnalysisKey = Boolean(
      config.artificialAnalysisApiKey?.trim() ||
        readRepoEnvSecret(repoPath, ["ARTIFICIAL_ANALYSIS_API_KEY"]),
    )
    const harnesses = detectInstalledHarnesses(`http://127.0.0.1:${port}`)
    const datasets = listDatasets(repoPath)
    const proposals = listProposals(repoPath)
    const nodeMajor = Number(process.versions.node.split(".")[0])

    const checks = [
      {
        name: "node_version",
        ok: nodeMajor >= 22,
        detail: `Node v${process.versions.node} (requires >= 22 for built-in node:sqlite)`,
      },
      {
        name: "evalrace_workspace",
        ok: fs.existsSync(evalRaceDir(repoPath)),
        detail: fs.existsSync(evalRaceDir(repoPath))
          ? `${evalRaceDir(repoPath)} found`
          : "Not initialized yet (run `evalrace init`)",
      },
      {
        name: "openrouter_key",
        ok: hasOpenRouterKey,
        detail: hasOpenRouterKey
          ? "Configured (redacted)"
          : "Missing OPENROUTER_API_KEY (required for direct OpenRouter racing & LLM judge)",
      },
      {
        name: "artificial_analysis_key",
        ok: true,
        detail: hasArtificialAnalysisKey
          ? "Configured (redacted)"
          : "Optional (using built-in curated domain hints)",
      },
      {
        name: "suites",
        ok: datasets.length > 0,
        detail:
          datasets.length > 0
            ? datasets.map((d) => `${d.name} (${d.itemCount} ${d.format})`).join(", ")
            : "No eval suites found",
      },
      {
        name: "installed_harnesses",
        ok: harnesses.some((h) => h.installed),
        detail:
          harnesses
            .filter((h) => h.installed)
            .map((h) => h.name)
            .join(", ") || "None on PATH (connect via MCP HTTP)",
      },
    ]

    const report = {
      ok: checks.every((c) => c.ok),
      repoPath,
      executionMode: config.executionMode,
      pendingProposals: proposals.filter((p) => p.status === "pending").length,
      checks,
    }
    if (values.json) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      console.log(`EvalRace Doctor — ${repoPath}`)
      for (const c of checks) {
        console.log(`  ${c.ok ? "✓" : "✕"} ${c.name}: ${c.detail}`)
      }
      if (report.pendingProposals > 0) {
        console.log(
          `  ! ${report.pendingProposals} pending HITL proposal(s) awaiting review in UI`,
        )
      }
    }
    return
  }

  if (command === "inspect") {
    const inspection = inspectRepository(repoPath)
    const config = loadWorkspaceConfig(repoPath)
    const datasets = listDatasets(repoPath)
    const plans = loadPlanTiers(repoPath)
    const proposals = listProposals(repoPath)
    const activeItems = loadDatasetItems(repoPath, config.activeDataset)
    const provenanceCounts: Record<string, number> = {}
    for (const item of activeItems) {
      const p = item.provenance ?? "human"
      provenanceCounts[p] = (provenanceCounts[p] ?? 0) + 1
    }

    const payload = {
      inspection,
      projectName: config.projectName,
      domain: config.domain,
      executionMode: config.executionMode,
      adapterCommand: config.adapterCommand ?? null,
      activeDataset: config.activeDataset,
      activeSuiteProvenance: provenanceCounts,
      datasets,
      racers: config.racers.map((r) => ({
        id: r.id,
        name: r.name,
        modelId: r.modelId,
        enabled: r.enabled,
        isBaseline: r.isBaseline,
        zdr: Boolean(r.properties.provider?.zdr),
      })),
      plans: plans.map((p) => ({
        id: p.id,
        name: p.name,
        price: `${p.currency} ${p.monthlyPrice}/mo`,
        requireZeroDataRetention: p.requireZeroDataRetention,
      })),
      pendingProposals: proposals.filter((p) => p.status === "pending").length,
    }

    if (values.json) {
      console.log(JSON.stringify(payload, null, 2))
    } else {
      console.log(`EvalRace Inspect — ${payload.projectName} (${payload.domain})`)
      console.log(`  Repo:       ${repoPath}`)
      console.log(`  Stack:      ${inspection.detectedStack.join(", ") || "unknown"}`)
      console.log(`  Mode:       ${payload.executionMode}${payload.adapterCommand ? ` (${payload.adapterCommand})` : ""}`)
      console.log(`  Suites:     ${datasets.map((d) => `${d.name} (${d.itemCount} ${d.format})`).join(", ") || "none"}`)
      console.log(`  Racers:     ${payload.racers.filter((r) => r.enabled).map((r) => r.name).join(", ") || "none"}`)
      console.log(`  Plan Tiers: ${payload.plans.map((p) => `${p.name} [${p.price}]`).join(", ")}`)
      console.log(`  Proposals:  ${payload.pendingProposals} pending approval`)
    }
    return
  }

  if (command === "run") {
    const db = new EvalRaceDatabase(repoPath)
    const bus = new EvalRaceEventBus()
    const engine = new RaceEngine(repoPath, db, bus)
    try {
      if (!values.json) {
        bus.subscribe((ev) => {
          if (ev.type === "race_lane_event" && ev.eventType === "item_done") {
            const passed = ev.detail?.passed ? "PASS" : "FAIL"
            console.error(
              `  [${passed}] ${ev.variantId} · ${ev.itemId} (t${ev.trial})`,
            )
          }
        })
      }
      const stage = values.stage === "full" ? "full" : "qualifying"
      const trials = parseNumberFlag(values.trials, "--trials", 1, {
        min: 1,
        max: 5,
        integer: true,
      })
      const budgetUsd =
        values.budget !== undefined
          ? parseNumberFlag(values.budget, "--budget", 2.0, {
              min: 0.05,
              max: 500,
            })
          : undefined
      const started = await engine.startRace({
        datasetName: values.dataset,
        stage,
        trials,
        budgetUsd,
        useCache: !values["no-cache"],
      })
      const finalRun = (await engine.waitForRace(started.id)) ?? started
      const items = loadDatasetItems(repoPath, finalRun.datasetName)
      const reviews = db.listHumanReviewsForRun(finalRun.id)
      const tiers = loadPlanTiers(repoPath)
      const recommendations = computePlanTierRecommendations({
        tiers,
        variants: finalRun.variants,
        summaries: finalRun.summaries,
        scenarioWinners: finalRun.scenarioWinners,
      })
      const brief = computeDecisionBrief({
        run: finalRun,
        datasetItems: items,
        reviews,
        recommendations,
      })

      if (values.json) {
        console.log(
          JSON.stringify(
            {
              runId: finalRun.id,
              status: finalRun.status,
              spentUsd: finalRun.spentUsd,
              brief,
              summaries: finalRun.summaries,
              recommendations,
            },
            null,
            2,
          ),
        )
      } else {
        console.log(renderDecisionBriefMarkdown(brief))
        console.log(renderRaceMarkdown(finalRun))
      }

      if (!finalRun.summaries.some((s) => s.gatePassed && s.itemsCompleted > 0)) {
        process.exitCode = 1
      }
    } finally {
      db.close()
    }
    return
  }

  if (command === "report") {
    const db = new EvalRaceDatabase(repoPath)
    try {
      const requestedId = positionals[1]
      const run = requestedId
        ? db.getRaceRun(requestedId)
        : (db.listRaceRuns(1)[0] ?? null)
      if (!run) {
        console.error("No race runs found. Launch a race first.")
        process.exitCode = 1
        return
      }
      const items = loadDatasetItems(repoPath, run.datasetName)
      const reviews = db.listHumanReviewsForRun(run.id)
      const tiers = loadPlanTiers(repoPath)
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

      const fmt = values.json ? "json" : (values.format ?? "brief")
      if (fmt === "json") {
        console.log(
          JSON.stringify(
            { run, brief, calibration, recommendations },
            null,
            2,
          ),
        )
      } else if (fmt === "md" || fmt === "markdown") {
        console.log(renderRaceMarkdown(run))
      } else if (fmt === "html") {
        const config = loadWorkspaceConfig(repoPath)
        console.log(
          renderRaceHtmlSnapshot(run, {
            projectName: config.projectName,
            tenantId: config.tenantId,
            projectId: config.projectId,
            datasetItems: items,
            reviews,
            plans: tiers,
            safetyGates: config.safetyGates,
          }),
        )
      } else if (fmt === "csv") {
        console.log(renderRaceCsv(run, reviews))
      } else if (fmt === "dpo") {
        console.log(renderRaceDpoJsonl(run, reviews))
      } else {
        console.log(renderDecisionBriefMarkdown(brief))
      }
    } finally {
      db.close()
    }
    return
  }

  if (command === "diff") {
    const db = new EvalRaceDatabase(repoPath)
    try {
      const allRuns = db.listRaceRuns(80)
      let baseRun = positionals[1] ? db.getRaceRun(positionals[1]) : null
      let headRun = positionals[2] ? db.getRaceRun(positionals[2]) : null

      if (!baseRun || !headRun) {
        const timeline = buildEvolutionTimeline(allRuns, {
          datasetName: values.dataset,
          variantKey: values.variant,
        })
        if (timeline.points.length < 2) {
          console.error(
            "Need at least 2 completed runs to compare evolution. Run another race after editing your agent.",
          )
          process.exitCode = 1
          return
        }
        const prevPt = timeline.points[timeline.points.length - 2]
        const currPt = timeline.points[timeline.points.length - 1]
        baseRun = baseRun ?? db.getRaceRun(prevPt.runId)
        headRun = headRun ?? db.getRaceRun(currPt.runId)
      }

      if (!baseRun || !headRun) {
        console.error("Could not load requested race runs for diff.")
        process.exitCode = 1
        return
      }

      const rawDiff = compareRaceRuns(baseRun, headRun, {
        variantKey: values.variant,
      })
      const gitRange = inspectGitRange(repoPath, {
        baseCommit: rawDiff.baseCommit,
        headCommit: rawDiff.headCommit,
        headDirty: rawDiff.headDirty,
        headChangedFiles: headRun.reproducibility?.changedFiles ?? [],
      })
      const diff = { ...rawDiff, gitRange }

      if (values.json) {
        console.log(JSON.stringify(diff, null, 2))
      } else {
        console.log(`\n${diff.headline}`)
        console.log(`${diff.summary}`)
        console.log(
          `  Pass Rate: ${Math.round(diff.basePassRate * 100)}% -> ${Math.round(diff.headPassRate * 100)}% (${diff.passRateDelta >= 0 ? "+" : ""}${Math.round(diff.passRateDelta * 100)}pp)`,
        )
        console.log(
          `  Quality:   ${Math.round(diff.baseQuality * 100)}% -> ${Math.round(diff.headQuality * 100)}% (${diff.qualityDelta >= 0 ? "+" : ""}${Math.round(diff.qualityDelta * 100)}pp)`,
        )
        console.log(
          `  Fixed: +${diff.fixedCount} | Regressed: -${diff.regressedCount} | Shared: ${diff.sharedItemCount}`,
        )
        if (gitRange.files.length > 0) {
          console.log(
            `  Git Diff: ${gitRange.files.length} file(s) changed (+${gitRange.totalInsertions} / -${gitRange.totalDeletions})`,
          )
        }
      }

      if (diff.verdict === "regressed") {
        process.exitCode = 1
      }
    } finally {
      db.close()
    }
    return
  }

  if (command === "export-policy") {
    const db = new EvalRaceDatabase(repoPath)
    try {
      const requestedId = positionals[1]
      const run = requestedId
        ? db.getRaceRun(requestedId)
        : (db.listRaceRuns(1)[0] ?? null)
      if (!run) {
        console.error("No race runs found to derive a routing policy from.")
        process.exitCode = 1
        return
      }
      const items = loadDatasetItems(repoPath, run.datasetName)
      const reviews = db.listHumanReviewsForRun(run.id)
      const tiers = loadPlanTiers(repoPath)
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
      const fmt = values.json ? "json" : (values.format ?? "ts")
      if (fmt === "json") {
        console.log(
          JSON.stringify(
            {
              meta: {
                generatedAt: new Date().toISOString(),
                runId: run.id,
                datasetName: run.datasetName,
                gitCommit: run.reproducibility?.gitCommit ?? null,
                datasetHash: run.reproducibility?.datasetHash ?? null,
                confidence: brief.confidence,
              },
              recommendations,
            },
            null,
            2,
          ),
        )
      } else {
        console.log(
          buildRoutingCodeSnippet(recommendations, {
            runId: run.id,
            datasetName: run.datasetName,
            gitCommit: run.reproducibility?.gitCommit ?? null,
            datasetHash: run.reproducibility?.datasetHash ?? null,
            confidence: brief.confidence,
          }),
        )
      }
    } finally {
      db.close()
    }
    return
  }

  const staticWebDir = fs.existsSync(packagedWebDir)
    ? packagedWebDir
    : fs.existsSync(workspaceWebDir)
      ? workspaceWebDir
      : null

  const handle = startEvalRaceServer({
    repoPath,
    port,
    staticWebDir,
  })

  const shutdown = () => {
    handle.close()
    process.exit(0)
  }
  process.once("SIGINT", shutdown)
  process.once("SIGTERM", shutdown)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
