import { useMemo, useState } from "react"
import {
  Activity,
  Bot,
  CheckCircle2,
  ChevronRight,
  Flag,
  Radio,
  Scale,
  Wrench,
  X,
  XCircle,
} from "lucide-react"

import type { McpActivityEntry, RaceRun } from "@evalrace/core"

import type { LiveFeedEvent, LiveLaneActivity } from "@/hooks/use-live-events"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

type FeedFilter = "all" | "harness" | "prompts"

type UnifiedFeedRow = {
  id: string
  category: "harness" | "prompt" | "race"
  tone: "live" | "frontier" | "destructive" | "warning" | "neutral"
  title: string
  subtitle?: string
  meta?: string
  at: number
  variantId?: string
  itemId?: string
}

function formatClock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  } catch {
    return ""
  }
}

export function LiveRaceFeed({
  activeRace,
  laneActivity,
  liveFeed,
  mcpActivity = [],
  harnessName,
  sseConnected,
  onInspect,
  onClose,
  className,
}: {
  activeRace: RaceRun | null
  laneActivity: Record<string, LiveLaneActivity>
  liveFeed: LiveFeedEvent[]
  mcpActivity?: McpActivityEntry[]
  harnessName?: string
  sseConnected: boolean
  onInspect: (
    scenario: string | null,
    variantId: string | null,
    itemId?: string | null,
  ) => void
  onClose?: () => void
  className?: string
}) {
  const [filter, setFilter] = useState<FeedFilter>("all")

  const variantNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const v of activeRace?.variants ?? []) {
      map.set(v.id, v.name)
    }
    return map
  }, [activeRace?.variants])

  const activeLaneEntries = useMemo(() => {
    if (activeRace?.status !== "running") return []
    return Object.values(laneActivity)
      .filter(
        (a) =>
          a.runId === activeRace.id &&
          a.eventType !== "item_done" &&
          Date.now() - a.updatedAt < 60_000,
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }, [activeRace?.id, activeRace?.status, laneActivity])

  const rows = useMemo<UnifiedFeedRow[]>(() => {
    const out: UnifiedFeedRow[] = []
    const seen = new Set<string>()

    // 1. Real-time SSE events (newest first)
    for (const ev of liveFeed) {
      if (ev.runId && activeRace && ev.runId !== activeRace.id && ev.kind === "lane") {
        continue
      }
      const variantLabel = ev.variantId
        ? variantNameById.get(ev.variantId) ?? ev.variantId
        : undefined
      const key = `${ev.kind}:${ev.variantId ?? ""}:${ev.itemId ?? ""}:${ev.title}`
      if (seen.has(key)) continue
      seen.add(key)

      out.push({
        id: ev.id,
        category:
          ev.kind === "harness" || ev.kind === "sync"
            ? "harness"
            : ev.kind === "lane"
              ? "prompt"
              : "race",
        tone: ev.tone,
        title: ev.title,
        subtitle: variantLabel ?? ev.actor,
        meta: ev.detail,
        at: ev.at,
        variantId: ev.variantId,
        itemId: ev.itemId,
      })
    }

    // 2. Persisted Harness MCP activity (so history shows immediately on load)
    for (const m of mcpActivity) {
      const key = `harness:::${m.summary}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        id: `mcp_${m.id}`,
        category: "harness",
        tone: "live",
        title: m.summary,
        subtitle: m.harnessName,
        meta: m.tool,
        at: Date.parse(m.at) || Date.now(),
      })
    }

    // 3. Race prompt verdicts from activeRace.results (completed / running)
    if (activeRace) {
      const baseTime = Date.parse(activeRace.finishedAt ?? activeRace.createdAt) || Date.now()
      const completed = activeRace.results
        .filter((r) => r.status !== "queued")
        .slice(-36)
        .reverse()

      completed.forEach((r, idx) => {
        const key = `result:${r.variantId}:${r.itemId}:${r.trial}`
        if (seen.has(key)) return
        seen.add(key)

        const vName = variantNameById.get(r.variantId) ?? r.variantId
        const isRunning = r.status === "running"
        const passed = Boolean(r.grade?.passed)
        const metaParts = [
          r.latencyMs > 0 ? formatMs(r.latencyMs) : null,
          typeof r.costUsd === "number" ? formatUsd(r.costUsd) : null,
          r.toolCalls.length > 0 ? `${r.toolCalls.length}t` : null,
        ].filter(Boolean)

        out.push({
          id: `res_${r.id}`,
          category: "prompt",
          tone: isRunning ? "live" : passed ? "frontier" : "destructive",
          title: isRunning
            ? `Running ${r.itemId}…`
            : `${r.itemId} · ${passed ? "Pass" : "Fail"}${
                r.grade ? ` (${formatPct(r.grade.qualityScore)})` : ""
              }`,
          subtitle: vName,
          meta: metaParts.join(" · ") || r.scenarioType,
          at: baseTime - idx * 450,
          variantId: r.variantId,
          itemId: r.itemId,
        })
      })
    }

    return out
      .filter((row) => {
        if (filter === "harness") return row.category === "harness" || row.category === "race"
        if (filter === "prompts") return row.category === "prompt"
        return true
      })
      .slice(0, 60)
  }, [activeRace, filter, liveFeed, mcpActivity, variantNameById])

  const isRunning = activeRace?.status === "running"
  const isAwaitingJudge = activeRace?.status === "awaiting_judge"
  const totalSlots = activeRace?.results.length ?? 0
  const completedSlots =
    activeRace?.results.filter(
      (r) => r.status !== "queued" && r.status !== "running",
    ).length ?? 0
  const progressPct =
    totalSlots > 0 ? Math.round((completedSlots / totalSlots) * 100) : 0

  return (
    <aside
      aria-label="Live harness and race feed"
      className={cn(
        "flex h-full w-full flex-col overflow-hidden bg-card/95 backdrop-blur-md",
        className,
      )}
    >
      {/* Feed Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "size-2 shrink-0 rounded-full",
              isRunning
                ? "bg-live race-live-pulse animate-pulse"
                : isAwaitingJudge
                  ? "bg-warning race-live-pulse animate-pulse"
                  : sseConnected
                    ? "bg-frontier"
                    : "bg-muted-foreground/40",
            )}
          />
          <div className="min-w-0">
            <h3 className="truncate text-xs font-semibold text-foreground">
              Live Telemetry
            </h3>
            <p className="truncate font-mono text-[10px] text-muted-foreground">
              {harnessName ? `${harnessName} · ` : ""}
              {sseConnected ? "SSE stream active" : "Reconnecting…"}
            </p>
          </div>
        </div>

        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close live feed"
            className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>

      {/* Persistent Live Running Experiment Status Card */}
      {activeRace && (isRunning || isAwaitingJudge) ? (
        <div
          className={cn(
            "shrink-0 border-b px-3.5 py-3",
            isRunning
              ? "border-live-border/75 bg-live-soft/50"
              : "border-warning-border/80 bg-warning-soft/50",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-[11px] font-semibold",
                isRunning ? "text-live" : "text-warning",
              )}
            >
              {isRunning ? (
                <Activity className="size-3.5 race-live-pulse animate-pulse" />
              ) : (
                <Scale className="size-3.5 animate-pulse" />
              )}
              <span>
                {isRunning ? "Experiment running" : "Awaiting harness judge"}
              </span>
            </span>
            <span className="rounded-md bg-card/85 px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground">
              {activeRace.stage}
            </span>
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10.5px] text-muted-foreground">
            <span className="truncate text-foreground/90">
              {activeRace.datasetName}
            </span>
            <span className="shrink-0 tabular-nums">
              {completedSlots}/{totalSlots} ({progressPct}%)
            </span>
          </div>

          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-card/80">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-300",
                isRunning ? "bg-live" : "bg-warning",
              )}
              style={{ width: `${Math.max(progressPct, isRunning ? 6 : 100)}%` }}
            />
          </div>

          <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
            <span>{activeRace.variants.length} models</span>
            <span>
              {formatUsd(activeRace.spentUsd)} /{" "}
              {formatUsd(activeRace.budgetUsd)}
            </span>
          </div>

          {isRunning && activeLaneEntries.length > 0 ? (
            <div className="mt-2.5 flex flex-col gap-1 border-t border-live-border/40 pt-2">
              <div className="text-[10px] font-medium text-live/90">
                In flight ({activeLaneEntries.length})
              </div>
              {activeLaneEntries.slice(0, 3).map((act) => (
                <button
                  key={`${act.variantId}-${act.itemId}`}
                  type="button"
                  onClick={() => onInspect(null, act.variantId, act.itemId)}
                  className="flex items-center justify-between gap-2 rounded-lg bg-card/85 px-2.5 py-1.5 text-left font-mono text-[10.5px] transition-colors hover:bg-card cursor-pointer"
                >
                  <span className="truncate font-medium text-foreground">
                    {variantNameById.get(act.variantId) ?? act.variantId}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-live">
                    {act.toolName ? (
                      <>
                        <Wrench className="size-2.5" />
                        {act.toolName}
                      </>
                    ) : (
                      act.itemId
                    )}
                  </span>
                </button>
              ))}
            </div>
          ) : isAwaitingJudge ? (
            <p className="mt-2 text-[10.5px] leading-relaxed text-muted-foreground">
              {activeRace.pendingJudgeCount ?? 0} answer
              {(activeRace.pendingJudgeCount ?? 0) === 1 ? "" : "s"} pending
              blind scoring from your harness.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Filter Segmented Strip */}
      <div className="shrink-0 border-b border-border/75 bg-sidebar/35 px-3 py-2">
        <div className="grid grid-cols-3 gap-0.5 rounded-lg border border-border bg-sidebar p-0.5 text-[11px]">
          {(
            [
              { id: "all", label: "All" },
              { id: "harness", label: "Harness" },
              { id: "prompts", label: "Prompts" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              className={cn(
                "rounded-[6px] py-1 font-medium transition-all cursor-pointer",
                filter === opt.id
                  ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,15,20,0.06)]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Chronological Event Stream */}
      <div className="flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
            <Radio className="size-5 text-muted-foreground/45" />
            <p className="text-xs font-medium text-foreground">
              Listening for live updates
            </p>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Harness MCP tool calls, agent steps, and prompt verdicts appear
              here in real time as the race runs.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border/60">
            {rows.map((row) => {
              const clickable = Boolean(row.variantId || row.itemId)
              const Icon =
                row.category === "harness"
                  ? Bot
                  : row.category === "race"
                    ? Flag
                    : row.tone === "frontier"
                      ? CheckCircle2
                      : row.tone === "destructive"
                        ? XCircle
                        : Activity

              const iconColor =
                row.tone === "live"
                  ? "text-live"
                  : row.tone === "frontier"
                    ? "text-frontier"
                    : row.tone === "destructive"
                      ? "text-destructive"
                      : row.tone === "warning"
                        ? "text-warning"
                        : "text-muted-foreground"

              const inner = (
                <>
                  <Icon
                    className={cn(
                      "mt-0.5 size-3.5 shrink-0",
                      iconColor,
                      row.tone === "live" &&
                        row.category === "prompt" &&
                        "race-live-pulse animate-pulse",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[11.5px] font-medium text-foreground">
                        {row.title}
                      </span>
                      <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground/75 tabular-nums">
                        {formatClock(row.at)}
                      </span>
                    </div>
                    {row.subtitle || row.meta ? (
                      <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
                        <span className="truncate">{row.subtitle}</span>
                        {row.meta ? (
                          <span className="shrink-0 truncate text-muted-foreground/80">
                            {row.meta}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {clickable ? (
                    <ChevronRight className="mt-0.5 size-3 shrink-0 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
                  ) : null}
                </>
              )

              return clickable ? (
                <button
                  key={row.id}
                  type="button"
                  onClick={() =>
                    onInspect(null, row.variantId ?? null, row.itemId ?? null)
                  }
                  className="race-feed-item group flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-sidebar/60 cursor-pointer"
                >
                  {inner}
                </button>
              ) : (
                <div
                  key={row.id}
                  className="race-feed-item flex items-start gap-2.5 px-3.5 py-2.5"
                >
                  {inner}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </aside>
  )
}
