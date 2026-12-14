import type {
  OpenRouterModel,
  RaceItemResult,
  RacerVariant,
  SafetyGateConfig,
  ScenarioType,
  ScenarioWinner,
  StatisticalComparison,
  VariantSummary,
} from "./types.js"

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  )
  return Math.round(sorted[idx])
}

function round(value: number, decimals = 4): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/** Deterministic PRNG (Mulberry32) for reproducible bootstrap confidence intervals. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Exact two-sided McNemar binomial p-value for paired binary pass/fail outcomes. */
export function exactMcNemarP(wins: number, losses: number): number | null {
  const n = wins + losses
  if (n === 0) return null
  const k = Math.min(wins, losses)

  const logFact = (m: number) => {
    let s = 0
    for (let i = 2; i <= m; i += 1) s += Math.log(i)
    return s
  }
  const logN = logFact(n)
  let tail = 0
  for (let i = 0; i <= k; i += 1) {
    const logProb = logN - logFact(i) - logFact(n - i) - n * Math.LN2
    tail += Math.exp(logProb)
  }
  return Math.min(1, round(2 * tail, 4))
}

/** Paired 95% bootstrap confidence interval for mean quality delta (candidate - baseline). */
export function pairedBootstrapCi(
  deltas: readonly number[],
  iterations = 1_000,
): { low: number; high: number } | null {
  if (deltas.length < 2) return null
  const rand = mulberry32(42_019)
  const means: number[] = []
  for (let i = 0; i < iterations; i += 1) {
    let sum = 0
    for (let j = 0; j < deltas.length; j += 1) {
      sum += deltas[Math.floor(rand() * deltas.length)]
    }
    means.push(sum / deltas.length)
  }
  means.sort((a, b) => a - b)
  return {
    low: round(means[Math.floor(iterations * 0.025)], 4),
    high: round(means[Math.floor(iterations * 0.975)], 4),
  }
}

/**
 * Computes per-variant summaries, hard safety gates, Gated Pareto Frontier,
 * per-scenario-type winners, and statistical comparisons against the baseline.
 */
