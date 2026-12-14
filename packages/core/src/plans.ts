import type {
  HumanReview,
  HybridRouteEntry,
  JudgeCalibration,
  PlanTier,
  PlanTierCandidateAudit,
  PlanTierRecommendation,
  RaceItemResult,
  RacerVariant,
  ScenarioWinner,
  VariantSummary,
} from "./types.js"

const EUR_TO_USD = 1.08

function round(value: number, decimals = 4): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/**
 * Default SaaS plan tiers seeded into `.evalrace/plans.json`.
 * Uses domain-tailored legal SaaS guardrails (including ZDR on the firm tier)
 * when `domain === "legal"`.
 */
export function defaultPlanTiers(domain: string): PlanTier[] {
  if (domain === "legal") {
    return [
      {
        id: "free",
        name: "Free",
        description:
          "Public legal research acquisition tier (10 AI uses/mo). Optimize for fast TTFT and strict per-query cost ceiling.",
        currency: "USD",
        monthlyPrice: 0,
        vatRatePct: 0,
        expectedQueriesPerMonth: 10,
        targetAiCogsPct: 100,
        maxCostPerQueryUsd: 0.004,
        minPassRate: 0.4,
        maxP95LatencyMs: 90_000,
        requireZeroDataRetention: false,
        priorityScenarios: ["lookup", "abstention"],
      },
      {
        id: "pro",
        name: "Solo / Pro",
        description:
          "Individual practitioners ($39/mo). High citation accuracy and drafting quality while keeping AI COGS <= 15% of net revenue.",
        currency: "USD",
        monthlyPrice: 39,
        vatRatePct: 0,
        expectedQueriesPerMonth: 180,
        targetAiCogsPct: 15,
        minPassRate: 0.75,
        maxP95LatencyMs: 90_000,
        requireZeroDataRetention: false,
        priorityScenarios: ["lookup", "analysis", "drafting", "abstention"],
      },
      {
        id: "firm",
        name: "Firm / Team",
        description:
          "Multi-seat law firms ($59/user/mo). Confidential client documents — prioritizes Zero Data Retention (ZDR) and highest citation accuracy.",
        currency: "USD",
        monthlyPrice: 59,
        vatRatePct: 0,
        expectedQueriesPerMonth: 250,
        targetAiCogsPct: 18,
        minPassRate: 0.8,
        maxP95LatencyMs: 90_000,
        requireZeroDataRetention: true,
        priorityScenarios: ["analysis", "drafting", "abstention", "lookup"],
      },
    ]
  }

  return [
    {
      id: "free",
      name: "Free / Starter",
      description: "Acquisition tier with low per-request COGS ceiling and fast latency.",
      currency: "USD",
      monthlyPrice: 0,
      vatRatePct: 0,
      expectedQueriesPerMonth: 25,
      targetAiCogsPct: 100,
      maxCostPerQueryUsd: 0.003,
      minPassRate: 0.5,
      maxP95LatencyMs: 45_000,
      requireZeroDataRetention: false,
      priorityScenarios: ["lookup"],
    },
    {
      id: "pro",
      name: "Pro",
      description: "Core paid subscription balancing strong quality and healthy SaaS gross margin.",
      currency: "USD",
      monthlyPrice: 29,
      vatRatePct: 0,
      expectedQueriesPerMonth: 200,
      targetAiCogsPct: 15,
      minPassRate: 0.75,
      maxP95LatencyMs: 60_000,
      requireZeroDataRetention: false,
      priorityScenarios: ["lookup", "analysis", "coding", "drafting"],
    },
    {
      id: "enterprise",
      name: "Enterprise",
      description: "Zero-compromise accuracy with Zero Data Retention (ZDR) privacy controls.",
      currency: "USD",
      monthlyPrice: 79,
      vatRatePct: 0,
      expectedQueriesPerMonth: 400,
      targetAiCogsPct: 20,
      minPassRate: 0.85,
      requireZeroDataRetention: true,
      priorityScenarios: ["analysis", "drafting", "coding", "abstention"],
    },
  ]
}

