import { useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Flag,
  GitBranch,
  Lock,
  Sparkles,
} from "lucide-react"
import { toast } from "sonner"

import type { AgentTarget, DatasetItem, PlanTier, RaceRun } from "@evalrace/core"
import { computeDecisionBrief } from "@evalrace/core/brief"
import {
  buildRoutingCodeSnippet,
  computePlanTierRecommendations,
} from "@evalrace/core/plans"

import { ReportFollowUpsCard } from "@/components/brief/report-followups-card"
import { RaceDumbbellCard } from "@/components/charts/dumbbell-comparison-card"
import { ScenarioRadarCard } from "@/components/charts/scenario-radar-card"
import { AnswerDrawer } from "@/components/drawer/answer-drawer"
import { buildVariantCostProfiles } from "@/components/plans/model-cost-simulator"
import { ModelLeaderboardTable } from "@/components/race/model-leaderboard-table"
import { ParetoChart } from "@/components/race/pareto-chart"
import { SingleRunWinnerFlow } from "@/components/race/winner-flow-graph"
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
import {
  usePromoteFinalists,
  useRaceReviews,
  useRaces,
} from "@/hooks/use-evalrace"
import { cn, formatMs, formatPct, formatUsd, runMatchesAgent } from "@/lib/utils"

type DashboardLens = "summary" | "winners" | "analytics" | "next"

type Props = {
  datasetItems: DatasetItem[]
  plans: PlanTier[]
  agents?: AgentTarget[]
  selectedAgentId?: string
  onSelectAgentId?: (id: string) => void
  pendingProposalCount: number
  activeRunId: string | null
  tenantId?: string
  projectId?: string
  mcpUrl?: string
  onSelectRunId: (id: string) => void
  onOpenWizard?: () => void
  onNavigate: (
    tab:
      | "brief"
      | "experiments"
      | "library"
      | "race"
      | "evolution"
      | "plans"
      | "approvals"
      | "onboarding"
      | "datasets"
      | "racers"
      | "settings",
  ) => void
}

