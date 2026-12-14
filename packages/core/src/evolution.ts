import { exactMcNemarP, pairedBootstrapCi } from "./stats.js"
import type {
  EvolutionCaseDiff,
  EvolutionCaseOutcome,
  EvolutionPoint,
  EvolutionRunDiff,
  EvolutionVariantTrack,
  RaceItemResult,
  RaceRun,
  VariantSummary,
} from "./types.js"

export const BEST_VARIANT_KEY = "__best__"

function round(value: number, decimals = 4): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return Math.round(sorted[mid])
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

function pickVariantSummary(
  run: RaceRun,
  variantKey?: string | null,
): VariantSummary | null {
  if (!run.summaries.length) return null
  if (!variantKey || variantKey === BEST_VARIANT_KEY) {
    const passing = run.summaries
      .filter((s) => s.gatePassed && s.itemsCompleted > 0)
      .sort(
        (a, b) =>
          b.qualityScore - a.qualityScore ||
          b.passRate - a.passRate ||
          (a.avgCostUsd ?? Infinity) - (b.avgCostUsd ?? Infinity),
      )
    if (passing.length > 0) return passing[0]
    const completed = run.summaries
      .filter((s) => s.itemsCompleted > 0)
      .sort((a, b) => b.qualityScore - a.qualityScore || b.passRate - a.passRate)
    return completed[0] ?? run.summaries[0] ?? null
  }

  // Exact variantId match first, then modelId match (lets users track a model
  // smoothly even if they renamed or recreated a racer entry across commits).
  const byVariantId = run.summaries.find((s) => s.variantId === variantKey)
  if (byVariantId) return byVariantId

  const byModelId = run.summaries
    .filter((s) => s.modelId === variantKey)
    .sort((a, b) => b.qualityScore - a.qualityScore)
  return byModelId[0] ?? null
}

function summarizeRunLabel(run: RaceRun, index: number): string {
  const snap = run.reproducibility
  if (snap?.gitCommit) {
    return snap.gitDirty ? `${snap.gitCommit}*` : snap.gitCommit
  }
  return `Run #${index + 1}`
}

/**
 * Aggregates per-item performance for a specific variant across trials (if >1),
 * returning both averaged metrics and a representative RaceItemResult for diff inspection.
 */
function indexResultsByItem(
  run: RaceRun,
  variantId: string,
): Map<
  string,
  {
    passed: boolean
    passRate: number
    quality: number
    latencyMs: number
    costUsd: number | null
    tools: string[]
    representative: RaceItemResult
  }