/**
 * Computes optimal single-model & hybrid scenario-router recommendations per SaaS Plan Tier
 * directly from empirical race results, safety gates, latency ceilings, ZDR constraints, and COGS math.
 */
export function computePlanTierRecommendations(input: {
  tiers: readonly PlanTier[]
  variants: readonly RacerVariant[]
  summaries: readonly VariantSummary[]
  scenarioWinners: readonly ScenarioWinner[]
  eurToUsd?: number
}): PlanTierRecommendation[] {
  const fx = input.eurToUsd ?? EUR_TO_USD
  const variantById = new Map(input.variants.map((v) => [v.id, v]))
  const summaryById = new Map(input.summaries.map((s) => [s.variantId, s]))

  return input.tiers.map((tier) => {
    const netLocal =
      tier.monthlyPrice > 0
        ? tier.monthlyPrice / (1 + tier.vatRatePct / 100)
        : 0
    const netMonthlyRevenueUsd = round(
      tier.currency === "EUR" ? netLocal * fx : netLocal,
      2,
    )

    const monthlyAiBudgetUsd =
      netMonthlyRevenueUsd > 0
        ? round(netMonthlyRevenueUsd * (tier.targetAiCogsPct / 100), 4)
        : round((tier.maxCostPerQueryUsd ?? 0.004) * tier.expectedQueriesPerMonth, 4)

    const derivedPerQueryCap =
      tier.expectedQueriesPerMonth > 0
        ? monthlyAiBudgetUsd / tier.expectedQueriesPerMonth
        : 0.004

    const maxPerQueryBudgetUsd = round(
      tier.maxCostPerQueryUsd !== undefined
        ? Math.min(tier.maxCostPerQueryUsd, derivedPerQueryCap || tier.maxCostPerQueryUsd)
        : derivedPerQueryCap,
      6,
    )

    const audits: PlanTierCandidateAudit[] = input.summaries.map((summary) => {
      const variant = variantById.get(summary.variantId)
      const zdrEnabled = Boolean(
        variant?.properties.provider?.zdr ||
          variant?.properties.provider?.dataCollection === "deny",
      )
      const reasons: string[] = []
      if (!summary.gatePassed) {
        reasons.push(`Failed safety gate (${summary.gateReasons.join(", ")})`)
      }
      if (summary.itemsCompleted === 0) {
        reasons.push("No completed items")
      }
      if (summary.passRate < tier.minPassRate) {
        reasons.push(
          `Pass rate ${Math.round(summary.passRate * 100)}% < ${Math.round(tier.minPassRate * 100)}% floor`,
        )
      }
      if (
        summary.avgCostUsd !== null &&
        summary.avgCostUsd > maxPerQueryBudgetUsd
      ) {
        reasons.push(
          `Cost $${summary.avgCostUsd.toFixed(4)}/req exceeds $${maxPerQueryBudgetUsd.toFixed(4)} budget`,
        )
      }
      if (
        tier.maxP95LatencyMs &&
        summary.p95LatencyMs > tier.maxP95LatencyMs
      ) {
        reasons.push(
          `p95 latency ${(summary.p95LatencyMs / 1000).toFixed(1)}s > ${(tier.maxP95LatencyMs / 1000).toFixed(1)}s cap`,
        )
      }
      if (tier.requireZeroDataRetention && !zdrEnabled) {
        reasons.push("ZDR / deny data collection not enabled on variant")
      }

      return {
        variantId: summary.variantId,
        variantName: summary.variantName,
        modelId: summary.modelId,
        eligible: reasons.length === 0,
        reasons,
        passRate: summary.passRate,
        qualityScore: summary.qualityScore,
        avgCostUsd: summary.avgCostUsd,
        p95LatencyMs: summary.p95LatencyMs,
        zdrEnabled,
      }
    })

    const rankCandidates = (list: PlanTierCandidateAudit[]) =>
      [...list].sort((a, b) => {
        // For Free tier, prioritize lowest cost among passing models; for paid tiers, maximize quality/pass within budget
        if (tier.monthlyPrice === 0) {
          const costDiff = (a.avgCostUsd ?? Infinity) - (b.avgCostUsd ?? Infinity)
          if (Math.abs(costDiff) > 0.0005) return costDiff
          return b.qualityScore - a.qualityScore
        }
        if (b.qualityScore !== a.qualityScore) return b.qualityScore - a.qualityScore
        if (b.passRate !== a.passRate) return b.passRate - a.passRate
        return (a.avgCostUsd ?? Infinity) - (b.avgCostUsd ?? Infinity)
      })

    const strictEligible = rankCandidates(audits.filter((a) => a.eligible))
    let chosen = strictEligible[0] ?? null
    let fallbackUsed = false
    let advisory = ""

    if (chosen) {
      advisory = `Meets every ${tier.name} guardrail (safety gate, pass floor, latency & COGS budget).`
    } else {
      // Relax ZDR or pass floor softly (still never picking a safety-gate failure!)
      const gateSafe = rankCandidates(
        audits.filter((a) => {
          const sum = summaryById.get(a.variantId)
          return sum?.gatePassed && sum.itemsCompleted > 0
        }),
      )
      chosen = gateSafe[0] ?? null
      fallbackUsed = chosen !== null
      if (chosen) {
        const missingZdr =
          tier.requireZeroDataRetention && !chosen.zdrEnabled
        advisory = missingZdr
          ? `Best gate-passed candidate — enable OpenRouter ZDR (provider.zdr = true) on "${chosen.variantName}" before shipping to ${tier.name}.`
          : `Closest gate-passed candidate (${chosen.reasons.join("; ")}). Adjust allowance, model lineup, or reasoning effort.`
      } else {
        advisory =
          "No candidate passed safety hard gates yet. Run a race or inspect safety gate violations."
      }
    }

    const chosenSummary = chosen ? summaryById.get(chosen.variantId) ?? null : null
    const chosenVariant = chosen ? variantById.get(chosen.variantId) ?? null : null

    const singleModel =
      chosen && chosenSummary
        ? (() => {
            const avgCostUsd = chosenSummary.avgCostUsd ?? 0
            const monthlyAiCostUsd = round(avgCostUsd * tier.expectedQueriesPerMonth, 4)
            const effectiveMarginPct =
              netMonthlyRevenueUsd > 0
                ? round(
                    ((netMonthlyRevenueUsd - monthlyAiCostUsd) /
                      netMonthlyRevenueUsd) *
                      100,
                    1,
                  )
                : null
            const maxSafeMonthlyQueries =
              avgCostUsd > 0 ? Math.floor(monthlyAiBudgetUsd / avgCostUsd) : 9_999
            return {
              variantId: chosenSummary.variantId,
              variantName: chosenSummary.variantName,
              modelId: chosenSummary.modelId,
              passRate: chosenSummary.passRate,
              qualityScore: chosenSummary.qualityScore,
              avgCostUsd,
              cpstUsd: chosenSummary.cpstUsd,
              p95LatencyMs: chosenSummary.p95LatencyMs,
              monthlyAiCostUsd,
              effectiveMarginPct,
              maxSafeMonthlyQueries,
              zdrEnabled: chosen.zdrEnabled,
              properties: chosenVariant?.properties ?? {},
            }
          })()
        : null

    // Hybrid Scenario Router: for each scenario in scenarioWinners, pick the cheapest gate-passed
    // model that meets either the tier's pass floor OR matches the best quality for that scenario.
    const routes: HybridRouteEntry[] = []
    let totalScenarioItems = 0
    let weightedPass = 0
    let weightedQuality = 0
    let weightedCost = 0

    for (const sw of input.scenarioWinners) {
      const gateSafeStandings = sw.standings.filter((s) => s.gatePassed)
      if (gateSafeStandings.length === 0) continue

      const topQuality = Math.max(...gateSafeStandings.map((s) => s.qualityScore))
      // Prefer cheapest model within 3pp of top quality & meeting pass floor
      const strongOptions = gateSafeStandings.filter(
        (s) =>
          s.passRate >= Math.min(tier.minPassRate, topQuality) &&
          s.qualityScore >= topQuality - 0.03,
      )
      const picked =
        (strongOptions.length > 0 ? strongOptions : gateSafeStandings).sort(
          (a, b) => {
            if (tier.monthlyPrice === 0) {
              return (a.avgCostUsd ?? Infinity) - (b.avgCostUsd ?? Infinity)
            }
            const aCheapStrong = a.qualityScore >= topQuality - 0.03
            const bCheapStrong = b.qualityScore >= topQuality - 0.03
            if (aCheapStrong && bCheapStrong) {
              return (a.avgCostUsd ?? Infinity) - (b.avgCostUsd ?? Infinity)
            }
            return b.qualityScore - a.qualityScore
          },
        )[0]

      if (!picked) continue
      routes.push({
        scenarioType: sw.scenarioType,
        variantId: picked.variantId,
        variantName: picked.variantName,
        modelId: picked.modelId,
        passRate: picked.passRate,
        qualityScore: picked.qualityScore,
        avgCostUsd: picked.avgCostUsd,
      })

      const weight = sw.itemCount || 1
      totalScenarioItems += weight
      weightedPass += picked.passRate * weight
      weightedQuality += picked.qualityScore * weight
      weightedCost += (picked.avgCostUsd ?? singleModel?.avgCostUsd ?? 0) * weight
    }

    const hybridRouter =
      routes.length >= 2 && totalScenarioItems > 0
        ? (() => {
            const blendedPassRate = round(weightedPass / totalScenarioItems, 4)
            const blendedQualityScore = round(
              weightedQuality / totalScenarioItems,
              4,
            )
            const blendedCostUsd = round(weightedCost / totalScenarioItems, 6)
            const monthlyAiCostUsd = round(
              blendedCostUsd * tier.expectedQueriesPerMonth,
              4,
            )
            const savingsVsSinglePct =
              singleModel && singleModel.avgCostUsd > 0
                ? round(
                    ((singleModel.avgCostUsd - blendedCostUsd) /
                      singleModel.avgCostUsd) *
                      100,
                    1,
                  )
                : 0
            const maxSafeMonthlyQueries =
              blendedCostUsd > 0
                ? Math.floor(monthlyAiBudgetUsd / blendedCostUsd)
                : 9_999

            return {
              routes,
              blendedPassRate,
              blendedQualityScore,
              blendedCostUsd,
              monthlyAiCostUsd,
              savingsVsSinglePct,
              maxSafeMonthlyQueries,
            }
          })()
        : null

    return {
      tier,
      netMonthlyRevenueUsd,
      monthlyAiBudgetUsd,
      maxPerQueryBudgetUsd,
      singleModel,
      hybridRouter,
      fallbackUsed,
      advisory,
      audits,
    }
  })
}

