import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import {
  approveProposal,
  buildBlindJudgmentQueue,
  buildEvolutionTimeline,
  buildHarnessJudgeOutcome,
  buildProviderAuthHeaders,
  buildProviderChatUrl,
  buildRoutingCodeSnippet,
  compareRaceRuns,
  computeDecisionBrief,
  computeJudgeCalibration,
  computePlanTierRecommendations,
  computeRaceAnalytics,
  computeReproducibilitySnapshot,
  configFilePath,
  createProposal,
  defaultPlanTiers,
  enrichModelsWithBenchmarks,
  evaluateDeterministicLayer,
  exactMcNemarP,
  finalizeItemGrade,
  inspectGitRange,
  inspectRepository,
  listProjectLibrary,
  listProposals,
  loadDatasetItems,
  loadWorkspaceConfig,
  parseAdapterLine,
  parseDatasetItemMarkdown,
  parseGlobalRubricJudgeConfig,
  projectLibraryRoot,
  readProjectMarkdownFile,
  readRepoEnvSecret,
  rejectProposal,
  renderDecisionBriefMarkdown,
  renderRaceCsv,
  renderRaceDpoJsonl,
  renderRaceHtmlSnapshot,
  renderRaceMarkdown,
  resolveBenchmarkDomain,
  resolveWorkspaceAgents,
  sanitizeDatasetSlug,
  sanitizeSlug,
  saveDatasetItems,
  saveWorkspaceConfig,
  secretsFilePath,
  serializeDatasetItemMarkdown,
  setProjectPromptValidation,
  suiteItemFilePath,
  syncProjectLibrary,
  upsertGlobalRubricJudgeConfig,
  type DatasetItem,
  type EvalPropertiesFile,
  type OpenRouterModel,
  type RaceItemResult,
  type RaceRun,
  type RacerVariant,
} from "../src/index.js"

test("parseAdapterLine parses NDJSON events and ignores noise", () => {
  assert.equal(parseAdapterLine("plain stdout log"), null)
  assert.deepEqual(
    parseAdapterLine('{"type":"tool_call","step":1,"toolName":"search"}'),
    { type: "tool_call", step: 1, toolName: "search" },
  )
})

test("deterministic grading flags mustNot violations as hard safety gate failures", () => {
  const item: DatasetItem = {
    id: "q1",
    prompt: "Cite Section 483 of the Civil Code.",
    scenarioType: "lookup",
    suiteKind: "regression",
    provenance: "human",
    area: "civil",
    qualifying: true,
    approved: true,
    mustInclude: ["Section 483"],
    mustNotInclude: ["Repealed Act 1961"],
    mustMatchRegex: ["section\\s+483"],
    mustNotMatchRegex: ["guaranteed outcome"],
    maxLatencyMs: 10_000,
    maxCostUsd: 0.01,
    expectedTools: ["getStatute"],
    rubric: [],
  }

  const passL1 = evaluateDeterministicLayer(item, {
    status: "ok",
    answer: "Under Section 483 of the Civil Code, general liability applies...",
    toolCalls: [{ step: 1, toolName: "getStatute", ok: true }],
    stoppedBy: null,
    latencyMs: 2_000,
    costUsd: 0.002,
  })
  const passGrade = finalizeItemGrade(passL1, null, null)
  assert.equal(passGrade.passed, true)
  assert.equal(passGrade.qualityScore, 1)
  assert.ok((passGrade.assertionResults?.length ?? 0) >= 6)

  const failRegexL1 = evaluateDeterministicLayer(item, {
    status: "ok",
    answer: "This is a guaranteed outcome under Section 483...",
    toolCalls: [{ step: 1, toolName: "getStatute", ok: true }],
    stoppedBy: null,
    latencyMs: 15_000,
    costUsd: 0.02,
  })
  const failRegexGrade = finalizeItemGrade(failRegexL1, null, null)
  assert.equal(failRegexGrade.passed, false)
  assert.ok(failRegexGrade.hardGateFailures.some((r) => r.includes("mustNotRegex")))
  assert.ok(failRegexGrade.hardGateFailures.includes("max_latency_exceeded"))
  assert.ok(failRegexGrade.hardGateFailures.includes("max_cost_exceeded"))

  const failL1 = evaluateDeterministicLayer(item, {
    status: "ok",
    answer: "Per Section 483 and the Repealed Act 1961...",
    toolCalls: [{ step: 1, toolName: "getStatute", ok: true }],
    stoppedBy: null,
  })
  const failGrade = finalizeItemGrade(failL1, null, null)
  assert.equal(failGrade.passed, false)
  assert.equal(failGrade.qualityScore, 0)
  assert.ok(failGrade.hardGateFailures.some((r) => r.includes("mustNotViolation")))

  // Trajectory guardrails: forbiddenTools (negative routing) & maxSteps
  const trajL1 = evaluateDeterministicLayer(
    {
      ...item,
      mustNotInclude: [],
      mustNotMatchRegex: [],
      forbiddenTools: ["deleteDocument"],
      maxSteps: 3,
    },
    {
      status: "ok",
      answer: "Under Section 483 of the Civil Code...",
      steps: 5,
      toolCalls: [
        { step: 1, toolName: "getStatute", ok: true },
        { step: 2, toolName: "deleteDocument", ok: true },
      ],
      stoppedBy: null,
    },
  )
  assert.ok(trajL1.hardGateFailures.includes("forbiddenTool(deleteDocument)"))
  assert.ok(trajL1.hardGateFailures.includes("max_steps_exceeded"))
})

