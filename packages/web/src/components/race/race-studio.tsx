import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Columns2,
  Download,
  ExternalLink,
  Flag,
  Layers,
  PanelRight,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Zap,
} from "lucide-react"

import type { DatasetItem, McpActivityEntry, RaceRun } from "@evalrace/core"

import { AnswerDrawer } from "@/components/drawer/answer-drawer"
import { ComparisonMatrix } from "@/components/race/comparison-matrix"
import { LiveRaceFeed } from "@/components/race/live-race-feed"
import { ParetoChart } from "@/components/race/pareto-chart"
import {
  RaceFlowCanvas,
  buildRaceGraphLayout,
} from "@/components/race/race-graph-layout"
import { Button } from "@/components/ui/button"
import {
  FilterChip,
  FilterDivider,
  FilterSegmented,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnderlineTabs,
} from "@/components/ui/controls"
import { Switch } from "@/components/ui/switch"
import {
  useClearCache,
  usePreflightEstimate,
  usePromoteFinalists,
  useRaceReviews,
  useRaceRun,
  useRaces,
  useStartRace,
  useStopRace,
} from "@/hooks/use-evalrace"
import type { LiveFeedEvent, LiveLaneActivity } from "@/hooks/use-live-events"
import type { ClientEvalRaceConfig } from "@/lib/api"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

