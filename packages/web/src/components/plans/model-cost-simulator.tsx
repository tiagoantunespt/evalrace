import { useEffect, useMemo, useState } from "react"
import {
  Calculator,
  Cloud,
  Coins,
  Cpu,
  Gauge,
  HardDrive,
  Layers,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  Users,
  Zap,
} from "lucide-react"

import type { PlanTier, RaceRun, VariantSummary } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

const EUR_TO_USD = 1.09

export type VariantCostProfile = {
  summary: VariantSummary
  /** Exact summary avgCostUsd if all runs priced, otherwise mean across priced runs. */
  effectiveAvgCostUsd: number | null
  pricedCount: number
  totalCount: number
  isPartialCost: boolean
  avgInputTokens: number
  avgCacheReadTokens: number
  avgOutputTokens: number
  observedCacheRatio: number
  /** Observed mean cost per scenarioType (e.g. lookup, analysis, drafting, abstention). */
  scenarioAvgCost: Record<string, number>
}

export function buildVariantCostProfiles(race: RaceRun): VariantCostProfile[] {
  return race.summaries.map((summary) => {
    const rows = race.results.filter((r) => r.variantId === summary.variantId)
    const pricedRows = rows.filter(
      (r) => typeof r.costUsd === "number" && Number.isFinite(r.costUsd) && r.costUsd > 0,
    )
    const effectiveAvgCostUsd =
      summary.avgCostUsd !== null && summary.avgCostUsd > 0
        ? summary.avgCostUsd
        : pricedRows.length > 0
          ? pricedRows.reduce((acc, r) => acc + (r.costUsd ?? 0), 0) / pricedRows.length
          : null

    const tokenRows = rows.filter(
      (r) =>
        typeof r.usage.inputTokens === "number" &&
        Number.isFinite(r.usage.inputTokens) &&
        r.usage.inputTokens > 0,
    )
    const totalIn = tokenRows.reduce((a, r) => a + (r.usage.inputTokens ?? 0), 0)
    const totalCache = tokenRows.reduce((a, r) => a + (r.usage.cacheReadTokens ?? 0), 0)
    const totalOut = tokenRows.reduce((a, r) => a + (r.usage.outputTokens ?? 0), 0)
    const denom = Math.max(1, tokenRows.length)

    const scenarioBuckets = new Map<string, number[]>()
    for (const r of pricedRows) {
      const list = scenarioBuckets.get(r.scenarioType) ?? []
      list.push(r.costUsd!)
      scenarioBuckets.set(r.scenarioType, list)
    }
    const scenarioAvgCost: Record<string, number> = {}
    for (const [sc, vals] of scenarioBuckets.entries()) {
      scenarioAvgCost[sc] = vals.reduce((a, b) => a + b, 0) / vals.length
    }

    return {
      summary,
      effectiveAvgCostUsd,
      pricedCount: pricedRows.length,
      totalCount: rows.length,
      isPartialCost:
        summary.avgCostUsd === null &&
        pricedRows.length > 0 &&
        pricedRows.length < rows.length,
      avgInputTokens: tokenRows.length > 0 ? Math.round(totalIn / denom) : 0,
      avgCacheReadTokens: tokenRows.length > 0 ? Math.round(totalCache / denom) : 0,
      avgOutputTokens: tokenRows.length > 0 ? Math.round(totalOut / denom) : 0,
      observedCacheRatio: totalIn > 0 ? Math.min(0.95, totalCache / totalIn) : 0,
      scenarioAvgCost,
    }
  })
}

type WorkloadPreset = "balanced" | "lookup" | "analysis" | "drafting"
type HostingMode = "cloud" | "local"

const SCALE_PRESETS = [
  { label: "100", sub: "Seed", users: 100 },
  { label: "500", sub: "Early", users: 500 },
  { label: "2,000", sub: "Growth", users: 2_000 },
  { label: "10,000", sub: "Scale", users: 10_000 },
]

const PEAK_PRESETS = [
  { label: "0.7×", sub: "Light", value: 0.7 },
  { label: "1.0×", sub: "Avg", value: 1.0 },
  { label: "1.5×", sub: "Busy", value: 1.5 },
  { label: "2.5×", sub: "Power", value: 2.5 },
]