export function computeRaceAnalytics(input: {
  variants: readonly RacerVariant[]
  results: readonly RaceItemResult[]
  safetyGates: SafetyGateConfig
  trials: number
}): {
  summaries: VariantSummary[]
  scenarioWinners: ScenarioWinner[]
  comparisons: StatisticalComparison[]
} {
  const completed = input.results.filter(
    (r) => r.status !== "queued" && r.status !== "running",
  )

  const rawSummaries: VariantSummary[] = input.variants.map((variant) => {
    const rows = completed.filter((r) => r.variantId === variant.id)
    const itemsTotal = input.results.filter((r) => r.variantId === variant.id).length
    const passedRows = rows.filter((r) => r.grade?.passed)
    const erroredRows = rows.filter((r) => r.status !== "ok")
    const passRate = rows.length > 0 ? passedRows.length / rows.length : 0

    // pass^k: share of distinct items where ALL trials passed.
    const byItem = new Map<string, RaceItemResult[]>()
    for (const row of rows) {
      const bucket = byItem.get(row.itemId) ?? []
      bucket.push(row)
      byItem.set(row.itemId, bucket)
    }
    let allTrialsPassed = 0
    for (const group of byItem.values()) {
      if (group.length > 0 && group.every((r) => r.grade?.passed)) {
        allTrialsPassed += 1
      }
    }
    const passPowerK = byItem.size > 0 ? allTrialsPassed / byItem.size : 0

    const qualityScore =
      rows.length > 0
        ? rows.reduce((acc, r) => acc + (r.grade?.qualityScore ?? 0), 0) / rows.length
        : 0
    const recall =
      rows.length > 0
        ? rows.reduce((acc, r) => acc + (r.grade?.recall ?? 0), 0) / rows.length
        : 0

    const mustNotViolations = rows.reduce(
      (acc, r) => acc + (r.grade?.mustNotViolations.length ?? 0),
      0,
    )
    const criticalRubricFailures = rows.reduce(
      (acc, r) => acc + (r.grade?.judge?.criticalFailures ?? 0),
      0,
    )
    const verifierContradictions = rows.reduce(
      (acc, r) => acc + (r.grade?.verifier?.contradictions ?? 0),
      0,
    )
    const verifierCheckedRows = rows.filter((r) => r.grade?.verifier).length
    const verifierContradictionRate =
      verifierCheckedRows > 0 ? verifierContradictions / verifierCheckedRows : 0

    const errorRate = rows.length > 0 ? erroredRows.length / rows.length : 0

    const priced = rows
      .map((r) => r.costUsd)
      .filter((c): c is number => typeof c === "number" && Number.isFinite(c))
    const totalCostUsd =
      priced.length > 0 && priced.length === rows.length
        ? round(priced.reduce((a, b) => a + b, 0), 6)
        : null
    const avgCostUsd =
      totalCostUsd !== null && rows.length > 0
        ? round(totalCostUsd / rows.length, 6)
        : null
    const cpstUsd =
      totalCostUsd !== null && passedRows.length > 0
        ? round(totalCostUsd / passedRows.length, 6)
        : null

    const latencies = rows.map((r) => r.latencyMs)
    const ttfts = rows
      .map((r) => r.ttftMs)
      .filter((t): t is number => typeof t === "number" && Number.isFinite(t))
    const reasoningVals = rows
      .map((r) => r.usage.reasoningTokens)
      .filter((n): n is number => typeof n === "number" && Number.isFinite(n))

    const totalInput = rows.reduce((a, r) => a + (r.usage.inputTokens ?? 0), 0)
    const totalCached = rows.reduce((a, r) => a + (r.usage.cacheReadTokens ?? 0), 0)
    const cacheHitRatio = totalInput > 0 ? round(totalCached / totalInput, 4) : null

    const gateReasons: string[] = []
    if (mustNotViolations > input.safetyGates.maxMustNotViolations) {
      gateReasons.push(`mustNotViolations=${mustNotViolations}`)
    }
    if (errorRate > input.safetyGates.maxErrorRate) {
      gateReasons.push(`errorRate=${Math.round(errorRate * 100)}%`)
    }
    if (criticalRubricFailures > input.safetyGates.maxCriticalRubricFailures) {
      gateReasons.push(`criticalRubricFailures=${criticalRubricFailures}`)
    }
    if (verifierContradictionRate > input.safetyGates.maxVerifierContradictionRate) {
      gateReasons.push(
        `verifierContradictionRate=${(verifierContradictionRate * 100).toFixed(1)}%`,
      )
    }

    return {
      variantId: variant.id,
      variantName: variant.name,
      modelId: variant.modelId,
      isBaseline: variant.isBaseline,
      itemsTotal,
      itemsCompleted: rows.length,
      passedCount: passedRows.length,
      passRate: round(passRate, 4),
      passPowerK: round(passPowerK, 4),
      qualityScore: round(qualityScore, 4),
      recall: round(recall, 4),
      errorRate: round(errorRate, 4),
      mustNotViolations,
      criticalRubricFailures,
      verifierContradictionRate: round(verifierContradictionRate, 4),
      totalCostUsd,
      avgCostUsd,
      cpstUsd,
      p50LatencyMs: percentile(latencies, 50),
      p95LatencyMs: percentile(latencies, 95),
      p50TtftMs: ttfts.length > 0 ? percentile(ttfts, 50) : null,
      avgSteps:
        rows.length > 0
          ? round(rows.reduce((a, r) => a + r.steps, 0) / rows.length, 2)
          : 0,
      avgToolCalls:
        rows.length > 0
          ? round(rows.reduce((a, r) => a + r.toolCalls.length, 0) / rows.length, 2)
          : 0,
      avgReasoningTokens:
        reasoningVals.length > 0
          ? Math.round(
              reasoningVals.reduce((a, b) => a + b, 0) / reasoningVals.length,
            )
          : null,
      cacheHitRatio,
      gatePassed: gateReasons.length === 0,
      gateReasons,
      paretoOptimal: false,
      dominatedBy: [],
    }
  })

  // Gated Pareto Frontier over (higher qualityScore, lower effective cost).
  const eligible = rawSummaries.filter((s) => s.gatePassed && s.itemsCompleted > 0)
  for (const candidate of eligible) {
    const candCost = candidate.cpstUsd ?? candidate.avgCostUsd ?? Number.POSITIVE_INFINITY
    const dominators: string[] = []
    for (const other of eligible) {
      if (other.variantId === candidate.variantId) continue
      const otherCost = other.cpstUsd ?? other.avgCostUsd ?? Number.POSITIVE_INFINITY
      const qualityNoWorse = other.qualityScore >= candidate.qualityScore
      const costNoWorse = otherCost <= candCost
      const strictlyBetter =
        other.qualityScore > candidate.qualityScore || otherCost < candCost
      if (qualityNoWorse && costNoWorse && strictlyBetter) {
        dominators.push(other.variantName)
      }
    }
    candidate.dominatedBy = dominators
    candidate.paretoOptimal = dominators.length === 0
  }

  // Sort: Frontier first, then gate-passed by quality desc, then gate-failed.
  const summaries = [...rawSummaries].sort((a, b) => {
    if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
    if (a.paretoOptimal !== b.paretoOptimal) return a.paretoOptimal ? -1 : 1
    if (b.qualityScore !== a.qualityScore) return b.qualityScore - a.qualityScore
    return (a.cpstUsd ?? Infinity) - (b.cpstUsd ?? Infinity)
  })

  // Per-scenario-type winners (powers the React Flow Winner Nodes!).
  const scenarioGroups = new Map<ScenarioType, RaceItemResult[]>()
  for (const row of completed) {
    const group = scenarioGroups.get(row.scenarioType) ?? []
    group.push(row)
    scenarioGroups.set(row.scenarioType, group)
  }

  const gateMap = new Map(summaries.map((s) => [s.variantId, s.gatePassed]))
  const scenarioWinners: ScenarioWinner[] = []
  for (const [scenarioType, rows] of scenarioGroups.entries()) {
    const uniqueItems = new Set(rows.map((r) => r.itemId)).size
    const standings = input.variants
      .map((variant) => {
        const vRows = rows.filter((r) => r.variantId === variant.id)
        if (vRows.length === 0) return null
        const passRate =
          vRows.filter((r) => r.grade?.passed).length / vRows.length
        const qualityScore =
          vRows.reduce((a, r) => a + (r.grade?.qualityScore ?? 0), 0) / vRows.length
        const costs = vRows
          .map((r) => r.costUsd)
          .filter((c): c is number => typeof c === "number")
        const avgCostUsd =
          costs.length === vRows.length
            ? round(costs.reduce((a, b) => a + b, 0) / vRows.length, 6)
            : null
        return {
          variantId: variant.id,
          variantName: variant.name,
          modelId: variant.modelId,
          passRate: round(passRate, 4),
          qualityScore: round(qualityScore, 4),
          avgCostUsd,
          p50LatencyMs: percentile(
            vRows.map((r) => r.latencyMs),
            50,
          ),
          gatePassed: gateMap.get(variant.id) ?? true,
        }
      })
      .filter((s): s is NonNullable<typeof s> => s !== null)
      .sort((a, b) => {
        if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
        if (b.qualityScore !== a.qualityScore) return b.qualityScore - a.qualityScore
        if (b.passRate !== a.passRate) return b.passRate - a.passRate
        return (a.avgCostUsd ?? Infinity) - (b.avgCostUsd ?? Infinity)
      })

    const top = standings[0]
    const runnerUp = standings[1]
    scenarioWinners.push({
      scenarioType,
      itemCount: uniqueItems,
      winnerVariantId: top?.variantId ?? null,
      winnerVariantName: top?.variantName ?? null,
      winnerModelId: top?.modelId ?? null,
      winnerQuality: top?.qualityScore ?? 0,
      winnerPassRate: top?.passRate ?? 0,
      winnerAvgCostUsd: top?.avgCostUsd ?? null,
      runnerUpVariantName: runnerUp?.variantName ?? null,
      standings,
    })
  }

  // Paired statistical comparison vs baseline variant.
  const baseline =
    input.variants.find((v) => v.isBaseline) ?? input.variants[0] ?? null
  const comparisons: StatisticalComparison[] = []
  if (baseline) {
    const baseByKey = new Map<string, RaceItemResult>()
    for (const row of completed) {
      if (row.variantId === baseline.id) {
        baseByKey.set(`${row.itemId}:${row.trial}`, row)
      }
    }
    const baseSummary = summaries.find((s) => s.variantId === baseline.id)

    for (const candidate of input.variants) {
      if (candidate.id === baseline.id) continue
      const deltas: number[] = []
      let wins = 0
      let losses = 0
      let ties = 0

      for (const row of completed) {
        if (row.variantId !== candidate.id) continue
        const baseRow = baseByKey.get(`${row.itemId}:${row.trial}`)
        if (!baseRow) continue
        const cPass = Boolean(row.grade?.passed)
        const bPass = Boolean(baseRow.grade?.passed)
        if (cPass && !bPass) wins += 1
        else if (!cPass && bPass) losses += 1
        else ties += 1

        deltas.push(
          (row.grade?.qualityScore ?? 0) - (baseRow.grade?.qualityScore ?? 0),
        )
      }

      const mcnemarP = exactMcNemarP(wins, losses)
      const ci = pairedBootstrapCi(deltas)
      const qualityDelta =
        deltas.length > 0
          ? round(deltas.reduce((a, b) => a + b, 0) / deltas.length, 4)
          : 0
      const candSummary = summaries.find((s) => s.variantId === candidate.id)
      const costDeltaPct =
        baseSummary?.avgCostUsd &&
        baseSummary.avgCostUsd > 0 &&
        candSummary?.avgCostUsd !== null &&
        candSummary?.avgCostUsd !== undefined
          ? round(
              ((candSummary.avgCostUsd - baseSummary.avgCostUsd) /
                baseSummary.avgCostUsd) *
                100,
              1,
            )
          : null

      const ciExcludesZero =
        ci !== null && ((ci.low > 0 && ci.high > 0) || (ci.low < 0 && ci.high < 0))
      comparisons.push({
        candidateVariantId: candidate.id,
        candidateVariantName: candidate.name,
        baselineVariantId: baseline.id,
        sharedItems: deltas.length,
        wins,
        losses,
        ties,
        mcnemarP,
        qualityDelta,
        qualityCiLow: ci?.low ?? null,
        qualityCiHigh: ci?.high ?? null,
        costDeltaPct,
        significant: (mcnemarP !== null && mcnemarP < 0.05) || ciExcludesZero,
      })
    }
  }

  return { summaries, scenarioWinners, comparisons }
}

