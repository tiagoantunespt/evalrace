import { useMemo, useState } from "react"
import {
  ArrowDownRight,
  ArrowUpRight,
  GitCommitHorizontal,
  Minus,
} from "lucide-react"
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  XAxis,
  YAxis,
} from "recharts"

import type {
  EvolutionCaseDiff,
  EvolutionRunDiff,
  RaceRun,
} from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/controls"
import { cn, formatMs } from "@/lib/utils"

export type DumbbellRow = {
  id: string
  label: string
  sublabel?: string
  from: number
  to: number
  /** `[min, max]` range consumed by Recharts `<Bar dataKey="range" />`. */
  range: [number, number]
  delta: number
  /** Higher is better for quality/pass; lower is better for latency/cost. */
  lowerIsBetter?: boolean
}

type DumbbellBarShapeProps = {
  x?: number
  y?: number
  width?: number
  height?: number
  payload?: DumbbellRow
}

function DumbbellBarShape({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  payload,
}: DumbbellBarShapeProps) {
  if (!payload) return null
  const cy = y + height / 2
  const absW = Math.abs(width)
  const leftX = width >= 0 ? x : x + width
  const rightX = leftX + absW

  const fromIsLeft = payload.from <= payload.to
  const fromX = fromIsLeft ? leftX : rightX
  const toX = fromIsLeft ? rightX : leftX

  const improved = payload.lowerIsBetter
    ? payload.delta < -0.001
    : payload.delta > 0.001
  const regressed = payload.lowerIsBetter
    ? payload.delta > 0.001
    : payload.delta < -0.001

  const strokeColor = payload.lowerIsBetter
    ? "#4338ca"
    : improved
      ? "#047857"
      : regressed
        ? "#dc2626"
        : "#71717a"

  return (
    <g>
      {/* Connecting bar between hollow 'from' dot and solid 'to' dot */}
      <line
        x1={fromX}
        y1={cy}
        x2={toX}
        y2={cy}
        stroke={strokeColor}
        strokeWidth={2.5}
        strokeLinecap="round"
        opacity={0.78}
      />
      {/* Hollow dot: From / Baseline / Base Commit A */}
      <circle
        cx={fromX}
        cy={cy}
        r={5}
        fill="#ffffff"
        stroke={strokeColor}
        strokeWidth={2.2}
      />
      {/* Solid dot: To / Challenger / Head Commit B */}
      <circle
        cx={toX}
        cy={cy}
        r={5.5}
        fill={strokeColor}
        stroke="#ffffff"
        strokeWidth={1.6}
      />
    </g>
  )
}

function shortName(name: string): string {
  const clean = name.replace(/\s*\([^)]*\)\s*/g, " ").trim()
  return clean.length > 22 ? `${clean.slice(0, 21)}…` : clean
}

/**
 * Reusable shadcn.io-inspired Dumbbell Stats Card (`stats-dumbbell-chart-card`).
 * Hairline-divided header KPI + takeaway sentence + hollow-vs-solid legend +
 * Recharts dumbbell plot + right-aligned signed delta column.
 */