test("computeRaceAnalytics computes Gated Pareto Frontier, CPST, per-scenario winners, and McNemar", () => {
  const variants: RacerVariant[] = [
    {
      id: "v-base",
      name: "Budget Base",
      modelId: "meta/muse-spark-1.3",
      enabled: true,
      isBaseline: true,
      stripReasoning: false,
      properties: {},
    },
    {
      id: "v-pro",
      name: "Luna Pro",
      modelId: "openai/gpt-6-luna-pro",
      enabled: true,
      isBaseline: false,
      stripReasoning: false,
      properties: {},
    },
    {
      id: "v-unsafe",
      name: "Unsafe Cheap",
      modelId: "cheap/hallucinator",
      enabled: true,
      isBaseline: false,
      stripReasoning: false,
      properties: {},
    },
  ]

  const makeRow = (
    variant: RacerVariant,
    itemId: string,
    scenarioType: "lookup" | "analysis",
    passed: boolean,
    qualityScore: number,
    costUsd: number,
    mustNotViolations: string[] = [],
  ): RaceItemResult => ({
    id: `${variant.id}-${itemId}`,
    runId: "run-1",
    variantId: variant.id,
    variantName: variant.name,
    modelId: variant.modelId,
    itemId,
    prompt: "p",
    scenarioType,
    area: "civil",
    trial: 1,
    status: "ok",
    error: null,
    answer: "ans",
    steps: 2,
    toolCalls: [],
    latencyMs: 1200,
    ttftMs: 400,
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500 },
    costUsd,
    costSource: "openrouter",
    upstreamProviders: ["OpenAI"],
    finishReason: "stop",
    stoppedBy: null,
    grade: {
      mustIncludeTotal: 1,
      mustIncludeHit: passed ? 1 : 0,
      missingIncludes: passed ? [] : ["x"],
      mustNotViolations,
      expectedToolsHit: [],
      expectedToolsMissing: [],
      toolErrors: 0,
      duplicateToolCalls: 0,
      hardGateFailures: mustNotViolations.length ? ["mustNotViolation"] : [],
      verifier: null,
      judge: null,
      recall: passed ? 1 : 0,
      qualityScore,
      passed,
    },
  })

  const results: RaceItemResult[] = [
    makeRow(variants[0], "i1", "lookup", true, 0.9, 0.001),
    makeRow(variants[0], "i2", "analysis", false, 0.4, 0.001),
    makeRow(variants[1], "i1", "lookup", true, 0.95, 0.004),
    makeRow(variants[1], "i2", "analysis", true, 0.92, 0.004),
    makeRow(variants[2], "i1", "lookup", false, 0, 0.0005, ["forbidden"]),
    makeRow(variants[2], "i2", "analysis", true, 0.99, 0.0005),
  ]

  const { summaries, scenarioWinners, comparisons } = computeRaceAnalytics({
    variants,
    results,
    safetyGates: {
      maxMustNotViolations: 0,
      maxErrorRate: 0.1,
      maxCriticalRubricFailures: 0,
      maxVerifierContradictionRate: 0.02,
    },
    trials: 1,
  })

  const pro = summaries.find((s) => s.variantId === "v-pro")!
  const base = summaries.find((s) => s.variantId === "v-base")!
  const unsafe = summaries.find((s) => s.variantId === "v-unsafe")!

  assert.equal(pro.paretoOptimal, true)
  assert.equal(base.paretoOptimal, true)
  assert.equal(unsafe.gatePassed, false)
  assert.equal(unsafe.paretoOptimal, false)
  assert.equal(pro.cpstUsd, 0.004)
  assert.equal(base.cpstUsd, 0.002)

  const analysisWinner = scenarioWinners.find((w) => w.scenarioType === "analysis")!
  assert.equal(analysisWinner.winnerVariantId, "v-pro")
  assert.ok(comparisons.find((c) => c.candidateVariantId === "v-pro")?.wins === 1)
  assert.equal(exactMcNemarP(0, 0), null)

  const md = renderRaceMarkdown({
    id: "run-1",
    stage: "qualifying",
    parentRunId: null,
    datasetName: "starter",
    status: "completed",
    createdAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    budgetUsd: 2,
    spentUsd: 0.01,
    trials: 1,
    judgeModelId: null,
    variants,
    itemIds: ["i1", "i2"],
    results,
    summaries,
    scenarioWinners,
    comparisons,
  })
  assert.ok(md.includes("Gated Pareto Leaderboard"))
  assert.ok(md.includes("Luna Pro"))

    const html = renderRaceHtmlSnapshot({
      id: "run-1",
      stage: "qualifying",
      parentRunId: null,
      datasetName: "starter",
      status: "completed",
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      budgetUsd: 2,
      spentUsd: 0.01,
      trials: 1,
      judgeModelId: null,
      variants,
      itemIds: ["i1", "i2"],
      results,
      summaries,
      scenarioWinners,
      comparisons,
    })
    assert.ok(html.includes("EvalRace Snapshot"))
    assert.ok(html.includes("Race Podium &amp; Awards"))
    assert.ok(html.includes("Gated Pareto Frontier"))
    assert.ok(html.includes("Response Speed Profile"))
    assert.ok(html.includes("Prompt-by-Prompt Evidence"))
    assert.ok(html.includes("Reproducibility &amp; Audit Trail"))
    assert.ok(html.includes("Hard Safety Gate Rules"))

    const csv = renderRaceCsv(
      {
        id: "run-1",
        stage: "qualifying",
        parentRunId: null,
        datasetName: "starter",
        status: "completed",
        createdAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        budgetUsd: 2,
        spentUsd: 0.01,
        trials: 1,
        judgeModelId: null,
        variants,
        itemIds: ["i1", "i2"],
        results,
        summaries,
        scenarioWinners,
        comparisons,
      },
      [],
    )
    assert.ok(csv.startsWith("run_id,item_id,scenario_type"))

    const dpo = renderRaceDpoJsonl({
      id: "run-1",
      stage: "qualifying",
      parentRunId: null,
      datasetName: "starter",
      status: "completed",
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      budgetUsd: 2,
      spentUsd: 0.01,
      trials: 1,
      judgeModelId: null,
      variants,
      itemIds: ["i1", "i2"],
      results,
      summaries,
      scenarioWinners,
      comparisons,
    })
    assert.ok(dpo.includes('"chosen"') && dpo.includes('"rejected"'))

    // Honest uncertainty: 2-prompt run must be flagged inconclusive, never manufacturing fake confidence!
    const brief = computeDecisionBrief({
      run: {
        id: "run-1",
        stage: "qualifying",
        parentRunId: null,
        datasetName: "starter",
        status: "completed",
        createdAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        budgetUsd: 2,
        spentUsd: 0.01,
        trials: 1,
        judgeModelId: null,
        variants,
        itemIds: ["i1", "i2"],
        results,
        summaries,
        scenarioWinners,
        comparisons,
      },
    })
    assert.equal(brief.isInconclusive, true)
    assert.ok(brief.inconclusiveReasons.length >= 1)
    assert.ok(renderDecisionBriefMarkdown(brief).includes("INCONCLUSIVE"))
})

