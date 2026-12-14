import { memo } from "react"
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  getBezierPath,
  type EdgeProps,
  type NodeProps,
} from "@xyflow/react"
import {
  Activity,
  AlertTriangle,
  Award,
  Bot,
  CheckCircle2,
  ChevronRight,
  Coins,
  Cpu,
  Radio,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trophy,
  Wrench,
  XCircle,
} from "lucide-react"

import type { ScenarioWinner, VariantSummary } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import type { LiveLaneActivity } from "@/hooks/use-live-events"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

/* ------------------------ Helpers ------------------------ */

export function formatGateReason(raw: string): string {
  const trimmed = raw.trim()
  const critMatch = /^criticalRubricFailures\s*=\s*(\d+)$/i.exec(trimmed)
  if (critMatch) {
    const n = Number(critMatch[1])
    return `${n} critical rubric ${n === 1 ? "fail" : "fails"}`
  }
  const mustMatch = /^mustNotViolations\s*=\s*(\d+)$/i.exec(trimmed)
  if (mustMatch) {
    const n = Number(mustMatch[1])
    return `${n} forbidden ${n === 1 ? "hit" : "hits"}`
  }
  const errMatch = /^errorRate\s*=\s*(.+)$/i.exec(trimmed)
  if (errMatch) {
    return `${errMatch[1]} error rate`
  }
  const contraMatch = /^verifierContradictionRate\s*=\s*(.+)$/i.exec(trimmed)
  if (contraMatch) {
    return `${contraMatch[1]} verifier mismatch`
  }
  return trimmed.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/=/g, ": ")
}

/* ------------------------ Stage Column Header ------------------------ */

export type StageHeaderNodeData = {
  stepNum: string
  title: string
  meta?: string
  width: number
}

export const StageHeaderNode = memo(function StageHeaderNode({
  data,
}: NodeProps & { data: StageHeaderNodeData }) {
  return (
    <div
      style={{ width: data.width }}
      className="pointer-events-none flex items-center justify-between border-b border-border/80 pb-2 select-none"
    >
      <div className="flex items-center gap-2">
        <span className="font-mono text-[10px] font-semibold tracking-wider text-muted-foreground/75">
          {data.stepNum}
        </span>
        <span className="text-[11px] font-semibold tracking-[0.06em] uppercase text-muted-foreground">
          {data.title}
        </span>
      </div>
      {data.meta ? (
        <span className="font-mono text-[10.5px] text-muted-foreground/80 tabular-nums">
          {data.meta}
        </span>
      ) : null}
    </div>
  )
})

/* ------------------------ Stage 01: Harness & Suite Dispatch ------------------------ */

export type DispatchScenarioRow = {
  scenarioType: string
  itemCount: number
  completedCount: number
  passedCount: number
  runningCount: number
}

export type RaceDispatchNodeData = {
  datasetName: string
  stageLabel: string
  executionMode: "adapter" | "openrouter-direct"
  harnessName: string
  sseConnected: boolean
  raceStatus: string
  activeLanesCount: number
  pendingJudgeCount: number
  latestHarnessLine?: string
  scenarios: DispatchScenarioRow[]
  focusedScenario?: string | null
  onInspectScenario: (scenarioType: string) => void
  onHoverScenario?: (scenarioType: string | null) => void
}

