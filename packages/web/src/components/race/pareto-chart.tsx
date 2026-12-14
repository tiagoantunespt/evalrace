import { useMemo, useState } from "react"
import { ShieldAlert, Sparkles } from "lucide-react"

import type {
  RaceItemResult,
  RacerVariant,
  VariantSummary,
} from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

type XAxisKey = "avgCostUsd" | "cpstUsd" | "p50LatencyMs"
type YAxisKey = "qualityScore" | "passRate" | "passPowerK"

type Props = {
  summaries: VariantSummary[]
  variants: RacerVariant[]
  results?: RaceItemResult[]
  selectedVariantId?: string | null
  onSelectVariant?: (variantId: string) => void
}

const X_LABELS: Record<XAxisKey, string> = {
  avgCostUsd: "Avg Cost / Request ($)",
  cpstUsd: "Cost Per Successful Task ($)",
  p50LatencyMs: "Median Latency p50 (s)",
}

const Y_LABELS: Record<YAxisKey, string> = {
  qualityScore: "Quality Score (%)",
  passRate: "Pass Rate (%)",
  passPowerK: "pass^k Reliability (%)",
}

function shortChartLabel(name: string): string {
  const withoutParens = name.replace(/\s*\([^)]*\)\s*/g, " ").trim()
  const base = withoutParens.length >= 4 ? withoutParens : name.trim()
  return base.length > 26 ? `${base.slice(0, 25)}…` : base
}

type Rect = { x: number; y: number; w: number; h: number }

