import { useEffect, useMemo, useState } from "react"
import {
  Check,
  Copy,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  TrendingDown,
} from "lucide-react"
import { toast } from "sonner"

import type { PlanTier, RaceRun } from "@evalrace/core"
import {
  buildRoutingCodeSnippet,
  computePlanTierRecommendations,
  defaultPlanTiers,
} from "@evalrace/core/plans"

import {
  ModelCostSimulator,
  buildVariantCostProfiles,
} from "@/components/plans/model-cost-simulator"
import { ParetoChart } from "@/components/race/pareto-chart"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnderlineTabs,
} from "@/components/ui/controls"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  useOptimisticSavePlans,
  usePlanTiers,
  useRaces,
} from "@/hooks/use-evalrace"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

type Props = {
  activeRunId: string | null
  onSelectRunId: (id: string) => void
}

type PlanTab = "tiers" | "simulator" | "policy"

export function PlanTierStudio({ activeRunId, onSelectRunId }: Props) {
  const racesQuery = useRaces()
  const plansQuery = usePlanTiers()
  const savePlans = useOptimisticSavePlans()

  const races = racesQuery.data?.races ?? []
  const selectedRace: RaceRun | null =
    races.find((r) => r.id === activeRunId) ?? races[0] ?? null

  const [tab, setTab] = useState<PlanTab>("simulator")
  const [tabInitialized, setTabInitialized] = useState(false)
  const [draftTiers, setDraftTiers] = useState<PlanTier[]>([])
  const [dirty, setDirty] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    null,
  )
  const [tierModelOverrides, setTierModelOverrides] = useState<
    Record<string, string>
  >({})

  const costProfiles = useMemo(
    () => (selectedRace ? buildVariantCostProfiles(selectedRace) : []),
    [selectedRace],
  )

  useEffect(() => {
    if (plansQuery.data?.tiers && !dirty) {
      setDraftTiers(plansQuery.data.tiers)
      if (!tabInitialized) {
        setTab(plansQuery.data.tiers.length > 0 ? "tiers" : "simulator")
        setTabInitialized(true)
      }
    }
  }, [plansQuery.data?.tiers, dirty, tabInitialized])

  const recommendations = useMemo(() => {
    if (!selectedRace) return []
    return computePlanTierRecommendations({
      tiers: draftTiers,
      variants: selectedRace.variants,
      summaries: selectedRace.summaries,
      scenarioWinners: selectedRace.scenarioWinners,
    })
  }, [draftTiers, selectedRace])

  const routingCode = useMemo(
    () => buildRoutingCodeSnippet(recommendations),
    [recommendations],
  )

  const updateTier = (id: string, patch: Partial<PlanTier>) => {
    setDirty(true)
    setDraftTiers((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    )
  }

  const addTier = () => {
    setDirty(true)
    const idx = draftTiers.length + 1
    setDraftTiers((prev) => [
      ...prev,
      {
        id: `tier-${idx}`,
        name: `Custom Tier ${idx}`,
        description: "Custom SaaS plan tier",
        currency: "EUR",
        monthlyPrice: 49,
        vatRatePct: 23,
        expectedQueriesPerMonth: 250,
        targetAiCogsPct: 15,
        minPassRate: 0.8,
        maxP95LatencyMs: 60_000,
        requireZeroDataRetention: false,
        priorityScenarios: ["lookup", "analysis"],
      },
    ])
  }

  const removeTier = (id: string) => {
    setDirty(true)
    setDraftTiers((prev) => prev.filter((t) => t.id !== id))
  }

  const loadStarterTemplate = () => {
    setDirty(true)
    setDraftTiers(defaultPlanTiers("general"))
  }

  const handleSave = () => {
    savePlans.mutate(draftTiers, {
      onSuccess: () => setDirty(false),
    })
  }

  const handleCopyCode = async () => {
    await navigator.clipboard.writeText(routingCode)
    setCopiedCode(true)
    toast.success("Copied TypeScript routing policy")
    setTimeout(() => setCopiedCode(false), 1800)
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-8 sm:px-10 sm:py-10 studio-enter">
      {/* Calm Editorial Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
            Pricing &amp; Unit Economics
          </h2>
          <p className="max-w-xl text-[13.5px] text-muted-foreground">
            Match each subscription tier to the right model, monthly quota, and
            AI margin in{" "}
            <code className="font-mono text-xs text-foreground">
              .evalrace/plans.json
            </code>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {races.length > 0 ? (
            <Select
              value={selectedRace?.id ?? ""}
              onValueChange={onSelectRunId}
            >
              <SelectTrigger className="h-8 w-[220px] font-mono text-xs">
                <SelectValue placeholder="Choose race…" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {races.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.datasetName} · {r.stage} ({r.variants.length}m)
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          ) : null}

          <Button size="sm" variant="outline" onClick={addTier}>
            <Plus data-icon="inline-start" />
            Add Tier
          </Button>
          <Button
            size="sm"
            variant={dirty ? "default" : "outline"}
            disabled={!dirty || savePlans.isPending}
            onClick={handleSave}
          >
            <Save data-icon="inline-start" />
            Save
          </Button>
        </div>
      </div>

      {/* Pixel-Aligned Underline Tabs */}
      <UnderlineTabs
        value={tab}
        onChange={setTab}
        items={[
          { id: "tiers", label: "Plan Tiers", count: draftTiers.length },
          { id: "simulator", label: "Simulator & Pareto" },
          { id: "policy", label: "Routing Code" },
        ]}
      />

      {/* TAB 1: PLAN TIER CARDS (FLAT HAIRLINE SECTIONS — NO NESTED BOXES) */}
      {tab === "tiers" ? (
        draftTiers.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 rounded-3xl border border-dashed border-border bg-card/50 px-6 py-14 text-center">
            <div className="flex flex-col gap-1.5 max-w-md">
              <h3 className="font-display text-base font-semibold text-foreground">
                No pricing tiers configured for this repository
              </h3>
              <p className="text-[13px] leading-relaxed text-muted-foreground">
                EvalRace won&apos;t invent fake subscription tiers. Use{" "}
                <span className="font-medium text-foreground">
                  Simulator &amp; Pareto
                </span>{" "}
                for pure model cost math, or add optional tiers below if you
                want to model product margins.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button size="sm" onClick={() => setTab("simulator")}>
                Open Simulator &amp; Pareto
              </Button>
              <Button size="sm" variant="outline" onClick={addTier}>
                <Plus data-icon="inline-start" />
                Add Tier
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={loadStarterTemplate}
                className="text-muted-foreground hover:text-foreground"
              >
                Load optional SaaS template
              </Button>
            </div>
          </div>
        ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {draftTiers.map((tier) => {
            const rec =
              recommendations.find((r) => r.tier.id === tier.id) ?? null
            const overrideId = tierModelOverrides[tier.id] || "auto"
            const overrideProfile =
              overrideId !== "auto"
                ? (costProfiles.find(
                    (p) => p.summary.variantId === overrideId,
                  ) ?? null)
                : null
            const single = rec?.singleModel ?? null
            const hybrid = rec?.hybridRouter ?? null
            const currSymbol = tier.currency === "EUR" ? "€" : "$"

            const grossMonthlyUsd =
              tier.currency === "EUR"
                ? tier.monthlyPrice * 1.09
                : tier.monthlyPrice
            const netMonthlyUsd =
              tier.vatRatePct > 0
                ? grossMonthlyUsd / (1 + tier.vatRatePct / 100)
                : grossMonthlyUsd
            const monthlyAiBudgetUsd =
              tier.monthlyPrice === 0
                ? (tier.maxCostPerQueryUsd ?? 0.004) *
                  tier.expectedQueriesPerMonth
                : netMonthlyUsd * (tier.targetAiCogsPct / 100)

            const activeCardModel = overrideProfile
              ? (() => {
                  const avgCost = overrideProfile.effectiveAvgCostUsd ?? 0
                  const monthlyAiCost = avgCost * tier.expectedQueriesPerMonth
                  const safeQuota =
                    avgCost > 0
                      ? Math.floor(monthlyAiBudgetUsd / avgCost)
                      : 0
                  const effectiveMarginPct =
                    netMonthlyUsd > 0
                      ? Math.round(
                          ((netMonthlyUsd - monthlyAiCost) / netMonthlyUsd) *
                            1000,
                        ) / 10
                      : null
                  return {
                    variantId: overrideProfile.summary.variantId,
                    variantName: overrideProfile.summary.variantName,
                    modelId: overrideProfile.summary.modelId,
                    passRate: overrideProfile.summary.passRate,
                    qualityScore: overrideProfile.summary.qualityScore,
                    avgCostUsd: overrideProfile.effectiveAvgCostUsd,
                    p95LatencyMs: overrideProfile.summary.p95LatencyMs,
                    monthlyAiCostUsd: monthlyAiCost,
                    maxSafeMonthlyQueries: safeQuota,
                    effectiveMarginPct,
                    gatePassed: overrideProfile.summary.gatePassed,
                    isOverride: true,
                    isPartialCost: overrideProfile.isPartialCost,
                  }
                })()
              : single
                ? {
                    variantId: single.variantId,
                    variantName: single.variantName,
                    modelId: single.modelId,
                    passRate: single.passRate,
                    qualityScore: single.qualityScore,
                    avgCostUsd: single.avgCostUsd,
                    p95LatencyMs: single.p95LatencyMs,
                    monthlyAiCostUsd: single.monthlyAiCostUsd,
                    maxSafeMonthlyQueries: single.maxSafeMonthlyQueries,
                    effectiveMarginPct: single.effectiveMarginPct,
                    gatePassed: !rec?.fallbackUsed,
                    isOverride: false,
                    isPartialCost: false,
                  }
                : null

            const cogsRatioPct =
              activeCardModel && netMonthlyUsd > 0
                ? (activeCardModel.monthlyAiCostUsd / netMonthlyUsd) * 100
                : null

            return (
              <div
                key={tier.id}
                className="flex flex-col justify-between rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(15,15,20,0.02)]"
              >
                {/* Tier Header */}
                <div className="flex items-start justify-between gap-2 border-b border-border/80 px-5 py-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <Input
                      value={tier.name}
                      onChange={(e) =>
                        updateTier(tier.id, { name: e.target.value })
                      }
                      className="h-7 rounded-lg border-transparent bg-transparent px-1 font-display text-[15px] font-semibold hover:border-border focus:border-border"
                    />
                    <span className="px-1 font-mono text-[11px] text-muted-foreground">
                      {tier.monthlyPrice === 0
                        ? `Free · cap ${formatUsd(rec?.maxPerQueryBudgetUsd ?? tier.maxCostPerQueryUsd ?? 0.004)}/req`
                        : `${currSymbol}${tier.monthlyPrice}/mo · AI budget $${monthlyAiBudgetUsd.toFixed(2)}`}
                    </span>
                  </div>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => removeTier(tier.id)}
                    aria-label={`Remove ${tier.name}`}
                  >
                    <Trash2 className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>

                <div className="flex flex-1 flex-col gap-5 p-5">
                  {/* Model Selection & Economics */}
                  <div className="flex flex-col gap-3">
                    {costProfiles.length > 0 ? (
                      <Select
                        value={overrideId}
                        onValueChange={(val) =>
                          setTierModelOverrides((prev) => ({
                            ...prev,
                            [tier.id]: val,
                          }))
                        }
                      >
                        <SelectTrigger className="h-8 rounded-xl text-xs [&>span]:truncate">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="auto">
                              Auto recommended
                            </SelectItem>
                            {costProfiles.map((p) => (
                              <SelectItem
                                key={p.summary.variantId}
                                value={p.summary.variantId}
                              >
                                {p.summary.variantName}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    ) : null}

                    {activeCardModel ? (
                      <div className="flex flex-col gap-3">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {activeCardModel.variantName}
                            </p>
                            <span
                              className={cn(
                                "inline-flex items-center gap-1 text-[11px] font-medium",
                                activeCardModel.gatePassed
                                  ? "text-frontier"
                                  : "text-warning",
                              )}
                            >
                              <span
                                className={cn(
                                  "size-1.5 rounded-full",
                                  activeCardModel.gatePassed
                                    ? "bg-frontier"
                                    : "bg-warning",
                                )}
                              />
                              {activeCardModel.gatePassed
                                ? "Optimal"
                                : "Advisory"}
                            </span>
                          </div>
                          <p className="truncate font-mono text-[10.5px] text-muted-foreground">
                            {activeCardModel.modelId}
                          </p>
                        </div>

                        <div className="grid grid-cols-3 gap-2 border-y border-border/75 py-3 text-xs">
                          <div>
                            <div className="text-[10px] text-muted-foreground">
                              Quality
                            </div>
                            <div className="mt-0.5 font-mono font-semibold tabular-nums">
                              {formatPct(activeCardModel.qualityScore)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-muted-foreground">
                              Cost/req
                            </div>
                            <div className="mt-0.5 font-mono font-semibold tabular-nums">
                              {activeCardModel.isPartialCost ? "~" : ""}
                              {formatUsd(activeCardModel.avgCostUsd)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-muted-foreground">
                              Safe quota
                            </div>
                            <div className="mt-0.5 font-mono font-semibold tabular-nums">
                              {activeCardModel.maxSafeMonthlyQueries.toLocaleString()}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>
                            COGS{" "}
                            <strong className="font-mono font-medium text-foreground">
                              ${activeCardModel.monthlyAiCostUsd.toFixed(2)}/mo
                            </strong>
                          </span>
                          {activeCardModel.effectiveMarginPct !== null ? (
                            <span
                              className={cn(
                                "font-mono font-medium",
                                cogsRatioPct !== null &&
                                  cogsRatioPct > tier.targetAiCogsPct
                                  ? "text-destructive"
                                  : "text-frontier",
                              )}
                            >
                              {activeCardModel.effectiveMarginPct}% margin
                            </span>
                          ) : (
                            <span className="font-mono">
                              p95 {formatMs(activeCardModel.p95LatencyMs)}
                            </span>
                          )}
                        </div>

                        {cogsRatioPct !== null ? (
                          <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className={cn(
                                "h-full rounded-full transition-all duration-300",
                                cogsRatioPct <= tier.targetAiCogsPct
                                  ? "bg-frontier"
                                  : cogsRatioPct <= tier.targetAiCogsPct * 1.5
                                    ? "bg-warning"
                                    : "bg-destructive",
                              )}
                              style={{
                                width: `${Math.min(100, Math.max(4, Math.round((cogsRatioPct / Math.max(1, tier.targetAiCogsPct)) * 100)))}%`,
                              }}
                            />
                          </div>
                        ) : null}

                        {hybrid && hybrid.savingsVsSinglePct > 0 ? (
                          <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-frontier">
                            <TrendingDown className="size-3.5" />
                            Hybrid task routing saves{" "}
                            {hybrid.savingsVsSinglePct}%
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <p className="rounded-xl border border-dashed border-border p-3.5 text-xs text-muted-foreground">
                        Run an evaluation first or select a model above to
                        simulate unit economics.
                      </p>
                    )}
                  </div>

                  {/* Clean Unit-Economics Sliders */}
                  <div className="mt-auto flex flex-col gap-3 border-t border-border/80 pt-4 text-xs">
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">
                          Price ({currSymbol}/mo)
                        </span>
                        <Input
                          type="number"
                          min={0}
                          step={1}
                          value={tier.monthlyPrice}
                          onChange={(e) =>
                            updateTier(tier.id, {
                              monthlyPrice: Math.max(
                                0,
                                Number(e.target.value) || 0,
                              ),
                            })
                          }
                          className="h-8 font-mono text-xs"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">
                          Queries / mo
                        </span>
                        <Input
                          type="number"
                          min={1}
                          step={10}
                          value={tier.expectedQueriesPerMonth}
                          onChange={(e) =>
                            updateTier(tier.id, {
                              expectedQueriesPerMonth: Math.max(
                                1,
                                Number(e.target.value) || 1,
                              ),
                            })
                          }
                          className="h-8 font-mono text-xs"
                        />
                      </label>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-muted-foreground">
                          {tier.monthlyPrice === 0
                            ? "Max cost / query"
                            : "AI COGS cap"}
                        </span>
                        <span className="font-mono font-medium text-foreground">
                          {tier.monthlyPrice === 0
                            ? formatUsd(tier.maxCostPerQueryUsd ?? 0.004)
                            : `${tier.targetAiCogsPct}%`}
                        </span>
                      </div>
                      {tier.monthlyPrice === 0 ? (
                        <input
                          type="range"
                          min={0.001}
                          max={0.02}
                          step={0.0005}
                          value={tier.maxCostPerQueryUsd ?? 0.004}
                          onChange={(e) =>
                            updateTier(tier.id, {
                              maxCostPerQueryUsd: Number(e.target.value),
                            })
                          }
                          className="h-1 w-full accent-primary cursor-pointer"
                        />
                      ) : (
                        <input
                          type="range"
                          min={5}
                          max={40}
                          step={1}
                          value={tier.targetAiCogsPct}
                          onChange={(e) =>
                            updateTier(tier.id, {
                              targetAiCogsPct: Number(e.target.value),
                            })
                          }
                          className="h-1 w-full accent-primary cursor-pointer"
                        />
                      )}
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-muted-foreground">
                          Min pass floor
                        </span>
                        <span className="font-mono font-medium text-foreground">
                          {Math.round(tier.minPassRate * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={Math.round(tier.minPassRate * 100)}
                        onChange={(e) =>
                          updateTier(tier.id, {
                            minPassRate: Number(e.target.value) / 100,
                          })
                        }
                        className="h-1 w-full accent-primary cursor-pointer"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                        <ShieldCheck className="size-3.5" />
                        Require ZDR
                      </span>
                      <Switch
                        checked={tier.requireZeroDataRetention}
                        onCheckedChange={(checked) =>
                          updateTier(tier.id, {
                            requireZeroDataRetention: checked,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
        )
      ) : null}

      {/* TAB 2: COST SIMULATOR & PARETO */}
      {tab === "simulator" ? (
        selectedRace ? (
          <div className="flex flex-col gap-6">
            <ModelCostSimulator
              race={selectedRace}
              tiers={draftTiers}
              selectedVariantId={selectedVariantId}
              onSelectVariant={setSelectedVariantId}
            />
            <ParetoChart
              summaries={selectedRace.summaries}
              variants={selectedRace.variants}
              results={selectedRace.results}
              selectedVariantId={selectedVariantId}
              onSelectVariant={setSelectedVariantId}
            />
          </div>
        ) : (
          <div className="rounded-3xl border border-dashed border-border py-14 text-center text-xs text-muted-foreground">
            Run an evaluation first to unlock the Pareto chart and cost
            simulator.
          </div>
        )
      ) : null}

      {/* TAB 3: PRODUCTION ROUTING CODE */}
      {tab === "policy" ? (
        recommendations.length > 0 ? (
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/80 px-6 py-4">
              <div>
                <h3 className="font-display text-[15px] font-semibold text-foreground">
                  Production TypeScript Routing Policy
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Drop directly into your backend to route each plan tier to its
                  optimal model.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="rounded-full"
                onClick={handleCopyCode}
              >
                {copiedCode ? (
                  <Check data-icon="inline-start" />
                ) : (
                  <Copy data-icon="inline-start" />
                )}
                {copiedCode ? "Copied" : "Copy TypeScript"}
              </Button>
            </div>
            <pre className="max-h-[420px] overflow-auto bg-sidebar/40 p-6 font-mono text-[11.5px] leading-relaxed text-foreground">
              {routingCode}
            </pre>
          </div>
        ) : (
          <div className="rounded-3xl border border-dashed border-border py-14 text-center text-xs text-muted-foreground">
            {draftTiers.length === 0
              ? "No pricing tiers configured. Use Simulator & Pareto for pure model cost math, or add optional tiers to generate a per-tier routing policy."
              : "Run an evaluation first to generate a deployable routing policy."}
          </div>
        )
      ) : null}
    </div>
  )
}