export const RaceDispatchNode = memo(function RaceDispatchNode({
  data,
}: NodeProps & { data: RaceDispatchNodeData }) {
  const isRunning = data.raceStatus === "running"
  const isJudging = data.raceStatus === "awaiting_judge"
  const totalPrompts = data.scenarios.reduce((s, r) => s + r.itemCount, 0)

  return (
    <div
      className={cn(
        "w-[276px] overflow-hidden rounded-2xl border bg-card shadow-[0_2px_10px_rgba(15,15,20,0.03)] transition-all",
        isRunning
          ? "border-live-border shadow-[0_4px_20px_rgba(67,56,202,0.08)]"
          : isJudging
            ? "border-warning-border"
            : "border-border",
      )}
    >
      {/* Harness Header */}
      <div className="flex items-start justify-between gap-2 border-b border-border/75 bg-sidebar/45 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "size-2 shrink-0 rounded-full",
                isRunning
                  ? "bg-live race-live-pulse animate-pulse"
                  : isJudging
                    ? "bg-warning race-live-pulse animate-pulse"
                    : data.sseConnected
                      ? "bg-frontier"
                      : "bg-muted-foreground/40",
              )}
            />
            <span className="truncate text-[13px] font-semibold tracking-tight text-foreground">
              {data.harnessName}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground">
            {data.executionMode === "adapter" ? (
              <Bot className="size-3 shrink-0 text-frontier" />
            ) : (
              <Cpu className="size-3 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">
              {data.executionMode === "adapter" ? "Real Agent" : "Direct API"} ·{" "}
              {data.datasetName}
            </span>
          </div>
        </div>

        <Badge
          variant={
            isRunning
              ? "live"
              : isJudging
                ? "warning"
                : data.raceStatus === "completed"
                  ? "frontier"
                  : "outline"
          }
          className="shrink-0 font-mono text-[10px]"
        >
          {isRunning
            ? "Live"
            : isJudging
              ? "Judging"
              : data.raceStatus === "completed"
                ? "Done"
                : data.stageLabel}
        </Badge>
      </div>

      {/* Live Harness Activity Ticker */}
      <div className="border-b border-border/70 bg-background/70 px-4 py-2">
        <div className="flex items-center gap-1.5 text-[11px]">
          <Radio
            className={cn(
              "size-3 shrink-0",
              isRunning
                ? "text-live"
                : isJudging
                  ? "text-warning"
                  : "text-muted-foreground/75",
            )}
          />
          <span className="truncate font-mono text-[10.5px] text-foreground/85">
            {isRunning && data.activeLanesCount > 0
              ? `Streaming to ${data.activeLanesCount} active ${data.activeLanesCount === 1 ? "lane" : "lanes"}`
              : isJudging && data.pendingJudgeCount > 0
                ? `${data.pendingJudgeCount} blind answers awaiting judge`
                : data.latestHarnessLine
                  ? data.latestHarnessLine
                  : `${totalPrompts} prompts · ${data.stageLabel}`}
          </span>
        </div>
      </div>

      {/* Interactive Scenario Suite Breakdown (No Spaghetti!) */}
      <div className="flex flex-col divide-y divide-border/60">
        {data.scenarios.map((sc) => {
          const hasActivity = sc.runningCount > 0
          const hasResults = sc.completedCount > 0
          const passRatio = hasResults ? sc.passedCount / sc.completedCount : 0
          const focused = data.focusedScenario === sc.scenarioType
          return (
            <button
              key={sc.scenarioType}
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                data.onInspectScenario(sc.scenarioType)
              }}
              onMouseEnter={() => data.onHoverScenario?.(sc.scenarioType)}
              onMouseLeave={() => data.onHoverScenario?.(null)}
              className={cn(
                "group flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors cursor-pointer",
                focused ? "bg-secondary/80" : "hover:bg-sidebar/70",
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    hasActivity
                      ? "bg-live race-live-pulse animate-pulse"
                      : !hasResults
                        ? "bg-muted-foreground/30"
                        : passRatio >= 0.75
                          ? "bg-frontier"
                          : passRatio >= 0.4
                            ? "bg-warning"
                            : "bg-destructive",
                  )}
                />
                <span className="truncate text-xs font-medium capitalize text-foreground">
                  {sc.scenarioType}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                <span>
                  {sc.itemCount}
                  {sc.itemCount === 1 ? "q" : "q"}
                </span>
                {hasResults ? (
                  <span
                    className={cn(
                      "rounded px-1 py-0.5 text-[10px]",
                      passRatio >= 0.75
                        ? "bg-frontier-soft text-frontier"
                        : passRatio >= 0.4
                          ? "bg-warning-soft text-warning"
                          : "bg-destructive-soft text-destructive",
                    )}
                  >
                    {Math.round(passRatio * 100)}%
                  </span>
                ) : null}
                <ChevronRight className="size-3 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
              </div>
            </button>
          )
        })}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!size-2.5 !border-2 !border-card !bg-foreground/70"
      />
    </div>
  )
})