function rectsOverlap(a: Rect, b: Rect, pad = 4): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  )
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function ParetoChart({
  summaries,
  variants,
  results = [],
  selectedVariantId,
  onSelectVariant,
}: Props) {
  const [xAxis, setXAxis] = useState<XAxisKey>("avgCostUsd")
  const [yAxis, setYAxis] = useState<YAxisKey>("qualityScore")
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  const variantById = useMemo(
    () => new Map(variants.map((v) => [v.id, v])),
    [variants],
  )

  // Recover observed mean cost from priced runs when 1-2 items timed out (so
  // partially-priced models never falsely stack at $0.0000 on the Y-axis).
  const observedCostByVariant = useMemo(() => {
    const map = new Map<
      string,
      { avgCostUsd: number; cpstUsd: number | null; priced: number; total: number }
    >()
    if (results.length === 0) return map
    const grouped = new Map<string, RaceItemResult[]>()
    for (const r of results) {
      const arr = grouped.get(r.variantId) ?? []
      arr.push(r)
      grouped.set(r.variantId, arr)
    }
    for (const [vid, rows] of grouped.entries()) {
      const priced = rows.filter(
        (r) => typeof r.costUsd === "number" && Number.isFinite(r.costUsd) && r.costUsd > 0,
      )
      if (priced.length === 0) continue
      const sum = priced.reduce((acc, r) => acc + (r.costUsd ?? 0), 0)
      const avg = sum / priced.length
      const passedCount = rows.filter((r) => r.grade?.passed).length
      const cpst =
        passedCount > 0 ? (avg * rows.length) / passedCount : null
      map.set(vid, {
        avgCostUsd: avg,
        cpstUsd: cpst,
        priced: priced.length,
        total: rows.length,
      })
    }
    return map
  }, [results])

  const points = useMemo(() => {
    return summaries
      .filter((s) => s.itemsCompleted > 0)
      .map((s) => {
        const obs = observedCostByVariant.get(s.variantId)
        const effectiveAvgCost = s.avgCostUsd ?? obs?.avgCostUsd ?? null
        const effectiveCpst = s.cpstUsd ?? obs?.cpstUsd ?? effectiveAvgCost
        const isPartialCost = s.avgCostUsd === null && obs !== undefined

        const rawX =
          xAxis === "p50LatencyMs"
            ? s.p50LatencyMs / 1000
            : xAxis === "cpstUsd"
              ? (effectiveCpst ?? 0)
              : (effectiveAvgCost ?? 0)
        const rawY =
          yAxis === "passRate"
            ? s.passRate * 100
            : yAxis === "passPowerK"
              ? s.passPowerK * 100
              : s.qualityScore * 100
        return {
          summary: s,
          x: rawX,
          y: rawY,
          effectiveAvgCost,
          effectiveCpst,
          isPartialCost,
          pricedCount: obs?.priced ?? s.itemsCompleted,
          totalCount: obs?.total ?? s.itemsCompleted,
        }
      })
  }, [summaries, observedCostByVariant, xAxis, yAxis])

  const W = 720
  const H = 310
  const PAD = { top: 28, right: 32, bottom: 48, left: 60 }
  const INSET_X = 18
  const INSET_Y = 16
  const plotW = W - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom
  const innerW = plotW - INSET_X * 2
  const innerH = plotH - INSET_Y * 2

  const maxX = Math.max(
    ...points.map((p) => p.x),
    xAxis === "p50LatencyMs" ? 10 : 0.004,
  )
  const paddedMaxX = maxX * 1.15
  const minY = Math.max(0, Math.min(...points.map((p) => p.y), 40) - 10)
  const maxY = 100

  const toSvgX = (x: number) =>
    PAD.left + INSET_X + (paddedMaxX > 0 ? (x / paddedMaxX) * innerW : 0)
  const toSvgY = (y: number) =>
    PAD.top +
    INSET_Y +
    innerH -
    ((y - minY) / Math.max(1, maxY - minY)) * innerH

  // Compute empirical frontier polyline along current (lower X, higher Y) for gate-passed models
  const frontierPolyline = useMemo(() => {
    const eligible = points
      .filter((p) => p.summary.gatePassed)
      .sort((a, b) => a.x - b.x || b.y - a.y)
    const frontier: typeof eligible = []
    let bestY = -Infinity
    for (const pt of eligible) {
      if (pt.y > bestY) {
        frontier.push(pt)
        bestY = pt.y
      }
    }
    return frontier
  }, [points])

  // Collision-free 2D label placement inside plot bounds
  const placedLabels = useMemo(() => {
    const labelH = 20
    const placed: Rect[] = []
    const dotBoxes: Rect[] = points.map((pt) => {
      const cx = toSvgX(pt.x)
      const cy = toSvgY(pt.y)
      return { x: cx - 10, y: cy - 10, w: 20, h: 20 }
    })

    const minBoxX = PAD.left + 6
    const maxBoxX = PAD.left + plotW - 6
    const minBoxY = PAD.top + 6
    const maxBoxY = PAD.top + plotH - 6

    // Sort top-to-bottom then left-to-right for deterministic greedy packing
    const order = points
      .map((pt, idx) => ({ pt, idx, cx: toSvgX(pt.x), cy: toSvgY(pt.y) }))
      .sort((a, b) => a.cy - b.cy || a.cx - b.cx)

    const result = new Map<
      string,
      {
        label: string
        box: Rect
        needsLeader: boolean
      }
    >()

    for (const { pt, cx, cy } of order) {
      const label = shortChartLabel(pt.summary.variantName)
      const labelW = Math.max(64, Math.min(185, label.length * 6.3 + 14))

      // Candidate offsets around the point (prefer right, above-right, left, above, below, then stepped nudges)
      const candidates: Array<{ x: number; y: number }> = [
        { x: cx + 12, y: cy - labelH / 2 },
        { x: cx + 12, y: cy - labelH - 6 },
        { x: cx - labelW - 12, y: cy - labelH / 2 },
        { x: cx - labelW / 2, y: cy - labelH - 12 },
        { x: cx + 12, y: cy + 8 },
        { x: cx - labelW - 12, y: cy - labelH - 6 },
        { x: cx - labelW / 2, y: cy + 12 },
        { x: cx - labelW - 12, y: cy + 8 },
        // Secondary vertical offsets if dense cluster (e.g. multiple 0% pass points)
        { x: cx + 12, y: cy - labelH * 2 - 12 },
        { x: cx - labelW / 2, y: cy - labelH * 2 - 16 },
        { x: cx + 12, y: cy + labelH + 14 },
        { x: cx - labelW - 12, y: cy - labelH * 2 - 12 },
        { x: cx + 28, y: cy - labelH * 3 - 14 },
      ]

      let bestBox: Rect | null = null
      let bestScore = Number.POSITIVE_INFINITY

      for (const cand of candidates) {
        const box: Rect = {
          x: clamp(cand.x, minBoxX, maxBoxX - labelW),
          y: clamp(cand.y, minBoxY, maxBoxY - labelH),
          w: labelW,
          h: labelH,
        }
        const hitsLabel = placed.some((p) => rectsOverlap(box, p, 4))
        const hitsDot = dotBoxes.some((d) => rectsOverlap(box, d, 2))
        if (!hitsLabel && !hitsDot) {
          bestBox = box
          break
        }
        // Track fallback with fewest collisions + closest to dot
        const penalty =
          (hitsLabel ? 1000 : 0) +
          (hitsDot ? 300 : 0) +
          Math.hypot(box.x + box.w / 2 - cx, box.y + box.h / 2 - cy)
        if (penalty < bestScore) {
          bestScore = penalty
          bestBox = box
        }
      }

      const finalBox = bestBox ?? {
        x: clamp(cx + 12, minBoxX, maxBoxX - labelW),
        y: clamp(cy - labelH / 2, minBoxY, maxBoxY - labelH),
        w: labelW,
        h: labelH,
      }
      placed.push(finalBox)

      const nearestX = clamp(cx, finalBox.x, finalBox.x + finalBox.w)
      const nearestY = clamp(cy, finalBox.y, finalBox.y + finalBox.h)
      const needsLeader = Math.hypot(nearestX - cx, nearestY - cy) > 15

      result.set(pt.summary.variantId, { label, box: finalBox, needsLeader })
    }

    return result
  }, [points, paddedMaxX, minY, maxY])

  const activePoint =
    points.find((p) => p.summary.variantId === hoveredId) ??
    points.find((p) => p.summary.variantId === selectedVariantId) ??
    frontierPolyline[frontierPolyline.length - 1] ??
    points[0] ??
    null

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => paddedMaxX * t)
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(
    (t) => minY + (maxY - minY) * t,
  )

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">
              Gated Pareto Frontier
            </h3>
            <Badge variant="frontier" className="text-[10px]">
              Top-left = Better &amp; Cheaper
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Only safety-gate passing models can sit on the frontier. Hover or click
            any variant to inspect OpenRouter properties.
          </p>
        </div>

        {/* Axis toggles */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <div className="inline-flex rounded-lg border border-border bg-sidebar p-0.5">
            {(["avgCostUsd", "cpstUsd", "p50LatencyMs"] as XAxisKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setXAxis(key)}
                className={cn(
                  "rounded-md px-2 py-1 font-medium transition-colors cursor-pointer",
                  xAxis === key
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {key === "avgCostUsd"
                  ? "Avg $"
                  : key === "cpstUsd"
                    ? "CPST"
                    : "Latency"}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-border bg-sidebar p-0.5">
            {(["qualityScore", "passRate", "passPowerK"] as YAxisKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setYAxis(key)}
                className={cn(
                  "rounded-md px-2 py-1 font-medium transition-colors cursor-pointer",
                  yAxis === key
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {key === "qualityScore"
                  ? "Quality"
                  : key === "passRate"
                    ? "Pass %"
                    : "pass^k"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {points.length === 0 ? (
        <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">
          Run a race to plot models on the Gated Pareto Frontier.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-auto w-full select-none"
              role="img"
              aria-label="Gated Pareto Frontier Chart"
            >
              {/* Sweet-spot subtle gradient region (top-left) */}
              <defs>
                <linearGradient id="evalrace-sweetspot" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#059669" stopOpacity="0.07" />
                  <stop offset="65%" stopColor="#059669" stopOpacity="0" />
                </linearGradient>
              </defs>
              <rect
                x={PAD.left}
                y={PAD.top}
                width={plotW}
                height={plotH}
                rx={10}
                fill="url(#evalrace-sweetspot)"
                stroke="#e6e6eb"
                strokeWidth={1}
              />

              {/* Grid lines */}
              {yTicks.map((tick, i) => {
                const cy = toSvgY(tick)
                return (
                  <g key={`y-${i}`}>
                    <line
                      x1={PAD.left}
                      x2={PAD.left + plotW}
                      y1={cy}
                      y2={cy}
                      stroke="#ececf0"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={PAD.left - 8}
                      y={cy + 3.5}
                      textAnchor="end"
                      className="fill-muted-foreground font-mono text-[10px]"
                    >
                      {Math.round(tick)}%
                    </text>
                  </g>
                )
              })}

              {xTicks.map((tick, i) => {
                const cx = toSvgX(tick)
                return (
                  <g key={`x-${i}`}>
                    <line
                      x1={cx}
                      x2={cx}
                      y1={PAD.top}
                      y2={PAD.top + plotH}
                      stroke="#ececf0"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={cx}
                      y={PAD.top + plotH + 17}
                      textAnchor="middle"
                      className="fill-muted-foreground font-mono text-[10px]"
                    >
                      {xAxis === "p50LatencyMs"
                        ? `${tick.toFixed(1)}s`
                        : `$${tick.toFixed(4)}`}
                    </text>
                  </g>
                )
              })}

              {/* Axis captions */}
              <text
                x={PAD.left + plotW / 2}
                y={H - 8}
                textAnchor="middle"
                className="fill-muted-foreground text-[10px] font-medium"
              >
                {X_LABELS[xAxis]}
              </text>
              <text
                x={16}
                y={PAD.top + plotH / 2}
                textAnchor="middle"
                transform={`rotate(-90 16 ${PAD.top + plotH / 2})`}
                className="fill-muted-foreground text-[10px] font-medium"
              >
                {Y_LABELS[yAxis]}
              </text>

              {/* Frontier curve */}
              {frontierPolyline.length >= 2 ? (
                <polyline
                  fill="none"
                  stroke="#059669"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  points={frontierPolyline
                    .map((p) => `${toSvgX(p.x)},${toSvgY(p.y)}`)
                    .join(" ")}
                />
              ) : null}

              {/* Leader lines rendered underneath dots & labels */}
              {points.map((pt) => {
                const placed = placedLabels.get(pt.summary.variantId)
                if (!placed?.needsLeader) return null
                const cx = toSvgX(pt.x)
                const cy = toSvgY(pt.y)
                const tx = clamp(cx, placed.box.x, placed.box.x + placed.box.w)
                const ty = clamp(cy, placed.box.y, placed.box.y + placed.box.h)
                return (
                  <line
                    key={`leader-${pt.summary.variantId}`}
                    x1={cx}
                    y1={cy}
                    x2={tx}
                    y2={ty}
                    stroke={!pt.summary.gatePassed ? "#dc2626" : "#71717a"}
                    strokeWidth={1}
                    strokeDasharray="2 2"
                    opacity={0.45}
                  />
                )
              })}

              {/* Data points + collision-free pill labels */}
              {points.map((pt) => {
                const s = pt.summary
                const cx = toSvgX(pt.x)
                const cy = toSvgY(pt.y)
                const placed = placedLabels.get(s.variantId)
                const isFrontier = frontierPolyline.some(
                  (f) => f.summary.variantId === s.variantId,
                )
                const isActive =
                  hoveredId === s.variantId ||
                  selectedVariantId === s.variantId
                const fill = !s.gatePassed
                  ? "#dc2626"
                  : isFrontier
                    ? "#059669"
                    : "#0e0e11"

                return (
                  <g
                    key={s.variantId}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredId(s.variantId)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={() => onSelectVariant?.(s.variantId)}
                  >
                    <title>{s.variantName}</title>
                    {s.isBaseline ? (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={12}
                        fill="none"
                        stroke="#0e0e11"
                        strokeWidth={1.25}
                        strokeDasharray="2 2"
                        opacity={0.45}
                      />
                    ) : null}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isActive ? 8 : 6.5}
                      fill={fill}
                      stroke="#ffffff"
                      strokeWidth={2}
                      opacity={s.gatePassed ? 1 : 0.85}
                    />
                    {placed ? (
                      <g>
                        <rect
                          x={placed.box.x}
                          y={placed.box.y}
                          width={placed.box.w}
                          height={placed.box.h}
                          rx={6}
                          fill="#ffffff"
                          fillOpacity={isActive ? 0.98 : 0.9}
                          stroke={
                            isActive
                              ? fill
                              : !s.gatePassed
                                ? "#fecaca"
                                : isFrontier
                                  ? "#a7f3d0"
                                  : "#e6e6eb"
                          }
                          strokeWidth={isActive ? 1.25 : 0.85}
                        />
                        <text
                          x={placed.box.x + 7}
                          y={placed.box.y + 13.5}
                          className={cn(
                            "text-[10px] font-medium",
                            !s.gatePassed
                              ? "fill-destructive"
                              : isFrontier
                                ? "fill-foreground font-semibold"
                                : "fill-foreground/85",
                          )}
                        >
                          {placed.label}
                        </text>
                      </g>
                    ) : null}
                  </g>
                )
              })}
            </svg>
          </div>

          {/* Right Inspection Card */}
          <div className="flex flex-col justify-between rounded-xl border border-border bg-sidebar/60 p-4 lg:col-span-4">
            {activePoint ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-foreground">
                      {activePoint.summary.variantName}
                    </p>
                    <p className="truncate font-mono text-[10px] text-muted-foreground">
                      {activePoint.summary.modelId}
                    </p>
                  </div>
                  {!activePoint.summary.gatePassed ? (
                    <Badge variant="destructive" className="gap-1 text-[10px]">
                      <ShieldAlert className="size-2.5" />
                      Gate Fail
                    </Badge>
                  ) : activePoint.summary.paretoOptimal ? (
                    <Badge variant="frontier" className="gap-1 text-[10px]">
                      <Sparkles className="size-2.5" />
                      Frontier
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="text-[10px]">
                      Dominated
                    </Badge>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <MiniStat
                    label="Quality"
                    value={formatPct(activePoint.summary.qualityScore)}
                  />
                  <MiniStat
                    label="Pass / pass^k"
                    value={`${formatPct(activePoint.summary.passRate)} / ${formatPct(activePoint.summary.passPowerK)}`}
                  />
                  <MiniStat
                    label={
                      activePoint.isPartialCost
                        ? `Avg Cost (${activePoint.pricedCount}/${activePoint.totalCount})`
                        : "Avg Cost"
                    }
                    value={`${activePoint.isPartialCost ? "~" : ""}${formatUsd(activePoint.effectiveAvgCost)}`}
                  />
                  <MiniStat
                    label="CPST"
                    value={formatUsd(activePoint.effectiveCpst)}
                  />
                  <MiniStat
                    label="Latency p50 / p95"
                    value={`${formatMs(activePoint.summary.p50LatencyMs)} / ${formatMs(activePoint.summary.p95LatencyMs)}`}
                  />
                  <MiniStat
                    label="TTFT p50"
                    value={
                      activePoint.summary.p50TtftMs
                        ? formatMs(activePoint.summary.p50TtftMs)
                        : "—"
                    }
                  />
                </div>

                {!activePoint.summary.gatePassed ? (
                  <p className="rounded-lg border border-destructive/20 bg-destructive/5 px-2.5 py-1.5 text-[11px] text-destructive">
                    Excluded from frontier:{" "}
                    {activePoint.summary.gateReasons.join(", ")}
                  </p>
                ) : activePoint.summary.dominatedBy.length > 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    Dominated by{" "}
                    <span className="font-medium text-foreground">
                      {activePoint.summary.dominatedBy.join(", ")}
                    </span>
                  </p>
                ) : null}

                {/* OpenRouter Properties */}
                {(() => {
                  const v = variantById.get(activePoint.summary.variantId)
                  if (!v) return null
                  const tags: string[] = []
                  if (v.properties.reasoning?.effort) {
                    tags.push(`reasoning:${v.properties.reasoning.effort}`)
                  }
                  if (v.properties.provider?.zdr) tags.push("ZDR")
                  if (v.properties.provider?.sort) {
                    tags.push(`sort:${v.properties.provider.sort}`)
                  }
                  if (v.properties.temperature !== undefined) {
                    tags.push(`temp:${v.properties.temperature}`)
                  }
                  if (v.isBaseline) tags.push("baseline")
                  return tags.length > 0 ? (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {tags.map((t) => (
                        <Badge
                          key={t}
                          variant="outline"
                          className="font-mono text-[10px]"
                        >
                          {t}
                        </Badge>
                      ))}
                    </div>
                  ) : null
                })()}
              </div>
            ) : null}

            <div className="mt-3 flex items-center gap-3 border-t border-border pt-2.5 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-frontier" />
                Frontier
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-primary" />
                Gate Pass
              </span>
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

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-2.5 py-1.5">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
        {value}
      </div>
    </div>
  )
}
