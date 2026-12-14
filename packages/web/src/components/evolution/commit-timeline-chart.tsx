import { useMemo, useState } from "react"
import { GitCommitHorizontal, Sparkles } from "lucide-react"
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts"

import type { EvolutionPoint } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart"
import { cn, formatMs, formatPct, formatUsd, relativeTime } from "@/lib/utils"

type MetricMode = "quality" | "cost" | "latency"

type Props = {
  points: EvolutionPoint[]
  baseRunId: string | null
  headRunId: string | null
  onSelectHead: (runId: string) => void
  onSelectBase: (runId: string) => void
}

const METRIC_LABELS: Record<MetricMode, string> = {
  quality: "Quality & Pass Rate",
  cost: "Avg Cost ($)",
  latency: "Latency (p50)",
}

type TimelineDatum = {
  runId: string
  shortLabel: string
  primary: number
  secondary: number | null
  pt: EvolutionPoint
}

/**
 * Recharts Area + Line Commit Evolution Timeline.
 * Tracks Quality & Pass %, Avg Cost, or p50 Latency across git commits with
 * clickable Base (A) / Head (B) snapshot markers and shadcn interactive tooltips.
 */
export function CommitTimelineChart({
  points,
  baseRunId,
  headRunId,
  onSelectHead,
  onSelectBase,
}: Props) {
  const [metric, setMetric] = useState<MetricMode>("quality")
  const [hoveredRunId, setHoveredRunId] = useState<string | null>(null)

  const data = useMemo<TimelineDatum[]>(() => {
    return points.map((pt) => {
      const primary =
        metric === "quality"
          ? Math.round(pt.qualityScore * 1000) / 10
          : metric === "cost"
            ? Number((pt.avgCostUsd ?? 0).toFixed(5))
            : Math.round((pt.p50LatencyMs / 1000) * 10) / 10
      const secondary =
        metric === "quality" ? Math.round(pt.passRate * 1000) / 10 : null
      return {
        runId: pt.runId,
        shortLabel: pt.shortLabel,
        primary,
        secondary,
        pt,
      }
    })
  }, [points, metric])

  const domain = useMemo<[number, number]>(() => {
    if (metric === "quality") {
      const all = data.flatMap((d) =>
        d.secondary !== null ? [d.primary, d.secondary] : [d.primary],
      )
      const min = all.length ? Math.min(...all) : 0
      return [Math.max(0, Math.floor((min - 12) / 10) * 10), 100]
    }
    const maxVal = Math.max(
      ...data.map((d) => d.primary),
      metric === "cost" ? 0.002 : 2,
    )
    return [0, Number((maxVal * 1.2).toFixed(metric === "cost" ? 4 : 1))]
  }, [data, metric])

  const activePoint =
    points.find((p) => p.runId === hoveredRunId) ??
    points.find((p) => p.runId === headRunId) ??
    points[points.length - 1] ??
    null

  const formatTick = (v: number) => {
    if (metric === "quality") return `${Math.round(v)}%`
    if (metric === "cost")
      return v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(3)}`
    return `${v.toFixed(1)}s`
  }

  const primaryColor =
    metric === "quality"
      ? "#047857"
      : metric === "cost"
        ? "#4338ca"
        : "#0e0e11"

  const chartConfig: ChartConfig = {
    primary: {
      label:
        metric === "quality"
          ? "Quality %"
          : metric === "cost"
            ? "Avg Cost"
            : "Latency p50",
      color: primaryColor,
    },
    secondary: {
      label: "Pass Rate %",
      color: "#4338ca",
    },
  }

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-2xs">
      {/* Header & Metric Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">
              Eval Evolution Across Commits
            </h3>
            <Badge variant="outline" className="font-mono text-[10px]">
              {points.length} run{points.length === 1 ? "" : "s"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Click a commit dot to inspect as{" "}
            <strong className="text-foreground">Head (B)</strong> ·{" "}
            <kbd className="rounded border border-border bg-sidebar px-1 font-mono text-[10px]">
              Shift
            </kbd>
            +click to pin as{" "}
            <strong className="text-foreground">Base (A)</strong>.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-border bg-sidebar p-0.5 text-[11px]">
          {(["quality", "cost", "latency"] as MetricMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setMetric(mode)}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer",
                metric === mode
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {METRIC_LABELS[mode]}
            </button>
          ))}
        </div>
      </div>

      {points.length === 0 ? (
        <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">
          Run your first eval to start tracking commit-by-commit evolution.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Recharts Area + Line Evolution Plot */}
          <div className="h-[268px] lg:col-span-8">
            <ChartContainer config={chartConfig} className="h-full">
              <ComposedChart
                data={data}
                margin={{ top: 20, right: 20, bottom: 8, left: 4 }}
              >
                <defs>
                  <linearGradient
                    id="evalrace-evo-gradient"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop
                      offset="0%"
                      stopColor={primaryColor}
                      stopOpacity={0.22}
                    />
                    <stop
                      offset="100%"
                      stopColor={primaryColor}
                      stopOpacity={0.01}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis
                  dataKey="shortLabel"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  tick={{ fontSize: 10, fontFamily: "var(--font-mono)" }}
                />
                <YAxis
                  domain={domain}
                  tickLine={false}
                  axisLine={false}
                  width={52}
                  tick={{ fontSize: 10, fontFamily: "var(--font-mono)" }}
                  tickFormatter={formatTick}
                />
                <ChartTooltip
                  content={({ active, payload }) => {
                    const item = payload?.[0]?.payload as
                      | TimelineDatum
                      | undefined
                    if (!active || !item) return null
                    const pt = item.pt
                    return (
                      <div className="min-w-[200px] rounded-xl border border-border bg-card/98 px-3 py-2.5 text-xs shadow-lg backdrop-blur">
                        <div className="mb-1.5 border-b border-border/70 pb-1">
                          <div className="font-mono text-[11px] font-semibold text-foreground">
                            {pt.shortLabel}
                            {pt.gitBranch ? ` · ${pt.gitBranch}` : ""}
                          </div>
                          {pt.gitCommitMessage ? (
                            <div className="line-clamp-1 text-[10px] text-muted-foreground">
                              {pt.gitCommitMessage}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex flex-col gap-1 font-mono text-[11px] tabular-nums">
                          <div className="flex justify-between gap-3">
                            <span className="text-muted-foreground">Quality</span>
                            <span className="font-semibold text-frontier">
                              {formatPct(pt.qualityScore)}
                            </span>
                          </div>
                          <div className="flex justify-between gap-3">
                            <span className="text-muted-foreground">Pass</span>
                            <span className="font-semibold text-foreground">
                              {formatPct(pt.passRate)} ({pt.itemCount}q)
                            </span>
                          </div>
                          <div className="flex justify-between gap-3">
                            <span className="text-muted-foreground">
                              Avg Cost
                            </span>
                            <span>{formatUsd(pt.avgCostUsd)}</span>
                          </div>
                          <div className="flex justify-between gap-3">
                            <span className="text-muted-foreground">p50</span>
                            <span>{formatMs(pt.p50LatencyMs)}</span>
                          </div>
                        </div>
                      </div>
                    )
                  }}
                />

                <Area
                  type="monotone"
                  dataKey="primary"
                  stroke={primaryColor}
                  strokeWidth={2.5}
                  fill="url(#evalrace-evo-gradient)"
                  isAnimationActive={false}
                  dot={(props) => {
                    const { cx, cy, payload } = props as {
                      cx?: number
                      cy?: number
                      payload?: TimelineDatum
                    }
                    if (
                      typeof cx !== "number" ||
                      typeof cy !== "number" ||
                      !payload
                    ) {
                      return <g key="empty" />
                    }
                    const pt = payload.pt
                    const isHead = pt.runId === headRunId
                    const isBase = pt.runId === baseRunId
                    const fill = !pt.gatePassed
                      ? "#dc2626"
                      : isHead
                        ? "#047857"
                        : isBase
                          ? "#4338ca"
                          : "#0e0e11"

                    return (
                      <g
                        key={pt.runId}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredRunId(pt.runId)}
                        onMouseLeave={() => setHoveredRunId(null)}
                        onClick={(e) => {
                          if (e.shiftKey) {
                            onSelectBase(pt.runId)
                          } else {
                            onSelectHead(pt.runId)
                          }
                        }}
                      >
                        {isHead || isBase ? (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={11}
                            fill="none"
                            stroke={isHead ? "#047857" : "#4338ca"}
                            strokeWidth={1.5}
                            strokeDasharray={isBase ? "2 2" : undefined}
                            opacity={0.75}
                          />
                        ) : null}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={isHead || isBase ? 6 : 4.5}
                          fill={fill}
                          stroke="#ffffff"
                          strokeWidth={2}
                        />
                        {isHead || isBase ? (
                          <text
                            x={cx}
                            y={cy - 15}
                            textAnchor="middle"
                            className="fill-foreground font-mono text-[9.5px] font-semibold"
                          >
                            {isHead ? "B" : "A"}
                          </text>
                        ) : null}
                      </g>
                    )
                  }}
                />

                {metric === "quality" ? (
                  <Line
                    type="monotone"
                    dataKey="secondary"
                    stroke="#4338ca"
                    strokeWidth={1.75}
                    strokeDasharray="4 4"
                    dot={{ r: 3, fill: "#4338ca", strokeWidth: 0 }}
                    isAnimationActive={false}
                  />
                ) : null}
              </ComposedChart>
            </ChartContainer>
          </div>

          {/* Right Snapshot Card */}
          <div className="flex flex-col justify-between rounded-xl border border-border bg-sidebar/60 p-4 lg:col-span-4">
            {activePoint ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-xs font-semibold text-foreground">
                        {activePoint.shortLabel}
                      </span>
                      {activePoint.gitBranch ? (
                        <Badge
                          variant="outline"
                          className="font-mono text-[9px]"
                        >
                          {activePoint.gitBranch}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                      {activePoint.gitCommitMessage ??
                        `${activePoint.datasetName} (${activePoint.stage})`}
                    </p>
                  </div>
                  <Badge
                    variant={activePoint.gatePassed ? "frontier" : "destructive"}
                    className="shrink-0 text-[10px]"
                  >
                    {activePoint.gatePassed ? "Gate Pass" : "Gate Fail"}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <MiniMetric
                    label="Quality"
                    value={formatPct(activePoint.qualityScore)}
                  />
                  <MiniMetric
                    label="Pass Rate"
                    value={`${formatPct(activePoint.passRate)} (${activePoint.itemCount}q)`}
                  />
                  <MiniMetric
                    label="Avg Cost"
                    value={formatUsd(activePoint.avgCostUsd)}
                  />
                  <MiniMetric
                    label="Latency p50"
                    value={formatMs(activePoint.p50LatencyMs)}
                  />
                </div>

                <div className="flex flex-col gap-1 border-t border-border pt-2 text-[11px] text-muted-foreground">
                  <div className="flex items-center justify-between gap-2">
                    <span>Model</span>
                    <span className="truncate font-medium text-foreground">
                      {activePoint.selectedVariantName ??
                        activePoint.selectedModelId ??
                        "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Ran</span>
                    <span className="font-mono text-[10px]">
                      {relativeTime(activePoint.createdAt)}
                    </span>
                  </div>
                  {activePoint.datasetChangedFromPrev ? (
                    <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-warning">
                      <Sparkles className="size-3" />
                      Suite changed from previous snapshot
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-2.5 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-frontier" />
                Quality
              </span>
              {metric === "quality" ? (
                <span className="inline-flex items-center gap-1">
                  <span className="h-0.5 w-3 border-t border-dashed border-live" />
                  Pass %
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-destructive" />
                Gate Fail
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-2.5 py-1.5">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
        {value}
      </div>
    </div>
  )
}