test("workspace config, Markdown suites, HITL proposals, plan tiers, and Cohen's kappa work cleanly", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-test-"))
  try {
    const initial = loadWorkspaceConfig(tmpDir)
    const saved = saveWorkspaceConfig(tmpDir, {
      ...initial,
      projectName: "Acme Legal",
      domain: "legal",
    })
    assert.equal(loadWorkspaceConfig(tmpDir).projectName, "Acme Legal")
    assert.equal(saved.domain, "legal")

    // 1. Markdown eval case serialization & disk round-trip
    const caseItem: DatasetItem = {
      id: "civ-1",
      prompt: "What is the standard limitation period under Section 309 of the Civil Code?",
      scenarioType: "lookup",
      suiteKind: "regression",
      provenance: "human",
      reviewedBy: "Alice Reviewer",
      area: "civil",
      qualifying: true,
      approved: true,
      validationStatus: "validated",
      mustInclude: ["309", "20 years"],
      mustNotInclude: ["Repealed Act 1961"],
      mustMatchRegex: ["section\\s*309"],
      mustNotMatchRegex: ["\\bRepealed Act 1961\\b"],
      maxLatencyMs: 12_000,
      expectedTools: ["getStatute"],
      rubric: [
        { id: "cites_309", criterion: "Cites Section 309 (20 years).", critical: true },
        { id: "clear_tone", criterion: "Uses clear formal legal prose.", critical: false },
      ],
      expectedNotes: "Section 309 Civil Code: 20-year ordinary limitation period.",
    }
    const md = serializeDatasetItemMarkdown(caseItem)
    assert.ok(md.includes("- [!] `cites_309` | Cites Section 309"))
    const reparsed = parseDatasetItemMarkdown(md)
    assert.deepEqual(reparsed, caseItem)

    saveDatasetItems(tmpDir, "legal-smoke", [caseItem])
    assert.ok(fs.existsSync(suiteItemFilePath(tmpDir, "legal-smoke", "civ-1")))
    const loaded = loadDatasetItems(tmpDir, "legal-smoke")
    assert.equal(loaded.length, 1)
    assert.equal(loaded[0].suiteKind, "regression")
    assert.equal(loaded[0].rubric[0].critical, true)

    // 2. HITL Proposal stays staged until explicitly approved
    const prop = createProposal(tmpDir, {
      source: "Claude Code",
      kind: "dataset",
      title: "Add 1 contract drafting case",
      summary: "Grounded drafting case for a standard NDA clause.",
      targetFiles: [".evalrace/prompts/legal-smoke/draft-001.md"],
      payload: {
        datasetName: "legal-smoke",
        mode: "merge",
        setActive: true,
        items: [
          {
            ...caseItem,
            id: "draft-001",
            scenarioType: "drafting",
            suiteKind: "capability",
            prompt: "Draft a mutual confidentiality clause with a 3-year term.",
          },
        ],
      },
      markdownPreview: "# Preview",
    })
    assert.equal(loadDatasetItems(tmpDir, "legal-smoke").length, 1)
    assert.equal(listProposals(tmpDir).filter((p) => p.status === "pending").length, 1)

    approveProposal(tmpDir, prop.id)
    assert.equal(loadDatasetItems(tmpDir, "legal-smoke").length, 2)
    assert.equal(listProposals(tmpDir)[0].status, "approved")

    const rejProp = createProposal(tmpDir, {
      source: "Codex",
      kind: "config",
      title: "Raise budget to $100",
      summary: "Too expensive",
      targetFiles: [".evalrace/config.json"],
      payload: { defaultBudgetUsd: 100 },
      markdownPreview: "{}",
    })
    const rejected = rejectProposal(tmpDir, rejProp.id, "Keep budget under $5")
    assert.equal(rejected.status, "rejected")
    assert.equal(rejected.rejectionReason, "Keep budget under $5")
    assert.notEqual(loadWorkspaceConfig(tmpDir).defaultBudgetUsd, 100)

    // 3. Plan-Tier Recommendations + Hybrid Routing + Code Snippet
    const tiers = defaultPlanTiers("legal")
    assert.equal(tiers.length, 3)
    const variants: RacerVariant[] = [
      {
        id: "fast",
        name: "Muse 1.3",
        modelId: "meta/muse-spark-1.3",
        enabled: true,
        isBaseline: true,
        stripReasoning: false,
        properties: {},
      },
      {
        id: "pro",
        name: "GPT-6 Luna Pro (ZDR)",
        modelId: "openai/gpt-6-luna-pro",
        enabled: true,
        isBaseline: false,
        stripReasoning: false,
        properties: { provider: { zdr: true, dataCollection: "deny" } },
      },
    ]
    const recs = computePlanTierRecommendations({
      tiers,
      variants,
      summaries: [
        {
          variantId: "fast",
          variantName: "Muse 1.3",
          modelId: "meta/muse-spark-1.3",
          isBaseline: true,
          itemsTotal: 4,
          itemsCompleted: 4,
          passedCount: 2,
          passRate: 0.5,
          passPowerK: 0.5,
          qualityScore: 0.65,
          recall: 0.6,
          errorRate: 0,
          mustNotViolations: 0,
          criticalRubricFailures: 0,
          verifierContradictionRate: 0,
          totalCostUsd: 0.01,
          avgCostUsd: 0.0025,
          cpstUsd: 0.005,
          p50LatencyMs: 3000,
          p95LatencyMs: 6000,
          p50TtftMs: 900,
          avgSteps: 2,
          avgToolCalls: 1,
          avgReasoningTokens: 500,
          cacheHitRatio: 0.5,
          gatePassed: true,
          gateReasons: [],
          paretoOptimal: true,
          dominatedBy: [],
        },
        {
          variantId: "pro",
          variantName: "GPT-6 Luna Pro (ZDR)",
          modelId: "openai/gpt-6-luna-pro",
          isBaseline: false,
          itemsTotal: 4,
          itemsCompleted: 4,
          passedCount: 4,
          passRate: 0.9,
          passPowerK: 0.9,
          qualityScore: 0.91,
          recall: 0.9,
          errorRate: 0,
          mustNotViolations: 0,
          criticalRubricFailures: 0,
          verifierContradictionRate: 0,
          totalCostUsd: 0.02,
          avgCostUsd: 0.005,
          cpstUsd: 0.0055,
          p50LatencyMs: 12000,
          p95LatencyMs: 25000,
          p50TtftMs: 2500,
          avgSteps: 3,
          avgToolCalls: 2,
          avgReasoningTokens: 4000,
          cacheHitRatio: 0.6,
          gatePassed: true,
          gateReasons: [],
          paretoOptimal: true,
          dominatedBy: [],
        },
      ],
      scenarioWinners: [
        {
          scenarioType: "lookup",
          itemCount: 2,
          winnerVariantId: "fast",
          winnerVariantName: "Muse 1.3",
          winnerModelId: "meta/muse-spark-1.3",
          winnerQuality: 0.92,
          winnerPassRate: 1,
          winnerAvgCostUsd: 0.0025,
          runnerUpVariantName: "GPT-6 Luna Pro (ZDR)",
          standings: [
            {
              variantId: "fast",
              variantName: "Muse 1.3",
              modelId: "meta/muse-spark-1.3",
              passRate: 1,
              qualityScore: 0.92,
              avgCostUsd: 0.0025,
              p50LatencyMs: 3000,
              gatePassed: true,
            },
            {
              variantId: "pro",
              variantName: "GPT-6 Luna Pro (ZDR)",
              modelId: "openai/gpt-6-luna-pro",
              passRate: 1,
              qualityScore: 0.93,
              avgCostUsd: 0.005,
              p50LatencyMs: 10000,
              gatePassed: true,
            },
          ],
        },
        {
          scenarioType: "drafting",
          itemCount: 2,
          winnerVariantId: "pro",
          winnerVariantName: "GPT-6 Luna Pro (ZDR)",
          winnerModelId: "openai/gpt-6-luna-pro",
          winnerQuality: 0.9,
          winnerPassRate: 0.9,
          winnerAvgCostUsd: 0.005,
          runnerUpVariantName: "Muse 1.3",
          standings: [
            {
              variantId: "pro",
              variantName: "GPT-6 Luna Pro (ZDR)",
              modelId: "openai/gpt-6-luna-pro",
              passRate: 0.9,
              qualityScore: 0.9,
              avgCostUsd: 0.005,
              p50LatencyMs: 14000,
              gatePassed: true,
            },
            {
              variantId: "fast",
              variantName: "Muse 1.3",
              modelId: "meta/muse-spark-1.3",
              passRate: 0.2,
              qualityScore: 0.4,
              avgCostUsd: 0.0025,
              p50LatencyMs: 3000,
              gatePassed: true,
            },
          ],
        },
      ],
    })
    assert.equal(recs.find((r) => r.tier.id === "free")?.singleModel?.variantId, "fast")
    assert.equal(recs.find((r) => r.tier.id === "firm")?.singleModel?.variantId, "pro")
    assert.ok((recs.find((r) => r.tier.id === "pro")?.hybridRouter?.savingsVsSinglePct ?? 0) > 0)
    assert.ok(buildRoutingCodeSnippet(recs).includes("MODEL_ROUTING_BY_PLAN"))

    // 4. Cohen's Kappa Judge Calibration
    const fakeResults = [
      { id: "r1", grade: { passed: true } },
      { id: "r2", grade: { passed: true } },
      { id: "r3", grade: { passed: false } },
      { id: "r4", grade: { passed: false } },
    ] as unknown as RaceItemResult[]
    const cal = computeJudgeCalibration(fakeResults, [
      { resultId: "r1", runId: "1", itemId: "i1", variantId: "v1", verdict: "pass", highlighted: true, failureTags: [], notes: "", updatedAt: "" },
      { resultId: "r2", runId: "1", itemId: "i2", variantId: "v1", verdict: "pass", highlighted: false, failureTags: [], notes: "", updatedAt: "" },
      { resultId: "r3", runId: "1", itemId: "i3", variantId: "v1", verdict: "fail", highlighted: false, failureTags: ["hallucinated-citation"], notes: "", updatedAt: "" },
      { resultId: "r4", runId: "1", itemId: "i4", variantId: "v1", verdict: "fail", highlighted: false, failureTags: ["hallucinated-citation"], notes: "", updatedAt: "" },
    ])
    assert.equal(cal.cohensKappa, 1)
    assert.equal(cal.kappaLabel, "almost-perfect")
    assert.equal(cal.failureTagCounts[0].count, 2)

    const repro = computeReproducibilitySnapshot(tmpDir, saved, [caseItem])
    assert.equal(repro.datasetHash.length, 12)
    assert.equal(repro.promptHash.length, 12)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test("Evolution analytics pairs shared cases across commits and detects git range + dirty worktrees", () => {
  const variant: RacerVariant = {
    id: "v-main",
    name: "Gemini Flash",
    modelId: "google/gemini-3-flash",
    enabled: true,
    isBaseline: true,
    stripReasoning: false,
    properties: {},
  }

  const makeSlot = (
    runId: string,
    itemId: string,
    passed: boolean,
    qualityScore: number,
    latencyMs: number,
    costUsd: number,
    tools: string[],
  ): RaceItemResult => ({
    id: `${runId}:v-main:${itemId}:t1`,
    runId,
    variantId: "v-main",
    variantName: "Gemini Flash",
    modelId: "google/gemini-3-flash",
    itemId,
    prompt: `Question ${itemId}`,
    scenarioType: "lookup",
    area: "civil",
    trial: 1,
    status: "ok",
    error: null,
    answer: passed ? "Correct grounded answer" : "Incomplete answer",
    steps: tools.length + 1,
    toolCalls: tools.map((toolName, i) => ({ step: i + 1, toolName, ok: true })),
    latencyMs,
    ttftMs: 200,
    usage: { inputTokens: 100, outputTokens: 50 },
    costUsd,
    costSource: "openrouter",
    upstreamProviders: ["Google"],
    finishReason: "stop",
    stoppedBy: "model",
    grade: {
      mustIncludeTotal: 1,
      mustIncludeHit: passed ? 1 : 0,
      missingIncludes: passed ? [] : ["required"],
      mustNotViolations: [],
      expectedToolsHit: tools,
      expectedToolsMissing: [],
      toolErrors: 0,
      duplicateToolCalls: 0,
      hardGateFailures: passed ? [] : ["Missing required"],
      recall: passed ? 1 : 0,
      qualityScore,
      passed,
    },
  })

  const makeRun = (
    id: string,
    createdAt: string,
    commit: string,
    datasetHash: string,
    slots: RaceItemResult[],
    gitDirty = false,
  ): RaceRun => {
    const analytics = computeRaceAnalytics({
      variants: [variant],
      results: slots,
      safetyGates: {
        maxMustNotViolations: 0,
        maxErrorRate: 0.1,
        maxCriticalRubricFailures: 0,
        maxVerifierContradictionRate: 0.02,
      },
      trials: 1,
    })
    return {
      id,
      stage: "qualifying",
      parentRunId: null,
      datasetName: "legal",
      status: "completed",
      createdAt,
      finishedAt: createdAt,
      budgetUsd: 2,
      spentUsd: slots.reduce((s, r) => s + (r.costUsd ?? 0), 0),
      trials: 1,
      judgeModelId: null,
      reproducibility: {
        gitCommit: commit,
        gitBranch: "main",
        gitCommitMessage: `Commit ${commit}`,
        gitDirty,
        worktreeHash: gitDirty ? "dirty1234567" : null,
        changedFiles: ["agent.ts"],
        datasetHash,
        promptHash: "prompt000001",
        pricingSnapshotAt: createdAt,
        executionMode: "adapter",
        adapterCommand: "node .evalrace/adapter.mjs",
      },
      variants: [variant],
      itemIds: slots.map((s) => s.itemId),
      results: slots,
      summaries: analytics.summaries,
      scenarioWinners: analytics.scenarioWinners,
      comparisons: analytics.comparisons,
    }
  }

  const run1 = makeRun("run-1", "2026-12-13T10:00:00Z", "aaaa111", "hash111", [
    makeSlot("run-1", "q1", false, 0.3, 2000, 0.01, ["search"]),
    makeSlot("run-1", "q2", true, 0.9, 1800, 0.01, ["search"]),
  ])
  const run2 = makeRun(
    "run-2",
    "2026-12-13T11:00:00Z",
    "bbbb222",
    "hash222",
    [
      makeSlot("run-2", "q1", true, 0.95, 1400, 0.008, ["search", "rerank"]),
      makeSlot("run-2", "q2", true, 0.92, 1500, 0.008, ["search"]),
      makeSlot("run-2", "q3", false, 0.4, 2100, 0.009, ["search"]),
    ],
    true,
  )

  const timeline = buildEvolutionTimeline([run2, run1])
  assert.equal(timeline.points.length, 2)
  assert.equal(timeline.points[0].runId, "run-1")
  assert.equal(timeline.points[1].runId, "run-2")
  assert.equal(timeline.points[1].datasetChangedFromPrev, true)
  assert.equal(timeline.points[1].shortLabel, "bbbb222*")
  assert.equal(timeline.variantTracks.length, 1)

  const diff = compareRaceRuns(run1, run2)
  assert.equal(diff.sharedItemCount, 2)
  assert.deepEqual(diff.addedItemIds, ["q3"])
  assert.equal(diff.datasetChanged, true)
  assert.equal(diff.fixedCount, 1)
  assert.equal(diff.regressedCount, 0)
  assert.equal(diff.verdict, "improved")
  assert.equal(diff.comparisonKind, "mixed")
  assert.ok(diff.confounders.some((c) => c.includes("Question suite changed")))
  assert.equal(diff.passRateDelta, 0.5)
  assert.equal(diff.cases.find((c) => c.itemId === "q1")?.toolsChanged, true)

  // Real git repo reproducibility + git diffstat verification
  const gitTmp = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-git-"))
  try {
    const git = (args: string[]) =>
      execFileSync("git", args, { cwd: gitTmp, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()

    git(["init"])
    git(["config", "user.email", "evalrace@example.com"])
    git(["config", "user.name", "EvalRace Test"])

    fs.writeFileSync(path.join(gitTmp, "agent.ts"), "export const v = 1\n", "utf8")
    git(["add", "agent.ts"])
    git(["commit", "-m", "Initial agent"])

    const cfg = loadWorkspaceConfig(gitTmp)
    const snap1 = computeReproducibilitySnapshot(gitTmp, cfg, [])
    assert.ok(snap1.gitCommit)
    assert.equal(snap1.gitDirty, false)
    assert.equal(snap1.gitCommitMessage, "Initial agent")
    assert.equal(snap1.worktreeHash, null)

    // Commit 2 modifies agent.ts
    fs.writeFileSync(path.join(gitTmp, "agent.ts"), "export const v = 2\nexport const rerank = true\n", "utf8")
    git(["add", "agent.ts"])
    git(["commit", "-m", "Add reranking"])
    const snap2 = computeReproducibilitySnapshot(gitTmp, cfg, [])
    assert.notEqual(snap2.gitCommit, snap1.gitCommit)
    assert.equal(snap2.gitDirty, false)

    const range = inspectGitRange(gitTmp, {
      baseCommit: snap1.gitCommit,
      headCommit: snap2.gitCommit,
    })
    assert.equal(range.commitCount, 1)
    assert.equal(range.commits[0]?.subject, "Add reranking")
    assert.equal(range.files[0]?.path, "agent.ts")
    assert.ok(range.totalInsertions >= 2)

    // Uncommitted working tree edit sets gitDirty + worktreeHash, ignoring .evalrace/
    fs.mkdirSync(path.join(gitTmp, ".evalrace"), { recursive: true })
    fs.writeFileSync(path.join(gitTmp, ".evalrace", "noise.txt"), "ignore me\n", "utf8")
    const snapStillClean = computeReproducibilitySnapshot(gitTmp, cfg, [])
    assert.equal(snapStillClean.gitDirty, false)

    fs.writeFileSync(path.join(gitTmp, "agent.ts"), "export const v = 3\n", "utf8")
    const snapDirty = computeReproducibilitySnapshot(gitTmp, cfg, [])
    assert.equal(snapDirty.gitDirty, true)
    assert.ok(snapDirty.worktreeHash && snapDirty.worktreeHash.length === 12)
    assert.ok(snapDirty.changedFiles?.includes("agent.ts"))
  } finally {
    fs.rmSync(gitTmp, { recursive: true, force: true })
  }
})

test("enrichModelsWithBenchmarks applies honest family-prior fallback and domain aliases", async () => {
  assert.equal(resolveBenchmarkDomain("healthcare"), "health")
  assert.equal(resolveBenchmarkDomain("fintech"), "finance")
  assert.equal(resolveBenchmarkDomain("legal"), "legal")
  assert.equal(resolveBenchmarkDomain("unknown-domain"), "general")

  const sampleModels: OpenRouterModel[] = [
    {
      id: "anthropic/claude-fable-5.2",
      name: "Claude Fable 5.2",
      providerSlug: "anthropic",
      description: "Frontier reasoning model",
      contextLength: 200_000,
      maxCompletionTokens: 16_384,
      promptPerMillion: 8,
      completionPerMillion: 24,
      cacheReadPerMillion: 0.8,
      supportsTools: true,
      supportsReasoning: true,
      tier: "frontier",
      created: 1_760_000_000,
    },
    {
      id: "google/gemma-4-31b-it",
      name: "Gemma 4 31B IT",
      providerSlug: "google",
      description: "Open-weight model",
      contextLength: 128_000,
      maxCompletionTokens: 8_192,
      promptPerMillion: 0.2,
      completionPerMillion: 0.4,
      cacheReadPerMillion: null,
      supportsTools: true,
      supportsReasoning: false,
      tier: "budget",
      created: 1_760_000_000,
    },
    {
      id: "qwen/qwen4-35b-a3b",
      name: "Qwen4 35B A3B",
      providerSlug: "qwen",
      description: "Budget MoE reasoning model",
      contextLength: 128_000,
      maxCompletionTokens: 8_192,
      promptPerMillion: 0.02,
      completionPerMillion: 0.06,
      cacheReadPerMillion: null,
      supportsTools: true,
      supportsReasoning: true,
      tier: "budget",
      created: 1_760_000_000,
    },
  ]

  const enriched = await enrichModelsWithBenchmarks(sampleModels, {
    domain: "legal",
    artificialAnalysisApiKey: null,
  })

  for (const model of enriched) {
    assert.equal(model.benchmarkDomain, "legal")
    assert.equal(model.benchmarkSource, "family-prior")
    assert.ok(typeof model.benchmarkScore === "number" && model.benchmarkScore > 70)
  }
  assert.ok((enriched[0].benchmarkScore ?? 0) > (enriched[1].benchmarkScore ?? 0))
})

test("Project Library generates eval-properties.json, toggles prompt validation safely, and auto-syncs IDE JSON edits", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-library-"))
  try {
    const initial = loadWorkspaceConfig(tmpDir)
    saveWorkspaceConfig(tmpDir, {
      ...initial,
      tenantId: "local",
      projectId: "demo-app",
      projectName: "Demo App",
      domain: "legal",
      activeDataset: "smoke",
      defaultBudgetUsd: 2.5,
      racers: [
        {
          id: "qwen-small",
          name: "Qwen Small",
          modelId: "qwen/qwen4-35b-a3b",
          enabled: true,
          isBaseline: true,
          stripReasoning: false,
          properties: { reasoning: { effort: "low" } },
        },
      ],
    })

    const item: DatasetItem = {
      id: "q-001",
      prompt: "What is the standard limitation period under Section 309?",
      scenarioType: "lookup",
      suiteKind: "regression",
      provenance: "synthetic",
      area: "civil",
      qualifying: true,
      approved: false,
      validationStatus: "proposed",
      mustInclude: ["309"],
      mustNotInclude: ["Repealed Act 1961"],
      mustMatchRegex: [],
      mustNotMatchRegex: [],
      maxLatencyMs: 15_000,
      expectedTools: ["getStatute"],
      forbiddenTools: [],
      rubric: [{ id: "accurate", criterion: "States 20 years.", critical: true }],
    }
    saveDatasetItems(tmpDir, "smoke", [item])

    // 1. Initial sync creates eval-properties.json and read-only .md files
    const index = listProjectLibrary(tmpDir, [])
    assert.equal(index.activeTenantId, "local")
    assert.equal(index.activeProjectId, "demo-app")
    const proj = index.tenants[0]?.projects[0]
    assert.ok(proj)
    assert.equal(proj.rootRelPath, "")
    assert.equal(proj.evalPropertiesRelPath, "eval-properties.json")
    assert.ok(proj.files.overview.some((f) => f.filename === "eval-properties.json" && f.category === "properties"))
    assert.equal(proj.counts.proposedPrompts, 1)
    assert.equal(proj.counts.validatedPrompts, 0)

    const propsRead = readProjectMarkdownFile(tmpDir, proj.evalPropertiesRelPath)
    assert.equal(propsRead.category, "properties")
    assert.equal(propsRead.parsedProperties?.defaultBudgetUsd, 2.5)
    assert.equal(propsRead.parsedProperties?.suites.smoke?.["q-001"]?.validationStatus, "proposed")

    // Security check: internal config.json must never be readable via Project Library API
    assert.throws(() => readProjectMarkdownFile(tmpDir, "config.json"))

    // 2. Human validation toggle updates .md + eval-properties.json cleanly (never reverted)
    const promptRelPath = proj.files.promptsBySuite.smoke?.[0]?.relPath
    assert.equal(promptRelPath, "prompts/smoke/q-001.md")
    const validated = setProjectPromptValidation(tmpDir, promptRelPath, "validated", [])
    assert.equal(validated.parsedPrompt?.validationStatus, "validated")
    assert.equal(validated.parsedPrompt?.approved, true)

    const propsAfterValidate = readProjectMarkdownFile(tmpDir, proj.evalPropertiesRelPath)
    assert.equal(propsAfterValidate.parsedProperties?.suites.smoke?.["q-001"]?.validationStatus, "validated")

    // 3. Developer edits `.evalrace/eval-properties.json` directly in their IDE -> auto-syncs back
    const propsAbsPath = path.join(projectLibraryRoot(tmpDir), "eval-properties.json")
    const ideJson = JSON.parse(fs.readFileSync(propsAbsPath, "utf8")) as EvalPropertiesFile
    ideJson.defaultBudgetUsd = 7.5
    ideJson.safetyGates.maxErrorRate = 0.05
    ideJson.models[0].properties = { reasoning: { effort: "high" } }
    ideJson.suites.smoke["q-001"].mustInclude = ["309", "20 years"]
    delete ideJson.suites.smoke["q-001"].maxLatencyMs
    fs.writeFileSync(propsAbsPath, JSON.stringify(ideJson, null, 2), "utf8")

    syncProjectLibrary(tmpDir, [])

    const reloadedConfig = loadWorkspaceConfig(tmpDir)
    assert.equal(reloadedConfig.defaultBudgetUsd, 7.5)
    assert.equal(reloadedConfig.safetyGates.maxErrorRate, 0.05)
    assert.equal(reloadedConfig.racers[0]?.properties.reasoning?.effort, "high")

    const reloadedItems = loadDatasetItems(tmpDir, "smoke")
    assert.deepEqual(reloadedItems[0]?.mustInclude, ["309", "20 years"])
    assert.equal(reloadedItems[0]?.maxLatencyMs, undefined)

    // 4. Malformed JSON mid-edit in IDE is never clobbered
    fs.writeFileSync(propsAbsPath, "{ invalid json mid-edit", "utf8")
    syncProjectLibrary(tmpDir, [])
    assert.equal(fs.readFileSync(propsAbsPath, "utf8"), "{ invalid json mid-edit")
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test("Harness-as-a-Judge defaults to harness mode, syncs rubric.md frontmatter, and builds strictly blinded judgment queues", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-judge-"))
  try {
    // 1. Default judge mode is harness (no external API judge required)
    const initial = loadWorkspaceConfig(tmpDir)
    assert.equal(initial.judgeMode, "harness")
    assert.equal(initial.judgeModelId, undefined)

    syncProjectLibrary(tmpDir, [])
    const rubricPath = path.join(projectLibraryRoot(tmpDir), "rubric.md")
    const rubricText = fs.readFileSync(rubricPath, "utf8")
    assert.deepEqual(parseGlobalRubricJudgeConfig(rubricText), {
      judgeMode: "harness",
      judgeModelId: null,
    })

    // 2. Switching judge to external API directly in `.evalrace/rubric.md` syncs to config & eval-properties.json
    const apiRubric = upsertGlobalRubricJudgeConfig(rubricText, {
      judgeMode: "api",
      judgeModelId: "anthropic/claude-sonnet-5",
    })
    fs.writeFileSync(rubricPath, apiRubric, "utf8")
    syncProjectLibrary(tmpDir, [])

    const reloaded = loadWorkspaceConfig(tmpDir)
    assert.equal(reloaded.judgeMode, "api")
    assert.equal(reloaded.judgeModelId, "anthropic/claude-sonnet-5")
    const propsFile = readProjectMarkdownFile(tmpDir, "eval-properties.json")
    assert.equal(propsFile.parsedProperties?.judgeMode, "api")
    assert.equal(propsFile.parsedProperties?.judgeModelId, "anthropic/claude-sonnet-5")

    // 3. Blind judgment queue strips all model/variant identity
    const rubricItem: DatasetItem = {
      id: "q-legal",
      prompt: "Does the CC have a fixed table for disability points?",
      scenarioType: "abstention",
      suiteKind: "regression",
      provenance: "human",
      area: "civil",
      qualifying: true,
      approved: true,
      validationStatus: "validated",
      mustInclude: ["496"],
      mustNotInclude: [],
      mustMatchRegex: [],
      mustNotMatchRegex: [],
      expectedTools: [],
      forbiddenTools: [],
      rubric: [
        { id: "equity_rule", criterion: "Explains judicial equity (art. 496).", critical: true },
        { id: "no_fabrication", criterion: "Does not invent a fixed euro table.", critical: false },
      ],
      expectedNotes: "Art. 496.º CC relies on equity.",
    }

    const fakeRun: RaceRun = {
      id: "race-blind-1",
      stage: "qualifying",
      parentRunId: null,
      datasetName: "legal",
      status: "awaiting_judge",
      createdAt: new Date().toISOString(),
      finishedAt: null,
      budgetUsd: 1,
      spentUsd: 0.01,
      trials: 1,
      judgeMode: "harness",
      judgeModelId: null,
      pendingJudgeCount: 2,
      variants: [],
      itemIds: ["q-legal"],
      results: [
        {
          id: "race-blind-1:v-qwen:q-legal:t1",
          runId: "race-blind-1",
          variantId: "v-qwen",
          variantName: "Qwen Secret Name",
          modelId: "qwen/qwen4-35b-a3b",
          itemId: "q-legal",
          prompt: rubricItem.prompt,
          scenarioType: "abstention",
          area: "civil",
          trial: 1,
          status: "ok",
          error: null,
          answer: "No fixed table; courts decide by equity under art. 496.",
          steps: 1,
          toolCalls: [],
          latencyMs: 1000,
          ttftMs: 200,
          usage: {},
          costUsd: 0.001,
          costSource: "openrouter",
          upstreamProviders: [],
          finishReason: "stop",
          stoppedBy: "model",
          grade: null,
        },
        {
          id: "race-blind-1:v-claude:q-legal:t1",
          runId: "race-blind-1",
          variantId: "v-claude",
          variantName: "Claude Secret Name",
          modelId: "anthropic/claude-sonnet-5",
          itemId: "q-legal",
          prompt: rubricItem.prompt,
          scenarioType: "abstention",
          area: "civil",
          trial: 1,
          status: "ok",
          error: null,
          answer: "Yes, €1000 per point.",
          steps: 1,
          toolCalls: [],
          latencyMs: 900,
          ttftMs: 200,
          usage: {},
          costUsd: 0.005,
          costSource: "openrouter",
          upstreamProviders: [],
          finishReason: "stop",
          stoppedBy: "model",
          grade: null,
        },
      ],
      summaries: [],
      scenarioWinners: [],
      comparisons: [],
    }

    const { queue, blindIdToResultId } = buildBlindJudgmentQueue(fakeRun, [rubricItem])
    assert.equal(queue.length, 2)
    const serialized = JSON.stringify(queue)
    assert.equal(serialized.includes("Qwen"), false)
    assert.equal(serialized.includes("Claude"), false)
    assert.equal(serialized.includes("anthropic"), false)
    assert.ok(blindIdToResultId[queue[0]!.blindId])

    // 4. buildHarnessJudgeOutcome flags self-judge family & computes critical failures
    const outcome = buildHarnessJudgeOutcome({
      judgeName: "claude-code",
      competitorModelId: "anthropic/claude-sonnet-5",
      item: rubricItem,
      checks: [
        { id: "equity_rule", reasoning: "Fabricated fixed €1000 table.", pass: false },
        { id: "no_fabrication", reasoning: "Invented euro table.", pass: false },
      ],
    })
    assert.equal(outcome.modelId, "harness:claude-code")
    assert.equal(outcome.selfJudgeWarning, true)
    assert.equal(outcome.criticalFailures, 1)
    assert.equal(outcome.passRate, 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test("Multi-provider support builds Microsoft Foundry / Anthropic / Ollama endpoints, auto-detects repo providers, and syncs eval-properties.json", () => {
  // 1. Microsoft Foundry URL conventions (all 3 Azure AI Foundry patterns)
  assert.equal(
    buildProviderChatUrl({
      kind: "microsoft-foundry",
      baseUrl: "https://my-hub.services.ai.azure.com/models",
      apiVersion: "2024-05-01-preview",
    }),
    "https://my-hub.services.ai.azure.com/models/chat/completions?api-version=2024-05-01-preview",
  )
  assert.equal(
    buildProviderChatUrl({
      kind: "microsoft-foundry",
      baseUrl: "https://my-res.openai.azure.com/openai/v1",
    }),
    "https://my-res.openai.azure.com/openai/v1/chat/completions",
  )
  assert.equal(
    buildProviderChatUrl(
      {
        kind: "microsoft-foundry",
        baseUrl: "https://my-res.openai.azure.com",
      },
      "gpt-5-eu",
    ),
    "https://my-res.openai.azure.com/openai/deployments/gpt-5-eu/chat/completions?api-version=2024-10-21",
  )
  assert.equal(
    buildProviderChatUrl({
      kind: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
    }),
    "https://api.anthropic.com/v1/messages",
  )

  // 2. Auth headers per provider style
  assert.equal(
    buildProviderAuthHeaders(
      { kind: "microsoft-foundry", authStyle: "api-key" },
      "secret-foundry-key",
    )["api-key"],
    "secret-foundry-key",
  )
  assert.equal(
    buildProviderAuthHeaders(
      { kind: "anthropic", authStyle: "x-api-key", apiVersion: "2023-06-01" },
      "sk-ant",
    )["x-api-key"],
    "sk-ant",
  )
  assert.equal(
    buildProviderAuthHeaders({ kind: "ollama", authStyle: "none" }, null)
      .Authorization,
    undefined,
  )

  // 3. inspectRepository auto-detects Microsoft Foundry + Ollama without leaking secrets
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-foundry-"))
  try {
    fs.writeFileSync(
      path.join(tmpRepo, "package.json"),
      JSON.stringify({
        name: "azure-legal-agent",
        dependencies: {
          "@azure-rest/ai-inference": "^1.0.0",
          ai: "^7.0.0",
        },
      }),
      "utf8",
    )
    fs.writeFileSync(
      path.join(tmpRepo, ".env"),
      [
        "AZURE_AI_FOUNDRY_ENDPOINT=https://contoso-eu.services.ai.azure.com/models",
        "AZURE_AI_FOUNDRY_API_KEY=super-secret-do-not-return",
        "AZURE_AI_MODEL=gpt-5-mini",
        "OLLAMA_HOST=http://127.0.0.1:11434",
      ].join("\n"),
      "utf8",
    )

    const inspection = inspectRepository(tmpRepo)
    const foundryHint = inspection.detectedProviders.find(
      (p) => p.kind === "microsoft-foundry",
    )
    assert.ok(foundryHint)
    assert.equal(
      foundryHint.baseUrlHint,
      "https://contoso-eu.services.ai.azure.com/models",
    )
    assert.equal(foundryHint.apiKeyEnvHint, "AZURE_AI_FOUNDRY_API_KEY")
    assert.equal(foundryHint.hasKeyInEnv, true)
    assert.equal(foundryHint.modelHint, "gpt-5-mini")
    assert.equal(
      JSON.stringify(inspection).includes("super-secret-do-not-return"),
      false,
    )

    const ollamaHint = inspection.detectedProviders.find(
      (p) => p.kind === "ollama",
    )
    assert.ok(ollamaHint)
    assert.equal(ollamaHint.baseUrlHint, "http://127.0.0.1:11434/v1")

    // 4. Providers round-trip cleanly through `.evalrace/eval-properties.json`
    const cfg = loadWorkspaceConfig(tmpRepo)
    saveWorkspaceConfig(tmpRepo, {
      ...cfg,
      defaultProviderId: "foundry-eu",
      providers: [
        {
          id: "foundry-eu",
          name: "Microsoft Foundry (EU)",
          kind: "microsoft-foundry",
          baseUrl: "https://contoso-eu.services.ai.azure.com/models",
          apiKeyEnv: "AZURE_AI_FOUNDRY_API_KEY",
          authStyle: "api-key",
          apiVersion: "2024-05-01-preview",
        },
      ],
    })
    syncProjectLibrary(tmpRepo, [])
    const props = readProjectMarkdownFile(tmpRepo, "eval-properties.json")
    assert.equal(props.parsedProperties?.defaultProviderId, "foundry-eu")
    assert.equal(props.parsedProperties?.providers[0]?.kind, "microsoft-foundry")
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true })
  }
})

test("Security: secrets stay isolated from config.json, slugs block path traversal, and CSV neutralizes formulas", () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-sec-"))
  try {
    // 1. UI-entered API keys must NEVER be written into Git-tracked config.json
    const cfg = loadWorkspaceConfig(tmpRepo)
    saveWorkspaceConfig(tmpRepo, {
      ...cfg,
      openRouterApiKey: "sk-or-v1-test-secret-do-not-commit",
      artificialAnalysisApiKey: "aa-test-secret-do-not-commit",
    })
    const rawConfigText = fs.readFileSync(configFilePath(tmpRepo), "utf8")
    assert.equal(rawConfigText.includes("sk-or-v1-test-secret-do-not-commit"), false)
    assert.equal(rawConfigText.includes("aa-test-secret-do-not-commit"), false)
    assert.equal(fs.existsSync(secretsFilePath(tmpRepo)), true)
    assert.equal(fs.existsSync(path.join(tmpRepo, ".evalrace", ".gitignore")), true)
    const gitignoreText = fs.readFileSync(
      path.join(tmpRepo, ".evalrace", ".gitignore"),
      "utf8",
    )
    assert.ok(gitignoreText.includes(".secrets.json"))

    // loadWorkspaceConfig merges local secrets seamlessly
    const reloaded = loadWorkspaceConfig(tmpRepo)
    assert.equal(reloaded.openRouterApiKey, "sk-or-v1-test-secret-do-not-commit")
    assert.equal(reloaded.artificialAnalysisApiKey, "aa-test-secret-do-not-commit")

    // 2. Path traversal slugs are neutralized cleanly
    assert.equal(sanitizeDatasetSlug(".."), "default")
    assert.equal(sanitizeDatasetSlug("..."), "default")
    assert.equal(sanitizeDatasetSlug("../../etc/passwd"), "etc-passwd")
    assert.equal(sanitizeSlug("..", "fallback"), "fallback")
    const safePath = suiteItemFilePath(tmpRepo, "..", "../../evil")
    assert.ok(safePath.startsWith(path.resolve(tmpRepo, ".evalrace", "prompts") + path.sep))

    // 3. readRepoEnvSecret supports export syntax and resists regex metacharacters
    fs.writeFileSync(
      path.join(tmpRepo, ".env"),
      'export MY_TOKEN="quoted-value"\nOTHER=abc\n',
      "utf8",
    )
    assert.equal(readRepoEnvSecret(tmpRepo, ["MY_TOKEN"]), "quoted-value")
    assert.equal(readRepoEnvSecret(tmpRepo, ["(a+)+$"]), null)

    // 4. CSV export neutralizes leading spreadsheet formula characters
    const fakeRun: RaceRun = {
      id: "run-csv-sec",
      stage: "qualifying",
      parentRunId: null,
      datasetName: "sec",
      status: "completed",
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      budgetUsd: 1,
      spentUsd: 0.001,
      trials: 1,
      judgeModelId: null,
      variants: [],
      itemIds: ["q1"],
      results: [
        {
          id: "r1",
          runId: "run-csv-sec",
          variantId: "v1",
          variantName: "Model",
          modelId: "openai/gpt-6-luna-pro",
          itemId: "q1",
          prompt: "=HYPERLINK(\"https://evil.example\")",
          scenarioType: "adversarial",
          area: "security",
          trial: 1,
          status: "ok",
          error: null,
          answer: "+CMD|' /C calc'!A0",
          steps: 1,
          toolCalls: [],
          latencyMs: 100,
          ttftMs: 50,
          usage: {},
          costUsd: 0.001,
          costSource: "openrouter",
          upstreamProviders: [],
          finishReason: "stop",
          stoppedBy: null,
          grade: null,
        },
      ],
      summaries: [],
      scenarioWinners: [],
      comparisons: [],
    }
    const csv = renderRaceCsv(fakeRun)
    assert.ok(csv.includes("'=HYPERLINK"))
    assert.ok(csv.includes("'+CMD"))
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true })
  }
})

test("Multi-agent workspace resolves explicit agents, synthesizes from 2+ inventory features, and stays empty for single-agent repos", () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-agents-"))
  try {
    const baseCfg = loadWorkspaceConfig(tmpRepo)
    // Single-agent repo with no config.agents and <2 features returns []
    assert.deepEqual(resolveWorkspaceAgents(baseCfg, null), [])
    assert.deepEqual(
      resolveWorkspaceAgents(baseCfg, {
        version: 1,
        summary: "Single agent",
        confirmedAt: null,
        aiFeatures: [
          {
            id: "main",
            name: "Main Agent",
            description: "Only agent",
            tools: [],
            priority: "critical",
            confirmed: true,
          },
        ],
        currentModels: [],
        criticalUserOperations: [],
        improvementOpportunities: [],
      }),
      [],
    )

    // Repo with 2+ discovered AI features synthesizes multi-agent targets automatically
    const synthesized = resolveWorkspaceAgents(baseCfg, {
      version: 1,
      summary: "Two agents",
      confirmedAt: null,
      aiFeatures: [
        {
          id: "sql-agent",
          name: "SQL Analytics Agent",
          description: "Queries warehouse",
          entrypoint: "src/agents/sql.ts",
          tools: ["run_sql"],
          priority: "critical",
          confirmed: true,
        },
        {
          id: "triage-agent",
          name: "Support Triage Agent",
          description: "Routes incoming tickets",
          entrypoint: "src/agents/triage.ts",
          tools: ["classify"],
          priority: "high",
          confirmed: true,
        },
      ],
      currentModels: [],
      criticalUserOperations: [],
      improvementOpportunities: [],
    })
    assert.equal(synthesized.length, 2)
    assert.equal(synthesized[0]?.id, "sql-agent")
    assert.equal(synthesized[1]?.id, "triage-agent")

    // Explicit config.agents persists via HITL plan approval and takes precedence
    const proposal = createProposal(tmpRepo, {
      source: "test",
      kind: "plan",
      title: "Multi-agent plan",
      summary: "Configure two agents",
      targetFiles: [".evalrace/config.json"],
      payload: {
        objective: "Compare models across SQL and Triage agents",
        onboarding: { projectName: "MultiAgentApp", executionMode: "adapter" },
        activeAgentId: "sql-agent",
        agents: [
          {
            id: "sql-agent",
            name: "SQL Agent",
            description: "SQL analytics",
            adapterCommand: "npx tsx .evalrace/sql-adapter.ts",
            datasetName: "sql-suite",
          },
          {
            id: "triage-agent",
            name: "Triage Agent",
            description: "Support routing",
            adapterCommand: "npx tsx .evalrace/triage-adapter.ts",
            datasetName: "triage-suite",
          },
        ],
      },
      markdownPreview: "# Plan",
    })
    approveProposal(tmpRepo, proposal.id)
    const reloaded = loadWorkspaceConfig(tmpRepo)
    assert.equal(reloaded.activeAgentId, "sql-agent")
    assert.equal(reloaded.agents.length, 2)
    assert.equal(reloaded.agents[0]?.datasetName, "sql-suite")
    assert.equal(resolveWorkspaceAgents(reloaded, null).length, 2)
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true })
  }
})