export function RaceStudio({
  config,
  datasetName,
  selectedAgentId,
  datasetItems,
  activeRunId,
  onSelectRunId,
  laneActivity,
  liveFeed = [],
  mcpActivity = [],
  sseConnected = true,
  responseCacheCount = 0,
  onOpenPlanStudio,
}: {
  config: ClientEvalRaceConfig
  datasetName?: string
  selectedAgentId?: string
  datasetItems: DatasetItem[]
  activeRunId: string | null
  onSelectRunId: (id: string | null) => void
  laneActivity: Record<string, LiveLaneActivity>
  liveFeed?: LiveFeedEvent[]
  mcpActivity?: McpActivityEntry[]
  sseConnected?: boolean
  responseCacheCount?: number
  onOpenPlanStudio?: () => void
}) {
  const [stage, setStage] = useState<"qualifying" | "full">("qualifying")
  const [trials, setTrials] = useState<number>(1)
  const [useCache, setUseCache] = useState<boolean>(true)
  const [viewMode, setViewMode] = useState<"arena" | "matrix" | "pareto">(
    "arena",
  )
  const [feedOpen, setFeedOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [fullscreen])
  const [budgetUsd, setBudgetUsd] = useState<string>(
    String(config.defaultBudgetUsd ?? 2),
  )
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerScenario, setDrawerScenario] = useState<string | null>(null)
  const [drawerVariant, setDrawerVariant] = useState<string | null>(null)
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null)

  const racesQuery = useRaces()
  const latestRunId = activeRunId ?? racesQuery.data?.races[0]?.id ?? null
  const raceQuery = useRaceRun(latestRunId)
  const activeRace: RaceRun | null = raceQuery.data?.race ?? null
  const reviewsQuery = useRaceReviews(activeRace?.id ?? null)
  const clearCache = useClearCache()

  const estimateQuery = usePreflightEstimate({
    datasetName: config.activeDataset,
    stage,
    trials,
  })

  const startRace = useStartRace((race) => onSelectRunId(race.id))
  const stopRace = useStopRace()
  const promoteFinalists = usePromoteFinalists((race) => onSelectRunId(race.id))

  const openInspector = useCallback(
    (
      scenario: string | null,
      variant: string | null,
      itemId: string | null = null,
    ) => {
      setDrawerScenario(scenario)
      setDrawerVariant(variant)
      setDrawerItemId(itemId)
      setDrawerOpen(true)
    },
    [],
  )

  const { nodes, edges, layoutSignature } = useMemo(
    () =>
      buildRaceGraphLayout({
        activeRace,
        config,
        datasetItems,
        laneActivity,
        liveFeed,
        mcpActivity,
        sseConnected,
        stage,
        estimatedItemCount: estimateQuery.data?.itemCount,
        onInspect: (scenario, variantId, itemId) =>
          openInspector(scenario, variantId, itemId ?? null),
      }),
    [
      activeRace,
      config,
      datasetItems,
      estimateQuery.data?.itemCount,
      laneActivity,
      liveFeed,
      mcpActivity,
      openInspector,
      sseConnected,
      stage,
    ],
  )

  const canPromote = Boolean(
    activeRace &&
      activeRace.stage === "qualifying" &&
      activeRace.status !== "running" &&
      activeRace.summaries.some((s) => s.gatePassed),
  )

  const handleStart = () => {
    const parsedBudget = Number(budgetUsd)
    startRace.mutate({
      ...(selectedAgentId && selectedAgentId !== "all"
        ? { agentId: selectedAgentId }
        : {}),
      datasetName: datasetName || config.activeDataset,
      stage,
      trials,
      budgetUsd:
        Number.isFinite(parsedBudget) && parsedBudget > 0
          ? parsedBudget
          : config.defaultBudgetUsd,
      judgeModelId: config.judgeModelId || null,
      useCache,
    })
  }

  return (
    <div
      className={cn(
        "flex h-full flex-col overflow-hidden bg-background",
        fullscreen && "fixed inset-0 z-50 h-dvh w-screen",
      )}
    >
      {/* Row 1: Pixel-Aligned View Tabs + Run Selector & Primary Actions */}
      <div className="bg-background px-4 pt-2.5 sm:px-8 sm:pt-3">
        <UnderlineTabs
          value={viewMode}
          onChange={setViewMode}
          items={
            activeRace
              ? [
                  { id: "arena", label: "Arena" },
                  { id: "matrix", label: "Matrix" },
                  { id: "pareto", label: "Pareto" },
                ]
              : [{ id: "arena", label: "Arena" }]
          }
          rightSlot={
            <div className="flex flex-wrap items-center gap-2">
              {racesQuery.data && racesQuery.data.races.length > 0 ? (
                <Select
                  value={latestRunId ?? ""}
                  onValueChange={(id) => onSelectRunId(id)}
                >
                  <SelectTrigger className="h-8 w-[180px] font-mono text-xs sm:w-[244px]">
                    <SelectValue placeholder="Select run…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {racesQuery.data.races.slice(0, 12).map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.datasetName} · {r.stage} ({formatUsd(r.spentUsd)})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : null}

              {activeRace ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openInspector(null, null)}
                  >
                    <Columns2 data-icon="inline-start" />
                    Compare
                  </Button>
                  {viewMode === "arena" ? (
                    <Button
                      variant={feedOpen ? "secondary" : "outline"}
                      size="sm"
                      onClick={() => setFeedOpen((v) => !v)}
                    >
                      <PanelRight data-icon="inline-start" />
                      Feed
                    </Button>
                  ) : null}
                  {onOpenPlanStudio ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={onOpenPlanStudio}
                    >
                      <Layers data-icon="inline-start" />
                      Pricing
                    </Button>
                  ) : null}
                  <FilterDivider />
                  <Button variant="ghost" size="icon-sm" asChild>
                    <a
                      href={`/api/races/${encodeURIComponent(activeRace.id)}/export/html`}
                      target="_blank"
                      rel="noreferrer"
                      title="Open HTML snapshot"
                    >
                      <ExternalLink />
                    </a>
                  </Button>
                  <Button variant="ghost" size="icon-sm" asChild>
                    <a
                      href={`/api/races/${encodeURIComponent(activeRace.id)}/export/md`}
                      download
                      title="Download Markdown report"
                    >
                      <Download />
                    </a>
                  </Button>
                </>
              ) : null}

              {activeRace?.status === "running" ? (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => stopRace.mutate(activeRace.id)}
                  disabled={stopRace.isPending}
                >
                  <Square data-icon="inline-start" />
                  Stop
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={handleStart}
                  disabled={startRace.isPending}
                >
                  <Play data-icon="inline-start" />
                  Start Race
                </Button>
              )}
            </div>
          }
        />
      </div>

      {/* Row 2: ElevenLabs Dashboard Key-Value Run Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-sidebar/35 px-4 py-2 sm:gap-2.5 sm:px-8 sm:py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <FilterSegmented
            value={stage}
            onChange={setStage}
            options={[
              { id: "qualifying", label: "Qualifying" },
              { id: "full", label: "Full Suite" },
            ]}
          />

          <FilterChip label="Trials">
            <Select
              value={String(trials)}
              onValueChange={(v) => setTrials(Number(v))}
            >
              <SelectTrigger className="h-full w-[58px] rounded-none border-0 bg-transparent px-1 font-mono text-xs shadow-none hover:bg-transparent focus:ring-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="1">1×</SelectItem>
                  <SelectItem value="2">2×</SelectItem>
                  <SelectItem value="3">3×</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </FilterChip>

          <FilterChip label="Cap">
            <span className="font-mono text-xs text-muted-foreground">$</span>
            <input
              value={budgetUsd}
              onChange={(e) => setBudgetUsd(e.target.value)}
              aria-label="Hard USD budget cap"
              className="w-11 bg-transparent pl-1 font-mono text-xs font-medium text-foreground tabular-nums outline-none"
            />
          </FilterChip>

          <FilterChip label="Cache" icon={<Zap className="size-3" />}>
            <div className="flex items-center gap-2">
              <Switch checked={useCache} onCheckedChange={setUseCache} />
              {responseCacheCount > 0 ? (
                <button
                  type="button"
                  onClick={() => clearCache.mutate()}
                  title="Clear local SHA-256 response cache"
                  className="inline-flex items-center gap-1 border-l border-border/80 pl-2 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                >
                  <RotateCcw className="size-3" />
                  <span>{responseCacheCount}</span>
                </button>
              ) : null}
            </div>
          </FilterChip>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {estimateQuery.data ? (
            <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
              Est.{" "}
              <strong className="font-medium text-foreground">
                {formatUsd(estimateQuery.data.estimate.estimatedUsd)}
              </strong>{" "}
              · {estimateQuery.data.estimate.totalRuns} runs
            </span>
          ) : null}

          {canPromote && activeRace ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                promoteFinalists.mutate({
                  runId: activeRace.id,
                  trials: 2,
                  budgetUsd: Number(budgetUsd) || config.defaultBudgetUsd,
                })
              }
              disabled={promoteFinalists.isPending}
            >
              <Sparkles data-icon="inline-start" />
              Promote 2× Finals
            </Button>
          ) : null}
        </div>
      </div>

      {/* Live Canvas, Matrix, or Pareto View */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden bg-sidebar/25">
        {viewMode === "matrix" && activeRace ? (
          <div className="min-w-0 flex-1 overflow-hidden">
            <ComparisonMatrix
              race={activeRace}
              datasetItems={datasetItems}
              onInspectItem={(itemId) => openInspector(null, null, itemId)}
            />
          </div>
        ) : viewMode === "pareto" && activeRace ? (
          <div className="h-full flex-1 overflow-y-auto">
            <div className="mx-auto max-w-5xl px-6 py-8 sm:px-10">
              <ParetoChart
                summaries={activeRace.summaries}
                variants={activeRace.variants}
                results={activeRace.results}
                onSelectVariant={(variantId) => openInspector(null, variantId)}
              />
            </div>
          </div>
        ) : (
          <>
            <div className="relative min-w-0 flex-1 overflow-hidden">
              <RaceFlowCanvas
                nodes={nodes}
                edges={edges}
                layoutSignature={layoutSignature}
                fitTrigger={feedOpen ? "feed-open" : "feed-closed"}
                isFullscreen={fullscreen}
                onToggleFullscreen={() => setFullscreen((v) => !v)}
                onInspect={(scenario, variantId, itemId) =>
                  openInspector(scenario, variantId, itemId ?? null)
                }
              />
            </div>

            {feedOpen ? (
              <>
                <button
                  type="button"
                  aria-label="Close live feed overlay"
                  onClick={() => setFeedOpen(false)}
                  className="absolute inset-0 z-20 bg-foreground/15 backdrop-blur-[1px] xl:hidden"
                />
                <div className="absolute inset-y-0 right-0 z-30 flex w-[min(90vw,336px)] border-l border-border shadow-2xl xl:static xl:z-auto xl:w-[320px] xl:shrink-0 xl:border-border/80 xl:shadow-none">
                  <LiveRaceFeed
                    activeRace={activeRace}
                    laneActivity={laneActivity}
                    liveFeed={liveFeed}
                    mcpActivity={mcpActivity}
                    harnessName={
                      config.onboarding.connectedHarnessName?.trim() ||
                      "Local Harness"
                    }
                    sseConnected={sseConnected}
                    onInspect={(sc, vid, iid) => {
                      if (window.innerWidth < 1280) setFeedOpen(false)
                      openInspector(sc, vid, iid ?? null)
                    }}
                    onClose={() => setFeedOpen(false)}
                  />
                </div>
              </>
            ) : null}
          </>
        )}
      </div>

      {/* Quiet Docked Telemetry Footer */}
      {activeRace ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 bg-background px-4 py-2 text-xs sm:gap-3 sm:px-8 sm:py-2.5">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <Flag className="size-3.5 text-muted-foreground" />
              {activeRace.datasetName} ({activeRace.stage})
            </span>
            <span className="text-border">·</span>
            <span className="font-mono tabular-nums text-muted-foreground">
              <strong className="font-medium text-foreground">
                {formatUsd(activeRace.spentUsd)}
              </strong>{" "}
              / {formatUsd(activeRace.budgetUsd, 2)}
            </span>
            {activeRace.summaries[0]?.itemsCompleted ? (
              <>
                <span className="hidden text-border sm:inline">·</span>
                <span className="hidden font-medium text-frontier sm:inline">
                  Leader: {activeRace.summaries[0].variantName} (
                  {formatPct(activeRace.summaries[0].qualityScore)} ·{" "}
                  {formatMs(activeRace.summaries[0].p50LatencyMs)})
                </span>
              </>
            ) : null}
          </div>
          <div className="hidden items-center gap-3 text-muted-foreground md:flex">
            <span className="text-[11px]">
              Click any node to inspect responses &amp; tool calls
            </span>
            {reviewsQuery.data &&
            reviewsQuery.data.calibration.totalReviewed > 0 ? (
              <>
                <span className="text-border">·</span>
                <button
                  type="button"
                  onClick={() => openInspector(null, null)}
                  className="font-mono text-[11px] text-foreground underline-offset-2 hover:underline cursor-pointer"
                >
                  κ={reviewsQuery.data.calibration.cohensKappa ?? "—"} (
                  {reviewsQuery.data.calibration.totalReviewed})
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <AnswerDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        race={activeRace}
        datasetItems={datasetItems}
        initialScenarioFilter={drawerScenario}
        initialVariantFilter={drawerVariant}
        initialItemId={drawerItemId}
      />
    </div>
  )
}
