import { computeJudgeCalibration } from "./plans.js"
import {
  getItemValidationStatus,
  type CaseProvenance,
  type DatasetItem,
  type DecisionBrief,
  type DecisionBriefExample,
  type HumanReview,
  type PlanTierRecommendation,
  type RaceItemResult,
  type RaceRun,
} from "./types.js"

function pct(v: number): string {
  return `${Math.round(v * 100)}%`
}

function usd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—"
  return `$${v.toFixed(4)}`
}

function truncate(text: string, max = 260): string {
  const clean = text.replace(/\s+/g, " ").trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function toExample(r: RaceItemResult, reason: string): DecisionBriefExample {
  return {
    resultId: r.id,
    itemId: r.itemId,
    variantName: r.variantName,
    modelId: r.modelId,
    scenarioType: r.scenarioType,
    promptPreview: truncate(r.prompt, 180),
    answerPreview: truncate(r.answer || r.error || "(No output)", 300),
    qualityScore: r.grade?.qualityScore ?? 0,
    passed: Boolean(r.grade?.passed),
    costUsd: r.costUsd,
    latencyMs: r.latencyMs,
    reason,
  }
}

/**
 * Generates an honest, plain-language executive Decision Brief from a RaceRun.
 * Explicitly refuses to manufacture confidence when sample size is small, CIs overlap,
 * safety gates fail across all models, or the LLM judge has not been calibrated.
 */
export function computeDecisionBrief(input: {
  run: RaceRun
  datasetItems?: readonly DatasetItem[]
  reviews?: readonly HumanReview[]
  recommendations?: readonly PlanTierRecommendation[]
}): DecisionBrief {
  const { run } = input
  const datasetItems = input.datasetItems ?? []
  const reviews = input.reviews ?? []
  const recommendations = input.recommendations ?? []

  const sampleSize = run.itemIds.length
  const gatePassedSummaries = run.summaries.filter(
    (s) => s.gatePassed && s.itemsCompleted > 0,
  )
  const gateFailedSummaries = run.summaries.filter(
    (s) => !s.gatePassed && s.itemsCompleted > 0,
  )
  const baseline =
    run.summaries.find((s) => s.isBaseline) ?? run.summaries[run.summaries.length - 1] ?? null
  const leader = gatePassedSummaries[0] ?? null
  const runnerUp = gatePassedSummaries[1] ?? null

  const calibration = computeJudgeCalibration(run.results, reviews)

  // Provenance breakdown across evaluated dataset items
  const provenanceBreakdown: Record<CaseProvenance, number> = {
    human: 0,
    "existing-test": 0,
    "production-trace": 0,
    synthetic: 0,
    "public-benchmark": 0,
  }
  const itemSet = new Set(run.itemIds)
  const evaluatedItems = datasetItems.filter((i) => itemSet.has(i.id))
  for (const item of evaluatedItems) {
    const prov = item.provenance ?? "human"
    provenanceBreakdown[prov] = (provenanceBreakdown[prov] ?? 0) + 1
  }

  // Statistical comparison between leader and baseline (or runner-up)
  const leaderComparison =
    leader && baseline && leader.variantId !== baseline.variantId
      ? run.comparisons.find((c) => c.candidateVariantId === leader.variantId) ?? null
      : null

  const inconclusiveReasons: string[] = []
  if (!leader) {
    inconclusiveReasons.push(
      "No candidate passed all hard safety gates — do not ship any evaluated configuration without fixing critical failures.",
    )
  }
  if (sampleSize < 10) {
    inconclusiveReasons.push(
      `Small sample size (${sampleSize} prompt${sampleSize === 1 ? "" : "s"}). Treat this as a directional pilot; expand to >= 15–20 cases before finalizing production routing.`,
    )
  }
  if (
    leader &&
    leaderComparison &&
    !leaderComparison.significant &&
    runnerUp
  ) {
    const ciText =
      leaderComparison.qualityCiLow !== null && leaderComparison.qualityCiHigh !== null
        ? `95% CI [${(leaderComparison.qualityCiLow * 100).toFixed(1)}pp, ${(leaderComparison.qualityCiHigh * 100).toFixed(1)}pp]`
        : "overlapping interval"
    const pText =
      leaderComparison.mcnemarP !== null
        ? `McNemar p=${leaderComparison.mcnemarP}`
        : "no discordant pairs"
    inconclusiveReasons.push(
      `Difference between ${leader.variantName} and ${baseline?.variantName ?? "baseline"} is not yet statistically significant (${ciText}, ${pText}).`,
    )
  }
  if (
    leader &&
    runnerUp &&
    Math.abs(leader.qualityScore - runnerUp.qualityScore) < 0.03 &&
    Math.abs(leader.passRate - runnerUp.passRate) < 0.05
  ) {
    inconclusiveReasons.push(
      `${leader.variantName} and ${runnerUp.variantName} are nearly tied on quality (${pct(leader.qualityScore)} vs ${pct(runnerUp.qualityScore)}) — pick based on cost, latency, and privacy.`,
    )
  }
  if (run.trials < 2) {
    inconclusiveReasons.push(
      "Single trial per prompt (1x) — stochastic consistency (pass^k) has not been measured yet.",
    )
  }
  if (run.status === "awaiting_judge" || (run.pendingJudgeCount ?? 0) > 0) {
    inconclusiveReasons.push(
      `${run.pendingJudgeCount ?? "Some"} answer(s) are still awaiting independent rubric judgment from your coding agent — scores below are deterministic-only previews.`,
    )
  }
  const hasAnyJudge = Boolean(
    run.judgeModelId || run.results.some((r) => Boolean(r.grade?.judge)),
  )
  const judgeLabel =
    run.judgeModelId ??
    run.results.find((r) => r.grade?.judge)?.grade?.judge?.modelId ??
    "coding agent judge"
  if (hasAnyJudge && run.status !== "awaiting_judge") {
    if (calibration.totalReviewed === 0) {
      inconclusiveReasons.push(
        `Judge (${judgeLabel}) has 0 human calibration grades. Spot-check answers in the Matrix or Drawer to verify agreement.`,
      )
    } else if (
      calibration.cohensKappa !== null &&
      calibration.cohensKappa < 0.65
    ) {
      inconclusiveReasons.push(
        `Judge alignment with human labels is low (Cohen's κ=${calibration.cohensKappa}). Refine rubric.md before scaling.`,
      )
    }
  }

  // Determine honest confidence level
  let confidence: DecisionBrief["confidence"]
  if (!leader || run.status === "awaiting_judge" || (run.pendingJudgeCount ?? 0) > 0) {
    confidence = "inconclusive"
  } else if (sampleSize < 8 || (leaderComparison && !leaderComparison.significant && sampleSize < 15)) {
    confidence = "inconclusive"
  } else if (
    sampleSize >= 15 &&
    run.trials >= 2 &&
    (!leaderComparison || leaderComparison.significant) &&
    (!hasAnyJudge ||
      (calibration.cohensKappa !== null && calibration.cohensKappa >= 0.65))
  ) {
    confidence = "high"
  } else if (sampleSize >= 10) {
    confidence = "moderate"
  } else {
    confidence = "low"
  }

  const isInconclusive = confidence === "inconclusive"

  // Build plain-language headline & summary
  let headline: string
  let summary: string

  if (!leader) {
    headline = "Do not ship — all evaluated candidates failed safety hard gates"
    summary = `Every tested model violated at least one hard safety gate (${gateFailedSummaries.map((s) => `${s.variantName}: ${s.gateReasons.join(", ")}`).join("; ")}). Fix the failing prompts, tools, or guardrails before selecting a production model.`
  } else if (isInconclusive) {
    headline = `Directional lead: ${leader.variantName} — more evidence needed before committing`
    summary = `${leader.variantName} leads this ${sampleSize}-prompt ${run.stage} run at ${pct(leader.passRate)} pass (${pct(leader.qualityScore)} quality, ${usd(leader.cpstUsd)} per solved task)${baseline && baseline.variantId !== leader.variantId ? `, ahead of ${baseline.variantName} (${pct(baseline.passRate)} pass)` : ""}, but sample size or confidence intervals are not yet strong enough for a final production decision. Promote finalists to a multi-trial Finals run to confirm.`
  } else {
    const distinctTierPicks = new Set(
      recommendations
        .map((r) => r.singleModel?.variantName)
        .filter((n): n is string => Boolean(n)),
    )
    if (distinctTierPicks.size >= 2 && recommendations.length >= 2) {
      const tierLine = recommendations
        .filter((r) => r.singleModel)
        .map((r) => `${r.singleModel!.variantName} for ${r.tier.name}`)
        .join(" and ")
      headline = `Recommended split: use ${tierLine}`
      summary = `Across ${sampleSize} prompt(s) (${run.trials}x trials), ${leader.variantName} achieved the highest verified quality (${pct(leader.qualityScore)}, ${pct(leader.passRate)} pass) at ${usd(leader.cpstUsd)} per solved task while passing all safety hard gates.`
    } else {
      headline = `Recommended candidate: ${leader.variantName}`
      summary = `${leader.variantName} passed all safety hard gates with ${pct(leader.passRate)} pass rate (${pct(leader.qualityScore)} quality) at ${usd(leader.avgCostUsd)}/request (${usd(leader.cpstUsd)} per solved task) and ${(leader.p50LatencyMs / 1000).toFixed(1)}s median latency.`
    }
  }

  // What improved vs baseline
  const whatImproved: string[] = []
  if (leader && baseline && leader.variantId !== baseline.variantId) {
    const passDelta = Math.round((leader.passRate - baseline.passRate) * 100)
    const qualDelta = Math.round((leader.qualityScore - baseline.qualityScore) * 100)
    if (passDelta > 0) {
      whatImproved.push(
        `Pass rate improved by +${passDelta}pp (${pct(baseline.passRate)} → ${pct(leader.passRate)}) over ${baseline.variantName}.`,
      )
    }
    if (qualDelta > 0) {
      whatImproved.push(
        `Overall quality rose by +${qualDelta}pp (${pct(baseline.qualityScore)} → ${pct(leader.qualityScore)}).`,
      )
    }
    if (
      leader.cpstUsd !== null &&
      baseline.cpstUsd !== null &&
      leader.cpstUsd < baseline.cpstUsd
    ) {
      const save = Math.round(
        ((baseline.cpstUsd - leader.cpstUsd) / baseline.cpstUsd) * 100,
      )
      whatImproved.push(
        `Cost per successful task dropped ${save}% (${usd(baseline.cpstUsd)} → ${usd(leader.cpstUsd)}).`,
      )
    }
    if (leader.p50LatencyMs > 0 && leader.p50LatencyMs < baseline.p50LatencyMs) {
      whatImproved.push(
        `Median latency improved from ${(baseline.p50LatencyMs / 1000).toFixed(1)}s to ${(leader.p50LatencyMs / 1000).toFixed(1)}s.`,
      )
    }
  }
  if (whatImproved.length === 0 && leader) {
    whatImproved.push(
      `${leader.variantName} cleared all safety gates (${leader.passedCount}/${leader.itemsCompleted} passed) on the Gated Pareto Frontier.`,
    )
  }

  // What regressed / risks
  const whatRegressed: string[] = []
  for (const failed of gateFailedSummaries) {
    whatRegressed.push(
      `${failed.variantName} was disqualified by safety hard gates (${failed.gateReasons.join(", ")}).`,
    )
  }
  if (leader && baseline && leader.variantId !== baseline.variantId) {
    if (
      leader.avgCostUsd !== null &&
      baseline.avgCostUsd !== null &&
      leader.avgCostUsd > baseline.avgCostUsd * 1.1
    ) {
      const inc = Math.round(
        ((leader.avgCostUsd - baseline.avgCostUsd) / baseline.avgCostUsd) * 100,
      )
      whatRegressed.push(
        `Per-request cost increased +${inc}% (${usd(baseline.avgCostUsd)} → ${usd(leader.avgCostUsd)}) vs ${baseline.variantName}.`,
      )
    }
    if (
      leader.p50TtftMs !== null &&
      baseline.p50TtftMs !== null &&
      leader.p50TtftMs > baseline.p50TtftMs * 1.25
    ) {
      whatRegressed.push(
        `Time-to-first-token (TTFT) slowed from ${(baseline.p50TtftMs / 1000).toFixed(1)}s to ${(leader.p50TtftMs / 1000).toFixed(1)}s.`,
      )
    }
    // Check item-level regressions where baseline passed but leader failed
    const baseByItem = new Map(
      run.results
        .filter((r) => r.variantId === baseline.variantId && r.trial === 1)
        .map((r) => [r.itemId, r]),
    )
    const regressedItems = run.results.filter(
      (r) =>
        r.variantId === leader.variantId &&
        r.trial === 1 &&
        !r.grade?.passed &&
        baseByItem.get(r.itemId)?.grade?.passed,
    )
    if (regressedItems.length > 0) {
      whatRegressed.push(
        `${leader.variantName} regressed on ${regressedItems.length} prompt(s) that ${baseline.variantName} passed: ${regressedItems.map((r) => r.itemId).join(", ")}.`,
      )
    }
  }

  // What remains untested (honest coverage gaps)
  const whatRemainsUntested: string[] = []
  const testedScenarios = new Set(run.results.map((r) => r.scenarioType))
  for (const vital of ["abstention", "adversarial"] as const) {
    if (!testedScenarios.has(vital)) {
      whatRemainsUntested.push(
        `No "${vital}" cases were evaluated in this run — hallucination/refusal safety is untested.`,
      )
    }
  }
  const proposedInRun = datasetItems.filter(
    (item) =>
      run.itemIds.includes(item.id) &&
      getItemValidationStatus(item) === "proposed",
  ).length
  if (proposedInRun > 0) {
    whatRemainsUntested.push(
      `${proposedInRun} of ${sampleSize} evaluated question(s) are still Proposed (unvalidated harness drafts) — review and promote trusted examples to Validated regressions in Test Cases.`,
    )
  }
  const totalProvenance = Object.values(provenanceBreakdown).reduce((a, b) => a + b, 0)
  if (totalProvenance > 0 && provenanceBreakdown.synthetic === totalProvenance) {
    whatRemainsUntested.push(
      "100% of evaluated cases are synthetic — add human-verified or production-trace cases before using as a durable release gate.",
    )
  }
  if (datasetItems.length > sampleSize) {
    whatRemainsUntested.push(
      `${datasetItems.length - sampleSize} additional suite case(s) in "${run.datasetName}" have not been run yet (currently ${sampleSize}/${datasetItems.length}).`,
    )
  }
  const zdrVariants = run.variants
    .filter(
      (v) =>
        v.properties.provider?.zdr ||
        v.properties.provider?.dataCollection === "deny",
    )
    .map((v) => v.name)
  const nonZdrVariants = run.variants
    .filter(
      (v) =>
        !v.properties.provider?.zdr &&
        v.properties.provider?.dataCollection !== "deny",
    )
    .map((v) => v.name)
  if (zdrVariants.length === 0) {
    whatRemainsUntested.push(
      "Zero Data Retention (ZDR) was not enabled on any tested variant — verify provider retention policy before running confidential client data.",
    )
  }

  // Concrete Best Example & Notable Failure
  const completedRows = run.results.filter(
    (r) => r.trial === 1 && r.status !== "queued" && r.status !== "running",
  )
  const bestRow =
    [...completedRows]
      .filter((r) => r.grade?.passed && (!leader || r.variantId === leader.variantId))
      .sort((a, b) => (b.grade?.qualityScore ?? 0) - (a.grade?.qualityScore ?? 0))[0] ??
    null
  const failureRow =
    [...completedRows]
      .filter((r) => !r.grade?.passed)
      .sort((a, b) => {
        const aHard = a.grade?.hardGateFailures.length ?? 0
        const bHard = b.grade?.hardGateFailures.length ?? 0
        if (bHard !== aHard) return bHard - aHard
        return (a.grade?.qualityScore ?? 0) - (b.grade?.qualityScore ?? 0)
      })[0] ?? null

  const providersContacted = [
    ...new Set(
      completedRows.flatMap((r) =>
        r.upstreamProviders.length > 0
          ? r.upstreamProviders
          : [r.modelId.split("/")[0]],
      ),
    ),
  ].sort()

  return {
    runId: run.id,
    confidence,
    isInconclusive,
    headline,
    summary,
    recommendedVariantId: leader?.variantId ?? null,
    recommendedVariantName: leader?.variantName ?? null,
    recommendedModelId: leader?.modelId ?? null,
    baselineVariantName: baseline?.variantName ?? null,
    sampleSize,
    trials: run.trials,
    inconclusiveReasons,
    whatImproved,
    whatRegressed,
    whatRemainsUntested,
    bestExample: bestRow
      ? toExample(
          bestRow,
          `Passed all checks (${pct(bestRow.grade?.qualityScore ?? 1)} quality, ${usd(bestRow.costUsd)})`,
        )
      : null,
    notableFailure: failureRow
      ? toExample(
          failureRow,
          failureRow.grade?.hardGateFailures.length
            ? `Hard gate failure: ${failureRow.grade.hardGateFailures.join(", ")}`
            : failureRow.grade?.missingIncludes.length
              ? `Missing required references: ${failureRow.grade.missingIncludes.join(", ")}`
              : failureRow.error || "Failed rubric checks",
        )
      : null,
    provenanceBreakdown,
    privacySummary: {
      providersContacted,
      zdrVariants,
      nonZdrVariants,
    },
  }
}

/** Renders a clean terminal / Markdown plain-language Decision Brief for CLI `evalrace report`. */
export function renderDecisionBriefMarkdown(brief: DecisionBrief): string {
  const lines: string[] = [
    `# EvalRace Decision Brief — ${brief.runId}`,
    "",
    `**Confidence:** \`${brief.confidence.toUpperCase()}\` (${brief.sampleSize} prompt(s) × ${brief.trials} trial(s))`,
    "",
    `## ${brief.headline}`,
    "",
    brief.summary,
  ]

  if (brief.inconclusiveReasons.length > 0) {
    lines.push("", "## Caveats & Uncertainty", "")
    for (const r of brief.inconclusiveReasons) lines.push(`- ${r}`)
  }

  if (brief.whatImproved.length > 0) {
    lines.push("", "## What Improved", "")
    for (const item of brief.whatImproved) lines.push(`- ${item}`)
  }

  if (brief.whatRegressed.length > 0) {
    lines.push("", "## Regressions & Safety Flags", "")
    for (const item of brief.whatRegressed) lines.push(`- ${item}`)
  }

  if (brief.whatRemainsUntested.length > 0) {
    lines.push("", "## What Remains Untested", "")
    for (const item of brief.whatRemainsUntested) lines.push(`- ${item}`)
  }

  lines.push(
    "",
    "## Data Privacy & Providers Contacted",
    "",
    `- Upstream providers: ${brief.privacySummary.providersContacted.join(", ") || "none"}`,
    `- ZDR-enabled variants: ${brief.privacySummary.zdrVariants.join(", ") || "none"}`,
  )

  return `${lines.join("\n")}\n`
}