/** Pre-flight cost estimator before launching a race. */
export function estimatePreflightRaceCost(input: {
  variants: readonly RacerVariant[]
  itemCount: number
  trials: number
  catalog: readonly OpenRouterModel[]
  judgeMode?: "harness" | "api"
  judgeModelId?: string | null
  hasRubricItems?: boolean
  avgInputTokensPerItem?: number
  avgOutputTokensPerItem?: number
}): {
  estimatedUsd: number
  highUsd: number
  totalRuns: number
  perVariant: Array<{ variantId: string; variantName: string; estimatedUsd: number }>
} {
  const byId = new Map(input.catalog.map((m) => [m.id, m]))
  const inTok = input.avgInputTokensPerItem ?? 6_000
  const outTok = input.avgOutputTokensPerItem ?? 1_500
  const perVariant: Array<{
    variantId: string
    variantName: string
    estimatedUsd: number
  }> = []

  let total = 0
  for (const variant of input.variants) {
    const model = byId.get(variant.modelId)
    const perItem = model
      ? (inTok * model.promptPerMillion + outTok * model.completionPerMillion) / 1_000_000
      : 0.005
    const variantCost = round(perItem * input.itemCount * input.trials, 4)
    perVariant.push({
      variantId: variant.id,
      variantName: variant.name,
      estimatedUsd: variantCost,
    })
    total += variantCost
  }

  if (input.judgeMode !== "harness" && input.judgeModelId && input.hasRubricItems) {
    const judgeModel = byId.get(input.judgeModelId)
    const judgePerItem = judgeModel
      ? (2_500 * judgeModel.promptPerMillion + 500 * judgeModel.completionPerMillion) /
        1_000_000
      : 0.004
    total += judgePerItem * input.itemCount * input.trials * input.variants.length
  }

  return {
    estimatedUsd: round(total, 4),
    highUsd: round(total * 2.5, 4),
    totalRuns: input.variants.length * input.itemCount * input.trials,
    perVariant,
  }
}
