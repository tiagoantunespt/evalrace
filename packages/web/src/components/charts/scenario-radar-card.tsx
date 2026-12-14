import { useMemo, useState } from "react"
import { Compass } from "lucide-react"
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
} from "recharts"

import type { RaceRun } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import { cn } from "@/lib/utils"

const SERIES_COLORS = [
  "#047857", // emerald / frontier
  "#4338ca", // indigo / live
  "#d97706", // amber
  "#0e0e11", // ink
]

function shortModelLabel(name: string): string {
  const clean = name.replace(/\s*\([^)]*\)\s*/g, " ").trim()
  return clean.length > 22 ? `${clean.slice(0, 21)}…` : clean
}

/**
 * Recharts Multi-Scenario Capability Radar Card.
 * Plots up to 4 competing models simultaneously across evaluated scenario types
 * (plus Speed & Pass Rate axes when < 3 scenario types exist) so developers can
 * immediately see each model's behavioral shape.
 */
export function ScenarioRadarCard({
  race,
  onSelectVariant,
}: {
  race: RaceRun
  onSelectVariant?: (variantId: string) => void
}) {
  const topSummaries = useMemo(
    () =>
      [...race.summaries]
        .filter((s) => s.itemsCompleted > 0)
        .sort((a, b) => b.qualityScore - a.qualityScore)
        .slice(0, 4),
    [race.summaries],
  )

  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set())

  const { data, chartConfig } = useMemo(() => {
    const cfg: ChartConfig = {}
    topSummaries.forEach((s, idx) => {
      cfg[s.variantId] = {
        label: shortModelLabel(s.variantName),
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
      }
    })

    const maxLat = Math.max(
      1,
      ...topSummaries.map((s) => s.p50LatencyMs || 0),
    )

    const axes: Array<Record<string, string | number>> = race.scenarioWinners.map(
      (sw) => {
        const row: Record<string, string | number> = {
          axis:
            sw.scenarioType.charAt(0).toUpperCase() + sw.scenarioType.slice(1),
        }
        for (const s of topSummaries) {
          const st = sw.standings.find((x) => x.variantId === s.variantId)
          row[s.variantId] = Math.round((st?.qualityScore ?? 0) * 100)
        }
        return row
      },
    )

    // Add Pass % and Speed Index spokes if fewer than 5 axes so polygon is rich & legible
    if (axes.length < 5) {
      const passRow: Record<string, string | number> = { axis: "Pass Rate" }
      for (const s of topSummaries) {
        passRow[s.variantId] = Math.round(s.passRate * 100)
      }
      axes.push(passRow)
    }

    if (axes.length < 5) {
      const speedRow: Record<string, string | number> = { axis: "Speed" }
      for (const s of topSummaries) {
        const score =
          s.p50LatencyMs > 0
            ? Math.max(10, Math.round((1 - s.p50LatencyMs / (maxLat * 1.15)) * 100))
            : 50
        speedRow[s.variantId] = score
      }
      axes.push(speedRow)
    }

    return { data: axes, chartConfig: cfg }
  }, [race.scenarioWinners, topSummaries])

  if (topSummaries.length === 0 || data.length < 3) return null

  const toggleVariant = (id: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else if (next.size < topSummaries.length - 1) {
        next.add(id)
      }
      return next
    })
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-5 py-4">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <Compass className="size-3.5 text-foreground" />
            <h3 className="text-xs font-semibold tracking-tight text-foreground">
              Capability Fingerprint (Radar)
            </h3>
            <Badge variant="outline" className="font-mono text-[10px]">
              {data.length} axes
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Compare model strengths across task scenarios, pass rate, and speed.
            Click pills to toggle series.
          </p>
        </div>
      </div>

      {/* Interactive Model Series Toggle Pills */}
      <div className="flex flex-wrap items-center gap-1.5 bg-sidebar/35 px-5 py-2.5">
        {topSummaries.map((s, idx) => {
          const hidden = hiddenIds.has(s.variantId)
          const color = SERIES_COLORS[idx % SERIES_COLORS.length]
          return (
            <button
              key={s.variantId}
              type="button"
              onClick={() => toggleVariant(s.variantId)}
              onDoubleClick={() => onSelectVariant?.(s.variantId)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all cursor-pointer",
                hidden
                  ? "border-border bg-card text-muted-foreground opacity-45"
                  : "border-border bg-card text-foreground shadow-2xs",
              )}
              title="Click to show/hide · double-click to inspect answers"
            >
              <span
                className="size-2 rounded-full"
                style={{ backgroundColor: color }}
              />
              <span>{shortModelLabel(s.variantName)}</span>
            </button>
          )
        })}
      </div>

      <div className="h-[275px] w-full px-3 py-3">
        <ChartContainer config={chartConfig} className="h-full">
          <RadarChart data={data} outerRadius="72%">
            <PolarGrid stroke="#e6e6eb" />
            <PolarAngleAxis
              dataKey="axis"
              tick={{ fontSize: 11, fill: "#52525b" }}
            />
            <PolarRadiusAxis
              angle={90}
              domain={[0, 100]}
              tick={false}
              axisLine={false}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  valueFormatter={(v) => `${v}%`}
                />
              }
            />
            {topSummaries.map((s, idx) => {
              if (hiddenIds.has(s.variantId)) return null
              const color = SERIES_COLORS[idx % SERIES_COLORS.length]
              return (
                <Radar
                  key={s.variantId}
                  name={shortModelLabel(s.variantName)}
                  dataKey={s.variantId}
                  stroke={color}
                  fill={color}
                  fillOpacity={0.14}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              )
            })}
          </RadarChart>
        </ChartContainer>
      </div>
    </div>
  )
}