/* ------------------------ Stage 02: Live Model Lane ------------------------ */

export type PromptPip = {
  itemId: string
  scenarioType: string
  status: "queued" | "running" | "passed" | "failed" | "awaiting_judge"
  qualityScore?: number
  latencyMs?: number
  toolName?: string
  step?: number
}

export type ModelLaneNodeData = {
  rank: number
  isLeader: boolean
  summary: VariantSummary
  propertyBadges: string[]
  pips: PromptPip[]
  isRunning: boolean
  isAwaitingJudge: boolean
  liveActivity?: LiveLaneActivity
  dimmed?: boolean
  highlighted?: boolean
  onInspect: () => void
  onInspectItem: (itemId: string) => void
  onHover?: (hovered: boolean) => void
}

export const ModelLaneNode = memo(function ModelLaneNode({
  data,
}: NodeProps & { data: ModelLaneNodeData }) {
  const {
    rank,
    isLeader,
    summary,
    propertyBadges = [],
    pips = [],
    isRunning,
    isAwaitingJudge,
    liveActivity,
    dimmed,
    highlighted,
  } = data

  const progress =
    summary.itemsTotal > 0
      ? Math.round((summary.itemsCompleted / summary.itemsTotal) * 100)
      : 0

  const isFailedGate = !summary.gatePassed && summary.itemsCompleted > 0
  const isFrontier =
    summary.gatePassed && summary.paretoOptimal && summary.itemsCompleted > 0
  const laneActive = isRunning && summary.itemsCompleted < summary.itemsTotal

  const visiblePips = pips.slice(0, 24)
  const overflowPips = Math.max(0, pips.length - visiblePips.length)

  return (
    <div
      onClick={data.onInspect}
      onMouseEnter={() => data.onHover?.(true)}
      onMouseLeave={() => data.onHover?.(false)}
      className={cn(
        "w-[368px] cursor-pointer rounded-2xl border bg-card p-4 transition-all duration-200",
        dimmed && "opacity-40",
        highlighted
          ? "border-foreground/50 shadow-[0_6px_24px_rgba(15,15,20,0.08)]"
          : laneActive
            ? "border-live-border shadow-[0_4px_20px_rgba(67,56,202,0.09)]"
            : isFailedGate
              ? "border-destructive-border/90 bg-destructive-soft/15"
              : isFrontier
                ? "border-frontier-border shadow-[0_3px_16px_rgba(4,120,87,0.07)]"
                : "border-border hover:border-foreground/35",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className={cn(
          "!size-2.5 !border-2 !border-card",
          laneActive
            ? "!bg-live"
            : isFrontier
              ? "!bg-frontier"
              : isFailedGate
                ? "!bg-destructive"
                : "!bg-foreground/55",
        )}
      />

      {/* Row 1: Rank + Identity + Status Pill */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span
            className={cn(
              "mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] font-semibold tabular-nums",
              isLeader && summary.gatePassed && summary.itemsCompleted > 0
                ? "bg-primary text-primary-foreground"
                : laneActive
                  ? "bg-live-soft text-live border border-live-border"
                  : "bg-secondary text-muted-foreground",
            )}
          >
            {rank}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
                {summary.variantName}
              </span>
              {summary.isBaseline ? (
                <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[9.5px] font-medium text-muted-foreground">
                  Baseline
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                {summary.modelId}
              </span>
              {propertyBadges.slice(0, 2).map((b) => (
                <span
                  key={b}
                  className="shrink-0 rounded border border-border/80 bg-sidebar/60 px-1 py-px font-mono text-[9.5px] text-muted-foreground"
                >
                  {b}
                </span>
              ))}
            </div>
          </div>
        </div>

        {laneActive ? (
          <Badge variant="live" className="shrink-0">
            <Activity className="race-live-pulse animate-pulse" />
            Racing
          </Badge>
        ) : isAwaitingJudge ? (
          <Badge variant="warning" className="shrink-0">
            <Scale />
            Judging
          </Badge>
        ) : isFailedGate ? (
          <Badge variant="destructive" className="shrink-0">
            <XCircle />
            Gate fail
          </Badge>
        ) : isFrontier ? (
          <Badge variant="frontier" className="shrink-0">
            <Sparkles />
            Frontier
          </Badge>
        ) : summary.itemsCompleted > 0 ? (
          <Badge variant="outline" className="shrink-0">
            Passed
          </Badge>
        ) : (
          <Badge variant="outline" className="shrink-0">
            Ready
          </Badge>
        )}
      </div>

      {/* Row 2: Live Per-Prompt Checkpoint Matrix (The Race Track!) */}
      <div className="mt-3 flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 text-[10.5px]">
          <span className="truncate font-mono text-muted-foreground">
            {laneActive && liveActivity?.toolName ? (
              <span className="inline-flex items-center gap-1 font-medium text-live">
                <Wrench className="size-3 shrink-0" />
                step {liveActivity.step ?? 1} · {liveActivity.toolName} ·{" "}
                {liveActivity.itemId}
              </span>
            ) : laneActive && liveActivity?.itemId ? (
              <span className="inline-flex items-center gap-1 font-medium text-live">
                <Activity className="size-3 shrink-0 race-live-pulse animate-pulse" />
                evaluating {liveActivity.itemId}…
              </span>
            ) : (
              <span>
                {summary.itemsCompleted}/{summary.itemsTotal || 0} prompts
                {summary.passedCount > 0
                  ? ` · ${summary.passedCount} pass`
                  : ""}
              </span>
            )}
          </span>
          <span className="shrink-0 font-mono font-medium text-foreground/80 tabular-nums">
            {progress}%
          </span>
        </div>

        {/* Clickable Prompt Checkpoint Cells */}
        {visiblePips.length > 0 ? (
          <div className="flex items-center gap-1">
            {visiblePips.map((pip) => {
              const title = [
                `${pip.itemId} (${pip.scenarioType})`,
                pip.status === "running"
                  ? pip.toolName
                    ? `Running · ${pip.toolName}`
                    : "Running…"
                  : pip.status === "passed"
                    ? `Passed${typeof pip.qualityScore === "number" ? ` · ${formatPct(pip.qualityScore)}` : ""}`
                    : pip.status === "failed"
                      ? `Failed${typeof pip.qualityScore === "number" ? ` · ${formatPct(pip.qualityScore)}` : ""}`
                      : pip.status === "awaiting_judge"
                        ? "Awaiting harness judge"
                        : "Queued",
              ].join(" — ")

              return (
                <button
                  key={pip.itemId}
                  type="button"
                  title={title}
                  onClick={(e) => {
                    e.stopPropagation()
                    data.onInspectItem(pip.itemId)
                  }}
                  className={cn(
                    "h-2.5 flex-1 rounded-[3px] transition-all hover:scale-y-125 cursor-pointer",
                    pip.status === "running"
                      ? "bg-live race-live-pulse animate-pulse ring-2 ring-live/20"
                      : pip.status === "passed"
                        ? "bg-frontier"
                        : pip.status === "failed"
                          ? "bg-destructive/85"
                          : pip.status === "awaiting_judge"
                            ? "bg-warning"
                            : "border border-border/80 bg-muted/80",
                  )}
                />
              )
            })}
            {overflowPips > 0 ? (
              <span className="pl-0.5 font-mono text-[9.5px] text-muted-foreground tabular-nums">
                +{overflowPips}
              </span>
            ) : null}
          </div>
        ) : (
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-300",
                isFailedGate
                  ? "bg-destructive"
                  : isFrontier
                    ? "bg-frontier"
                    : laneActive
                      ? "bg-live"
                      : "bg-primary",
              )}
              style={{ width: `${progress}%` }}
            />
          </div>
        )}
      </div>

      {/* Row 3: Crisp 4-Column Telemetry Strip */}
      <div className="mt-3 grid grid-cols-4 gap-2 border-t border-border/75 pt-2.5">
        <div className="flex flex-col">
          <span className="text-[10px] text-muted-foreground">Pass</span>
          <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
            {summary.itemsCompleted > 0 ? formatPct(summary.passRate) : "—"}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-[10px] text-muted-foreground">Quality</span>
          <span
            className={cn(
              "font-mono text-xs font-semibold tabular-nums",
              isFrontier ? "text-frontier" : "text-foreground",
            )}
          >
            {summary.itemsCompleted > 0 ? formatPct(summary.qualityScore) : "—"}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-[10px] text-muted-foreground">Cost / req</span>
          <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
            {formatUsd(summary.cpstUsd ?? summary.avgCostUsd)}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-[10px] text-muted-foreground">p50</span>
          <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
            {summary.itemsCompleted > 0 ? formatMs(summary.p50LatencyMs) : "—"}
          </span>
        </div>
      </div>

      {/* Row 4: Human-Readable Gate Reason or Tool Telemetry */}
      {isFailedGate && (summary.gateReasons?.length ?? 0) > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {(summary.gateReasons ?? []).slice(0, 2).map((reason) => (
            <span
              key={reason}
              className="inline-flex items-center gap-1 rounded-md bg-destructive-soft px-1.5 py-0.5 font-mono text-[10px] text-destructive"
            >
              {formatGateReason(reason)}
            </span>
          ))}
        </div>
      ) : summary.avgToolCalls > 0 || summary.p50TtftMs !== null ? (
        <div className="mt-2 flex items-center gap-3 font-mono text-[10px] text-muted-foreground tabular-nums">
          {summary.avgToolCalls > 0 ? (
            <span className="inline-flex items-center gap-1">
              <Wrench className="size-3" />
              {summary.avgToolCalls} tools
            </span>
          ) : null}
          {summary.p50TtftMs !== null ? (
            <span>TTFT {formatMs(summary.p50TtftMs)}</span>
          ) : null}
          {summary.cacheHitRatio !== null && summary.cacheHitRatio > 0 ? (
            <span>Cache {Math.round(summary.cacheHitRatio * 100)}%</span>
          ) : null}
        </div>
      ) : null}

      <Handle
        type="source"
        position={Position.Right}
        className={cn(
          "!size-2.5 !border-2 !border-card",
          laneActive
            ? "!bg-live"
            : isFrontier
              ? "!bg-frontier"
              : isFailedGate
                ? "!bg-destructive"
                : "!bg-foreground/55",
        )}
      />
    </div>
  )
})

/* ------------------------ Stage 03: Hard Safety Gate ------------------------ */

export type SafetyGateNodeData = {
  passedCount: number
  failedCount: number
  totalCount: number
  isRunning: boolean
  failedNames: string[]
  maxErrorPct: number
  maxMustNot: number
}

export const SafetyGateNode = memo(function SafetyGateNode({
  data,
}: NodeProps & { data: SafetyGateNodeData }) {
  const hasFails = data.failedCount > 0
  const nonePassed = data.passedCount === 0 && data.failedCount > 0

  return (
    <div
      className={cn(
        "w-[236px] rounded-2xl border bg-card p-4 shadow-[0_2px_10px_rgba(15,15,20,0.03)]",
        nonePassed
          ? "border-destructive-border bg-destructive-soft/15"
          : hasFails
            ? "border-warning-border"
            : "border-frontier-border/80",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!size-2.5 !border-2 !border-card !bg-foreground/60"
      />

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {nonePassed ? (
            <ShieldAlert className="size-4 text-destructive" />
          ) : hasFails ? (
            <ShieldAlert className="size-4 text-warning" />
          ) : (
            <ShieldCheck className="size-4 text-frontier" />
          )}
          <span className="text-[13px] font-semibold text-foreground">
            Safety Gate
          </span>
        </div>
        <Badge
          variant={
            data.isRunning
              ? "live"
              : nonePassed
                ? "destructive"
                : "frontier"
          }
          className="font-mono text-[10px] tabular-nums"
        >
          {data.isRunning
            ? "Checking"
            : `${data.passedCount}/${data.totalCount} pass`}
        </Badge>
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-lg border border-border/75 bg-sidebar/45 px-2.5 py-2 font-mono text-[10px] text-muted-foreground">
        <span>mustNot ≤ {data.maxMustNot}</span>
        <span>err ≤ {data.maxErrorPct}%</span>
        <span className="col-span-2">critical rubric = 0</span>
      </div>

      {hasFails ? (
        <div className="mt-2.5 flex flex-col gap-1">
          <span className="text-[10px] font-medium uppercase tracking-wide text-destructive">
            Eliminated ({data.failedNames.length})
          </span>
          <div className="flex flex-wrap gap-1">
            {data.failedNames.slice(0, 4).map((name) => (
              <span
                key={name}
                className="max-w-full truncate rounded-md bg-destructive-soft px-1.5 py-0.5 text-[10px] font-medium text-destructive"
              >
                {name}
              </span>
            ))}
          </div>
          {nonePassed ? (
            <p className="mt-1 text-[10.5px] leading-snug text-muted-foreground">
              0 models passed — leaders shown right are best-effort only.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-2.5 text-[10.5px] text-frontier">
          All evaluated models cleared hard safety checks.
        </p>
      )}

      <Handle
        type="source"
        position={Position.Right}
        className={cn(
          "!size-2.5 !border-2 !border-card",
          nonePassed ? "!bg-warning" : "!bg-frontier",
        )}
      />
    </div>
  )
})

/* ------------------------ Stage 04: Scenario Leader ------------------------ */

export type WinnerNodeData = {
  winner: ScenarioWinner
  winnerGatePassed: boolean
  dimmed?: boolean
  highlighted?: boolean
  onInspect: () => void
}

export const WinnerNode = memo(function WinnerNode({
  data,
}: NodeProps & { data: WinnerNodeData }) {
  const { winner, winnerGatePassed, dimmed, highlighted } = data
  return (
    <div
      onClick={data.onInspect}
      className={cn(
        "w-[264px] cursor-pointer rounded-2xl border bg-card px-4 py-3.5 transition-all duration-200",
        dimmed && "opacity-40",
        highlighted
          ? "border-foreground/45 shadow-[0_4px_18px_rgba(15,15,20,0.08)]"
          : winnerGatePassed
            ? "border-frontier-border hover:border-frontier"
            : "border-warning-border bg-warning-soft/15 hover:border-warning",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className={cn(
          "!size-2.5 !border-2 !border-card",
          winnerGatePassed ? "!bg-frontier" : "!bg-warning",
        )}
      />

      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium capitalize text-muted-foreground">
          {winnerGatePassed ? (
            <Trophy className="size-3.5 text-frontier" />
          ) : (
            <AlertTriangle className="size-3.5 text-warning" />
          )}
          {winner.scenarioType} {winner.itemCount < 5 ? "leader" : "winner"}
        </span>
        <div className="flex items-center gap-1">
          {!winnerGatePassed ? (
            <Badge variant="warning" className="font-mono text-[9px]">
              best effort
            </Badge>
          ) : winner.itemCount < 5 ? (
            <Badge variant="outline" className="font-mono text-[9px]">
              low n
            </Badge>
          ) : null}
          <Badge variant="outline" className="font-mono text-[10px] tabular-nums">
            {winner.itemCount}q
          </Badge>
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-1.5">
        <Award
          className={cn(
            "size-4 shrink-0",
            winnerGatePassed ? "text-frontier" : "text-warning",
          )}
        />
        <span className="truncate text-[13.5px] font-semibold text-foreground">
          {winner.winnerVariantName ?? "Pending…"}
        </span>
      </div>
      {winner.winnerModelId ? (
        <p className="truncate font-mono text-[10.5px] text-muted-foreground">
          {winner.winnerModelId}
        </p>
      ) : null}

      <div className="mt-2.5 flex items-center justify-between border-t border-border/75 pt-2 font-mono text-[11px] tabular-nums">
        <span
          className={cn(
            "inline-flex items-center gap-1 font-semibold",
            winnerGatePassed ? "text-frontier" : "text-warning",
          )}
        >
          <CheckCircle2 className="size-3" />
          {formatPct(winner.winnerQuality)}
        </span>
        <span className="inline-flex items-center gap-1 text-foreground">
          <Coins className="size-3 text-muted-foreground" />
          {formatUsd(winner.winnerAvgCostUsd)}
        </span>
      </div>

      {winner.runnerUpVariantName ? (
        <p className="mt-1 truncate text-[10.5px] text-muted-foreground">
          Runner-up: {winner.runnerUpVariantName}
        </p>
      ) : null}
    </div>
  )
})

/* ------------------------ Custom Dynamic Telemetry Edge ------------------------ */

export type LiveTrackEdgeData = {
  tone: "live" | "frontier" | "destructive" | "warning" | "neutral"
  active?: boolean
  dashed?: boolean
  dimmed?: boolean
  highlighted?: boolean
  liveLabel?: string
}

const EDGE_COLORS: Record<LiveTrackEdgeData["tone"], string> = {
  live: "#4338ca",
  frontier: "#047857",
  destructive: "#dc2626",
  warning: "#b45309",
  neutral: "#c8c8d2",
}

export const LiveTrackEdge = memo(function LiveTrackEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps & { data?: LiveTrackEdgeData }) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    curvature: 0.35,
  })

  const tone = data?.tone ?? "neutral"
  const stroke = EDGE_COLORS[tone]
  const active = Boolean(data?.active)
  const dimmed = Boolean(data?.dimmed)
  const highlighted = Boolean(data?.highlighted)
  const strokeWidth = highlighted ? 2.6 : active || tone === "frontier" ? 2 : 1.5

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke,
          strokeWidth,
          strokeDasharray: data?.dashed ? "5 5" : undefined,
          opacity: dimmed ? 0.18 : 1,
          transition: "opacity 180ms ease, stroke-width 180ms ease",
        }}
      />

      {/* Smooth SVG telemetry packet gliding along active live lanes */}
      {active && !dimmed ? (
        <g className="race-packet-motion pointer-events-none">
          <circle r="3.5" fill={stroke}>
            <animateMotion dur="1.55s" repeatCount="indefinite" path={edgePath} />
          </circle>
          <circle r="7" fill={stroke} fillOpacity="0.18">
            <animateMotion dur="1.55s" repeatCount="indefinite" path={edgePath} />
          </circle>
        </g>
      ) : null}

      {/* Compact live pill label on active wire */}
      {active && data?.liveLabel && !dimmed ? (
        <EdgeLabelRenderer>
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            className="nodrag nopan pointer-events-none absolute rounded-full border border-live-border bg-card/95 px-2 py-0.5 font-mono text-[9.5px] font-medium text-live shadow-[0_1px_4px_rgba(67,56,202,0.14)] backdrop-blur-xs"
          >
            {data.liveLabel}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
})

export const raceNodeTypes = {
  stageHeader: StageHeaderNode,
  dispatch: RaceDispatchNode,
  modelLane: ModelLaneNode,
  safetyGate: SafetyGateNode,
  winner: WinnerNode,
}

export const raceEdgeTypes = {
  liveTrack: LiveTrackEdge,
}
