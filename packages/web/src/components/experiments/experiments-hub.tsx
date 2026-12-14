import { useMemo, useState } from "react"
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  ChevronRight,
  Crown,
  FileText,
  FlaskConical,
  GitCommitHorizontal,
  GitCompareArrows,
  Layers,
  Play,
} from "lucide-react"

import type { AgentTarget, DatasetItem, RaceRun } from "@evalrace/core"

import { AnswerDrawer } from "@/components/drawer/answer-drawer"
import { buildVariantCostProfiles } from "@/components/plans/model-cost-simulator"
import { ModelLeaderboardTable } from "@/components/race/model-leaderboard-table"
import {
  CompareRunsWinnerFlow,
  SingleRunWinnerFlow,
} from "@/components/race/winner-flow-graph"
import { Button } from "@/components/ui/button"
import {
  FilterChip,
  FilterSearch,
  FilterSegmented,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnderlineTabs,
} from "@/components/ui/controls"
import { useRaces } from "@/hooks/use-evalrace"
import {
  cn,
  formatMs,
  formatPct,
  formatUsd,
  relativeTime,
  resolveRunAgentName,
  runMatchesAgent,
} from "@/lib/utils"

type StatusFilter = "all" | "completed" | "running" | "adapter" | "direct"
type SortOption = "newest" | "quality" | "spend"

function topSummary(run: RaceRun) {
  return (
    [...run.summaries]
      .filter((s) => s.itemsCompleted > 0)
      .sort((a, b) => {
        if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
        return b.qualityScore - a.qualityScore || b.passRate - a.passRate
      })[0] ?? null
  )
}

function shortLabel(name: string): string {
  const clean = name.replace(/\s*\([^)]*\)\s*/g, " ").trim()
  return clean.length > 26 ? `${clean.slice(0, 25)}…` : clean
}

