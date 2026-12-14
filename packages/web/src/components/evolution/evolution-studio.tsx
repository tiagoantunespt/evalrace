import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  Loader2,
  Play,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wrench,
  XCircle,
} from "lucide-react"
import { toast } from "sonner"

import type { EvalRaceConfig, EvolutionCaseDiff } from "@evalrace/core"
import { BEST_VARIANT_KEY } from "@evalrace/core/evolution"

import { DivergingDeltaCard } from "@/components/charts/diverging-delta-card"
import { EvolutionDumbbellCard } from "@/components/charts/dumbbell-comparison-card"
import { CaseDiffDrawer } from "@/components/evolution/case-diff-drawer"
import { CommitTimelineChart } from "@/components/evolution/commit-timeline-chart"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  FilterBar,
  FilterChip,
  FilterSegmented,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/controls"
import {
  useEvolutionDiff,
  useEvolutionTimeline,
  useStartRace,
} from "@/hooks/use-evalrace"
import { cn, formatMs, formatPct, formatUsd, relativeTime } from "@/lib/utils"

type CaseFilter = "all" | "regressed" | "fixed" | "changed" | "tools"

type Props = {
  config: EvalRaceConfig
  onOpenRace: (runId: string) => void
}

function formatCommitBadge(commit: string | null, dirty: boolean, fallbackId: string): string {
  if (!commit) return fallbackId.slice(0, 10)
  return dirty ? `${commit}* (dirty)` : commit
}

