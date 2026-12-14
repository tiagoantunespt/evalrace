import { useMemo, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  CheckCircle2,
  Clock,
  Coins,
  Download,
  Maximize2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Wrench,
  XCircle,
  Zap,
} from "lucide-react"

import type { DatasetItem, HumanReview, RaceItemResult, RaceRun } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FilterSearch, FilterSegmented } from "@/components/ui/controls"
import {
  useOptimisticUpsertReview,
  useRaceReviews,
  useRegradeRace,
} from "@/hooks/use-evalrace"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

type MatrixFilter =
  | "all"
  | "different"
  | "failures"
  | "passes"
  | "highlighted"
  | "human"

type RenderMode = "markdown" | "plain" | "json"

function formatJsonPreview(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
  try {
    return JSON.stringify(JSON.parse(cleaned), null, 2)
  } catch {
    return raw
  }
}

function matchesSearch(haystack: string, query: string): boolean {
  const q = query.trim()
  if (!q) return true
  if (q.startsWith("/") && q.endsWith("/") && q.length > 2) {
    try {
      return new RegExp(q.slice(1, -1), "i").test(haystack)
    } catch {
      return haystack.toLowerCase().includes(q.toLowerCase())
    }
  }
  return haystack.toLowerCase().includes(q.toLowerCase())
}

type Props = {
  race: RaceRun
  datasetItems: DatasetItem[]
  onInspectItem: (itemId: string) => void
}