/** Generates a copy-pasteable TypeScript routing table for production SaaS apps. */
export function buildRoutingCodeSnippet(
  recommendations: readonly PlanTierRecommendation[],
  meta?: {
    runId?: string
    datasetName?: string
    gitCommit?: string | null
    datasetHash?: string | null
    confidence?: string
  },
): string {
  const entries = recommendations.map((rec) => {
    const model = rec.singleModel
    const routeMap = Object.fromEntries(
      (rec.hybridRouter?.routes ?? []).map((r) => [
        r.scenarioType,
        { modelId: r.modelId, variant: r.variantName },
      ]),
    )
    return [
      rec.tier.id,
      {
        planName: rec.tier.name,
        defaultModel: model?.modelId ?? null,
        variant: model?.variantName ?? null,
        openRouterProperties: {
          ...(model?.properties ?? {}),
          ...(rec.tier.requireZeroDataRetention
            ? {
                provider: {
                  ...(model?.properties.provider ?? {}),
                  zdr: true,
                  dataCollection: "deny",
                },
              }
            : {}),
        },
        recommendedMonthlyAllowance:
          rec.hybridRouter?.maxSafeMonthlyQueries ??
          model?.maxSafeMonthlyQueries ??
          rec.tier.expectedQueriesPerMonth,
        scenarioRoutes: routeMap,
      },
    ]
  })

  const policyMeta = {
    generatedAt: new Date().toISOString(),
    runId: meta?.runId ?? null,
    datasetName: meta?.datasetName ?? null,
    gitCommit: meta?.gitCommit ?? null,
    datasetHash: meta?.datasetHash ?? null,
    confidence: meta?.confidence ?? "unknown",
  }

  return `// Auto-generated by EvalRace Plan-Tier Decision Studio
// Review evidence & confidence before deploying to production.
export const EVALRACE_POLICY_META = ${JSON.stringify(policyMeta, null, 2)} as const

export const MODEL_ROUTING_BY_PLAN = ${JSON.stringify(
    Object.fromEntries(entries),
    null,
    2,
  )} as const
`
}