> {
  const grouped = new Map<string, RaceItemResult[]>()
  for (const r of run.results) {
    if (r.variantId !== variantId) continue
    if (r.status === "queued" || r.status === "running") continue
    const list = grouped.get(r.itemId) ?? []
    list.push(r)
    grouped.set(r.itemId, list)
  }

  const out = new Map<
    string,
    {
      passed: boolean
      passRate: number
      quality: number
      latencyMs: number
      costUsd: number | null
      tools: string[]
      representative: RaceItemResult
    }
  >()

  for (const [itemId, rows] of grouped.entries()) {
    const passCount = rows.filter((r) => Boolean(r.grade?.passed)).length
    const passRate = rows.length > 0 ? passCount / rows.length : 0
    const passed = passCount === rows.length && rows.length > 0
    const quality =
      rows.reduce((sum, r) => sum + (r.grade?.qualityScore ?? 0), 0) / rows.length
    const latencyMs = median(rows.map((r) => r.latencyMs))
    const costs = rows
      .map((r) => r.costUsd)
      .filter((c): c is number => typeof c === "number")
    const costUsd =
      costs.length > 0 ? costs.reduce((a, b) => a + b, 0) / costs.length : null

    // Prefer a failing trial as representative if any trial failed; otherwise first trial.
    const representative =
      rows.find((r) => !r.grade?.passed) ?? rows[0]
    const tools = representative.toolCalls.map((t) => t.toolName)

    out.set(itemId, {
      passed,
      passRate,
      quality,
      latencyMs,
      costUsd,
      tools,
      representative,
    })
  }

  return out
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * Computes a strict paired diff between two runs (`baseRun` -> `headRun`) on their
 * shared question set, guarding against dataset drift and surfacing fixed/regressed items.
 */
export function compareRaceRuns(
  baseRun: RaceRun,
  headRun: RaceRun,
  options: { variantKey?: string | null } = {},
): EvolutionRunDiff {
  const variantKey = options.variantKey?.trim() || BEST_VARIANT_KEY
  const baseSummary = pickVariantSummary(baseRun, variantKey)
  const headSummary = pickVariantSummary(headRun, variantKey)

  const baseItems = baseSummary
    ? indexResultsByItem(baseRun, baseSummary.variantId)
    : new Map()
  const headItems = headSummary
    ? indexResultsByItem(headRun, headSummary.variantId)
    : new Map()

  const baseIds = new Set(baseItems.keys())
  const headIds = new Set(headItems.keys())

  const sharedIds = [...headIds].filter((id) => baseIds.has(id))
  const addedItemIds = [...headIds].filter((id) => !baseIds.has(id))
  const removedItemIds = [...baseIds].filter((id) => !headIds.has(id))

  const cases: EvolutionCaseDiff[] = []
  const qualityDeltas: number[] = []
  let fixedCount = 0
  let regressedCount = 0
  let improvedCount = 0
  let degradedCount = 0
  let unchangedCount = 0

  let baseSharedPassSum = 0
  let headSharedPassSum = 0
  let baseSharedQualitySum = 0
  let headSharedQualitySum = 0
  const baseSharedLatencies: number[] = []
  const headSharedLatencies: number[] = []
  const baseSharedCosts: number[] = []
  const headSharedCosts: number[] = []

  for (const itemId of sharedIds) {
    const before = baseItems.get(itemId)!
    const after = headItems.get(itemId)!

    const qualityDelta = round(after.quality - before.quality, 4)
    qualityDeltas.push(qualityDelta)
    baseSharedPassSum += before.passRate
    headSharedPassSum += after.passRate
    baseSharedQualitySum += before.quality
    headSharedQualitySum += after.quality
    baseSharedLatencies.push(before.latencyMs)
    headSharedLatencies.push(after.latencyMs)
    if (before.costUsd !== null) baseSharedCosts.push(before.costUsd)
    if (after.costUsd !== null) headSharedCosts.push(after.costUsd)

    let outcome: EvolutionCaseOutcome = "unchanged"
    if (!before.passed && after.passed) {
      outcome = "fixed"
      fixedCount += 1
    } else if (before.passed && !after.passed) {
      outcome = "regressed"
      regressedCount += 1
    } else if (qualityDelta >= 0.05) {
      outcome = "improved"
      improvedCount += 1
    } else if (qualityDelta <= -0.05) {
      outcome = "degraded"
      degradedCount += 1
    } else {
      unchangedCount += 1
    }

    const costDeltaUsd =
      before.costUsd !== null && after.costUsd !== null
        ? round(after.costUsd - before.costUsd, 6)
        : null

    cases.push({
      itemId,
      prompt: after.representative.prompt,
      scenarioType: after.representative.scenarioType,
      area: after.representative.area,
      outcome,
      beforePassed: before.passed,
      afterPassed: after.passed,
      beforeQuality: round(before.quality, 4),
      afterQuality: round(after.quality, 4),
      qualityDelta,
      beforeLatencyMs: before.latencyMs,
      afterLatencyMs: after.latencyMs,
      latencyDeltaMs: after.latencyMs - before.latencyMs,
      beforeCostUsd: before.costUsd !== null ? round(before.costUsd, 6) : null,
      afterCostUsd: after.costUsd !== null ? round(after.costUsd, 6) : null,
      costDeltaUsd,
      beforeTools: before.tools,
      afterTools: after.tools,
      toolsChanged: !sameStringArray(before.tools, after.tools),
      before: before.representative,
      after: after.representative,
    })
  }

  // Sort cases so regressions come first, then fixes, then quality shifts, then unchanged.
  const order: Record<EvolutionCaseOutcome, number> = {
    regressed: 0,
    fixed: 1,
    degraded: 2,
    improved: 3,
    unchanged: 4,
  }
  cases.sort(
    (a, b) =>
      order[a.outcome] - order[b.outcome] ||
      Math.abs(b.qualityDelta) - Math.abs(a.qualityDelta) ||
      a.itemId.localeCompare(b.itemId),
  )

  const n = sharedIds.length
  const basePassRate =
    n > 0 ? round(baseSharedPassSum / n, 4) : (baseSummary?.passRate ?? 0)
  const headPassRate =
    n > 0 ? round(headSharedPassSum / n, 4) : (headSummary?.passRate ?? 0)
  const passRateDelta = round(headPassRate - basePassRate, 4)

  const baseQuality =
    n > 0 ? round(baseSharedQualitySum / n, 4) : (baseSummary?.qualityScore ?? 0)
  const headQuality =
    n > 0 ? round(headSharedQualitySum / n, 4) : (headSummary?.qualityScore ?? 0)
  const qualityDelta = round(headQuality - baseQuality, 4)

  const baseAvgCostUsd =
    baseSharedCosts.length > 0
      ? round(
          baseSharedCosts.reduce((a, b) => a + b, 0) / baseSharedCosts.length,
          6,
        )
      : (baseSummary?.avgCostUsd ?? null)
  const headAvgCostUsd =
    headSharedCosts.length > 0
      ? round(
          headSharedCosts.reduce((a, b) => a + b, 0) / headSharedCosts.length,
          6,
        )
      : (headSummary?.avgCostUsd ?? null)
  const avgCostDelta =
    baseAvgCostUsd !== null && headAvgCostUsd !== null
      ? round(headAvgCostUsd - baseAvgCostUsd, 6)
      : null
  const costDeltaPct =
    baseAvgCostUsd && baseAvgCostUsd > 0 && avgCostDelta !== null
      ? round((avgCostDelta / baseAvgCostUsd) * 100, 1)
      : null

  const baseP50LatencyMs =
    baseSharedLatencies.length > 0
      ? median(baseSharedLatencies)
      : (baseSummary?.p50LatencyMs ?? 0)
  const headP50LatencyMs =
    headSharedLatencies.length > 0
      ? median(headSharedLatencies)
      : (headSummary?.p50LatencyMs ?? 0)
  const p50LatencyDeltaMs = headP50LatencyMs - baseP50LatencyMs

  const ci = pairedBootstrapCi(qualityDeltas)
  const mcnemarP = exactMcNemarP(fixedCount, regressedCount)
  const ciExcludesZero =
    ci !== null && ((ci.low > 0 && ci.high > 0) || (ci.low < 0 && ci.high < 0))
  const significant = Boolean(
    (mcnemarP !== null && mcnemarP < 0.05) || (ciExcludesZero && n >= 5),
  )

  const datasetChanged =
    Boolean(
      baseRun.reproducibility?.datasetHash &&
        headRun.reproducibility?.datasetHash &&
        baseRun.reproducibility.datasetHash !==
          headRun.reproducibility.datasetHash,
    ) ||
    addedItemIds.length > 0 ||
    removedItemIds.length > 0

  // Controlled-comparison honesty check: identify every variable that changed
  // between Base and Head so we never falsely attribute a score shift to one cause.
  const codeChanged =
    (baseRun.reproducibility?.gitCommit ?? null) !==
      (headRun.reproducibility?.gitCommit ?? null) ||
    Boolean(baseRun.reproducibility?.gitDirty) !==
      Boolean(headRun.reproducibility?.gitDirty) ||
    (baseRun.reproducibility?.worktreeHash ?? null) !==
      (headRun.reproducibility?.worktreeHash ?? null)
  const modelChanged =
    Boolean(baseSummary?.modelId && headSummary?.modelId) &&
    baseSummary!.modelId !== headSummary!.modelId
  const judgeChanged = (baseRun.judgeModelId ?? null) !== (headRun.judgeModelId ?? null)
  const modeChanged =
    Boolean(
      baseRun.reproducibility?.executionMode &&
        headRun.reproducibility?.executionMode &&
        baseRun.reproducibility.executionMode !==
          headRun.reproducibility.executionMode,
    )
  const trialsChanged = baseRun.trials !== headRun.trials

  const confounders: string[] = []
  if (modelChanged) {
    confounders.push(
      `Model changed (${baseSummary!.modelId} → ${headSummary!.modelId})`,
    )
  }
  if (datasetChanged) {
    confounders.push(
      `Question suite changed (+${addedItemIds.length} added, -${removedItemIds.length} removed)`,
    )
  }
  if (judgeChanged) {
    confounders.push(
      `Judge changed (${baseRun.judgeModelId ?? "deterministic only"} → ${headRun.judgeModelId ?? "deterministic only"})`,
    )
  }
  if (modeChanged) {
    confounders.push(
      `Execution mode changed (${baseRun.reproducibility!.executionMode} → ${headRun.reproducibility!.executionMode})`,
    )
  }
  if (trialsChanged) {
    confounders.push(`Trial count changed (${baseRun.trials}× → ${headRun.trials}×)`)
  }

  const changedAxisCount =
    Number(codeChanged) +
    Number(modelChanged) +
    Number(datasetChanged) +
    Number(judgeChanged) +
    Number(modeChanged)
  const comparisonKind: EvolutionRunDiff["comparisonKind"] =
    changedAxisCount >= 2 || (codeChanged && (modelChanged || judgeChanged || modeChanged))
      ? "mixed"
      : codeChanged
        ? "code-change"
        : modelChanged
          ? "model-change"
          : "same-code-rerun"

  let verdict: EvolutionRunDiff["verdict"] = "neutral"
  if (n === 0) {
    verdict = "inconclusive"
  } else if (regressedCount > 0 && fixedCount > 0) {
    verdict = "mixed"
  } else if (regressedCount > 0 || qualityDelta <= -0.05) {
    verdict = "regressed"
  } else if (fixedCount > 0 || qualityDelta >= 0.05) {
    verdict = "improved"
  } else if (Math.abs(qualityDelta) < 0.01 && fixedCount === 0 && regressedCount === 0) {
    verdict = "neutral"
  } else {
    verdict = "inconclusive"
  }

  const baseLabel = baseRun.reproducibility?.gitCommit
    ? `${baseRun.reproducibility.gitCommit}${baseRun.reproducibility.gitDirty ? "*" : ""}`
    : baseRun.id.slice(0, 10)
  const headLabel = headRun.reproducibility?.gitCommit
    ? `${headRun.reproducibility.gitCommit}${headRun.reproducibility.gitDirty ? "*" : ""}`
    : headRun.id.slice(0, 10)

  const pctDeltaStr = `${passRateDelta >= 0 ? "+" : ""}${Math.round(passRateDelta * 100)}pp`
  let headline: string
  if (n === 0) {
    headline = `No overlapping questions between ${baseLabel} and ${headLabel}`
  } else if (verdict === "regressed") {
    headline =
      comparisonKind === "mixed"
        ? `Lower score observed on ${headLabel} — mixed comparison (${regressedCount} lower, ${pctDeltaStr})`
        : `Possible regression observed on ${headLabel} (${regressedCount} regressed, ${pctDeltaStr} pass rate)`
  } else if (verdict === "mixed") {
    headline = `Mixed impact on ${headLabel} (+${fixedCount} fixed, -${regressedCount} regressed)`
  } else if (verdict === "improved") {
    headline =
      comparisonKind === "mixed"
        ? `Higher score observed on ${headLabel} — mixed comparison (+${fixedCount} fixed, ${pctDeltaStr})`
        : `Improved on ${headLabel} (+${fixedCount} fixed, ${pctDeltaStr} pass rate)`
  } else {
    headline = `Steady quality on ${headLabel} (${n} shared questions, ${pctDeltaStr})`
  }

  const summaryParts: string[] = []
  if (n > 0) {
    summaryParts.push(
      `Compared ${n} shared test question${n === 1 ? "" : "s"} strictly paired between ${baseLabel} and ${headLabel}.`,
    )
  }
  if (fixedCount > 0 || regressedCount > 0) {
    summaryParts.push(`${fixedCount} fixed and ${regressedCount} regressed.`)
  }
  if (costDeltaPct !== null && Math.abs(costDeltaPct) >= 3) {
    summaryParts.push(
      `Avg cost ${costDeltaPct > 0 ? "increased" : "dropped"} ${Math.abs(costDeltaPct)}%.`,
    )
  }
  if (Math.abs(p50LatencyDeltaMs) >= 150) {
    summaryParts.push(
      `Median latency ${p50LatencyDeltaMs > 0 ? "+" : ""}${(p50LatencyDeltaMs / 1000).toFixed(2)}s.`,
    )
  }
  if (comparisonKind === "mixed" && confounders.length > 0) {
    summaryParts.push(
      `Mixed comparison (${confounders.join("; ")}): do not attribute this difference solely to a single commit or code edit.`,
    )
  } else if (datasetChanged) {
    summaryParts.push(
      `Note: dataset changed (+${addedItemIds.length} added, -${removedItemIds.length} removed); deltas use only the ${n} shared questions.`,
    )
  }

  return {
    baseRunId: baseRun.id,
    headRunId: headRun.id,
    variantKey,
    baseVariantId: baseSummary?.variantId ?? null,
    headVariantId: headSummary?.variantId ?? null,
    baseVariantName: baseSummary?.variantName ?? null,
    headVariantName: headSummary?.variantName ?? null,
    modelId: headSummary?.modelId ?? baseSummary?.modelId ?? null,
    baseCommit: baseRun.reproducibility?.gitCommit ?? null,
    headCommit: headRun.reproducibility?.gitCommit ?? null,
    baseCommitMessage: baseRun.reproducibility?.gitCommitMessage ?? null,
    headCommitMessage: headRun.reproducibility?.gitCommitMessage ?? null,
    baseDirty: Boolean(baseRun.reproducibility?.gitDirty),
    headDirty: Boolean(headRun.reproducibility?.gitDirty),
    baseCreatedAt: baseRun.createdAt,
    headCreatedAt: headRun.createdAt,
    datasetChanged,
    comparisonKind,
    confounders,
    baseDatasetName: baseRun.datasetName,
    headDatasetName: headRun.datasetName,
    sharedItemCount: n,
    addedItemIds,
    removedItemIds,
    basePassRate,
    headPassRate,
    passRateDelta,
    baseQuality,
    headQuality,
    qualityDelta,
    qualityCiLow: ci?.low ?? null,
    qualityCiHigh: ci?.high ?? null,
    baseAvgCostUsd,
    headAvgCostUsd,
    avgCostDelta,
    costDeltaPct,
    baseP50LatencyMs,
    headP50LatencyMs,
    p50LatencyDeltaMs,
    fixedCount,
    regressedCount,
    improvedCount,
    degradedCount,
    unchangedCount,
    mcnemarP,
    significant,
    verdict,
    headline,
    summary: summaryParts.join(" "),
    cases,
  }
}

/**
 * Builds a chronological git/commit evolution timeline across race runs,
 * with per-step paired deltas against the prior snapshot and dataset-drift markers.
 */
export function buildEvolutionTimeline(
  runs: readonly RaceRun[],
  options: {
    datasetName?: string | null
    variantKey?: string | null
  } = {},
): {
  points: EvolutionPoint[]
  variantTracks: EvolutionVariantTrack[]
  datasets: string[]
  latestDiff: EvolutionRunDiff | null
} {
  // Only include runs with finished/partial scored results (exclude empty running slots).
  const usable = runs
    .filter((r) => r.summaries.some((s) => s.itemsCompleted > 0))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  const datasets = [...new Set(usable.map((r) => r.datasetName))]
  const filteredByDataset =
    options.datasetName && options.datasetName !== "all"
      ? usable.filter((r) => r.datasetName === options.datasetName)
      : usable

  // Discover all distinct model/variant tracks across the dataset-filtered runs.
  const trackMap = new Map<
    string,
    { label: string; modelId: string; runCount: number; latestPassRate: number; latestQuality: number }
  >()
  for (const run of filteredByDataset) {
    const seenInRun = new Set<string>()
    for (const summary of run.summaries) {
      if (summary.itemsCompleted === 0) continue
      const key = summary.modelId
      if (seenInRun.has(key)) continue
      seenInRun.add(key)
      const existing = trackMap.get(key)
      trackMap.set(key, {
        label: summary.variantName,
        modelId: summary.modelId,
        runCount: (existing?.runCount ?? 0) + 1,
        latestPassRate: summary.passRate,
        latestQuality: summary.qualityScore,
      })
    }
  }

  const variantTracks: EvolutionVariantTrack[] = [...trackMap.entries()]
    .map(([key, val]) => ({ key, ...val }))
    .sort((a, b) => b.runCount - a.runCount || b.latestQuality - a.latestQuality)

  const variantKey = options.variantKey?.trim() || BEST_VARIANT_KEY

  const matchedRuns: Array<{ run: RaceRun; summary: VariantSummary }> = []
  for (const run of filteredByDataset) {
    const summary = pickVariantSummary(run, variantKey)
    if (!summary || summary.itemsCompleted === 0) continue
    matchedRuns.push({ run, summary })
  }

  const points: EvolutionPoint[] = []
  let latestDiff: EvolutionRunDiff | null = null

  for (let i = 0; i < matchedRuns.length; i += 1) {
    const { run, summary } = matchedRuns[i]
    const prev = i > 0 ? matchedRuns[i - 1] : null
    const stepDiff = prev
      ? compareRaceRuns(prev.run, run, { variantKey })
      : null

    if (i === matchedRuns.length - 1 && stepDiff) {
      latestDiff = stepDiff
    }

    const snap = run.reproducibility
    const prevHash = prev?.run.reproducibility?.datasetHash ?? null
    const currHash = snap?.datasetHash ?? null
    const datasetChangedFromPrev = Boolean(
      prev &&
        ((prevHash && currHash && prevHash !== currHash) ||
          prev.run.datasetName !== run.datasetName),
    )

    points.push({
      runId: run.id,
      createdAt: run.createdAt,
      stage: run.stage,
      status: run.status,
      datasetName: run.datasetName,
      datasetHash: currHash,
      datasetChangedFromPrev,
      gitCommit: snap?.gitCommit ?? null,
      gitBranch: snap?.gitBranch ?? null,
      gitCommitMessage: snap?.gitCommitMessage ?? null,
      gitDirty: Boolean(snap?.gitDirty),
      worktreeHash: snap?.worktreeHash ?? null,
      changedFiles: snap?.changedFiles ?? [],
      shortLabel: summarizeRunLabel(run, i),
      executionMode: snap?.executionMode ?? "openrouter-direct",
      trials: run.trials,
      itemCount: run.itemIds.length,
      selectedVariantId: summary.variantId,
      selectedVariantName: summary.variantName,
      selectedModelId: summary.modelId,
      gatePassed: summary.gatePassed,
      passRate: summary.passRate,
      qualityScore: summary.qualityScore,
      passPowerK: summary.passPowerK,
      avgCostUsd: summary.avgCostUsd,
      p50LatencyMs: summary.p50LatencyMs,
      spentUsd: run.spentUsd,
      passRateDeltaFromPrev: stepDiff ? stepDiff.passRateDelta : null,
      qualityDeltaFromPrev: stepDiff ? stepDiff.qualityDelta : null,
      avgCostDeltaFromPrev: stepDiff ? stepDiff.avgCostDelta : null,
      p50LatencyDeltaFromPrev: stepDiff ? stepDiff.p50LatencyDeltaMs : null,
      fixedFromPrev: stepDiff?.fixedCount ?? 0,
      regressedFromPrev: stepDiff?.regressedCount ?? 0,
      sharedWithPrev: stepDiff?.sharedItemCount ?? 0,
    })
  }

  return { points, variantTracks, datasets, latestDiff }
}
