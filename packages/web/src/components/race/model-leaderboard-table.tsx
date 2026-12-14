import { useMemo, useState } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from "lucide-react"

import type { RaceRun, RacerVariant, VariantSummary } from "@evalrace/core"

import { buildVariantCostProfiles } from "@/components/plans/model-cost-simulator"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

type SortKey = "quality" | "passed" | "cost" | "latency" | "tools"
type SortDir = "asc" | "desc"

function formatGateReason(raw: string): string {
  const mCrit = /^criticalRubricFailures=(\d+)$/i.exec(raw.trim())
  if (mCrit) return `${mCrit[1]} critical fail${mCrit[1] === "1" ? "" : "s"}`
  const mErr = /^errorRate=(.+)$/i.exec(raw.trim())
  if (mErr) return `${mErr[1]} errors`
  const mMustNot = /^mustNotViolations=(\d+)$/i.exec(raw.trim())
  if (mMustNot) return `${mMustNot[1]} mustNot`
  const mVer = /^verifierContradictionRate=(.+)$/i.exec(raw.trim())
  if (mVer) return `${mVer[1]} contradiction`
  return raw
}

function summarizeProps(v?: RacerVariant): string[] {
  if (!v?.properties) return []
  const out: string[] = []
  if (v.properties.reasoning?.effort) {
    out.push(`effort:${v.properties.reasoning.effort}`)
  } else if (v.properties.reasoning?.enabled === false) {
    out.push("reason:off")
  }
  if (v.properties.provider?.zdr) out.push("ZDR")
  if (typeof v.properties.temperature === "number") {
    out.push(`T=${v.properties.temperature}`)
  }
  return out
}