export function DecisionBriefStudio({
  datasetItems,
  plans,
  agents = [],
  selectedAgentId = "all",
  onSelectAgentId,
  pendingProposalCount,
  activeRunId,
  tenantId = "local",
  projectId = "workspace",
  mcpUrl,
  onSelectRunId,
  onOpenWizard,
  onNavigate,
}: Props) {
  const racesQuery = useRaces()
  const allRaces = racesQuery.data?.races ?? []
  const races = useMemo(
    () => allRaces.filter((r) => runMatchesAgent(r, selectedAgentId, agents)),
    [allRaces, selectedAgentId, agents],
  )
  const activeAgent =
    selectedAgentId !== "all"
      ? (agents.find((a) => a.id === selectedAgentId) ?? null)
      : null
  const showAgentFleet = agents.length >= 2 && selectedAgentId === "all"
  const selectedRace: RaceRun | null =
    races.find((r) => r.id === activeRunId) ?? races[0] ?? null

  const reviewsQuery = useRaceReviews(selectedRace?.id ?? null)
  const promoteFinalists = usePromoteFinalists((race) => {
    onSelectRunId(race.id)
    onNavigate("race")
  })

  const [lens, setLens] = useState<DashboardLens>("summary")
  const [showCaveats, setShowCaveats] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null)
  const [drawerVariantId, setDrawerVariantId] = useState<string | null>(null)
  const [drawerScenario, setDrawerScenario] = useState<string | null>(null)
  const [copiedPolicy, setCopiedPolicy] = useState(false)

  const recommendations = useMemo(() => {
    if (!selectedRace) return []
    return computePlanTierRecommendations({
      tiers: plans,
      variants: selectedRace.variants,
      summaries: selectedRace.summaries,
      scenarioWinners: selectedRace.scenarioWinners,
    })
  }, [plans, selectedRace])

  const brief = useMemo(() => {
    if (!selectedRace) return null
    return computeDecisionBrief({
      run: selectedRace,
      datasetItems,
      reviews: reviewsQuery.data?.reviews ?? [],
      recommendations,
    })
  }, [selectedRace, datasetItems, reviewsQuery.data?.reviews, recommendations])

  const routingCode = useMemo(() => {
    if (!selectedRace || !brief) return ""
    return buildRoutingCodeSnippet(recommendations, {
      runId: selectedRace.id,
      datasetName: selectedRace.datasetName,
      gitCommit: selectedRace.reproducibility?.gitCommit ?? null,
      datasetHash: selectedRace.reproducibility?.datasetHash ?? null,
      confidence: brief.confidence,
    })
  }, [selectedRace, brief, recommendations])

  const keyStats = useMemo(() => {
    if (!selectedRace) return null
    const completed = selectedRace.summaries.filter((s) => s.itemsCompleted > 0)
    const ranked = [...completed].sort((a, b) => {
      if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
      return b.qualityScore - a.qualityScore || b.passRate - a.passRate
    })
    const top = ranked[0] ?? null
    const costMap = new Map(
      buildVariantCostProfiles(selectedRace).map((p) => [
        p.summary.variantId,
        p.effectiveAvgCostUsd,
      ]),
    )
    const topCost = top
      ? (costMap.get(top.variantId) ?? top.avgCostUsd)
      : null
    const passedGateCount = completed.filter((s) => s.gatePassed).length
    return {
      top,
      topCost,
      passedGateCount,
      totalModels: selectedRace.summaries.length,
    }
  }, [selectedRace])

  const handleCopyPolicy = async () => {
    if (!routingCode) return
    await navigator.clipboard.writeText(routingCode)
    setCopiedPolicy(true)
    toast.success("Copied TypeScript routing policy")
    setTimeout(() => setCopiedPolicy(false), 1800)
  }

  const openExample = (itemId: string) => {
    setDrawerVariantId(null)
    setDrawerScenario(null)
    setDrawerItemId(itemId)
    setDrawerOpen(true)
  }

  if (!selectedRace || !brief) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-12 sm:px-8 sm:py-20 studio-enter">
        <div className="flex flex-col gap-3">
          {activeAgent ? (
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground">
              <Bot className="size-3.5 text-muted-foreground" />
              {activeAgent.name}
            </span>
          ) : null}
          <h2 className="font-display text-3xl font-semibold tracking-tight text-foreground">
            {activeAgent
              ? `No experiments for ${activeAgent.name} yet`
              : "Find the right model for your agent"}
          </h2>
          <p className="max-w-lg text-[15px] leading-relaxed text-muted-foreground">
            {activeAgent
              ? activeAgent.description ||
                "Start a guided evaluation scoped to this agent to compare models and track quality."
              : "Connect your coding agent over local MCP to stage a tailored evaluation plan, or launch a quick race to generate a clear decision brief."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button
            size="lg"
            onClick={() =>
              onOpenWizard ? onOpenWizard() : onNavigate("onboarding")
            }
          >
            Start Guided Evaluation
            <ArrowRight data-icon="inline-end" />
          </Button>
          {activeAgent && onSelectAgentId ? (
            <Button
              size="lg"
              variant="outline"
              onClick={() => onSelectAgentId("all")}
            >
              View All Agents
            </Button>
          ) : (
            <Button
              size="lg"
              variant="outline"
              onClick={() => onNavigate("race")}
            >
              Open Live Arena
            </Button>
          )}
        </div>
      </div>
    )
  }

  const confidenceLabel =
    brief.confidence === "high"
      ? "High confidence"
      : brief.confidence === "moderate"
        ? "Moderate confidence"
        : brief.confidence === "low"
          ? "Low confidence"
          : "Directional result"

  const confidenceDot =
    brief.confidence === "high"
      ? "bg-frontier"
      : brief.confidence === "moderate"
        ? "bg-live"
        : "bg-warning"

  const calibration = reviewsQuery.data?.calibration ?? null

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-8 sm:px-10 sm:py-10 studio-enter">
      {/* Quiet Multi-Agent Fleet Strip (only when 2+ agents exist and viewing All Agents) */}
      {showAgentFleet ? (
        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(15,15,20,0.02)]">
          <div className="flex items-center justify-between border-b border-border/80 px-5 py-3">
            <div className="flex items-center gap-2">
              <Bot className="size-3.5 text-muted-foreground" />
              <span className="font-display text-[13.5px] font-semibold text-foreground">
                Agents in this repository
              </span>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {agents.length}
              </span>
            </div>
            <span className="text-[11px] text-muted-foreground">
              Click an agent to scope Overview, Questions &amp; Experiments
            </span>
          </div>
          <div className="divide-y divide-border/70">
            {agents.map((ag) => {
              const agRuns = allRaces.filter((r) =>
                runMatchesAgent(r, ag.id, agents),
              )
              const latest = agRuns[0] ?? null
              const best = latest
                ? ([...latest.summaries]
                    .filter((s) => s.itemsCompleted > 0)
                    .sort((a, b) => {
                      if (a.gatePassed !== b.gatePassed) {
                        return a.gatePassed ? -1 : 1
                      }
                      return b.qualityScore - a.qualityScore
                    })[0] ?? null)
                : null

              return (
                <div
                  key={ag.id}
                  onClick={() => onSelectAgentId?.(ag.id)}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs transition-colors hover:bg-sidebar/45 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">
                        {ag.name}
                      </span>
                      {ag.datasetName ? (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {ag.datasetName}
                        </span>
                      ) : null}
                    </div>
                    {ag.description || ag.entrypoint ? (
                      <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                        {ag.description || ag.entrypoint}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-4">
                    {best ? (
                      <div className="flex items-center gap-2 font-mono text-[11.5px] tabular-nums">
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            best.gatePassed ? "bg-frontier" : "bg-destructive",
                          )}
                        />
                        <span className="max-w-[140px] truncate font-sans font-medium text-foreground">
                          {best.variantName}
                        </span>
                        <span className="text-muted-foreground">
                          {formatPct(best.qualityScore)}
                        </span>
                      </div>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        No runs yet
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {agRuns.length} run{agRuns.length === 1 ? "" : "s"}
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      Focus
                      <ArrowRight className="size-3" />
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      {/* Quiet HITL Approval Strip (only when pending) */}
      {pendingProposalCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning-border bg-warning-soft/60 px-5 py-3 text-xs">
          <span className="inline-flex items-center gap-2 text-foreground">
            <span className="size-1.5 rounded-full bg-warning" />
            <span>
              <strong>{pendingProposalCount}</strong> agent proposal
              {pendingProposalCount === 1 ? "" : "s"} waiting for review before
              writing to <code className="font-mono">.evalrace/</code>.
            </span>
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-full bg-card px-3 text-xs"
            onClick={() => onNavigate("approvals")}
          >
            Review
            <ArrowRight data-icon="inline-end" />
          </Button>
        </div>
      ) : null}

      {/* Editorial Decision Header (ElevenLabs clarity — no heavy card box!) */}
      <section className="flex flex-col gap-5">
        {/* Top Meta & Actions Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <span className={cn("size-2 rounded-full", confidenceDot)} />
              {confidenceLabel}
            </span>
            <span className="text-border">·</span>
            {races.length > 1 ? (
              <Select value={selectedRace.id} onValueChange={onSelectRunId}>
                <SelectTrigger className="h-8 w-full max-w-[220px] font-mono text-xs sm:w-[200px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {races.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.datasetName} · {r.stage} ({r.itemIds.length}q)
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : (
              <span className="font-mono text-muted-foreground">
                {selectedRace.datasetName} · {selectedRace.stage}
              </span>
            )}
            <span className="text-border">·</span>
            <span className="font-mono text-muted-foreground tabular-nums">
              {brief.sampleSize} prompts × {brief.trials}
            </span>
            <span className="text-border">·</span>
            <span className="font-mono text-muted-foreground tabular-nums">
              {formatUsd(selectedRace.spentUsd)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="text-xs"
              asChild
            >
              <a
                href={`/api/races/${encodeURIComponent(selectedRace.id)}/export/html`}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink data-icon="inline-start" />
                HTML Report
              </a>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-xs"
              onClick={() => onNavigate("race")}
            >
              <Flag data-icon="inline-start" />
              Live Arena
            </Button>
            {brief.isInconclusive &&
            selectedRace.summaries.some((s) => s.gatePassed) ? (
              <Button
                size="sm"
                variant="outline"
                className="text-xs"
                disabled={promoteFinalists.isPending}
                onClick={() =>
                  promoteFinalists.mutate({
                    runId: selectedRace.id,
                    trials: 2,
                    budgetUsd: selectedRace.budgetUsd,
                  })
                }
              >
                <Sparkles data-icon="inline-start" />
                Run 2× Finals
              </Button>
            ) : null}
            <Button size="sm" onClick={handleCopyPolicy}>
              {copiedPolicy ? (
                <Check data-icon="inline-start" />
              ) : (
                <Copy data-icon="inline-start" />
              )}
              {copiedPolicy ? "Copied" : "Copy Routing Policy"}
            </Button>
          </div>
        </div>

        {/* Verdict Headline & Plain-English Summary */}
        <div className="flex flex-col gap-2">
          <h2 className="font-display text-2xl font-semibold leading-snug tracking-tight text-foreground sm:text-[28px]">
            {brief.headline}
          </h2>
          <p className="max-w-2xl text-[14.5px] leading-relaxed text-muted-foreground">
            {brief.summary}
          </p>
        </div>

        {/* Honest Caveats Disclosure (quiet until expanded) */}
        {brief.inconclusiveReasons.length > 0 ? (
          <div>
            <button
              type="button"
              onClick={() => setShowCaveats((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-warning transition-opacity hover:opacity-80 cursor-pointer"
            >
              <AlertTriangle className="size-3.5" />
              <span>
                {brief.inconclusiveReasons.length} caveat
                {brief.inconclusiveReasons.length === 1 ? "" : "s"} before
                shipping
              </span>
              {showCaveats ? (
                <ChevronDown className="size-3.5" />
              ) : (
                <ChevronRight className="size-3.5" />
              )}
            </button>
            {showCaveats ? (
              <ul className="mt-2.5 grid grid-cols-1 gap-2 rounded-2xl border border-warning-border bg-warning-soft/45 px-5 py-4 text-xs leading-relaxed text-foreground/85 md:grid-cols-2">
                {brief.inconclusiveReasons.map((reason, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1.5 size-1 shrink-0 rounded-full bg-warning" />
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Clean Vercel-Style 3-Metric Summary Strip */}
      {keyStats?.top ? (
        <div className="grid grid-cols-1 divide-y divide-border/80 rounded-2xl border border-border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <button
            type="button"
            onClick={() => {
              setDrawerItemId(null)
              setDrawerScenario(null)
              setDrawerVariantId(keyStats.top!.variantId)
              setDrawerOpen(true)
            }}
            className="flex flex-col gap-1 px-6 py-4.5 text-left transition-colors hover:bg-sidebar/40 cursor-pointer"
          >
            <span className="text-[11px] text-muted-foreground">
              Leading model
            </span>
            <span className="truncate text-[15px] font-semibold text-foreground">
              {keyStats.top.variantName}
            </span>
            <span className="font-mono text-xs text-frontier tabular-nums">
              {formatPct(keyStats.top.qualityScore)} quality ·{" "}
              {keyStats.top.passedCount}/{keyStats.top.itemsCompleted} passed
            </span>
          </button>

          <div className="flex flex-col gap-1 px-6 py-4.5">
            <span className="text-[11px] text-muted-foreground">
              Leader cost &amp; speed
            </span>
            <span className="font-mono text-[15px] font-semibold text-foreground tabular-nums">
              {keyStats.topCost !== null
                ? `${formatUsd(keyStats.topCost)}/req`
                : "—"}
            </span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {keyStats.top.p50LatencyMs > 0
                ? `${formatMs(keyStats.top.p50LatencyMs)} median latency`
                : "Latency pending"}
            </span>
          </div>

          <div className="flex flex-col gap-1 px-6 py-4.5">
            <span className="text-[11px] text-muted-foreground">
              Safety gates &amp; privacy
            </span>
            <span className="font-mono text-[15px] font-semibold text-foreground tabular-nums">
              {keyStats.passedGateCount}/{keyStats.totalModels} passed
            </span>
            <span className="text-xs text-muted-foreground">
              {brief.privacySummary.zdrVariants.length}/
              {selectedRace.variants.length} ZDR ·{" "}
              {brief.privacySummary.providersContacted.join(", ") || "Local"}
            </span>
          </div>
        </div>
      ) : null}

      {/* Pixel-Aligned Underline View Tabs — One Focused Lens at a Time */}
      <UnderlineTabs
        value={lens}
        onChange={setLens}
        items={[
          { id: "summary", label: "Summary" },
          { id: "winners", label: "Winner Map" },
          { id: "analytics", label: "Charts" },
          { id: "next", label: "Pricing & Next Runs" },
        ]}
      />

      {/* ==================== LENS 1: SUMMARY (CLEAN, SCANNABLE DEFAULT) ==================== */}
      {lens === "summary" ? (
        <div className="flex flex-col gap-8">
          {/* Interactive Model Standings */}
          <ModelLeaderboardTable
            race={selectedRace}
            onSelectVariant={(variantId) => {
              setDrawerItemId(null)
              setDrawerScenario(null)
              setDrawerVariantId(variantId)
              setDrawerOpen(true)
            }}
          />

          {/* Concrete Verified Evidence Pair */}
          {brief.bestExample || brief.notableFailure ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {brief.bestExample ? (
                <button
                  type="button"
                  onClick={() => openExample(brief.bestExample!.itemId)}
                  className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-5 text-left transition-all hover:border-frontier-border cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-frontier">
                      <span className="size-1.5 rounded-full bg-frontier" />
                      Best verified answer · {brief.bestExample.variantName}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {formatMs(brief.bestExample.latencyMs)} ·{" "}
                      {formatPct(brief.bestExample.qualityScore)}
                    </span>
                  </div>
                  <p className="text-[13px] font-medium text-foreground">
                    {brief.bestExample.promptPreview}
                  </p>
                  <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                    {brief.bestExample.answerPreview}
                  </p>
                </button>
              ) : null}

              {brief.notableFailure ? (
                <button
                  type="button"
                  onClick={() => openExample(brief.notableFailure!.itemId)}
                  className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-5 text-left transition-all hover:border-destructive-border cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-destructive">
                      <span className="size-1.5 rounded-full bg-destructive" />
                      Notable failure · {brief.notableFailure.variantName}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Compare side-by-side →
                    </span>
                  </div>
                  <p className="text-[13px] font-medium text-foreground">
                    {brief.notableFailure.promptPreview}
                  </p>
                  <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                    {brief.notableFailure.answerPreview}
                  </p>
                  <span className="text-[11.5px] text-destructive">
                    {brief.notableFailure.reason}
                  </span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Clean Borderless 3-Column Takeaways (Space & Hairlines — No Heavy Card Grid) */}
          <div className="grid grid-cols-1 gap-8 border-t border-border pt-7 lg:grid-cols-3">
            <div className="flex flex-col gap-3">
              <h3 className="text-xs font-medium text-foreground">
                What improved
              </h3>
              <ul className="flex flex-col gap-2 text-[13px] leading-relaxed text-muted-foreground">
                {brief.whatImproved.map((line, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-frontier" />
                    <span className="text-foreground/85">{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col gap-3">
              <h3 className="text-xs font-medium text-foreground">
                Risks &amp; trade-offs
              </h3>
              {brief.whatRegressed.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">
                  No safety failures or regressions observed on this run.
                </p>
              ) : (
                <ul className="flex flex-col gap-2 text-[13px] leading-relaxed text-muted-foreground">
                  {brief.whatRegressed.map((line, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-2 size-1.5 shrink-0 rounded-full bg-destructive" />
                      <span className="text-foreground/85">{line}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-col gap-3">
              <h3 className="text-xs font-medium text-foreground">
                Remaining gaps
              </h3>
              {brief.whatRemainsUntested.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">
                  Full coverage across refusal and adversarial checks.
                </p>
              ) : (
                <ul className="flex flex-col gap-2 text-[13px] leading-relaxed text-muted-foreground">
                  {brief.whatRemainsUntested.map((line, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <span className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
                      <span className="text-foreground/85">{line}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Minimal Reproducibility & Privacy Audit Footer */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5 font-mono text-[11px] text-muted-foreground">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="size-3" />
                {brief.privacySummary.providersContacted.join(", ") || "Local"}
              </span>
              {calibration && calibration.totalReviewed > 0 ? (
                <span>
                  Judge κ={calibration.cohensKappa ?? "—"} (
                  {calibration.kappaLabel})
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-4">
              {selectedRace.reproducibility?.gitCommit ? (
                <span className="inline-flex items-center gap-1">
                  <GitBranch className="size-3" />
                  {selectedRace.reproducibility.gitCommit}
                </span>
              ) : null}
              {selectedRace.reproducibility?.datasetHash ? (
                <span>suite:{selectedRace.reproducibility.datasetHash}</span>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* ==================== LENS 2: WINNER MAP ==================== */}
      {lens === "winners" ? (
        <SingleRunWinnerFlow
          race={selectedRace}
          onInspectScenario={(scenario) => {
            setDrawerItemId(null)
            setDrawerVariantId(null)
            setDrawerScenario(scenario)
            setDrawerOpen(true)
          }}
          onInspectVariant={(variantId) => {
            setDrawerItemId(null)
            setDrawerScenario(null)
            setDrawerVariantId(variantId)
            setDrawerOpen(true)
          }}
        />
      ) : null}

      {/* ==================== LENS 3: CHARTS ==================== */}
      {lens === "analytics" ? (
        <div className="flex flex-col gap-6">
          <ParetoChart
            summaries={selectedRace.summaries}
            variants={selectedRace.variants}
            results={selectedRace.results}
            onSelectVariant={(variantId) => {
              setDrawerItemId(null)
              setDrawerScenario(null)
              setDrawerVariantId(variantId)
              setDrawerOpen(true)
            }}
          />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <RaceDumbbellCard
                race={selectedRace}
                onInspectVariant={(variantId) => {
                  setDrawerItemId(null)
                  setDrawerScenario(null)
                  setDrawerVariantId(variantId)
                  setDrawerOpen(true)
                }}
              />
            </div>
            <div className="lg:col-span-5">
              <ScenarioRadarCard
                race={selectedRace}
                onSelectVariant={(variantId) => {
                  setDrawerItemId(null)
                  setDrawerScenario(null)
                  setDrawerVariantId(variantId)
                  setDrawerOpen(true)
                }}
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* ==================== LENS 4: PRICING & NEXT RUNS ==================== */}
      {lens === "next" ? (
        <div className="flex flex-col gap-8">
          {recommendations.length > 0 ? (
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">
                  Suggested model per plan tier
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigate("plans")}
                  className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                >
                  Open full Pricing Studio →
                </button>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {recommendations.map((rec) => (
                  <div
                    key={rec.tier.id}
                    className="flex flex-col justify-between gap-3.5 rounded-2xl border border-border bg-card p-5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-foreground">
                        {rec.tier.name}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {rec.tier.monthlyPrice === 0
                          ? "Free"
                          : `${rec.tier.currency === "EUR" ? "€" : "$"}${rec.tier.monthlyPrice}/mo`}
                      </span>
                    </div>
                    {rec.singleModel ? (
                      <>
                        <div>
                          <div className="text-sm font-semibold text-foreground">
                            {rec.singleModel.variantName}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                            {rec.singleModel.modelId}
                          </div>
                        </div>
                        <div className="flex items-center justify-between border-t border-border/80 pt-3 font-mono text-xs tabular-nums">
                          <span className="text-muted-foreground">
                            {formatUsd(rec.singleModel.avgCostUsd)}/req
                          </span>
                          <span className="font-medium text-frontier">
                            up to{" "}
                            {rec.singleModel.maxSafeMonthlyQueries.toLocaleString()}
                            /mo
                          </span>
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No safe pick yet
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <ReportFollowUpsCard
            race={selectedRace}
            tenantId={tenantId}
            projectId={projectId}
            mcpUrl={mcpUrl}
            runningFinals={promoteFinalists.isPending}
            onRunFinals={() =>
              promoteFinalists.mutate({
                runId: selectedRace.id,
                trials: 2,
                budgetUsd: selectedRace.budgetUsd,
              })
            }
            onOpenRacers={() => onNavigate("racers")}
          />
        </div>
      ) : null}

      <AnswerDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        race={selectedRace}
        datasetItems={datasetItems}
        initialItemId={drawerItemId}
        initialVariantFilter={drawerVariantId}
        initialScenarioFilter={drawerScenario}
      />
    </div>
  )
}