export function ComparisonMatrix({ race, datasetItems, onInspectItem }: Props) {
  const [filter, setFilter] = useState<MatrixFilter>("all")
  const [search, setSearch] = useState("")
  const [renderMode, setRenderMode] = useState<RenderMode>("markdown")
  const [compact, setCompact] = useState(true)

  const reviewsQuery = useRaceReviews(race.id)
  const upsertReview = useOptimisticUpsertReview(race.id)
  const regrade = useRegradeRace()

  const reviewByResultId = useMemo(
    () => new Map((reviewsQuery.data?.reviews ?? []).map((r) => [r.resultId, r])),
    [reviewsQuery.data?.reviews],
  )
  const datasetById = useMemo(
    () => new Map(datasetItems.map((d) => [d.id, d])),
    [datasetItems],
  )
  const summaryByVariantId = useMemo(
    () => new Map(race.summaries.map((s) => [s.variantId, s])),
    [race.summaries],
  )

  // Group trial=1 results by itemId -> variantId
  const rows = useMemo(() => {
    const byItem = new Map<string, Map<string, RaceItemResult>>()
    for (const r of race.results) {
      if (r.trial !== 1) continue
      const map = byItem.get(r.itemId) ?? new Map<string, RaceItemResult>()
      map.set(r.variantId, r)
      byItem.set(r.itemId, map)
    }

    return race.itemIds.map((itemId) => {
      const cells = race.variants.map((v) => byItem.get(itemId)?.get(v.id) ?? null)
      const firstNonNull = cells.find((c) => c !== null)
      const dsItem = datasetById.get(itemId) ?? null
      const effectivePasses = cells
        .filter((c): c is RaceItemResult => c !== null)
        .map((c) => {
          const rev = reviewByResultId.get(c.id)
          return rev?.verdict ? rev.verdict === "pass" : Boolean(c.grade?.passed)
        })

      const hasPass = effectivePasses.some(Boolean)
      const hasFail = effectivePasses.some((p) => !p)
      const isDifferent = hasPass && hasFail
      const hasHighlight = cells.some((c) => c && reviewByResultId.get(c.id)?.highlighted)
      const hasHuman = cells.some((c) => c && Boolean(reviewByResultId.get(c.id)?.verdict))

      return {
        itemId,
        prompt: dsItem?.prompt ?? firstNonNull?.prompt ?? "",
        scenarioType: dsItem?.scenarioType ?? firstNonNull?.scenarioType ?? "analysis",
        area: dsItem?.area ?? firstNonNull?.area ?? "general",
        dsItem,
        cells,
        hasPass,
        hasFail,
        isDifferent,
        hasHighlight,
        hasHuman,
      }
    })
  }, [race, datasetById, reviewByResultId])

  const counts = useMemo(
    () => ({
      all: rows.length,
      different: rows.filter((r) => r.isDifferent).length,
      failures: rows.filter((r) => r.hasFail).length,
      passes: rows.filter((r) => !r.hasFail && r.hasPass).length,
      highlighted: rows.filter((r) => r.hasHighlight).length,
      human: rows.filter((r) => r.hasHuman).length,
    }),
    [rows],
  )

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (filter === "different" && !row.isDifferent) return false
      if (filter === "failures" && !row.hasFail) return false
      if (filter === "passes" && (row.hasFail || !row.hasPass)) return false
      if (filter === "highlighted" && !row.hasHighlight) return false
      if (filter === "human" && !row.hasHuman) return false

      if (search.trim()) {
        const blob = [
          row.itemId,
          row.area,
          row.scenarioType,
          row.prompt,
          ...row.cells.map((c) => c?.answer ?? ""),
        ].join("\n")
        if (!matchesSearch(blob, search)) return false
      }
      return true
    })
  }, [rows, filter, search])

  const filterButtons: Array<{ id: MatrixFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: counts.all },
    { id: "different", label: "Different", count: counts.different },
    { id: "failures", label: "Failures", count: counts.failures },
    { id: "passes", label: "All Pass", count: counts.passes },
    { id: "highlighted", label: "Starred", count: counts.highlighted },
    { id: "human", label: "Human", count: counts.human },
  ]

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      {/* ElevenLabs-style Matrix Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-background px-4 py-2.5 sm:gap-2.5 sm:px-8">
        <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
          <FilterSearch
            value={search}
            onChange={setSearch}
            placeholder="Search text or /regex/…"
            className="w-full sm:w-[210px]"
          />

          <FilterSegmented
            value={filter}
            onChange={setFilter}
            options={filterButtons}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <FilterSegmented
            value={renderMode}
            onChange={setRenderMode}
            options={[
              { id: "markdown", label: "Markdown" },
              { id: "plain", label: "Plain" },
              { id: "json", label: "JSON" },
            ]}
          />

          <Button
            size="sm"
            variant="outline"
            onClick={() => setCompact((v) => !v)}
          >
            {compact ? "Expand Cells" : "Compact Cells"}
          </Button>

          <Button
            size="sm"
            variant="outline"
            disabled={regrade.isPending}
            onClick={() => regrade.mutate({ runId: race.id, runJudge: false })}
            title="Re-evaluate latest .md deterministic/regex/latency/cost assertions against cached outputs at $0.00 inference cost"
          >
            <RefreshCw
              className={cn("size-3.5", regrade.isPending && "animate-spin")}
            />
            Re-grade ($0)
          </Button>

          {/* Promptfoo-grade Export Bar: CSV + DPO JSONL */}
          <div className="inline-flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" asChild>
              <a
                href={`/api/races/${encodeURIComponent(race.id)}/export/csv`}
                download
                title="Export full comparison matrix to CSV"
              >
                <Download className="size-3" />
                CSV
              </a>
            </Button>
            <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" asChild>
              <a
                href={`/api/races/${encodeURIComponent(race.id)}/export/dpo`}
                download
                title="Export chosen/rejected DPO preference JSONL pairs (uses human overrides & stars)"
              >
                <Download className="size-3" />
                DPO
              </a>
            </Button>
          </div>
        </div>
      </div>

      {/* Scrollable Prompt × Variant Comparison Grid */}
      <div className="flex-1 overflow-auto">
        <table className="w-full min-w-[920px] border-separate border-spacing-0 text-left">
          <thead className="sticky top-0 z-20 bg-sidebar/95 backdrop-blur">
            <tr>
              <th className="sticky left-0 z-30 w-[290px] min-w-[260px] border-r border-b border-border bg-sidebar px-4 py-3 align-top">
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-foreground">
                    Prompt / Case ({filteredRows.length}/{rows.length})
                  </span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    Click star to highlight gold examples; click Pass/Fail to override &amp; calibrate judge.
                  </span>
                </div>
              </th>

              {race.variants.map((variant) => {
                const summary = summaryByVariantId.get(variant.id)
                const passPct = Math.round((summary?.passRate ?? 0) * 100)
                return (
                  <th
                    key={variant.id}
                    className="min-w-[320px] border-r border-b border-border px-4 py-3 align-top last:border-r-0"
                  >
                    <div className="flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-foreground">
                              {variant.name}
                            </span>
                            {variant.isBaseline ? (
                              <Badge variant="outline" className="text-[9px]">
                                Baseline
                              </Badge>
                            ) : null}
                            {variant.systemPromptOverride?.trim() ? (
                              <Badge variant="secondary" className="text-[9px]">
                                Prompt A/B
                              </Badge>
                            ) : null}
                          </div>
                          <span className="block truncate font-mono text-[10px] font-normal text-muted-foreground">
                            {variant.modelId}
                          </span>
                        </div>

                        {summary && !summary.gatePassed ? (
                          <Badge variant="destructive" className="gap-1 text-[10px]">
                            <ShieldAlert className="size-2.5" />
                            Gate Fail
                          </Badge>
                        ) : summary?.paretoOptimal ? (
                          <Badge variant="frontier" className="gap-1 text-[10px]">
                            <Sparkles className="size-2.5" />
                            Frontier
                          </Badge>
                        ) : null}
                      </div>

                      {/* Score Distribution Bar */}
                      <div className="flex flex-col gap-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all",
                              summary && !summary.gatePassed
                                ? "bg-destructive"
                                : "bg-frontier",
                            )}
                            style={{ width: `${passPct}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] font-normal text-muted-foreground tabular-nums">
                          <span className="font-semibold text-foreground">
                            {passPct}% pass · {formatPct(summary?.qualityScore ?? 0)} qual
                          </span>
                          <span>
                            {formatUsd(summary?.avgCostUsd)} ·{" "}
                            {formatMs(summary?.p50LatencyMs)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>

          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={race.variants.length + 1}
                  className="py-16 text-center text-xs text-muted-foreground"
                >
                  No prompts match the current filter or search query.
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => (
                <tr key={row.itemId} className="group align-top">
                  {/* Sticky Prompt Cell */}
                  <td className="sticky left-0 z-10 border-r border-b border-border bg-card px-4 py-3.5 group-hover:bg-sidebar/40">
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {row.itemId}
                        </Badge>
                        <Badge variant="secondary" className="capitalize text-[10px]">
                          {row.scenarioType}
                        </Badge>
                        {row.isDifferent ? (
                          <Badge variant="warning" className="text-[10px]">
                            Diff
                          </Badge>
                        ) : null}
                      </div>

                      <p className="text-xs leading-relaxed text-foreground">
                        {row.prompt}
                      </p>

                      {row.dsItem &&
                      (row.dsItem.mustInclude.length > 0 ||
                        row.dsItem.mustNotInclude.length > 0) ? (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {row.dsItem.mustInclude.slice(0, 3).map((m) => (
                            <span
                              key={m}
                              className="rounded bg-frontier-soft px-1.5 py-0.5 font-mono text-[10px] text-frontier"
                            >
                              +{m}
                            </span>
                          ))}
                          {row.dsItem.mustNotInclude.slice(0, 2).map((m) => (
                            <span
                              key={m}
                              className="rounded bg-destructive-soft px-1.5 py-0.5 font-mono text-[10px] text-destructive"
                            >
                              !{m}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      <Button
                        size="sm"
                        variant="ghost"
                        className="mt-1 h-6 w-fit px-1.5 text-[11px] text-muted-foreground"
                        onClick={() => onInspectItem(row.itemId)}
                      >
                        <Maximize2 className="size-3" />
                        Open Full Diff
                      </Button>
                    </div>
                  </td>

                  {/* Competing Variant Answer Cells */}
                  {row.cells.map((cell, idx) => {
                    const variant = race.variants[idx]
                    if (!cell) {
                      return (
                        <td
                          key={variant.id}
                          className="border-r border-b border-border bg-sidebar/20 px-4 py-3.5 text-xs text-muted-foreground last:border-r-0"
                        >
                          —
                        </td>
                      )
                    }

                    const review = reviewByResultId.get(cell.id) ?? null
                    const autoPass = Boolean(cell.grade?.passed)
                    const effectivePass = review?.verdict
                      ? review.verdict === "pass"
                      : autoPass
                    const isOverridden = Boolean(
                      review?.verdict &&
                        (review.verdict === "pass") !== autoPass,
                    )
                    const highlighted = Boolean(review?.highlighted)
                    const tps =
                      cell.latencyMs > 0 && cell.usage.outputTokens
                        ? Math.round(
                            cell.usage.outputTokens / (cell.latencyMs / 1000),
                          )
                        : null

                    return (
                      <td
                        key={cell.id}
                        className={cn(
                          "border-r border-b border-border px-3.5 py-3 align-top transition-colors last:border-r-0",
                          highlighted
                            ? "bg-amber-50/45"
                            : !effectivePass
                              ? "bg-destructive-soft/15"
                              : "bg-card",
                        )}
                      >
                        <div className="flex flex-col gap-2">
                          {/* Cell Header: Status + Inline Human Controls */}
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {effectivePass ? (
                                <Badge variant="frontier" className="text-[10px]">
                                  <CheckCircle2 className="size-2.5" />
                                  PASS · {formatPct(cell.grade?.qualityScore ?? 0)}
                                </Badge>
                              ) : (
                                <Badge variant="destructive" className="text-[10px]">
                                  <XCircle className="size-2.5" />
                                  FAIL · {formatPct(cell.grade?.qualityScore ?? 0)}
                                </Badge>
                              )}
                              {isOverridden ? (
                                <Badge variant="warning" className="text-[9px]">
                                  Human Override
                                </Badge>
                              ) : null}
                              {cell.cached ? (
                                <Badge
                                  variant="outline"
                                  className="gap-0.5 font-mono text-[9px]"
                                >
                                  <Zap className="size-2.5" />
                                  CACHE
                                </Badge>
                              ) : null}
                            </div>

                            {/* Quick Star + Pass/Fail Override */}
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  upsertReview.mutate({
                                    resultId: cell.id,
                                    highlighted: !highlighted,
                                  })
                                }
                                title="Highlight / star cell"
                                className={cn(
                                  "flex size-6 items-center justify-center rounded-md border transition-colors cursor-pointer",
                                  highlighted
                                    ? "border-amber-400 bg-amber-100 text-amber-700"
                                    : "border-transparent text-muted-foreground hover:border-border hover:bg-sidebar",
                                )}
                              >
                                <Star
                                  className={cn(
                                    "size-3",
                                    highlighted && "fill-amber-500",
                                  )}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  upsertReview.mutate({
                                    resultId: cell.id,
                                    verdict:
                                      review?.verdict === "pass" ? null : "pass",
                                  })
                                }
                                title="Mark Human Pass"
                                className={cn(
                                  "flex size-6 items-center justify-center rounded-md border transition-colors cursor-pointer",
                                  review?.verdict === "pass"
                                    ? "border-frontier bg-frontier-soft text-frontier"
                                    : "border-transparent text-muted-foreground hover:border-border hover:bg-sidebar",
                                )}
                              >
                                <ThumbsUp className="size-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  upsertReview.mutate({
                                    resultId: cell.id,
                                    verdict:
                                      review?.verdict === "fail" ? null : "fail",
                                  })
                                }
                                title="Mark Human Fail"
                                className={cn(
                                  "flex size-6 items-center justify-center rounded-md border transition-colors cursor-pointer",
                                  review?.verdict === "fail"
                                    ? "border-destructive bg-destructive-soft text-destructive"
                                    : "border-transparent text-muted-foreground hover:border-border hover:bg-sidebar",
                                )}
                              >
                                <ThumbsDown className="size-3" />
                              </button>
                            </div>
                          </div>

                          {/* Answer Body */}
                          <div
                            className={cn(
                              "overflow-y-auto rounded-lg border border-border/70 bg-background/80 p-2.5 text-xs",
                              compact ? "max-h-[190px]" : "max-h-none",
                            )}
                          >
                            {cell.answer ? (
                              renderMode === "markdown" ? (
                                <div className="eval-prose text-xs">
                                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                    {cell.answer}
                                  </ReactMarkdown>
                                </div>
                              ) : renderMode === "json" ? (
                                <pre className="whitespace-pre-wrap font-mono text-[11px] text-foreground">
                                  {formatJsonPreview(cell.answer)}
                                </pre>
                              ) : (
                                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-foreground">
                                  {cell.answer}
                                </pre>
                              )
                            ) : (
                              <span className="italic text-muted-foreground">
                                {cell.error || "No answer produced."}
                              </span>
                            )}
                          </div>

                          {/* Compact Assertion Chips */}
                          {cell.grade?.assertionResults &&
                          cell.grade.assertionResults.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {cell.grade.assertionResults.slice(0, 4).map((a, i) => (
                                <span
                                  key={`${a.type}-${i}`}
                                  className={cn(
                                    "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[9.5px]",
                                    a.pass
                                      ? "border-frontier-border bg-frontier-soft/70 text-frontier"
                                      : "border-destructive-border bg-destructive-soft text-destructive",
                                  )}
                                >
                                  {a.pass ? "✓" : "✕"} {a.label}
                                </span>
                              ))}
                            </div>
                          ) : cell.grade?.hardGateFailures.length ? (
                            <p className="truncate font-mono text-[10px] text-destructive">
                              Gate: {cell.grade.hardGateFailures.join(" · ")}
                            </p>
                          ) : null}

                          {review?.notes ? (
                            <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10.5px] text-amber-900">
                              Note: {review.notes}
                            </p>
                          ) : null}

                          {/* Inference Telemetry Footer */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                            <span className="inline-flex items-center gap-1 text-foreground">
                              <Coins className="size-2.5 text-muted-foreground" />
                              {formatUsd(cell.costUsd)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="size-2.5" />
                              {formatMs(cell.latencyMs)}
                              {tps ? ` · ${tps} tok/s` : ""}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Wrench className="size-2.5" />
                              {cell.toolCalls.length}
                            </span>
                          </div>
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