export function ExperimentsHub({
  tenantId,
  projectId,
  datasetItems,
  agents = [],
  selectedAgentId = "all",
  onSelectAgentId,
  selectedRunId,
  compareMode = false,
  onSelectRunId,
  onOpenCompare,
  onBackToList,
  onOpenArena,
  onOpenLibraryFile,
  onOpenPricing,
  onOpenWizard,
}: {
  tenantId: string
  projectId: string
  datasetItems: DatasetItem[]
  agents?: AgentTarget[]
  selectedAgentId?: string
  onSelectAgentId?: (id: string) => void
  selectedRunId: string | null
  compareMode?: boolean
  onSelectRunId: (id: string) => void
  onOpenCompare: () => void
  onBackToList: () => void
  onOpenArena: (runId: string) => void
  onOpenLibraryFile: (relPath: string) => void
  onOpenPricing: (runId: string) => void
  onOpenWizard: () => void
}) {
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

  // List filter & sort state
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [datasetFilter, setDatasetFilter] = useState<string>("all")
  const [sortBy, setSortBy] = useState<SortOption>("newest")
  const [compareSelection, setCompareSelection] = useState<string[]>([])

  // Detail & compare state
  const [detailTab, setDetailTab] = useState<"standings" | "map">("standings")
  const [runAId, setRunAId] = useState<string>("")
  const [runBId, setRunBId] = useState<string>("")

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerScenario, setDrawerScenario] = useState<string | null>(null)
  const [drawerVariant, setDrawerVariant] = useState<string | null>(null)

  const selectedRun: RaceRun | null = selectedRunId
    ? (races.find((r) => r.id === selectedRunId) ?? null)
    : null

  const uniqueDatasets = useMemo(
    () => Array.from(new Set(races.map((r) => r.datasetName))).sort(),
    [races],
  )

  const filteredRaces = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = races.filter((run) => {
      if (datasetFilter !== "all" && run.datasetName !== datasetFilter) {
        return false
      }
      if (statusFilter === "completed" && run.status !== "completed") {
        return false
      }
      if (statusFilter === "running" && run.status !== "running") {
        return false
      }
      const isAdapter = run.reproducibility?.executionMode === "adapter"
      if (statusFilter === "adapter" && !isAdapter) return false
      if (statusFilter === "direct" && isAdapter) return false

      if (q) {
        const top = topSummary(run)
        const haystack = [
          run.id,
          run.datasetName,
          run.stage,
          run.reproducibility?.gitCommit ?? "",
          top?.variantName ?? "",
          ...run.variants.map((v) => `${v.name} ${v.modelId}`),
        ]
          .join(" ")
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })

    return [...list].sort((a, b) => {
      if (sortBy === "quality") {
        const qa = topSummary(a)?.qualityScore ?? -1
        const qb = topSummary(b)?.qualityScore ?? -1
        return qb - qa
      }
      if (sortBy === "spend") {
        return a.spentUsd - b.spentUsd
      }
      return b.createdAt.localeCompare(a.createdAt)
    })
  }, [races, search, statusFilter, datasetFilter, sortBy])

  const effectiveRunB = useMemo(
    () => races.find((r) => r.id === runBId) ?? races[0] ?? null,
    [races, runBId],
  )
  const effectiveRunA = useMemo(
    () =>
      races.find((r) => r.id === runAId && r.id !== effectiveRunB?.id) ??
      races.find((r) => r.id !== effectiveRunB?.id) ??
      races[0] ??
      null,
    [races, runAId, effectiveRunB?.id],
  )

  const toggleComparePick = (id: string) => {
    setCompareSelection((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= 2) return [prev[1], id]
      return [...prev, id]
    })
  }

  const handleLaunchCompareSelected = () => {
    if (compareSelection.length === 2) {
      setRunAId(compareSelection[0])
      setRunBId(compareSelection[1])
      setCompareSelection([])
    }
    onOpenCompare()
  }

  const openInspector = (scenario: string | null, variantId: string | null) => {
    setDrawerScenario(scenario)
    setDrawerVariant(variantId)
    setDrawerOpen(true)
  }

  // ==================== COMPARE 2 RUNS VIEW (/experiments/compare) ====================
  if (compareMode) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-8 sm:px-10 sm:py-10 studio-enter">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onBackToList}
              className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
            >
              <ArrowLeft className="size-3.5" />
              All experiments
            </button>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
              Compare Experiments
            </h2>
          </div>

          <Button size="sm" className="rounded-full px-4" onClick={onOpenWizard}>
            <Play data-icon="inline-start" />
            New Experiment
          </Button>
        </div>

        {races.length < 2 ? (
          <div className="flex flex-col items-center gap-4 rounded-3xl border border-dashed border-border py-16 text-center">
            <GitCompareArrows className="size-6 text-muted-foreground/50" />
            <div className="flex flex-col gap-1">
              <h3 className="font-display text-base font-medium text-foreground">
                Run a second experiment to compare side-by-side
              </h3>
              <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                You currently have {races.length} saved experiment
                {races.length === 1 ? "" : "s"}. Run another to compare model
                leaders and cost changes across runs.
              </p>
            </div>
            <div className="flex items-center gap-2.5 pt-1">
              <Button
                size="sm"
                variant="outline"
                className="rounded-full"
                onClick={onBackToList}
              >
                Back to Experiments
              </Button>
              <Button
                size="sm"
                className="rounded-full px-4"
                onClick={onOpenWizard}
              >
                <Play data-icon="inline-start" />
                Start New Run
              </Button>
            </div>
          </div>
        ) : effectiveRunA && effectiveRunB ? (
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-1 gap-4 rounded-2xl border border-border bg-card p-5 md:grid-cols-2">
              <div className="flex flex-col gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                  <span className="size-2 rounded-full bg-live" />
                  Baseline Run (A)
                </span>
                <Select
                  value={effectiveRunA.id}
                  onValueChange={(id) => setRunAId(id)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {races.map((r) => {
                        const top = topSummary(r)
                        return (
                          <SelectItem key={r.id} value={r.id}>
                            {r.datasetName} ({r.stage}) ·{" "}
                            {top ? shortLabel(top.variantName) : "Pending"} ·{" "}
                            {relativeTime(r.createdAt)}
                          </SelectItem>
                        )
                      })}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                  <span className="size-2 rounded-full bg-frontier" />
                  Challenger Run (B)
                </span>
                <Select
                  value={effectiveRunB.id}
                  onValueChange={(id) => setRunBId(id)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {races.map((r) => {
                        const top = topSummary(r)
                        return (
                          <SelectItem key={r.id} value={r.id}>
                            {r.datasetName} ({r.stage}) ·{" "}
                            {top ? shortLabel(top.variantName) : "Pending"} ·{" "}
                            {relativeTime(r.createdAt)}
                          </SelectItem>
                        )
                      })}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <CompareRunsWinnerFlow
              runA={effectiveRunA}
              runB={effectiveRunB}
              onSelectRun={(id) => onSelectRunId(id)}
            />

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {[
                { slot: "A" as const, run: effectiveRunA },
                { slot: "B" as const, run: effectiveRunB },
              ].map(({ slot, run }) => {
                const top = topSummary(run)
                const costMap = new Map(
                  buildVariantCostProfiles(run).map((p) => [
                    p.summary.variantId,
                    p.effectiveAvgCostUsd,
                  ]),
                )
                return (
                  <div
                    key={`${slot}-${run.id}`}
                    className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-2 font-medium text-foreground">
                        <span
                          className={cn(
                            "size-2 rounded-full",
                            slot === "A" ? "bg-live" : "bg-frontier",
                          )}
                        />
                        Run {slot} · {run.datasetName}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {formatUsd(run.spentUsd)}
                      </span>
                    </div>
                    <div className="flex flex-col divide-y divide-border/70">
                      {run.summaries.slice(0, 4).map((s) => (
                        <div
                          key={s.variantId}
                          className="flex items-center justify-between py-2 text-xs"
                        >
                          <span className="truncate font-medium text-foreground">
                            {shortLabel(s.variantName)}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                            <strong className="font-medium text-foreground">
                              {formatPct(s.qualityScore)}
                            </strong>{" "}
                            ·{" "}
                            {formatUsd(
                              costMap.get(s.variantId) ?? s.avgCostUsd,
                            )}{" "}
                            ·{" "}
                            {s.p50LatencyMs > 0
                              ? formatMs(s.p50LatencyMs)
                              : "—"}
                          </span>
                        </div>
                      ))}
                    </div>
                    {top ? (
                      <div className="flex items-center justify-between border-t border-border/80 pt-3 text-xs text-muted-foreground">
                        <span>
                          Leader:{" "}
                          <strong className="font-medium text-foreground">
                            {shortLabel(top.variantName)}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => onSelectRunId(run.id)}
                          className="font-medium text-foreground hover:underline cursor-pointer"
                        >
                          Inspect →
                        </button>
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  // ==================== SINGLE EXPERIMENT DETAIL VIEW (/experiments/:runId) ====================
  if (selectedRun) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-8 sm:px-10 sm:py-10 studio-enter">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onBackToList}
              className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
            >
              <ArrowLeft className="size-3.5" />
              All experiments
            </button>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
                {selectedRun.datasetName}
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    selectedRun.status === "completed"
                      ? "bg-frontier"
                      : selectedRun.status === "running"
                        ? "bg-live"
                        : "bg-muted-foreground/50",
                  )}
                />
                <span className="capitalize">{selectedRun.status}</span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs text-muted-foreground tabular-nums">
              <span>{selectedRun.id}</span>
              <span className="text-border">·</span>
              <span>{selectedRun.stage}</span>
              <span className="text-border">·</span>
              <span>
                {selectedRun.variants.length} models ·{" "}
                {selectedRun.itemIds.length} prompts
              </span>
              <span className="text-border">·</span>
              <span>{formatUsd(selectedRun.spentUsd)}</span>
              <span className="text-border">·</span>
              <span>{relativeTime(selectedRun.createdAt)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="rounded-full text-xs"
              onClick={() =>
                onOpenLibraryFile(
                  `experiments/${selectedRun.id.toLowerCase()}.md`,
                )
              }
            >
              <FileText data-icon="inline-start" />
              .md report
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="rounded-full text-xs"
              onClick={() => onOpenPricing(selectedRun.id)}
            >
              <Layers data-icon="inline-start" />
              Pricing
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="rounded-full px-3.5 text-xs"
              onClick={() => onOpenArena(selectedRun.id)}
            >
              Live Arena
              <ArrowRight data-icon="inline-end" />
            </Button>
          </div>
        </div>

        <UnderlineTabs
          value={detailTab}
          onChange={setDetailTab}
          items={[
            { id: "standings", label: "Model Standings" },
            { id: "map", label: "Winner Map" },
          ]}
        />

        {detailTab === "standings" ? (
          <ModelLeaderboardTable
            race={selectedRun}
            onSelectVariant={(vid) => openInspector(null, vid)}
          />
        ) : (
          <SingleRunWinnerFlow
            race={selectedRun}
            onInspectScenario={(sc) => openInspector(sc, null)}
            onInspectVariant={(vid) => openInspector(null, vid)}
          />
        )}

        <AnswerDrawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          race={selectedRun}
          datasetItems={datasetItems}
          initialScenarioFilter={drawerScenario}
          initialVariantFilter={drawerVariant}
        />
      </div>
    )
  }

  // ==================== EXPERIMENTS TABLE LIST VIEW (/experiments) ====================
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-7 sm:px-10 sm:py-10 studio-enter">
      {/* Editorial Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
              Experiments
            </h2>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {races.length}
            </span>
          </div>
          <p className="max-w-xl text-[13.5px] text-muted-foreground">
            Every run is stored locally in{" "}
            <code className="font-mono text-xs text-foreground">
              .evalrace/experiments/
            </code>
            . Click any run to inspect standings or select two to compare.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {races.length >= 2 ? (
            <Button
              size="sm"
              variant="outline"
              onClick={handleLaunchCompareSelected}
            >
              <GitCompareArrows data-icon="inline-start" />
              {compareSelection.length === 2
                ? "Compare 2 Selected"
                : "Compare Runs"}
            </Button>
          ) : null}
          <Button size="sm" onClick={onOpenWizard}>
            <Play data-icon="inline-start" />
            New Experiment
          </Button>
        </div>
      </div>

      {allRaces.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-3xl border border-dashed border-border py-16 text-center">
          <FlaskConical className="size-6 text-muted-foreground/50" />
          <div className="flex flex-col gap-1">
            <p className="font-display text-base font-medium text-foreground">
              No experiments yet for {tenantId}/{projectId}
            </p>
            <p className="max-w-sm text-xs text-muted-foreground">
              Start a new experiment to stage prompts and compare models side by
              side.
            </p>
          </div>
          <Button size="lg" onClick={onOpenWizard}>
            New Experiment
            <ArrowRight data-icon="inline-end" />
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {/* ElevenLabs Dashboard Filter Bar: Full-Width Search + Single Balanced Control Rail */}
          <div className="flex flex-col gap-2.5">
            <FilterSearch
              size="lg"
              value={search}
              onChange={setSearch}
              placeholder="Search experiments by suite, model, or commit…"
              rightMeta={`${filteredRaces.length}/${allRaces.length}`}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <FilterSegmented
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { id: "all", label: "All" },
                    { id: "completed", label: "Completed" },
                    { id: "running", label: "Running" },
                    { id: "adapter", label: "Agent" },
                    { id: "direct", label: "API" },
                  ]}
                />

                {agents.length >= 2 && onSelectAgentId ? (
                  <FilterChip
                    label="Agent"
                    active={selectedAgentId !== "all"}
                  >
                    <Select
                      value={selectedAgentId}
                      onValueChange={onSelectAgentId}
                    >
                      <SelectTrigger className="h-full max-w-[200px] border-0 bg-transparent px-1 text-xs font-medium text-foreground shadow-none hover:bg-transparent focus:ring-0">
                        <SelectValue placeholder="All agents" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="all">
                            All ({agents.length})
                          </SelectItem>
                          {agents.map((ag) => (
                            <SelectItem key={ag.id} value={ag.id}>
                              {ag.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </FilterChip>
                ) : null}

                {uniqueDatasets.length > 1 ? (
                  <FilterChip
                    label="Suite"
                    active={datasetFilter !== "all"}
                  >
                    <Select
                      value={datasetFilter}
                      onValueChange={setDatasetFilter}
                    >
                      <SelectTrigger className="h-full max-w-[160px] border-0 bg-transparent px-1 text-xs font-medium text-foreground shadow-none hover:bg-transparent focus:ring-0">
                        <SelectValue placeholder="All" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="all">All</SelectItem>
                          {uniqueDatasets.map((ds) => (
                            <SelectItem key={ds} value={ds}>
                              {ds}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </FilterChip>
                ) : null}

                {search.trim() ||
                statusFilter !== "all" ||
                datasetFilter !== "all" ||
                selectedAgentId !== "all" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("")
                      setStatusFilter("all")
                      setDatasetFilter("all")
                      onSelectAgentId?.("all")
                    }}
                    className="px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                  >
                    Reset
                  </button>
                ) : null}
              </div>

              <FilterChip label="Sort" active={sortBy !== "newest"}>
                <Select
                  value={sortBy}
                  onValueChange={(v) => setSortBy(v as SortOption)}
                >
                  <SelectTrigger className="h-full border-0 bg-transparent px-1 text-xs font-medium text-foreground shadow-none hover:bg-transparent focus:ring-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="newest">Newest</SelectItem>
                      <SelectItem value="quality">Quality</SelectItem>
                      <SelectItem value="spend">Lowest cost</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FilterChip>
            </div>
          </div>

          {/* Selection Action Strip when comparing 2 runs */}
          {compareSelection.length > 0 ? (
            <div className="flex items-center justify-between rounded-2xl border border-border bg-sidebar/65 px-4 py-2.5 text-xs">
              <span className="text-muted-foreground">
                <strong className="font-medium text-foreground">
                  {compareSelection.length}/2
                </strong>{" "}
                selected for side-by-side comparison
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCompareSelection([])}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Clear
                </button>
                <Button
                  size="sm"
                  className="h-7 rounded-full px-3 text-xs"
                  disabled={compareSelection.length < 2}
                  onClick={handleLaunchCompareSelected}
                >
                  Compare Selected
                </Button>
              </div>
            </div>
          ) : null}

          {/* Clean Vercel-Style Experiments Table */}
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(15,15,20,0.02)]">
            {filteredRaces.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <p className="text-[13px] font-medium text-foreground">
                  {activeAgent && races.length === 0
                    ? `No experiments yet for ${activeAgent.name}`
                    : "No experiments match your filter"}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
                  {activeAgent && races.length === 0 ? (
                    <Button size="sm" onClick={onOpenWizard}>
                      <Play data-icon="inline-start" />
                      New Experiment
                    </Button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("")
                      setStatusFilter("all")
                      setDatasetFilter("all")
                      onSelectAgentId?.("all")
                    }}
                    className="font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                  >
                    {activeAgent && races.length === 0
                      ? "Show all agents"
                      : "Reset filters"}
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Mobile Card List (< md) */}
                <div className="divide-y divide-border/75 md:hidden">
                  {filteredRaces.map((run) => {
                    const top = topSummary(run)
                    const isAdapter =
                      run.reproducibility?.executionMode === "adapter"
                    return (
                      <div
                        key={run.id}
                        onClick={() => onSelectRunId(run.id)}
                        className="flex flex-col gap-2.5 px-4 py-4 transition-colors active:bg-sidebar/60 cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13.5px] font-medium text-foreground">
                                {run.datasetName}
                              </span>
                              <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium capitalize text-muted-foreground">
                                {run.stage}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {run.id} · {relativeTime(run.createdAt)}
                            </span>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium capitalize text-foreground">
                            <span
                              className={cn(
                                "size-1.5 rounded-full",
                                run.status === "completed"
                                  ? "bg-frontier"
                                  : run.status === "running"
                                    ? "bg-live"
                                    : "bg-muted-foreground/50",
                              )}
                            />
                            {run.status}
                          </span>
                        </div>

                        {top ? (
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                              <Crown className="size-3 shrink-0 text-frontier" />
                              <span className="truncate">
                                {shortLabel(top.variantName)}
                              </span>
                            </span>
                            <span
                              className={cn(
                                "shrink-0 font-mono text-[11.5px] tabular-nums",
                                top.gatePassed ? "text-frontier" : "text-warning",
                              )}
                            >
                              {formatPct(top.qualityScore)} · {top.passedCount}/
                              {top.itemsCompleted}
                            </span>
                          </div>
                        ) : null}

                        <div
                          className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="font-mono tabular-nums">
                            {run.variants.length}m · {run.itemIds.length}q ·{" "}
                            {formatUsd(run.spentUsd)} ·{" "}
                            {isAdapter ? "Agent" : "API"}
                          </span>
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => onOpenArena(run.id)}
                            >
                              Arena
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => onSelectRunId(run.id)}
                            >
                              Open →
                            </Button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {/* Desktop Vercel-Style Experiments Table (md+) */}
                <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border/75 bg-sidebar/35 text-[11px] font-medium text-muted-foreground">
                      {races.length >= 2 ? (
                        <th className="w-10 py-3 pl-5 pr-1">
                          <span className="sr-only">Compare</span>
                        </th>
                      ) : null}
                      <th
                        className={cn(
                          "whitespace-nowrap py-3 pr-3",
                          races.length >= 2 ? "pl-2" : "pl-6",
                        )}
                      >
                        Experiment
                      </th>
                      <th className="whitespace-nowrap px-3 py-3">
                        Top Model
                      </th>
                      <th className="whitespace-nowrap px-3 py-3">Scope</th>
                      <th className="whitespace-nowrap px-3 py-3">Spend</th>
                      <th className="whitespace-nowrap px-3 py-3">Commit</th>
                      <th className="whitespace-nowrap px-3 py-3">Status</th>
                      <th className="whitespace-nowrap py-3 pl-3 pr-6 text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-border/70">
                    {filteredRaces.map((run) => {
                      const top = topSummary(run)
                      const picked = compareSelection.includes(run.id)
                      const isAdapter =
                        run.reproducibility?.executionMode === "adapter"

                      return (
                        <tr
                          key={run.id}
                          onClick={() => onSelectRunId(run.id)}
                          className={cn(
                            "group cursor-pointer transition-colors hover:bg-sidebar/55",
                            picked && "bg-sidebar/70",
                          )}
                        >
                          {races.length >= 2 ? (
                            <td
                              className="py-4 pl-5 pr-1 align-middle"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={picked}
                                aria-label={`Select ${run.id} to compare`}
                                onClick={() => toggleComparePick(run.id)}
                                className={cn(
                                  "flex size-4 items-center justify-center rounded border transition-colors cursor-pointer",
                                  picked
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-input bg-card hover:border-foreground/40",
                                )}
                              >
                                {picked ? <Check className="size-3" /> : null}
                              </button>
                            </td>
                          ) : null}

                          {/* Experiment */}
                          <td
                            className={cn(
                              "py-4 pr-3 align-middle",
                              races.length >= 2 ? "pl-2" : "pl-6",
                            )}
                          >
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-[13px] font-medium text-foreground">
                                  {run.datasetName}
                                </span>
                                {agents.length >= 2 &&
                                resolveRunAgentName(run, agents) ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                                    <Bot className="size-3" />
                                    {resolveRunAgentName(run, agents)}
                                  </span>
                                ) : null}
                                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium capitalize text-muted-foreground">
                                  {run.stage}
                                </span>
                              </div>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {run.id}
                              </span>
                            </div>
                          </td>

                          {/* Top Model */}
                          <td className="px-3 py-4 align-middle">
                            {top ? (
                              <div className="flex flex-col gap-0.5">
                                <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                                  <Crown className="size-3 shrink-0 text-frontier" />
                                  <span className="truncate max-w-[180px]">
                                    {shortLabel(top.variantName)}
                                  </span>
                                </span>
                                <span
                                  className={cn(
                                    "font-mono text-[11px] tabular-nums",
                                    top.gatePassed
                                      ? "text-frontier"
                                      : "text-warning",
                                  )}
                                >
                                  {formatPct(top.qualityScore)} ·{" "}
                                  {top.passedCount}/{top.itemsCompleted} passed
                                </span>
                              </div>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>

                          {/* Scope */}
                          <td className="px-3 py-4 align-middle">
                            <div className="flex flex-col gap-0.5">
                              <span className="font-mono text-xs text-foreground tabular-nums">
                                {run.variants.length}m · {run.itemIds.length}q
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                {isAdapter ? "Real Agent" : "Direct API"}
                              </span>
                            </div>
                          </td>

                          {/* Spend */}
                          <td className="px-3 py-4 align-middle font-mono text-xs text-foreground tabular-nums">
                            {formatUsd(run.spentUsd)}
                          </td>

                          {/* Commit & Time */}
                          <td className="px-3 py-4 align-middle">
                            <div className="flex flex-col gap-0.5 font-mono text-[11px]">
                              {run.reproducibility?.gitCommit ? (
                                <span className="inline-flex items-center gap-1 text-foreground">
                                  <GitCommitHorizontal className="size-3 text-muted-foreground" />
                                  {run.reproducibility.gitCommit}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                              <span className="font-sans text-[11px] text-muted-foreground">
                                {relativeTime(run.createdAt)}
                              </span>
                            </div>
                          </td>

                          {/* Status */}
                          <td className="px-3 py-4 align-middle">
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium capitalize text-foreground">
                              <span
                                className={cn(
                                  "size-1.5 rounded-full",
                                  run.status === "completed"
                                    ? "bg-frontier"
                                    : run.status === "running"
                                      ? "bg-live"
                                      : "bg-muted-foreground/50",
                                )}
                              />
                              {run.status}
                            </span>
                          </td>

                          {/* Actions */}
                          <td
                            className="py-4 pl-3 pr-5 align-middle text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-end gap-1">
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                title="Read .md report"
                                onClick={() =>
                                  onOpenLibraryFile(
                                    `experiments/${run.id.toLowerCase()}.md`,
                                  )
                                }
                              >
                                <FileText className="size-3.5" />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                title="Estimate pricing & unit economics"
                                onClick={() => onOpenPricing(run.id)}
                              >
                                <Layers className="size-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 rounded-full px-2.5 text-xs"
                                onClick={() => onOpenArena(run.id)}
                              >
                                Arena
                              </Button>
                              <button
                                type="button"
                                aria-label={`Inspect ${run.id}`}
                                onClick={() => onSelectRunId(run.id)}
                                className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground/60 transition-all group-hover:translate-x-0.5 group-hover:text-foreground cursor-pointer"
                              >
                                <ChevronRight className="size-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