export function EvolutionStudio({ config, onOpenRace }: Props) {
  const [selectedDataset, setSelectedDataset] = useState<string>("all")
  const [selectedVariant, setSelectedVariant] = useState<string>(BEST_VARIANT_KEY)
  const [baseRunId, setBaseRunId] = useState<string | null>(null)
  const [headRunId, setHeadRunId] = useState<string | null>(null)
  const [caseFilter, setCaseFilter] = useState<CaseFilter>("all")
  const [selectedCase, setSelectedCase] = useState<EvolutionCaseDiff | null>(null)

  const timelineQuery = useEvolutionTimeline({
    dataset: selectedDataset === "all" ? undefined : selectedDataset,
    variant: selectedVariant,
  })
  const startRace = useStartRace()

  const points = timelineQuery.data?.points ?? []
  const variantTracks = timelineQuery.data?.variantTracks ?? []
  const datasets = timelineQuery.data?.datasets ?? []

  // Keep Base (A) and Head (B) synced cleanly to the latest two valid runs when data changes.
  useEffect(() => {
    if (points.length < 2) {
      setBaseRunId(null)
      setHeadRunId(points[0]?.runId ?? null)
      return
    }
    const ids = new Set(points.map((p) => p.runId))
    const nextHead =
      headRunId && ids.has(headRunId) ? headRunId : points[points.length - 1].runId
    const headIdx = points.findIndex((p) => p.runId === nextHead)
    const fallbackBase =
      points[Math.max(0, headIdx - 1)]?.runId ?? points[0].runId
    const nextBase =
      baseRunId && ids.has(baseRunId) && baseRunId !== nextHead
        ? baseRunId
        : fallbackBase === nextHead
          ? points[points.length - 2].runId
          : fallbackBase

    if (nextHead !== headRunId) setHeadRunId(nextHead)
    if (nextBase !== baseRunId) setBaseRunId(nextBase)
  }, [points, baseRunId, headRunId])

  const diffQuery = useEvolutionDiff({
    baseRunId,
    headRunId,
    variant: selectedVariant,
  })
  const diff = diffQuery.data?.diff ?? timelineQuery.data?.latestDiff ?? null

  const filteredCases = useMemo(() => {
    if (!diff) return []
    return diff.cases.filter((c) => {
      if (caseFilter === "regressed") return c.outcome === "regressed" || c.outcome === "degraded"
      if (caseFilter === "fixed") return c.outcome === "fixed" || c.outcome === "improved"
      if (caseFilter === "changed") return c.outcome !== "unchanged"
      if (caseFilter === "tools") return c.toolsChanged
      return true
    })
  }, [diff, caseFilter])

  const handleLaunchFreshRun = () => {
    startRace.mutate(
      {
        datasetName: config.activeDataset,
        stage: "qualifying",
        trials: 1,
        budgetUsd: config.defaultBudgetUsd,
        useCache: true,
      },
      {
        onSuccess: ({ race }) => {
          onOpenRace(race.id)
        },
      },
    )
  }

  if (timelineQuery.isLoading) {
    return (
      <div className="flex h-64 items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Loading commit evolution…
      </div>
    )
  }

  // Empty or 1-run guided state
  if (points.length < 2) {
    const first = points[0] ?? null
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-5 p-6">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="font-mono text-[10px]">
                Git Commit Tracking
              </Badge>
              {first?.gitBranch ? (
                <Badge variant="secondary" className="font-mono text-[10px]">
                  <GitBranch className="mr-1 size-3" />
                  {first.gitBranch}
                </Badge>
              ) : null}
            </div>
            <CardTitle className="mt-1 text-xl font-semibold tracking-tight">
              {first
                ? "Baseline captured — edit your agent & run again to see Commit Evolution"
                : "Track how every agent commit impacts quality, cost, and latency"}
            </CardTitle>
            <CardDescription className="max-w-2xl text-xs leading-relaxed">
              EvalRace automatically fingerprints your git commit, branch, uncommitted
              working-tree edits, and dataset hash on every run. In Real Agent Adapter mode,
              editing code automatically busts the local cache so your next run reflects your
              new agent logic immediately.
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-4">
            {first ? (
              <div className="rounded-xl border border-border bg-sidebar/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-foreground">
                      <GitCommitHorizontal className="size-4 text-frontier" />
                      {formatCommitBadge(first.gitCommit, first.gitDirty, first.runId)}
                    </span>
                    {first.gitCommitMessage ? (
                      <span className="text-xs text-muted-foreground">
                        {first.gitCommitMessage}
                      </span>
                    ) : null}
                  </div>
                  <Badge variant="frontier" className="font-mono text-[10px]">
                    Baseline Snapshot #1
                  </Badge>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-border bg-card px-3 py-2">
                    <span className="text-[10px] uppercase text-muted-foreground">Pass Rate</span>
                    <div className="font-mono text-sm font-semibold tabular-nums">
                      {formatPct(first.passRate)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-card px-3 py-2">
                    <span className="text-[10px] uppercase text-muted-foreground">Quality</span>
                    <div className="font-mono text-sm font-semibold tabular-nums">
                      {formatPct(first.qualityScore)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-card px-3 py-2">
                    <span className="text-[10px] uppercase text-muted-foreground">Avg Cost</span>
                    <div className="font-mono text-sm font-semibold tabular-nums">
                      {formatUsd(first.avgCostUsd)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-card px-3 py-2">
                    <span className="text-[10px] uppercase text-muted-foreground">p50 Latency</span>
                    <div className="font-mono text-sm font-semibold tabular-nums">
                      {formatMs(first.p50LatencyMs)}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-semibold text-foreground">
                  {first
                    ? "Made a prompt, tool, or retrieval change?"
                    : "Run your first baseline evaluation"}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  Works on both clean git commits and uncommitted dirty working-tree edits.
                </span>
              </div>
              <Button
                disabled={startRace.isPending}
                onClick={handleLaunchFreshRun}
              >
                {startRace.isPending ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : (
                  <Play data-icon="inline-start" />
                )}
                Run Eval on Current Code
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  const baseCommitLabel = diff
    ? formatCommitBadge(diff.baseCommit, diff.baseDirty, diff.baseRunId)
    : "Base"
  const headCommitLabel = diff
    ? formatCommitBadge(diff.headCommit, diff.headDirty, diff.headRunId)
    : "Head"

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-7 sm:px-10 sm:py-10 studio-enter">
      {/* ElevenLabs Top Filter & Launch Bar */}
      <FilterBar>
        <div className="flex flex-wrap items-center gap-2">
          <FilterChip label="Track">
            <Select value={selectedVariant} onValueChange={setSelectedVariant}>
              <SelectTrigger className="h-full w-[220px] border-0 bg-transparent px-1 text-xs shadow-none hover:bg-transparent focus:ring-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={BEST_VARIANT_KEY}>
                    Best Gate-Passing Model
                  </SelectItem>
                  {variantTracks.map((t) => (
                    <SelectItem key={t.key} value={t.key}>
                      {t.label} ({t.runCount} run{t.runCount === 1 ? "" : "s"})
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </FilterChip>

          {datasets.length > 1 ? (
            <FilterChip label="Suite">
              <Select value={selectedDataset} onValueChange={setSelectedDataset}>
                <SelectTrigger className="h-full w-[140px] border-0 bg-transparent px-1 text-xs shadow-none hover:bg-transparent focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All suites</SelectItem>
                    {datasets.map((ds) => (
                      <SelectItem key={ds} value={ds}>
                        {ds}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </FilterChip>
          ) : null}
        </div>

        <Button
          size="sm"
          disabled={startRace.isPending}
          onClick={handleLaunchFreshRun}
        >
          {startRace.isPending ? (
            <Loader2 data-icon="inline-start" className="animate-spin" />
          ) : (
            <Play data-icon="inline-start" />
          )}
          Run Eval on Current Code
        </Button>
      </FilterBar>

      {/* Interactive Commit Evolution Timeline Chart */}
      <CommitTimelineChart
        points={points}
        baseRunId={baseRunId}
        headRunId={headRunId}
        onSelectHead={(runId) => {
          if (runId === baseRunId) {
            // Swap cleanly if clicking current Base
            setBaseRunId(headRunId)
            setHeadRunId(runId)
          } else {
            setHeadRunId(runId)
          }
        }}
        onSelectBase={(runId) => {
          if (runId === headRunId) {
            setHeadRunId(baseRunId)
            setBaseRunId(runId)
          } else {
            setBaseRunId(runId)
          }
        }}
      />

      {/* Scrollable Commit Snapshots Rail (Pin Base A / Head B cleanly) */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Evaluated Commits &amp; Snapshots (select A → B to diff)
          </span>
          <span className="text-[11px] text-muted-foreground">
            Oldest → Newest
          </span>
        </div>
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {points.map((pt) => {
            const isBase = pt.runId === baseRunId
            const isHead = pt.runId === headRunId
            return (
              <div
                key={pt.runId}
                className={cn(
                  "flex w-[224px] shrink-0 flex-col gap-2 rounded-xl border bg-card p-3 transition-colors",
                  isHead
                    ? "border-primary ring-1 ring-primary/15"
                    : isBase
                      ? "border-muted-foreground/60"
                      : "border-border hover:border-muted-foreground/40",
                )}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 truncate font-mono text-[11px] font-semibold text-foreground">
                    <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
                    {pt.shortLabel}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (pt.runId === headRunId) {
                          setHeadRunId(baseRunId)
                          setBaseRunId(pt.runId)
                        } else {
                          setBaseRunId(pt.runId)
                        }
                      }}
                      className={cn(
                        "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors cursor-pointer",
                        isBase
                          ? "bg-muted-foreground text-primary-foreground"
                          : "bg-sidebar text-muted-foreground hover:text-foreground",
                      )}
                      title="Pin as Base (A)"
                    >
                      A
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (pt.runId === baseRunId) {
                          setBaseRunId(headRunId)
                          setHeadRunId(pt.runId)
                        } else {
                          setHeadRunId(pt.runId)
                        }
                      }}
                      className={cn(
                        "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors cursor-pointer",
                        isHead
                          ? "bg-primary text-primary-foreground"
                          : "bg-sidebar text-muted-foreground hover:text-foreground",
                      )}
                      title="Pin as Head (B)"
                    >
                      B
                    </button>
                  </div>
                </div>

                <p className="line-clamp-1 text-[11px] text-muted-foreground">
                  {pt.gitCommitMessage || `${pt.datasetName} (${pt.stage})`}
                </p>

                <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                  <span
                    className={cn(
                      "font-semibold",
                      pt.gatePassed ? "text-frontier" : "text-destructive",
                    )}
                  >
                    {formatPct(pt.passRate)} pass
                  </span>
                  <span className="text-muted-foreground">
                    {formatUsd(pt.avgCostUsd)}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{relativeTime(pt.createdAt)}</span>
                  {pt.datasetChangedFromPrev ? (
                    <Badge variant="warning" className="h-4 px-1 text-[9px]">
                      Suite Δ
                    </Badge>
                  ) : pt.passRateDeltaFromPrev !== null ? (
                    <span
                      className={cn(
                        "font-mono font-semibold",
                        pt.passRateDeltaFromPrev > 0
                          ? "text-frontier"
                          : pt.passRateDeltaFromPrev < 0
                            ? "text-destructive"
                            : "text-muted-foreground",
                      )}
                    >
                      {pt.passRateDeltaFromPrev >= 0 ? "+" : ""}
                      {Math.round(pt.passRateDeltaFromPrev * 100)}pp
                    </span>
                  ) : (
                    <span>Baseline</span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* 2-Commit Paired Diff Section */}
      {diff ? (
        <div className="flex flex-col gap-4">
          {/* Verdict Hero Banner */}
          <Card
            className={cn(
              diff.verdict === "improved"
                ? "border-frontier-border/80"
                : diff.verdict === "regressed"
                  ? "border-destructive-border/80"
                  : diff.verdict === "mixed"
                    ? "border-warning-border/80"
                    : "border-border",
            )}
          >
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={
                      diff.verdict === "improved"
                        ? "frontier"
                        : diff.verdict === "regressed"
                          ? "destructive"
                          : diff.verdict === "mixed"
                            ? "warning"
                            : "secondary"
                    }
                    className="uppercase text-[10px]"
                  >
                    <GitCompareArrows className="mr-1 size-3" />
                    {diff.verdict}
                  </Badge>
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                    <span className="rounded bg-sidebar px-1.5 py-0.5 font-semibold text-foreground">
                      A: {baseCommitLabel}
                    </span>
                    <ArrowRight className="size-3" />
                    <span className="rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-foreground">
                      B: {headCommitLabel}
                    </span>
                  </span>
                  {diff.modelId ? (
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {diff.headVariantName ?? diff.modelId}
                    </Badge>
                  ) : null}
                  <Badge
                    variant={
                      diff.comparisonKind === "mixed" ? "warning" : "outline"
                    }
                    className="text-[10px]"
                  >
                    {diff.comparisonKind === "mixed"
                      ? "Mixed Comparison"
                      : diff.comparisonKind === "code-change"
                        ? "Controlled Code Check"
                        : diff.comparisonKind === "model-change"
                          ? "Model Comparison"
                          : "Same-Code Re-run"}
                  </Badge>
                  {diff.significant ? (
                    <Badge variant="frontier" className="text-[10px]">
                      <Sparkles className="mr-1 size-3" />
                      Statistically significant
                      {diff.mcnemarP !== null ? ` (p=${diff.mcnemarP})` : ""}
                    </Badge>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const regressedIds = diff.cases
                        .filter((c) => c.outcome === "regressed" || c.outcome === "degraded")
                        .map((c) => c.itemId)
                      const prompt = [
                        `Use EvalRace MCP for project "${config.tenantId || "local"}/${config.projectId || config.projectName}".`,
                        `Call \`evalrace_get_evolution\` (passing \`tenantId: "${config.tenantId || "local"}"\`, \`projectId: "${config.projectId || config.projectName}"\`) to inspect commit evolution between ${baseCommitLabel} and ${headCommitLabel}.`,
                        regressedIds.length > 0
                          ? `Focus on why these cases regressed/degraded: ${regressedIds.join(", ")}. Help me fix the agent code and re-run EvalRace.`
                          : `Analyze the metric changes between ${baseCommitLabel} and ${headCommitLabel}, suggest the next agent improvement, and share the clickable Evolution UI URL.`,
                      ].join("\n")
                      await navigator.clipboard.writeText(prompt)
                      toast.success("Copied Commit Evolution follow-up prompt for your chat")
                    }}
                  >
                    <Copy data-icon="inline-start" />
                    Copy Prompt for Chat
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onOpenRace(diff.headRunId)}
                  >
                    Inspect Head Race →
                  </Button>
                </div>
              </div>

              <CardTitle className="mt-2 text-lg font-semibold tracking-tight text-foreground">
                {diff.headline}
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                {diff.summary}
              </CardDescription>
            </CardHeader>

            <CardContent className="flex flex-col gap-4">
              {diff.comparisonKind === "mixed" && diff.confounders.length > 0 ? (
                <div className="flex items-start gap-2 rounded-xl border border-warning-border bg-warning-soft/60 px-3.5 py-2.5 text-xs text-warning">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div className="flex flex-col gap-0.5">
                    <strong>
                      Mixed comparison — multiple variables changed between A &amp; B
                    </strong>
                    <span>
                      {diff.confounders.join(" · ")}. Do not attribute this score
                      shift solely to one commit or edit.
                    </span>
                  </div>
                </div>
              ) : diff.datasetChanged ? (
                <div className="flex items-start gap-2 rounded-xl border border-warning-border bg-warning-soft/60 px-3.5 py-2.5 text-xs text-warning">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>
                    <strong>Dataset changed between these commits</strong> (+
                    {diff.addedItemIds.length} added, -{diff.removedItemIds.length}{" "}
                    removed). All deltas below are computed strictly on the{" "}
                    <strong>{diff.sharedItemCount} shared test questions</strong> so
                    results stay apples-to-apples.
                  </span>
                </div>
              ) : null}

              {/* 4 KPI Delta Cards */}
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <div className="rounded-xl border border-border bg-sidebar/45 p-3.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Pass Rate (Paired)
                  </span>
                  <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                    <span className="text-sm font-semibold text-foreground">
                      {formatPct(diff.basePassRate)} → {formatPct(diff.headPassRate)}
                    </span>
                    <span
                      className={cn(
                        "text-xs font-semibold",
                        diff.passRateDelta > 0
                          ? "text-frontier"
                          : diff.passRateDelta < 0
                            ? "text-destructive"
                            : "text-muted-foreground",
                      )}
                    >
                      {diff.passRateDelta >= 0 ? "+" : ""}
                      {Math.round(diff.passRateDelta * 100)}pp
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-sidebar/45 p-3.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Quality Score
                  </span>
                  <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                    <span className="text-sm font-semibold text-foreground">
                      {formatPct(diff.baseQuality)} → {formatPct(diff.headQuality)}
                    </span>
                    <span
                      className={cn(
                        "text-xs font-semibold",
                        diff.qualityDelta > 0
                          ? "text-frontier"
                          : diff.qualityDelta < 0
                            ? "text-destructive"
                            : "text-muted-foreground",
                      )}
                    >
                      {diff.qualityDelta >= 0 ? "+" : ""}
                      {Math.round(diff.qualityDelta * 100)}pp
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-sidebar/45 p-3.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Avg Cost / Request
                  </span>
                  <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                    <span className="text-sm font-semibold text-foreground">
                      {formatUsd(diff.headAvgCostUsd)}
                    </span>
                    <span
                      className={cn(
                        "text-xs font-semibold",
                        (diff.costDeltaPct ?? 0) < 0
                          ? "text-frontier"
                          : (diff.costDeltaPct ?? 0) > 5
                            ? "text-destructive"
                            : "text-muted-foreground",
                      )}
                    >
                      {diff.costDeltaPct !== null
                        ? `${diff.costDeltaPct >= 0 ? "+" : ""}${diff.costDeltaPct}%`
                        : "—"}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-sidebar/45 p-3.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    p50 Latency
                  </span>
                  <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                    <span className="text-sm font-semibold text-foreground">
                      {formatMs(diff.headP50LatencyMs)}
                    </span>
                    <span
                      className={cn(
                        "text-xs font-semibold",
                        diff.p50LatencyDeltaMs < -100
                          ? "text-frontier"
                          : diff.p50LatencyDeltaMs > 300
                            ? "text-destructive"
                            : "text-muted-foreground",
                      )}
                    >
                      {diff.p50LatencyDeltaMs >= 0 ? "+" : ""}
                      {(diff.p50LatencyDeltaMs / 1000).toFixed(2)}s
                    </span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Recharts Visual Evolution Breakdown: Dumbbell A -> B + Diverging Case Deltas */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <EvolutionDumbbellCard
                diff={diff}
                onSelectCase={setSelectedCase}
              />
            </div>
            <div className="lg:col-span-5">
              <DivergingDeltaCard
                diff={diff}
                onSelectCase={setSelectedCase}
              />
            </div>
          </div>

          {/* Code Changes (`git diff --stat`) + Flipped Cases Split */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left 5 cols: Git Commits & Changed Files */}
            <Card className="lg:col-span-5">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <FileCode2 className="size-3.5" />
                    Code Changes Between A &amp; B
                  </CardTitle>
                  {diff.gitRange &&
                  (diff.gitRange.totalInsertions > 0 ||
                    diff.gitRange.totalDeletions > 0) ? (
                    <span className="font-mono text-[11px] tabular-nums">
                      <span className="text-frontier">
                        +{diff.gitRange.totalInsertions}
                      </span>{" "}
                      <span className="text-destructive">
                        -{diff.gitRange.totalDeletions}
                      </span>
                    </span>
                  ) : null}
                </div>
              </CardHeader>

              <CardContent className="flex flex-col gap-3">
                {diff.gitRange?.commits && diff.gitRange.commits.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Commits ({diff.gitRange.commitCount})
                    </span>
                    <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                      {diff.gitRange.commits.map((c) => (
                        <div
                          key={c.sha}
                          className="flex items-start gap-2 rounded-lg border border-border bg-sidebar/50 px-2.5 py-1.5 text-xs"
                        >
                          <span className="shrink-0 font-mono text-[10px] font-semibold text-foreground">
                            {c.sha}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-foreground/90">
                            {c.subject}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {diff.gitRange?.files && diff.gitRange.files.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Changed Files ({diff.gitRange.files.length})
                    </span>
                    <div className="flex max-h-60 flex-col gap-1 overflow-y-auto">
                      {diff.gitRange.files.map((f) => (
                        <div
                          key={f.path}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 font-mono text-[11px]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={cn(
                                "inline-flex size-4 shrink-0 items-center justify-center rounded text-[9px] font-bold",
                                f.status === "A"
                                  ? "bg-frontier-soft text-frontier"
                                  : f.status === "D"
                                    ? "bg-destructive-soft text-destructive"
                                    : "bg-sidebar text-muted-foreground",
                              )}
                            >
                              {f.status}
                            </span>
                            <span className="truncate text-foreground/90">
                              {f.path}
                            </span>
                          </div>
                          {f.insertions !== null || f.deletions !== null ? (
                            <span className="shrink-0 text-[10px] tabular-nums">
                              {f.insertions ? (
                                <span className="text-frontier">+{f.insertions}</span>
                              ) : null}{" "}
                              {f.deletions ? (
                                <span className="text-destructive">-{f.deletions}</span>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="rounded-xl border border-border bg-sidebar/50 p-3 text-xs text-muted-foreground">
                    {diff.gitRange?.note ??
                      "No tracked file diffs recorded between these two runs."}
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Right 7 cols: Paired Case-by-Case Diff Table */}
            <Card className="lg:col-span-7">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Paired Questions ({diff.sharedItemCount} shared)
                  </CardTitle>

                  <FilterSegmented
                    value={caseFilter}
                    onChange={setCaseFilter}
                    options={[
                      { id: "all", label: "All", count: diff.sharedItemCount },
                      {
                        id: "regressed",
                        label: "Regressed",
                        count: diff.regressedCount,
                      },
                      { id: "fixed", label: "Fixed", count: diff.fixedCount },
                      { id: "tools", label: "Tools Δ" },
                    ]}
                  />
                </div>
              </CardHeader>

              <CardContent className="flex flex-col gap-2">
                {filteredCases.length === 0 ? (
                  <div className="rounded-xl border border-border bg-sidebar/40 p-6 text-center text-xs text-muted-foreground">
                    No shared questions match this filter.
                  </div>
                ) : (
                  <div className="flex max-h-[420px] flex-col gap-2 overflow-y-auto pr-0.5">
                    {filteredCases.map((c) => (
                      <button
                        key={c.itemId}
                        type="button"
                        onClick={() => setSelectedCase(c)}
                        className={cn(
                          "flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-left transition-all hover:border-primary/40 cursor-pointer",
                          c.outcome === "regressed"
                            ? "border-destructive-border/80 bg-destructive-soft/15"
                            : c.outcome === "fixed"
                              ? "border-frontier-border/80 bg-frontier-soft/20"
                              : "border-border",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {c.outcome === "fixed" ? (
                              <CheckCircle2 className="size-3.5 text-frontier" />
                            ) : c.outcome === "regressed" ? (
                              <XCircle className="size-3.5 text-destructive" />
                            ) : c.outcome === "improved" ? (
                              <TrendingUp className="size-3.5 text-frontier" />
                            ) : c.outcome === "degraded" ? (
                              <TrendingDown className="size-3.5 text-destructive" />
                            ) : (
                              <span className="size-2 rounded-full bg-muted-foreground/40" />
                            )}
                            <span className="font-mono text-xs font-semibold text-foreground">
                              {c.itemId}
                            </span>
                            <Badge variant="outline" className="text-[9px] capitalize">
                              {c.scenarioType}
                            </Badge>
                            {c.toolsChanged ? (
                              <Badge variant="warning" className="text-[9px]">
                                <Wrench className="mr-0.5 size-2.5" />
                                Tools Δ
                              </Badge>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                            <span className="text-muted-foreground">
                              {formatPct(c.beforeQuality)} →{" "}
                              <strong className="text-foreground">
                                {formatPct(c.afterQuality)}
                              </strong>
                            </span>
                            <span
                              className={cn(
                                "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                                c.outcome === "fixed" || c.outcome === "improved"
                                  ? "bg-frontier-soft text-frontier"
                                  : c.outcome === "regressed" ||
                                      c.outcome === "degraded"
                                    ? "bg-destructive-soft text-destructive"
                                    : "bg-sidebar text-muted-foreground",
                              )}
                            >
                              {c.outcome}
                            </span>
                          </div>
                        </div>

                        <p className="line-clamp-1 text-xs text-muted-foreground">
                          {c.prompt}
                        </p>

                        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                          <span className="font-mono tabular-nums">
                            Latency: {formatMs(c.beforeLatencyMs)} →{" "}
                            {formatMs(c.afterLatencyMs)} · Cost:{" "}
                            {formatUsd(c.beforeCostUsd)} → {formatUsd(c.afterCostUsd)}
                          </span>
                          <span className="font-medium text-foreground/80">
                            Compare before/after →
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {/* Side-by-Side Before/After Case Diff Drawer */}
      <CaseDiffDrawer
        open={Boolean(selectedCase)}
        onOpenChange={(open) => {
          if (!open) setSelectedCase(null)
        }}
        item={selectedCase}
        baseCommitLabel={baseCommitLabel}
        headCommitLabel={headCommitLabel}
      />
    </div>
  )
}