/**
 * Computes Human vs. Automated Judge Calibration (Cohen's Kappa, TPR, TNR)
 * and axial-coding failure tag distribution (Hamel Husain / Shreya Shankar methodology).
 */
export function computeJudgeCalibration(
  results: readonly RaceItemResult[],
  reviews: readonly HumanReview[],
): JudgeCalibration {
  const resultById = new Map(results.map((r) => [r.id, r]))

  let tp = 0 // human pass & judge pass
  let tn = 0 // human fail & judge fail
  let fp = 0 // human fail & judge pass (false positive)
  let fn = 0 // human pass & judge fail (false negative)
  const tagMap = new Map<string, number>()

  for (const review of reviews) {
    for (const tag of review.failureTags) {
      tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1)
    }
    if (!review.verdict) continue
    const row = resultById.get(review.resultId)
    if (!row || !row.grade) continue
    const humanPass = review.verdict === "pass"
    const autoPass = row.grade.passed

    if (humanPass && autoPass) tp += 1
    else if (!humanPass && !autoPass) tn += 1
    else if (!humanPass && autoPass) fp += 1
    else fn += 1
  }

  const totalReviewed = tp + tn + fp + fn
  const agreements = tp + tn
  const agreementRate = totalReviewed > 0 ? round(agreements / totalReviewed, 4) : null
  const tpr = tp + fn > 0 ? round(tp / (tp + fn), 4) : null
  const tnr = tn + fp > 0 ? round(tn / (tn + fp), 4) : null

  let cohensKappa: number | null = null
  if (totalReviewed >= 2) {
    const po = agreements / totalReviewed
    const pHumanPass = (tp + fn) / totalReviewed
    const pAutoPass = (tp + fp) / totalReviewed
    const pHumanFail = (tn + fp) / totalReviewed
    const pAutoFail = (tn + fn) / totalReviewed
    const pe = pHumanPass * pAutoPass + pHumanFail * pAutoFail
    cohensKappa = pe >= 1 ? 1 : round((po - pe) / (1 - pe), 3)
  }

  const kappaLabel: JudgeCalibration["kappaLabel"] =
    cohensKappa === null
      ? "uncalibrated"
      : cohensKappa < 0.2
        ? "poor"
        : cohensKappa < 0.41
          ? "fair"
          : cohensKappa < 0.61
            ? "moderate"
            : cohensKappa < 0.81
              ? "substantial"
              : "almost-perfect"

  const failureTagCounts = [...tagMap.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)

  return {
    totalReviewed,
    agreements,
    agreementRate,
    cohensKappa,
    kappaLabel,
    tpr,
    tnr,
    falsePositives: fp,
    falseNegatives: fn,
    failureTagCounts,
  }
}