export function ModelLeaderboardTable({
  race,
  onSelectVariant,
  title = "Model Standings",
  subtitle,
}: {
  race: RaceRun
  onSelectVariant?: (variantId: string) => void
  title?: string
  subtitle?: string
}) {
  const [sortKey, setSortKey] = useState<SortKey>("quality")
  const [sortDir, setSortDir] = useState<SortDir>("desc")

  const variantById = useMemo(
    () => new Map(race.variants.map((v) => [v.id, v])),
    [race.variants],
  )

  const costProfileById = useMemo(
    () =>
      new Map(
        buildVariantCostProfiles(race).map((p) => [p.summary.variantId, p]),
      ),
    [race],
  )

  const baseline = useMemo(
    () => race.summaries.find((s) => s.isBaseline) ?? null,
    [race.summaries],
  )

  const stats = useMemo(() => {
    const completed = race.summaries.filter((s) => s.itemsCompleted > 0)
    const bestQuality =
      completed.length > 0
        ? Math.max(...completed.map((s) => s.qualityScore))
        : null
    const latencies = completed
      .map((s) => s.p50LatencyMs)
      .filter((n) => n > 0)
    const fastestLatency =
      latencies.length > 0 ? Math.min(...latencies) : null
    const costs = completed
      .map(
        (s) =>
          costProfileById.get(s.variantId)?.effectiveAvgCostUsd ?? s.avgCostUsd,
      )
      .filter((c): c is number => typeof c === "number" && c > 0)
    const cheapestCost = costs.length > 0 ? Math.min(...costs) : null
    const totalCompleted = race.summaries.reduce(
      (acc, s) => acc + s.itemsCompleted,
      0,
    )
    const totalSlots = race.summaries.reduce((acc, s) => acc + s.itemsTotal, 0)
    const passedGateCount = race.summaries.filter(
      (s) => s.gatePassed && s.itemsCompleted > 0,
    ).length
    return {
      bestQuality,
      fastestLatency,
      cheapestCost,
      totalCompleted,
      totalSlots,
      passedGateCount,
    }
  }, [race.summaries, costProfileById])

  const sorted = useMemo(() => {
    const list = [...race.summaries]
    const dir = sortDir === "asc" ? 1 : -1
    list.sort((a, b) => {
      if (sortKey === "quality") {
        if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
        if (a.qualityScore !== b.qualityScore) {
          return (a.qualityScore - b.qualityScore) * dir
        }
        return (a.passRate - b.passRate) * dir
      }
      if (sortKey === "passed") {
        if (a.passedCount !== b.passedCount) {
          return (a.passedCount - b.passedCount) * dir
        }
        return (a.qualityScore - b.qualityScore) * dir
      }
      if (sortKey === "cost") {
        const ca =
          costProfileById.get(a.variantId)?.effectiveAvgCostUsd ??
          a.avgCostUsd ??
          Number.POSITIVE_INFINITY
        const cb =
          costProfileById.get(b.variantId)?.effectiveAvgCostUsd ??
          b.avgCostUsd ??
          Number.POSITIVE_INFINITY
        if (ca !== cb) return (ca - cb) * dir
        return b.qualityScore - a.qualityScore
      }
      if (sortKey === "latency") {
        const la = a.p50LatencyMs || Number.POSITIVE_INFINITY
        const lb = b.p50LatencyMs || Number.POSITIVE_INFINITY
        if (la !== lb) return (la - lb) * dir
        return b.qualityScore - a.qualityScore
      }
      return (a.avgToolCalls - b.avgToolCalls) * dir
    })
    return list
  }, [race.summaries, sortKey, sortDir, costProfileById])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"))
    } else {
      setSortKey(key)
      setSortDir(key === "cost" || key === "latency" ? "asc" : "desc")
    }
  }

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) {
      return <ArrowUpDown className="size-3 opacity-35" />
    }
    return sortDir === "desc" ? (
      <ArrowDown className="size-3 text-foreground" />
    ) : (
      <ArrowUp className="size-3 text-foreground" />
    )
  }

  if (race.summaries.length === 0) return null

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(15,15,20,0.02)]">
      {/* Clean Editorial Table Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-3.5 sm:px-6 sm:py-4">
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-[15px] font-semibold tracking-tight text-foreground">
              {title}
            </h3>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {stats.passedGateCount}/{race.summaries.length} gate pass ·{" "}
              {stats.totalCompleted}/{stats.totalSlots} runs
            </span>
          </div>
          {subtitle ? (
            <p className="text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>

        {onSelectVariant ? (
          <span className="hidden text-xs text-muted-foreground sm:inline">
            Click a row to inspect responses
          </span>
        ) : null}
      </div>

      {/* Mobile Stacked Standings List (< md) */}
      <div className="divide-y divide-border/75 md:hidden">
        {sorted.map((s: VariantSummary, idx: number) => {
          const costProfile = costProfileById.get(s.variantId)
          const displayCost =
            costProfile?.effectiveAvgCostUsd ?? s.avgCostUsd
          const isBestQuality =
            stats.bestQuality !== null &&
            s.gatePassed &&
            s.itemsCompleted > 0 &&
            s.qualityScore === stats.bestQuality
          return (
            <button
              key={s.variantId}
              type="button"
              onClick={() => onSelectVariant?.(s.variantId)}
              className="flex w-full flex-col gap-3 px-4 py-4 text-left transition-colors active:bg-sidebar/60 cursor-pointer"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={cn(
                      "mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] font-medium tabular-nums",
                      idx === 0 && s.gatePassed
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-muted-foreground",
                    )}
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {s.variantName}
                      </span>
                      {s.paretoOptimal && s.gatePassed ? (
                        <span className="rounded-full bg-frontier-soft px-2 py-0.5 text-[10px] font-medium text-frontier">
                          Frontier
                        </span>
                      ) : null}
                    </div>
                    <span className="block truncate font-mono text-[11px] text-muted-foreground">
                      {s.modelId}
                    </span>
                  </div>
                </div>
                {s.gatePassed ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-frontier">
                    <span className="size-1.5 rounded-full bg-frontier" />
                    Pass
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-destructive">
                    <span className="size-1.5 rounded-full bg-destructive" />
                    Fail
                  </span>
                )}
              </div>

              <div className="grid grid-cols-4 gap-2 pl-7 font-mono text-[11.5px] tabular-nums">
                <div>
                  <span className="block font-sans text-[10px] text-muted-foreground">
                    Quality
                  </span>
                  <span
                    className={cn(
                      "font-semibold",
                      isBestQuality ? "text-frontier" : "text-foreground",
                    )}
                  >
                    {formatPct(s.qualityScore)}
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-muted-foreground">
                    Passed
                  </span>
                  <span className="text-foreground">
                    {s.passedCount}/{s.itemsCompleted}
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-muted-foreground">
                    Cost
                  </span>
                  <span className="text-foreground">
                    {formatUsd(displayCost)}
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-muted-foreground">
                    Latency
                  </span>
                  <span className="text-foreground">
                    {s.p50LatencyMs > 0 ? formatMs(s.p50LatencyMs) : "—"}
                  </span>
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {/* Crisp Vercel-Style Data Table (Desktop md+) */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border/75 bg-sidebar/35 text-[11px] font-medium text-muted-foreground">
              <th className="min-w-[196px] whitespace-nowrap py-3 pl-4 pr-2.5 lg:min-w-[220px] lg:pl-6 lg:pr-3">
                Model
              </th>
              <th className="whitespace-nowrap px-2.5 py-3 lg:px-3">
                <button
                  type="button"
                  onClick={() => toggleSort("passed")}
                  className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground cursor-pointer"
                >
                  Passed
                  <SortIcon col="passed" />
                </button>
              </th>
              <th className="whitespace-nowrap px-3 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort("quality")}
                  className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground cursor-pointer"
                >
                  Quality
                  <SortIcon col="quality" />
                </button>
              </th>
              <th className="whitespace-nowrap px-3 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort("cost")}
                  className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground cursor-pointer"
                >
                  Cost / req
                  <SortIcon col="cost" />
                </button>
              </th>
              <th className="whitespace-nowrap px-3 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort("latency")}
                  className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground cursor-pointer"
                >
                  Latency
                  <SortIcon col="latency" />
                </button>
              </th>
              <th className="hidden whitespace-nowrap px-3 py-3 lg:table-cell">
                <button
                  type="button"
                  onClick={() => toggleSort("tools")}
                  className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground cursor-pointer"
                >
                  Tools
                  <SortIcon col="tools" />
                </button>
              </th>
              <th className="whitespace-nowrap py-3 pl-2.5 pr-4 lg:pl-3 lg:pr-6">Gate</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border/70">
            {sorted.map((s: VariantSummary, idx: number) => {
              const variant = variantById.get(s.variantId)
              const propBadges = summarizeProps(variant)
              const passRatio =
                s.itemsCompleted > 0 ? s.passedCount / s.itemsCompleted : 0
              const isBestQuality =
                stats.bestQuality !== null &&
                s.gatePassed &&
                s.itemsCompleted > 0 &&
                s.qualityScore === stats.bestQuality
              const isFastest =
                stats.fastestLatency !== null &&
                s.gatePassed &&
                s.p50LatencyMs > 0 &&
                s.p50LatencyMs === stats.fastestLatency
              const costProfile = costProfileById.get(s.variantId)
              const displayCost =
                costProfile?.effectiveAvgCostUsd ?? s.avgCostUsd
              const isCheapest =
                stats.cheapestCost !== null &&
                s.gatePassed &&
                displayCost !== null &&
                displayCost === stats.cheapestCost
              const deltaVsBaseline =
                baseline &&
                baseline.variantId !== s.variantId &&
                baseline.itemsCompleted > 0 &&
                s.itemsCompleted > 0
                  ? Math.round((s.qualityScore - baseline.qualityScore) * 1000) /
                    10
                  : null

              return (
                <tr
                  key={s.variantId}
                  onClick={() => onSelectVariant?.(s.variantId)}
                  className={cn(
                    "group transition-colors",
                    onSelectVariant && "cursor-pointer hover:bg-sidebar/55",
                  )}
                >
                  {/* Rank & Model */}
                  <td className="min-w-[196px] py-4 pl-4 pr-2.5 align-middle lg:min-w-[220px] lg:pl-6 lg:pr-3">
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] font-medium tabular-nums",
                          idx === 0 && s.gatePassed
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground",
                        )}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-foreground">
                            {s.variantName}
                          </span>
                          {s.isBaseline ? (
                            <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                              Baseline
                            </span>
                          ) : null}
                          {s.paretoOptimal && s.gatePassed ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-frontier-soft px-2 py-0.5 text-[10px] font-medium text-frontier">
                              Frontier
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                          <span>{s.modelId}</span>
                          {propBadges.length > 0 ? (
                            <span className="text-muted-foreground/70">
                              · {propBadges.join(" · ")}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </td>

                  {/* Passed */}
                  <td className="px-3 py-4 align-middle">
                    <div className="flex flex-col gap-1.5">
                      <span className="font-mono text-xs font-medium tabular-nums text-foreground">
                        {s.passedCount}/{s.itemsCompleted}
                      </span>
                      <div className="h-1 w-14 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all",
                            passRatio >= 0.75
                              ? "bg-frontier"
                              : passRatio > 0
                                ? "bg-warning"
                                : "bg-destructive/50",
                          )}
                          style={{
                            width: `${Math.max(passRatio > 0 ? 10 : 0, Math.round(passRatio * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  </td>

                  {/* Quality */}
                  <td className="px-3 py-4 align-middle">
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums">
                        <span
                          className={cn(
                            "font-semibold",
                            isBestQuality ? "text-frontier" : "text-foreground",
                          )}
                        >
                          {formatPct(s.qualityScore)}
                        </span>
                        {deltaVsBaseline !== null ? (
                          <span
                            className={cn(
                              "text-[10.5px]",
                              deltaVsBaseline > 0
                                ? "text-frontier"
                                : deltaVsBaseline < 0
                                  ? "text-destructive"
                                  : "text-muted-foreground",
                            )}
                          >
                            {deltaVsBaseline > 0 ? "+" : ""}
                            {deltaVsBaseline}%
                          </span>
                        ) : null}
                      </div>
                      <div className="h-1 w-14 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            s.gatePassed ? "bg-primary" : "bg-muted-foreground/45",
                          )}
                          style={{
                            width: `${Math.max(4, Math.round(s.qualityScore * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  </td>

                  {/* Cost / req */}
                  <td className="px-3 py-4 align-middle">
                    <div className="flex flex-col gap-0.5 font-mono tabular-nums">
                      <span
                        className={cn(
                          "text-xs",
                          isCheapest
                            ? "font-medium text-frontier"
                            : "text-foreground",
                        )}
                      >
                        {costProfile?.isPartialCost && displayCost !== null
                          ? "~"
                          : ""}
                        {formatUsd(displayCost)}
                      </span>
                      {s.cpstUsd !== null ? (
                        <span className="text-[10.5px] text-muted-foreground">
                          CPST {formatUsd(s.cpstUsd)}
                        </span>
                      ) : costProfile?.isPartialCost ? (
                        <span className="text-[10.5px] text-muted-foreground">
                          {costProfile.pricedCount}/{costProfile.totalCount}{" "}
                          priced
                        </span>
                      ) : null}
                    </div>
                  </td>

                  {/* Latency */}
                  <td className="px-3 py-4 align-middle">
                    <div className="flex flex-col gap-0.5 font-mono tabular-nums">
                      <span
                        className={cn(
                          "text-xs",
                          isFastest
                            ? "font-medium text-foreground"
                            : "text-foreground/90",
                        )}
                      >
                        {s.p50LatencyMs > 0 ? formatMs(s.p50LatencyMs) : "—"}
                      </span>
                      {s.p50TtftMs !== null && s.p50TtftMs > 0 ? (
                        <span className="text-[10.5px] text-muted-foreground">
                          TTFT {formatMs(s.p50TtftMs)}
                        </span>
                      ) : null}
                    </div>
                  </td>

                  {/* Tools */}
                  <td className="hidden px-3 py-4 align-middle lg:table-cell">
                    <div className="flex flex-col gap-0.5 font-mono tabular-nums">
                      <span className="text-xs text-foreground">
                        {s.avgToolCalls.toFixed(1)}
                      </span>
                      <span className="text-[10.5px] text-muted-foreground">
                        {s.avgSteps.toFixed(1)} steps
                      </span>
                    </div>
                  </td>

                  {/* Gate */}
                  <td className="py-4 pl-2.5 pr-4 align-middle lg:pl-3 lg:pr-6">
                    <div className="flex items-center justify-between gap-2">
                      {s.gatePassed ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-frontier">
                          <span className="size-1.5 rounded-full bg-frontier" />
                          Pass
                        </span>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
                            <span className="size-1.5 rounded-full bg-destructive" />
                            Fail
                          </span>
                          {(s.gateReasons ?? []).slice(0, 1).map((reason) => (
                            <span
                              key={reason}
                              title={s.gateReasons?.join(", ")}
                              className="font-mono text-[10px] text-muted-foreground"
                            >
                              {formatGateReason(reason)}
                            </span>
                          ))}
                        </div>
                      )}
                      {onSelectVariant ? (
                        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/45 transition-all group-hover:translate-x-0.5 group-hover:text-foreground" />
                      ) : null}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