export function DumbbellStatsCard({
  title,
  headlineMetric,
  headlineBadge,
  takeaway,
  fromLabel,
  toLabel,
  rows,
  unit,
  domain,
  lowerIsBetter = false,
  headerControls,
  onRowClick,
}: {
  title: string
  headlineMetric: string
  headlineBadge?: { label: string; variant: "frontier" | "destructive" | "warning" | "secondary" | "outline" }
  takeaway: string
  fromLabel: string
  toLabel: string
  rows: DumbbellRow[]
  unit: "%" | "s"
  domain: [number, number]
  lowerIsBetter?: boolean
  headerControls?: React.ReactNode
  onRowClick?: (row: DumbbellRow) => void
}) {
  const chartConfig: ChartConfig = {
    range: { label: `${fromLabel} → ${toLabel}`, color: "var(--chart-1)" },
  }

  const formatVal = (v: number) =>
    unit === "%" ? `${Math.round(v)}%` : `${v.toFixed(1)}s`

  const formatDelta = (d: number) => {
    const sign = d > 0 ? "+" : ""
    return unit === "%" ? `${sign}${Math.round(d)}pp` : `${sign}${d.toFixed(1)}s`
  }

  const TOP_MARGIN = 8
  const BOTTOM_MARGIN = 6
  const X_AXIS_HEIGHT = 28
  const ROW_HEIGHT = 42
  const chartHeight =
    TOP_MARGIN + rows.length * ROW_HEIGHT + X_AXIS_HEIGHT + BOTTOM_MARGIN

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xs">
      {/* Top Header Metric + Controls (hairline split) */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold tracking-tight text-foreground">
              {title}
            </span>
            {headlineBadge ? (
              <Badge variant={headlineBadge.variant} className="text-[10px]">
                {headlineBadge.label}
              </Badge>
            ) : null}
          </div>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="font-mono text-xl font-bold tracking-tight tabular-nums text-foreground">
              {headlineMetric}
            </span>
            <span className="text-xs text-muted-foreground">{takeaway}</span>
          </div>
        </div>
        {headerControls ? (
          <div className="flex flex-wrap items-center gap-2">{headerControls}</div>
        ) : null}
      </div>

      {/* Legend Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-sidebar/35 px-5 py-2 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={cn(
                "size-2.5 rounded-full border-2 bg-card",
                lowerIsBetter ? "border-live" : "border-foreground/65",
              )}
            />
            <span>{fromLabel}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <span
              className={cn(
                "size-2.5 rounded-full",
                lowerIsBetter ? "bg-live" : "bg-frontier",
              )}
            />
            <span>{toLabel}</span>
          </span>
        </div>
        <span className="font-mono text-[10px]">Sorted by gap magnitude</span>
      </div>

      {/* Dumbbell Recharts Body + Pixel-Aligned Signed Delta Column */}
      {rows.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-muted-foreground">
          Not enough data points yet for a dumbbell comparison.
        </div>
      ) : (
        <div className="grid flex-1 grid-cols-1 gap-3 px-4 py-4 md:grid-cols-12 md:items-start">
          <div className="md:col-span-8" style={{ height: chartHeight }}>
            <ChartContainer config={chartConfig} className="h-full">
              <ComposedChart
                layout="vertical"
                data={rows}
                margin={{
                  top: TOP_MARGIN,
                  right: 26,
                  bottom: BOTTOM_MARGIN,
                  left: 4,
                }}
              >
                <CartesianGrid
                  horizontal={false}
                  strokeDasharray="3 3"
                  stroke="#ececf0"
                />
                <XAxis
                  type="number"
                  domain={domain}
                  height={X_AXIS_HEIGHT}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10, fontFamily: "var(--font-mono)" }}
                  tickFormatter={(v: number) =>
                    unit === "%" ? `${Math.round(v)}%` : `${Math.round(v)}s`
                  }
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={unit === "s" ? 132 : 96}
                  padding={{ top: 0, bottom: 0 }}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "#18181b" }}
                />
                <ChartTooltip
                  cursor={{ fill: "rgba(14,14,17,0.035)" }}
                  content={({ active, payload }) => {
                    const row = payload?.[0]?.payload as DumbbellRow | undefined
                    if (!active || !row) return null
                    return (
                      <div className="min-w-[180px] rounded-xl border border-border bg-card/98 px-3 py-2.5 text-xs shadow-lg backdrop-blur">
                        <div className="mb-1.5 border-b border-border/70 pb-1 font-semibold text-foreground">
                          {row.label}
                          {row.sublabel ? (
                            <span className="ml-1.5 font-mono text-[10px] font-normal text-muted-foreground">
                              {row.sublabel}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex flex-col gap-1 font-mono text-[11px] tabular-nums">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-muted-foreground">{fromLabel}</span>
                            <span className="font-medium text-foreground">
                              {formatVal(row.from)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-muted-foreground">{toLabel}</span>
                            <span className="font-semibold text-foreground">
                              {formatVal(row.to)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-3 border-t border-border/70 pt-1">
                            <span className="font-sans text-[10px] text-muted-foreground">
                              Gap
                            </span>
                            <span className="font-semibold text-foreground">
                              {formatDelta(row.delta)}
                            </span>
                          </div>
                        </div>
                      </div>
                    )
                  }}
                />
                <Bar
                  dataKey="range"
                  barSize={18}
                  isAnimationActive={false}
                  shape={<DumbbellBarShape />}
                  onClick={(entry) => {
                    const row = entry?.payload as DumbbellRow | undefined
                    if (row) onRowClick?.(row)
                  }}
                />
              </ComposedChart>
            </ChartContainer>
          </div>

          {/* Right-aligned Value Range & Signed Delta Rail (locked 1:1 to Recharts band centers) */}
          <div className="md:col-span-4">
            <div
              className="flex flex-col border-t border-border pt-2 md:border-t-0 md:border-l md:pl-3.5 md:pt-0"
              style={{ marginTop: TOP_MARGIN }}
            >
              {rows.map((row) => {
                const improved = lowerIsBetter
                  ? row.delta < -0.1
                  : row.delta > 0.1
                const regressed = lowerIsBetter
                  ? row.delta > 0.1
                  : row.delta < -0.1
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => onRowClick?.(row)}
                    title={`${row.label}: ${formatVal(row.from)} → ${formatVal(row.to)}`}
                    style={{ height: ROW_HEIGHT }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg px-2 text-left transition-colors",
                      onRowClick && "cursor-pointer hover:bg-sidebar",
                    )}
                  >
                    <span className="whitespace-nowrap font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {formatVal(row.from)} → {formatVal(row.to)}
                    </span>
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] font-semibold tabular-nums",
                        lowerIsBetter
                          ? "text-live"
                          : improved
                            ? "text-frontier"
                            : regressed
                              ? "text-destructive"
                              : "text-muted-foreground",
                      )}
                    >
                      {formatDelta(row.delta)}
                      {Math.abs(row.delta) < 0.1 ? (
                        <Minus className="size-3 opacity-60" />
                      ) : row.delta > 0 ? (
                        <ArrowUpRight className="size-3" />
                      ) : (
                        <ArrowDownRight className="size-3" />
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Report Dumbbell Card: compares two selected models across every scenario
 * (Quality gap) OR inspects Latency Spread (p50 → p95) across all models.
 */
export function RaceDumbbellCard({
  race,
  onInspectScenario,
  onInspectVariant,
}: {
  race: RaceRun
  onInspectScenario?: (scenarioType: string) => void
  onInspectVariant?: (variantId: string) => void
}) {
  const [mode, setMode] = useState<"scenario-gap" | "latency-spread">(
    "scenario-gap",
  )

  const sortedByQuality = useMemo(
    () =>
      [...race.summaries]
        .filter((s) => s.itemsCompleted > 0)
        .sort((a, b) => b.qualityScore - a.qualityScore),
    [race.summaries],
  )

  const defaultToId = sortedByQuality[0]?.variantId ?? ""
  const defaultFromId =
    sortedByQuality.find((s) => s.variantId !== defaultToId)?.variantId ??
    defaultToId

  const [fromId, setFromId] = useState<string>(defaultFromId)
  const [toId, setToId] = useState<string>(defaultToId)

  const effectiveFromId = sortedByQuality.some((s) => s.variantId === fromId)
    ? fromId
    : defaultFromId
  const effectiveToId = sortedByQuality.some((s) => s.variantId === toId)
    ? toId
    : defaultToId

  const fromSummary = sortedByQuality.find(
    (s) => s.variantId === effectiveFromId,
  )
  const toSummary = sortedByQuality.find((s) => s.variantId === effectiveToId)

  const scenarioRows = useMemo<DumbbellRow[]>(() => {
    if (!fromSummary || !toSummary) return []
    const rows: DumbbellRow[] = []
    for (const sw of race.scenarioWinners) {
      const a = sw.standings.find((st) => st.variantId === fromSummary.variantId)
      const b = sw.standings.find((st) => st.variantId === toSummary.variantId)
      if (!a && !b) continue
      const fromVal = Math.round((a?.qualityScore ?? 0) * 1000) / 10
      const toVal = Math.round((b?.qualityScore ?? 0) * 1000) / 10
      rows.push({
        id: sw.scenarioType,
        label:
          sw.scenarioType.charAt(0).toUpperCase() + sw.scenarioType.slice(1),
        sublabel: `${sw.itemCount}q`,
        from: fromVal,
        to: toVal,
        range: [Math.min(fromVal, toVal), Math.max(fromVal, toVal)],
        delta: Math.round((toVal - fromVal) * 10) / 10,
      })
    }
    return rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
  }, [race.scenarioWinners, fromSummary, toSummary])

  const latencyRows = useMemo<DumbbellRow[]>(() => {
    return sortedByQuality
      .filter((s) => s.p50LatencyMs > 0)
      .map((s) => {
        const p50 = Math.round((s.p50LatencyMs / 1000) * 10) / 10
        const p95 = Math.round((Math.max(s.p95LatencyMs, s.p50LatencyMs) / 1000) * 10) / 10
        return {
          id: s.variantId,
          label: shortName(s.variantName),
          sublabel: `TTFT ${s.p50TtftMs ? formatMs(s.p50TtftMs) : "—"}`,
          from: p50,
          to: p95,
          range: [p50, p95] as [number, number],
          delta: Math.round((p95 - p50) * 10) / 10,
          lowerIsBetter: true,
        }
      })
      .sort((a, b) => b.delta - a.delta)
  }, [sortedByQuality])

  if (sortedByQuality.length === 0) return null

  const modeSwitcher = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-lg border border-border bg-sidebar p-0.5 text-[11px]">
        <button
          type="button"
          onClick={() => setMode("scenario-gap")}
          className={cn(
            "rounded-md px-2 py-1 font-medium transition-colors cursor-pointer",
            mode === "scenario-gap"
              ? "bg-card text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          Model Gap
        </button>
        <button
          type="button"
          onClick={() => setMode("latency-spread")}
          className={cn(
            "rounded-md px-2 py-1 font-medium transition-colors cursor-pointer",
            mode === "latency-spread"
              ? "bg-card text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          p50 → p95 Latency
        </button>
      </div>

      {mode === "scenario-gap" && sortedByQuality.length >= 2 ? (
        <div className="flex items-center gap-1.5 text-[11px]">
          <Select value={effectiveFromId} onValueChange={setFromId}>
            <SelectTrigger className="h-7 w-[140px] text-[11px] [&>span]:truncate">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {sortedByQuality.map((s) => (
                  <SelectItem key={s.variantId} value={s.variantId}>
                    {shortName(s.variantName)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">→</span>
          <Select value={effectiveToId} onValueChange={setToId}>
            <SelectTrigger className="h-7 w-[140px] text-[11px] [&>span]:truncate">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {sortedByQuality.map((s) => (
                  <SelectItem key={s.variantId} value={s.variantId}>
                    {shortName(s.variantName)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  )

  if (mode === "latency-spread") {
    const rawMax = Math.max(...latencyRows.map((r) => r.to), 5) * 1.12
    const step = rawMax > 80 ? 20 : rawMax > 30 ? 10 : 5
    const maxSec = Math.max(10, Math.ceil(rawMax / step) * step)
    const tightest = [...latencyRows].sort((a, b) => a.to - b.to)[0]
    return (
      <DumbbellStatsCard
        title="Latency Spread (Median p50 → Tail p95)"
        headlineMetric={tightest ? `${tightest.to.toFixed(1)}s p95` : "—"}
        headlineBadge={{ label: "Tail Predictability", variant: "secondary" }}
        takeaway={
          tightest
            ? `${tightest.label} has the tightest tail latency (${tightest.from.toFixed(1)}s → ${tightest.to.toFixed(1)}s).`
            : "Compare median vs. tail latency across evaluated models."
        }
        fromLabel="Median p50"
        toLabel="Tail p95"
        rows={latencyRows}
        unit="s"
        domain={[0, maxSec]}
        lowerIsBetter
        headerControls={modeSwitcher}
        onRowClick={(row) => onInspectVariant?.(row.id)}
      />
    )
  }

  const avgDelta =
    scenarioRows.length > 0
      ? Math.round(
          (scenarioRows.reduce((a, r) => a + r.delta, 0) / scenarioRows.length) *
            10,
        ) / 10
      : 0
  const biggest = scenarioRows[0]

  return (
    <DumbbellStatsCard
      title="Scenario Quality Gap (Dumbbell)"
      headlineMetric={`${avgDelta > 0 ? "+" : ""}${avgDelta}pp avg`}
      headlineBadge={{
        label:
          avgDelta > 0
            ? `${shortName(toSummary?.variantName ?? "")} leads`
            : avgDelta < 0
              ? `${shortName(fromSummary?.variantName ?? "")} leads`
              : "Tied",
        variant: avgDelta >= 0 ? "frontier" : "warning",
      }}
      takeaway={
        biggest
          ? `Largest swing on ${biggest.label} (${biggest.delta > 0 ? "+" : ""}${Math.round(biggest.delta)}pp). Click a row to compare answers.`
          : "Compare any two raced models across scenario types."
      }
      fromLabel={shortName(fromSummary?.variantName ?? "Model A")}
      toLabel={shortName(toSummary?.variantName ?? "Model B")}
      rows={scenarioRows}
      unit="%"
      domain={[0, 100]}
      headerControls={modeSwitcher}
      onRowClick={(row) => onInspectScenario?.(row.id)}
    />
  )
}

/**
 * Evolution Dumbbell Card: shows Base Commit A (hollow) → Head Commit B (solid)
 * per-question quality movement sorted by largest shift.
 */
export function EvolutionDumbbellCard({
  diff,
  onSelectCase,
}: {
  diff: EvolutionRunDiff
  onSelectCase?: (c: EvolutionCaseDiff) => void
}) {
  const rows = useMemo<DumbbellRow[]>(() => {
    return diff.cases
      .map((c) => {
        const from = Math.round(c.beforeQuality * 1000) / 10
        const to = Math.round(c.afterQuality * 1000) / 10
        return {
          id: c.itemId,
          label: c.itemId.length > 20 ? `${c.itemId.slice(0, 19)}…` : c.itemId,
          sublabel: c.scenarioType,
          from,
          to,
          range: [Math.min(from, to), Math.max(from, to)] as [number, number],
          delta: Math.round((to - from) * 10) / 10,
        }
      })
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 12)
  }, [diff.cases])

  if (rows.length === 0) return null

  const deltaPp = Math.round(diff.qualityDelta * 1000) / 10
  const baseLbl = diff.baseCommit ? `Base ${diff.baseCommit}` : "Base Run A"
  const headLbl = diff.headCommit ? `Head ${diff.headCommit}` : "Head Run B"

  return (
    <DumbbellStatsCard
      title="Commit Quality Movement (Base A → Head B)"
      headlineMetric={`${deltaPp > 0 ? "+" : ""}${deltaPp}pp`}
      headlineBadge={{
        label:
          diff.verdict === "improved"
            ? `+${diff.fixedCount} fixed`
            : diff.verdict === "regressed"
              ? `-${diff.regressedCount} regressed`
              : `${diff.sharedItemCount} paired cases`,
        variant:
          diff.verdict === "improved"
            ? "frontier"
            : diff.verdict === "regressed"
              ? "destructive"
              : "secondary",
      }}
      takeaway={diff.headline}
      fromLabel={baseLbl}
      toLabel={headLbl}
      rows={rows}
      unit="%"
      domain={[0, 100]}
      headerControls={
        <Badge variant="outline" className="gap-1 font-mono text-[10px]">
          <GitCommitHorizontal className="size-3" />
          {baseLbl} → {headLbl}
        </Badge>
      }
      onRowClick={(row) => {
        const hit = diff.cases.find((c) => c.itemId === row.id)
        if (hit) onSelectCase?.(hit)
      }}
    />
  )
}