const LOCAL_HARDWARE_PRESETS = [
  { label: "Mac Studio (Amortized)", monthlyUsd: 140, desc: "~64–128GB unified · 14B–35B MoE" },
  { label: "1× L40S / A100 GPU", monthlyUsd: 650, desc: "48–80GB VRAM · high concurrency" },
  { label: "1× H100 80GB GPU", monthlyUsd: 1_650, desc: "High throughput production cluster" },
]

function formatMoneyCompact(usd: number): string {
  if (!Number.isFinite(usd)) return "—"
  if (usd === 0) return "$0.00"
  if (usd < 1) return `$${usd.toFixed(3)}`
  if (usd < 100) return `$${usd.toFixed(2)}`
  if (usd < 10_000) return `$${Math.round(usd).toLocaleString()}`
  return `$${(usd / 1_000).toFixed(1)}k`
}

function formatTokensCompact(n: number): string {
  if (n <= 0) return "—"
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

function effectiveCostForWorkload(
  profile: VariantCostProfile,
  workload: WorkloadPreset,
  cacheOverridePct: number,
): number | null {
  const base =
    workload === "balanced"
      ? profile.effectiveAvgCostUsd
      : (profile.scenarioAvgCost[workload] ?? profile.effectiveAvgCostUsd)
  if (base === null) return null

  // Adjust input portion (~65% of total cost on typical multi-step RAG/tool runs)
  // relative to the model's observed prompt cache hit ratio.
  const observed = profile.observedCacheRatio
  const target = Math.max(0, Math.min(0.9, cacheOverridePct / 100))
  const cacheDiscountFactor = 0.85 // cached reads cost ~10-20% of uncached input
  const observedFactor = 1 - 0.65 * observed * cacheDiscountFactor
  const targetFactor = 1 - 0.65 * target * cacheDiscountFactor
  const ratio = observedFactor > 0.1 ? targetFactor / observedFactor : 1
  return Math.max(0.00001, base * ratio)
}

export function ModelCostSimulator({
  race,
  tiers,
  selectedVariantId,
  onSelectVariant,
}: {
  race: RaceRun
  tiers: PlanTier[]
  selectedVariantId?: string | null
  onSelectVariant?: (variantId: string) => void
}) {
  const profiles = useMemo(() => buildVariantCostProfiles(race), [race])

  const defaultProfile = useMemo(() => {
    if (selectedVariantId) {
      const hit = profiles.find((p) => p.summary.variantId === selectedVariantId)
      if (hit) return hit
    }
    return (
      profiles.find((p) => p.summary.gatePassed && p.effectiveAvgCostUsd !== null) ??
      profiles.find((p) => p.effectiveAvgCostUsd !== null) ??
      profiles[0] ??
      null
    )
  }, [profiles, selectedVariantId])

  const [activeVariantId, setActiveVariantId] = useState<string>(
    defaultProfile?.summary.variantId ?? "",
  )
  const [selectedTierId, setSelectedTierId] = useState<string>(
    tiers.find((t) => t.monthlyPrice > 0)?.id ?? tiers[0]?.id ?? "",
  )
  const [activeUsers, setActiveUsers] = useState<number>(500)
  const [queriesPerUser, setQueriesPerUser] = useState<number>(
    tiers.find((t) => t.monthlyPrice > 0)?.expectedQueriesPerMonth ?? 180,
  )
  const [peakMultiplier, setPeakMultiplier] = useState<number>(1.0)
  const [workload, setWorkload] = useState<WorkloadPreset>("balanced")
  const [cachePct, setCachePct] = useState<number>(() =>
    Math.round((defaultProfile?.observedCacheRatio ?? 0.35) * 100),
  )
  const [hostingMode, setHostingMode] = useState<HostingMode>("cloud")
  const [localInfraUsd, setLocalInfraUsd] = useState<number>(650)

  // Sync external variant selection (e.g. clicking a point on the Pareto chart)
  useEffect(() => {
    if (
      selectedVariantId &&
      profiles.some((p) => p.summary.variantId === selectedVariantId)
    ) {
      setActiveVariantId(selectedVariantId)
    }
  }, [selectedVariantId, profiles])

  // Keep valid variant when race changes
  useEffect(() => {
    if (!profiles.some((p) => p.summary.variantId === activeVariantId)) {
      const next = defaultProfile
      if (next) {
        setActiveVariantId(next.summary.variantId)
        setCachePct(Math.round(next.observedCacheRatio * 100))
      }
    }
  }, [profiles, activeVariantId, defaultProfile])

  const activeTier = useMemo(
    () => tiers.find((t) => t.id === selectedTierId) ?? tiers[0] ?? null,
    [tiers, selectedTierId],
  )

  const activeProfile = useMemo(
    () =>
      profiles.find((p) => p.summary.variantId === activeVariantId) ??
      profiles[0] ??
      null,
    [profiles, activeVariantId],
  )

  const handleSelectModel = (profile: VariantCostProfile) => {
    setActiveVariantId(profile.summary.variantId)
    setCachePct(Math.round(profile.observedCacheRatio * 100))
    onSelectVariant?.(profile.summary.variantId)
  }

  const handleSelectTier = (tier: PlanTier) => {
    setSelectedTierId(tier.id)
    setQueriesPerUser(tier.expectedQueriesPerMonth)
  }

  const sim = useMemo(() => {
    if (!activeProfile) return null
    const costPerQueryUsd = effectiveCostForWorkload(
      activeProfile,
      workload,
      cachePct,
    )
    const effectiveQueriesPerUser = Math.max(
      1,
      Math.round(queriesPerUser * peakMultiplier),
    )
    const totalMonthlyQueries = activeUsers * effectiveQueriesPerUser

    const cloudMonthlyAiUsd =
      costPerQueryUsd !== null ? totalMonthlyQueries * costPerQueryUsd : 0
    const monthlyAiUsd =
      hostingMode === "local" ? localInfraUsd : cloudMonthlyAiUsd
    const effectiveCostPer1k =
      totalMonthlyQueries > 0
        ? (monthlyAiUsd / totalMonthlyQueries) * 1_000
        : 0

    const grossPerUserUsd = activeTier
      ? activeTier.currency === "EUR"
        ? activeTier.monthlyPrice * EUR_TO_USD
        : activeTier.monthlyPrice
      : 0
    const vatRate = (activeTier?.vatRatePct ?? 0) / 100
    const netPerUserUsd =
      vatRate > 0 ? grossPerUserUsd / (1 + vatRate) : grossPerUserUsd
    const totalGrossRevUsd = activeUsers * grossPerUserUsd
    const totalNetRevUsd = activeUsers * netPerUserUsd
    const totalVatUsd = Math.max(0, totalGrossRevUsd - totalNetRevUsd)

    const aiCogsPct =
      totalNetRevUsd > 0 ? (monthlyAiUsd / totalNetRevUsd) * 100 : null
    const grossProfitUsd = totalNetRevUsd - monthlyAiUsd
    const grossMarginPct =
      totalNetRevUsd > 0 ? (grossProfitUsd / totalNetRevUsd) * 100 : null

    const targetCogsPct = activeTier?.targetAiCogsPct ?? 15
    const perUserAiBudgetUsd =
      activeTier && activeTier.monthlyPrice === 0
        ? (activeTier.maxCostPerQueryUsd ?? 0.004) * activeTier.expectedQueriesPerMonth
        : netPerUserUsd * (targetCogsPct / 100)

    const safeQuotaPerUser =
      costPerQueryUsd && costPerQueryUsd > 0
        ? Math.floor(perUserAiBudgetUsd / costPerQueryUsd)
        : null
    const breakEvenQuotaPerUser =
      costPerQueryUsd && costPerQueryUsd > 0 && netPerUserUsd > 0
        ? Math.floor(netPerUserUsd / costPerQueryUsd)
        : null

    const localBreakEvenQueries =
      costPerQueryUsd && costPerQueryUsd > 0
        ? Math.ceil(localInfraUsd / costPerQueryUsd)
        : null
    const localBreakEvenUsers =
      localBreakEvenQueries !== null
        ? Math.ceil(localBreakEvenQueries / effectiveQueriesPerUser)
        : null
    const localSavingsVsCloudUsd = cloudMonthlyAiUsd - localInfraUsd

    const health: "healthy" | "tight" | "over" | "free" =
      activeTier && activeTier.monthlyPrice === 0
        ? "free"
        : aiCogsPct === null
          ? "free"
          : aiCogsPct <= targetCogsPct
            ? "healthy"
            : aiCogsPct <= targetCogsPct * 1.5
              ? "tight"
              : "over"

    return {
      costPerQueryUsd,
      effectiveQueriesPerUser,
      totalMonthlyQueries,
      cloudMonthlyAiUsd,
      monthlyAiUsd,
      effectiveCostPer1k,
      totalGrossRevUsd,
      totalNetRevUsd,
      totalVatUsd,
      aiCogsPct,
      grossProfitUsd,
      grossMarginPct,
      targetCogsPct,
      safeQuotaPerUser,
      breakEvenQuotaPerUser,
      localBreakEvenQueries,
      localBreakEvenUsers,
      localSavingsVsCloudUsd,
      health,
    }
  }, [
    activeProfile,
    activeTier,
    activeUsers,
    queriesPerUser,
    peakMultiplier,
    workload,
    cachePct,
    hostingMode,
    localInfraUsd,
  ])

  const modelComparisons = useMemo(() => {
    if (!sim) return []
    const rows = profiles.map((profile) => {
      const perQ = effectiveCostForWorkload(profile, workload, cachePct)
      const monthlyUsd = perQ !== null ? perQ * sim.totalMonthlyQueries : null
      const cogsPct =
        monthlyUsd !== null && sim.totalNetRevUsd > 0
          ? (monthlyUsd / sim.totalNetRevUsd) * 100
          : null
      const deltaVsActive =
        monthlyUsd !== null && sim.cloudMonthlyAiUsd > 0
          ? monthlyUsd - sim.cloudMonthlyAiUsd
          : null
      return { profile, perQ, monthlyUsd, cogsPct, deltaVsActive }
    })
    const maxMonthly = Math.max(
      0.01,
      ...rows.map((r) => r.monthlyUsd ?? 0),
    )
    return rows
      .map((r) => ({
        ...r,
        barPct:
          r.monthlyUsd !== null
            ? Math.max(4, Math.round((r.monthlyUsd / maxMonthly) * 100))
            : 0,
      }))
      .sort((a, b) => (a.monthlyUsd ?? 1e9) - (b.monthlyUsd ?? 1e9))
  }, [profiles, sim, workload, cachePct])

  if (!activeProfile || !sim) return null

  const availableScenarios = Object.keys(activeProfile.scenarioAvgCost)
  const revenueBarTotal = Math.max(0.01, sim.totalGrossRevUsd)
  const vatPctBar =
    sim.totalGrossRevUsd > 0
      ? Math.min(100, (sim.totalVatUsd / revenueBarTotal) * 100)
      : 0
  const aiPctBar =
    sim.totalGrossRevUsd > 0
      ? Math.min(100 - vatPctBar, (sim.monthlyAiUsd / revenueBarTotal) * 100)
      : 0
  const profitPctBar = Math.max(0, 100 - vatPctBar - aiPctBar)

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-2xs">
      {/* Top Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-sidebar/45 px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Calculator className="size-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold tracking-tight text-foreground">
                Interactive Model Cost &amp; Margin Simulator
              </h3>
              <Badge variant="outline" className="font-mono text-[10px]">
                Empirical tokens from {race.datasetName}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Pick any raced model and drag user scale, query volume, cache hit rate,
              or self-hosted GPU costs to forecast monthly AI spend and gross margin.
            </p>
          </div>
        </div>

        {/* Cloud API vs Self-Hosted Local Toggle */}
        <div className="inline-flex rounded-xl border border-border bg-card p-1 text-xs">
          <button
            type="button"
            onClick={() => setHostingMode("cloud")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors cursor-pointer",
              hostingMode === "cloud"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Cloud className="size-3.5" />
            OpenRouter API
          </button>
          <button
            type="button"
            onClick={() => setHostingMode("local")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors cursor-pointer",
              hostingMode === "local"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Server className="size-3.5" />
            Self-Hosted Local GPU
          </button>
        </div>
      </div>

      {/* Model Selector Pill Strip */}
      <div className="flex flex-col gap-2 border-b border-border bg-card px-5 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            1. Choose Model to Simulate
          </span>
          {tiers.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Plan tier:</span>
              {tiers.map((tier) => {
                const isSelected = activeTier?.id === tier.id
                const sym = tier.currency === "EUR" ? "€" : "$"
                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => handleSelectTier(tier)}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                      isSelected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-sidebar text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tier.name}{" "}
                    <span className="font-mono opacity-80">
                      {tier.monthlyPrice === 0
                        ? "Free"
                        : `${sym}${tier.monthlyPrice}`}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {profiles.map((p) => {
            const selected = p.summary.variantId === activeProfile.summary.variantId
            return (
              <button
                key={p.summary.variantId}
                type="button"
                onClick={() => handleSelectModel(p)}
                className={cn(
                  "flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-all cursor-pointer",
                  selected
                    ? "border-primary bg-primary/[0.03] ring-2 ring-primary/10"
                    : "border-border bg-card hover:border-foreground/35",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-1 text-xs font-semibold text-foreground">
                    {p.summary.variantName}
                  </span>
                  {p.summary.gatePassed ? (
                    <ShieldCheck className="size-3.5 shrink-0 text-frontier" />
                  ) : (
                    <ShieldAlert className="size-3.5 shrink-0 text-destructive/80" />
                  )}
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                  <span className="font-semibold text-foreground">
                    {p.effectiveAvgCostUsd !== null
                      ? `${p.isPartialCost ? "~" : ""}${formatUsd(p.effectiveAvgCostUsd)}/req`
                      : "Cost N/A"}
                  </span>
                  <span className="text-muted-foreground">
                    {formatPct(p.summary.qualityScore)} ·{" "}
                    {p.summary.p50LatencyMs > 0
                      ? formatMs(p.summary.p50LatencyMs)
                      : "—"}
                  </span>
                </div>
                {p.isPartialCost ? (
                  <span className="font-mono text-[9px] text-muted-foreground">
                    est. from {p.pricedCount}/{p.totalCount} priced runs
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      </div>

      {/* Main Split: Controls (Left) + Live Unit-Economics Forecast (Right) */}
      <div className="grid grid-cols-1 divide-y divide-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        {/* Left: Interactive Sliders */}
        <div className="flex flex-col gap-5 p-5 lg:col-span-5">
          {/* Active Users */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Users className="size-3.5 text-muted-foreground" />
                Active Users / Seats
              </span>
              <input
                type="number"
                min={1}
                max={250000}
                value={activeUsers}
                onChange={(e) =>
                  setActiveUsers(Math.max(1, Number(e.target.value) || 1))
                }
                aria-label="Active users"
                className="h-7 w-24 rounded-lg border border-border bg-sidebar px-2 text-right font-mono text-xs font-semibold tabular-nums text-foreground focus:border-primary focus:outline-none"
              />
            </div>
            <input
              type="range"
              min={10}
              max={10000}
              step={10}
              value={Math.min(10000, activeUsers)}
              onChange={(e) => setActiveUsers(Number(e.target.value))}
              className="h-1.5 w-full accent-primary cursor-pointer"
            />
            <div className="grid grid-cols-4 gap-1.5">
              {SCALE_PRESETS.map((preset) => (
                <button
                  key={preset.users}
                  type="button"
                  onClick={() => setActiveUsers(preset.users)}
                  className={cn(
                    "rounded-lg border px-2 py-1 text-center transition-colors cursor-pointer",
                    activeUsers === preset.users
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-sidebar/60 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <div className="font-mono text-[11px] font-semibold">
                    {preset.label}
                  </div>
                  <div className="text-[9px] opacity-80">{preset.sub}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Queries per User */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Gauge className="size-3.5 text-muted-foreground" />
                Queries / User / Month
              </span>
              <input
                type="number"
                min={1}
                max={50000}
                value={queriesPerUser}
                onChange={(e) =>
                  setQueriesPerUser(Math.max(1, Number(e.target.value) || 1))
                }
                aria-label="Queries per user per month"
                className="h-7 w-24 rounded-lg border border-border bg-sidebar px-2 text-right font-mono text-xs font-semibold tabular-nums text-foreground focus:border-primary focus:outline-none"
              />
            </div>
            <input
              type="range"
              min={5}
              max={1500}
              step={5}
              value={Math.min(1500, queriesPerUser)}
              onChange={(e) => setQueriesPerUser(Number(e.target.value))}
              className="h-1.5 w-full accent-primary cursor-pointer"
            />
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Usage stress factor:</span>
              <div className="inline-flex gap-1">
                {PEAK_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setPeakMultiplier(p.value)}
                    className={cn(
                      "rounded-md border px-2 py-0.5 font-mono text-[10px] transition-colors cursor-pointer",
                      peakMultiplier === p.value
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-sidebar text-muted-foreground hover:text-foreground",
                    )}
                    title={p.sub}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Prompt Caching OR Self-Hosted Hardware */}
          {hostingMode === "cloud" ? (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-sidebar/50 p-3.5">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <Zap className="size-3.5 text-frontier" />
                    Prompt Cache Hit Rate
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                    {cachePct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={85}
                  step={5}
                  value={cachePct}
                  onChange={(e) => setCachePct(Number(e.target.value))}
                  className="h-1.5 w-full accent-primary cursor-pointer"
                />
                <span className="text-[10px] text-muted-foreground">
                  Measured in race:{" "}
                  <strong className="font-mono text-foreground">
                    {Math.round(activeProfile.observedCacheRatio * 100)}%
                  </strong>{" "}
                  ({formatTokensCompact(activeProfile.avgCacheReadTokens)} /{" "}
                  {formatTokensCompact(activeProfile.avgInputTokens)} input tok)
                </span>
              </div>

              {availableScenarios.length > 1 ? (
                <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Workload Complexity Mix
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      ["balanced", "lookup", "analysis", "drafting"] as WorkloadPreset[]
                    )
                      .filter(
                        (w) =>
                          w === "balanced" ||
                          activeProfile.scenarioAvgCost[w] !== undefined,
                      )
                      .map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => setWorkload(w)}
                          className={cn(
                            "rounded-lg border px-2.5 py-1 text-[11px] capitalize transition-colors cursor-pointer",
                            workload === w
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-card text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {w === "balanced" ? "Balanced Mix" : `${w}-Heavy`}
                        </button>
                      ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-sidebar/50 p-3.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <HardDrive className="size-3.5 text-live" />
                  Monthly Local / GPU Cost (USD)
                </span>
                <input
                  type="number"
                  min={20}
                  max={50000}
                  step={50}
                  value={localInfraUsd}
                  onChange={(e) =>
                    setLocalInfraUsd(Math.max(1, Number(e.target.value) || 1))
                  }
                  aria-label="Monthly self-hosted hardware cost in USD"
                  className="h-7 w-24 rounded-lg border border-border bg-card px-2 text-right font-mono text-xs font-semibold tabular-nums text-foreground"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                {LOCAL_HARDWARE_PRESETS.map((hw) => (
                  <button
                    key={hw.label}
                    type="button"
                    onClick={() => setLocalInfraUsd(hw.monthlyUsd)}
                    className={cn(
                      "flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors cursor-pointer",
                      localInfraUsd === hw.monthlyUsd
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-foreground hover:border-foreground/30",
                    )}
                  >
                    <div>
                      <div className="font-medium">{hw.label}</div>
                      <div className="text-[10px] opacity-75">{hw.desc}</div>
                    </div>
                    <span className="font-mono font-semibold">
                      ${hw.monthlyUsd}/mo
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Hero Live Forecast & Visual Revenue Breakdown */}
        <div className="flex flex-col justify-between gap-5 p-5 lg:col-span-7">
          {/* 4 Big KPI Tiles */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1 rounded-xl border border-border bg-sidebar/40 p-3.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <Coins className="size-3.5" />
                {hostingMode === "local"
                  ? "Self-Hosted Fixed Spend"
                  : "Estimated Monthly AI Spend"}
              </span>
              <div className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {formatMoneyCompact(sim.monthlyAiUsd)}
                <span className="text-xs font-normal text-muted-foreground">
                  /mo
                </span>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {formatMoneyCompact(sim.monthlyAiUsd * 12)}/yr ·{" "}
                {formatUsd(sim.effectiveCostPer1k, 2)}/1k queries
              </span>
            </div>

            <div
              className={cn(
                "flex flex-col gap-1 rounded-xl border p-3.5",
                sim.health === "healthy"
                  ? "border-frontier-border bg-frontier-soft/30"
                  : sim.health === "tight"
                    ? "border-warning-border bg-warning-soft/30"
                    : sim.health === "over"
                      ? "border-destructive-border bg-destructive-soft/30"
                      : "border-border bg-sidebar/40",
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">
                  AI COGS % of Net Rev
                </span>
                <Badge
                  variant={
                    sim.health === "healthy"
                      ? "frontier"
                      : sim.health === "tight"
                        ? "warning"
                        : sim.health === "over"
                          ? "destructive"
                          : "secondary"
                  }
                  className="text-[9px]"
                >
                  {sim.health === "healthy"
                    ? "On Target"
                    : sim.health === "tight"
                      ? "Watch"
                      : sim.health === "over"
                        ? "Over Cap"
                        : "Acquisition"}
                </Badge>
              </div>
              <div className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {sim.aiCogsPct !== null ? `${sim.aiCogsPct.toFixed(1)}%` : "Free"}
              </div>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {activeTier && activeTier.monthlyPrice > 0
                  ? `Target ≤ ${sim.targetCogsPct}% · Net rev ${formatMoneyCompact(sim.totalNetRevUsd)}/mo`
                  : `${sim.totalMonthlyQueries.toLocaleString()} free queries/mo`}
              </span>
            </div>

            <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <Sparkles className="size-3.5 text-frontier" />
                Gross Profit After AI
              </span>
              <div
                className={cn(
                  "font-mono text-xl font-bold tracking-tight tabular-nums",
                  sim.grossProfitUsd >= 0 ? "text-frontier" : "text-destructive",
                )}
              >
                {activeTier && activeTier.monthlyPrice === 0
                  ? `-${formatMoneyCompact(sim.monthlyAiUsd)}/mo`
                  : `${formatMoneyCompact(sim.grossProfitUsd)}/mo`}
              </div>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {sim.grossMarginPct !== null
                  ? `${sim.grossMarginPct.toFixed(1)}% SaaS gross margin`
                  : "Funded by paid tier conversion"}
              </span>
            </div>

            <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <Layers className="size-3.5" />
                Safe User Quota
              </span>
              <div className="font-mono text-xl font-bold tracking-tight tabular-nums text-foreground">
                {sim.safeQuotaPerUser !== null
                  ? `${sim.safeQuotaPerUser.toLocaleString()}`
                  : "—"}
                <span className="text-xs font-normal text-muted-foreground">
                  {" "}
                  q/user
                </span>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {sim.breakEvenQuotaPerUser !== null
                  ? `Unprofitable above ${sim.breakEvenQuotaPerUser.toLocaleString()} q/user`
                  : `${sim.effectiveQueriesPerUser.toLocaleString()} q/user simulated`}
              </span>
            </div>
          </div>

          {/* Cloud vs Self-Hosted Break-Even Callout */}
          {hostingMode === "local" ? (
            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs",
                sim.localSavingsVsCloudUsd >= 0
                  ? "border-frontier-border bg-frontier-soft/35 text-foreground"
                  : "border-border bg-sidebar/60 text-foreground",
              )}
            >
              <div className="flex items-center gap-2">
                <Cpu className="size-4 text-frontier" />
                <div>
                  <span className="font-semibold">
                    {sim.localSavingsVsCloudUsd >= 0
                      ? `Self-hosting saves ${formatMoneyCompact(sim.localSavingsVsCloudUsd)}/mo vs OpenRouter API`
                      : `OpenRouter API is ${formatMoneyCompact(Math.abs(sim.localSavingsVsCloudUsd))}/mo cheaper at this scale`}
                  </span>
                  {sim.localBreakEvenUsers !== null ? (
                    <p className="text-[11px] text-muted-foreground">
                      Break-even point:{" "}
                      <strong className="font-mono text-foreground">
                        {sim.localBreakEvenUsers.toLocaleString()} active users
                      </strong>{" "}
                      ({sim.localBreakEvenQueries?.toLocaleString()} queries/mo) —
                      API would cost {formatMoneyCompact(sim.cloudMonthlyAiUsd)}/mo.
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* Proportional Subscription Revenue Breakdown Bar */}
          {sim.totalGrossRevUsd > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-foreground">
                  Monthly Revenue Split ({activeTier?.name} ×{" "}
                  {activeUsers.toLocaleString()} seats)
                </span>
                <span className="font-mono text-muted-foreground tabular-nums">
                  {sim.totalMonthlyQueries.toLocaleString()} queries/mo @{" "}
                  {formatUsd(sim.costPerQueryUsd)}/req
                </span>
              </div>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
                {vatPctBar > 0 ? (
                  <div
                    className="h-full bg-muted-foreground/35 transition-all duration-300"
                    style={{ width: `${vatPctBar}%` }}
                    title={`VAT/Tax: ${formatMoneyCompact(sim.totalVatUsd)}`}
                  />
                ) : null}
                <div
                  className={cn(
                    "h-full transition-all duration-300",
                    sim.health === "over"
                      ? "bg-destructive"
                      : sim.health === "tight"
                        ? "bg-warning"
                        : "bg-live",
                  )}
                  style={{ width: `${Math.max(1.5, aiPctBar)}%` }}
                  title={`AI Spend: ${formatMoneyCompact(sim.monthlyAiUsd)}`}
                />
                <div
                  className="h-full bg-frontier transition-all duration-300"
                  style={{ width: `${profitPctBar}%` }}
                  title={`Net Margin Kept: ${formatMoneyCompact(sim.grossProfitUsd)}`}
                />
              </div>
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground">
                {vatPctBar > 0 ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-muted-foreground/40" />
                    VAT {formatMoneyCompact(sim.totalVatUsd)} (
                    {Math.round(vatPctBar)}%)
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={cn(
                      "size-2 rounded-full",
                      sim.health === "over"
                        ? "bg-destructive"
                        : sim.health === "tight"
                          ? "bg-warning"
                          : "bg-live",
                    )}
                  />
                  AI Cost {formatMoneyCompact(sim.monthlyAiUsd)}
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <span className="size-2 rounded-full bg-frontier" />
                  Margin Kept {formatMoneyCompact(sim.grossProfitUsd)}
                </span>
              </div>
            </div>
          ) : null}

          {/* All-Models Cost Comparison Bars at Current Scale */}
          <div className="flex flex-col gap-2 border-t border-border pt-3.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wider text-muted-foreground">
                <TrendingDown className="size-3.5 text-frontier" />
                All Raced Models at {activeUsers.toLocaleString()} Users ×{" "}
                {sim.effectiveQueriesPerUser.toLocaleString()} q/mo
              </span>
              <span className="text-[10px] text-muted-foreground">
                Click any bar to simulate
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {modelComparisons.map(
                ({ profile, monthlyUsd, cogsPct, deltaVsActive, barPct }) => {
                  const isCurrent =
                    profile.summary.variantId === activeProfile.summary.variantId
                  return (
                    <button
                      key={profile.summary.variantId}
                      type="button"
                      onClick={() => handleSelectModel(profile)}
                      className={cn(
                        "flex flex-col gap-1 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer",
                        isCurrent
                          ? "border-primary bg-primary/[0.03]"
                          : "border-transparent bg-sidebar/50 hover:border-border",
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">
                            {profile.summary.variantName}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {formatPct(profile.summary.qualityScore)} qual
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                          <span className="font-semibold text-foreground">
                            {monthlyUsd !== null
                              ? `${formatMoneyCompact(monthlyUsd)}/mo`
                              : "—"}
                          </span>
                          {cogsPct !== null ? (
                            <span className="text-[10px] text-muted-foreground">
                              ({cogsPct.toFixed(1)}% COGS)
                            </span>
                          ) : null}
                          {!isCurrent &&
                          deltaVsActive !== null &&
                          Math.abs(deltaVsActive) >= 1 ? (
                            <span
                              className={cn(
                                "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                                deltaVsActive < 0
                                  ? "bg-frontier-soft text-frontier"
                                  : "bg-muted text-muted-foreground",
                              )}
                            >
                              {deltaVsActive < 0
                                ? `Save ${formatMoneyCompact(Math.abs(deltaVsActive))}`
                                : `+${formatMoneyCompact(deltaVsActive)}`}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all duration-300",
                            isCurrent ? "bg-primary" : "bg-foreground/35",
                          )}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </button>
                  )
                },
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
