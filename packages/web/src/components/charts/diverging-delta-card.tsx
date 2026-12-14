import { useMemo } from "react"
import { GitCompareArrows } from "lucide-react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts"

import type { EvolutionCaseDiff, EvolutionRunDiff } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart"

/**
 * Recharts Diverging Delta Bar Card for Commit A → Commit B case-level changes.
 * Positive quality gains extend right in emerald; regressions extend left in crimson.
 */
export function DivergingDeltaCard({
  diff,
  onSelectCase,
}: {
  diff: EvolutionRunDiff
  onSelectCase?: (c: EvolutionCaseDiff) => void
}) {
  const rows = useMemo(() => {
    return diff.cases
      .map((c) => ({
        itemId: c.itemId,
        label: c.itemId.length > 22 ? `${c.itemId.slice(0, 21)}…` : c.itemId,
        deltaPp: Math.round(c.qualityDelta * 1000) / 10,
        outcome: c.outcome,
        scenarioType: c.scenarioType,
        raw: c,
      }))
      .sort((a, b) => b.deltaPp - a.deltaPp)
      .slice(0, 12)
  }, [diff.cases])

  if (rows.length === 0) return null

  const maxAbs = Math.max(20, ...rows.map((r) => Math.abs(r.deltaPp)))
  const bound = Math.min(100, Math.ceil(maxAbs / 10) * 10)

  const chartConfig: ChartConfig = {
    deltaPp: { label: "Quality Δ", color: "var(--chart-1)" },
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
        <div className="flex items-center gap-2">
          <GitCompareArrows className="size-3.5 text-foreground" />
          <h3 className="text-xs font-semibold tracking-tight text-foreground">
            Per-Case Quality Delta (Diverging Bars)
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge variant="frontier" className="font-mono text-[10px]">
            +{diff.fixedCount} fixed
          </Badge>
          <Badge
            variant={diff.regressedCount > 0 ? "destructive" : "secondary"}
            className="font-mono text-[10px]"
          >
            -{diff.regressedCount} regressed
          </Badge>
        </div>
      </div>

      <div
        className="w-full px-4 py-4"
        style={{ height: Math.max(180, rows.length * 34 + 40) }}
      >
        <ChartContainer config={chartConfig} className="h-full">
          <BarChart
            layout="vertical"
            data={rows}
            margin={{ top: 4, right: 20, bottom: 4, left: 6 }}
          >
            <CartesianGrid horizontal={false} strokeDasharray="3 3" />
            <XAxis
              type="number"
              domain={[-bound, bound]}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 10, fontFamily: "var(--font-mono)" }}
              tickFormatter={(v: number) => `${v > 0 ? "+" : ""}${v}pp`}
            />
            <YAxis
              type="category"
              dataKey="label"
              width={132}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 11, fill: "#18181b" }}
            />
            <ReferenceLine x={0} stroke="#a1a1aa" strokeWidth={1.25} />
            <ChartTooltip
              cursor={{ fill: "rgba(14,14,17,0.035)" }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as (typeof rows)[number] | undefined
                if (!active || !row) return null
                return (
                  <div className="rounded-xl border border-border bg-card/98 px-3 py-2 text-xs shadow-lg">
                    <div className="font-semibold text-foreground">
                      {row.itemId}
                    </div>
                    <div className="mt-1 font-mono text-[11px] tabular-nums">
                      Quality Δ:{" "}
                      <span
                        className={
                          row.deltaPp > 0
                            ? "font-semibold text-frontier"
                            : row.deltaPp < 0
                              ? "font-semibold text-destructive"
                              : "text-muted-foreground"
                        }
                      >
                        {row.deltaPp > 0 ? "+" : ""}
                        {row.deltaPp}pp
                      </span>
                    </div>
                    <div className="text-[10px] capitalize text-muted-foreground">
                      {row.scenarioType} · {row.outcome} (click to diff)
                    </div>
                  </div>
                )
              }}
            />
            <Bar
              dataKey="deltaPp"
              barSize={16}
              radius={[4, 4, 4, 4]}
              isAnimationActive={false}
              onClick={(entry) => {
                const row = entry?.payload as (typeof rows)[number] | undefined
                if (row) onSelectCase?.(row.raw)
              }}
            >
              {rows.map((r) => (
                <Cell
                  key={r.itemId}
                  cursor="pointer"
                  fill={
                    r.deltaPp > 0
                      ? "#047857"
                      : r.deltaPp < 0
                        ? "#dc2626"
                        : "#d4d4dc"
                  }
                />
              ))}
            </Bar>
          </BarChart>
        </ChartContainer>
      </div>
    </div>
  )
}
