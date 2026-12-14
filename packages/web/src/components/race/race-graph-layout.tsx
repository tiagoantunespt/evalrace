import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react"
import { Map as MapIcon, Maximize2, Minimize2, Scan } from "lucide-react"

import type {
  DatasetItem,
  EvalRaceConfig,
  McpActivityEntry,
  RaceItemResult,
  RaceRun,
  RacerVariant,
  VariantSummary,
} from "@evalrace/core"

import {
  raceEdgeTypes,
  raceNodeTypes,
  type DispatchScenarioRow,
  type LiveTrackEdgeData,
  type ModelLaneNodeData,
  type PromptPip,
  type RaceDispatchNodeData,
  type SafetyGateNodeData,
  type StageHeaderNodeData,
  type WinnerNodeData,
} from "@/components/race/race-nodes"
import type { LiveFeedEvent, LiveLaneActivity } from "@/hooks/use-live-events"
import { cn } from "@/lib/utils"

/* ------------------------ Organized 4-Stage Geometry ------------------------ */

const HEADER_Y = 16
const TRACK_TOP_Y = 64

const DISPATCH_X = 24
const DISPATCH_W = 276

const MODEL_X = 392
const MODEL_W = 368
const MODEL_H = 212
const MODEL_STEP = 240

const GATE_X = 852
const GATE_W = 236
const GATE_H = 176

const WINNER_X = 1176
const WINNER_W = 264
const WINNER_H = 148
const WINNER_STEP = 170

function summarizeVariantProps(v: RacerVariant): string[] {
  const badges: string[] = []
  if (v.properties?.reasoning?.effort) {
    badges.push(`effort:${v.properties.reasoning.effort}`)
  } else if (v.properties?.reasoning?.enabled === false) {
    badges.push("reason:off")
  }
  if (v.properties?.provider?.zdr) badges.push("ZDR")
  if (v.properties?.provider?.dataCollection === "deny") badges.push("no-train")
  if (typeof v.properties?.temperature === "number") {
    badges.push(`T=${v.properties.temperature}`)
  }
  return badges
}

function columnTopOffset(
  count: number,
  step: number,
  cardHeight: number,
  contentHeight: number,
): number {
  if (count <= 0) return TRACK_TOP_Y
  const columnHeight = (count - 1) * step + cardHeight
  return TRACK_TOP_Y + Math.max(0, Math.round((contentHeight - columnHeight) / 2))
}

export type RaceGraphLayoutResult = {
  nodes: Node[]
  edges: Edge[]
  /** Structural signature that changes ONLY when nodes are added/removed (not on metric ticks). */
  layoutSignature: string
}

/**
 * Builds an organized, zero-crossing 4-stage live telemetry race track for
 * both Guided Wizard Step 3 (Fullscreen Race Studio) and Dashboard Live Arena.
 *
 * Stage 01: Unified Harness & Suite Dispatch (eliminates N×M spaghetti edges)
 * Stage 02: Live Model Lanes (rank, per-prompt checkpoint pips, live tool ticker)
 * Stage 03: Hard Safety Gate (clear pass/fail tally & readable eliminations)
 * Stage 04: Per-Scenario Leaders (honest gate-aware styling)
 */
export function buildRaceGraphLayout(input: {
  activeRace: RaceRun | null
  config: Pick<
    EvalRaceConfig,
    "racers" | "safetyGates" | "activeDataset" | "executionMode" | "onboarding"
  >
  datasetItems: DatasetItem[]
  laneActivity: Record<string, LiveLaneActivity>
  liveFeed?: LiveFeedEvent[]
  mcpActivity?: McpActivityEntry[]
  sseConnected?: boolean
  stage?: "qualifying" | "full"
  estimatedItemCount?: number
  onInspect: (
    scenario: string | null,
    variantId: string | null,
    itemId?: string | null,
  ) => void
}): RaceGraphLayoutResult {
  const {
    activeRace,
    config,
    datasetItems,
    laneActivity,
    liveFeed = [],
    mcpActivity = [],
    sseConnected = true,
    stage = "qualifying",
    estimatedItemCount,
    onInspect,
  } = input

  const flowNodes: Node[] = []
  const flowEdges: Edge[] = []

  const itemById = new Map(datasetItems.map((d) => [d.id, d]))

  // 1. Resolve ordered prompt list & scenario groupings
  const orderedItemIds: string[] = activeRace
    ? activeRace.itemIds
    : (stage === "qualifying"
        ? datasetItems.filter((i) => i.qualifying)
        : datasetItems
      ).map((i) => i.id)
  const fallbackItemIds =
    orderedItemIds.length > 0 ? orderedItemIds : datasetItems.map((i) => i.id)

  const scenarioMap = new Map<string, DispatchScenarioRow>()
  for (const id of fallbackItemIds) {
    const dsItem = itemById.get(id)
    const sample = dsItem ? null : activeRace?.results.find((r) => r.itemId === id)
    const scenarioType = dsItem?.scenarioType ?? sample?.scenarioType ?? "analysis"
    const cur = scenarioMap.get(scenarioType) ?? {
      scenarioType,
      itemCount: 0,
      completedCount: 0,
      passedCount: 0,
      runningCount: 0,
    }
    cur.itemCount += 1
    scenarioMap.set(scenarioType, cur)
  }

  // Fold live results into per-scenario completion & pass counts
  if (activeRace) {
    for (const r of activeRace.results) {
      if (r.trial !== 1) continue
      const sc = scenarioMap.get(r.scenarioType)
      if (!sc) continue
      if (r.status === "running") {
        sc.runningCount += 1
      } else if (r.status !== "queued") {
        sc.completedCount += 1
        if (r.grade?.passed) sc.passedCount += 1
      }
    }
  }

  const scenarios = [...scenarioMap.values()].sort((a, b) =>
    a.scenarioType.localeCompare(b.scenarioType),
  )

  // 2. Stable model lane order matching activeRace.variants (never jumps around mid-race)
  const variants = activeRace
    ? activeRace.variants
    : config.racers.filter((r) => r.enabled)

  const summaryById = new Map(
    (activeRace?.summaries ?? []).map((s) => [s.variantId, s]),
  )

  const orderedSummaries: VariantSummary[] = activeRace
    ? [
        ...variants
          .map((v) => summaryById.get(v.id))
          .filter((s): s is VariantSummary => Boolean(s)),
        ...activeRace.summaries.filter(
          (s) => !variants.some((v) => v.id === s.variantId),
        ),
      ]
    : variants.map((v) => ({
        variantId: v.id,
        variantName: v.name,
        modelId: v.modelId,
        isBaseline: v.isBaseline,
        itemsTotal: estimatedItemCount ?? fallbackItemIds.length,
        itemsCompleted: 0,
        passedCount: 0,
        passRate: 0,
        passPowerK: 0,
        qualityScore: 0,
        recall: 0,
        errorRate: 0,
        mustNotViolations: 0,
        criticalRubricFailures: 0,
        verifierContradictionRate: 0,
        totalCostUsd: null,
        avgCostUsd: null,
        cpstUsd: null,
        p50LatencyMs: 0,
        p95LatencyMs: 0,
        p50TtftMs: null,
        avgSteps: 0,
        avgToolCalls: 0,
        avgReasoningTokens: null,
        cacheHitRatio: null,
        gatePassed: true,
        gateReasons: [],
        paretoOptimal: false,
        dominatedBy: [],
      }))

  // Compute live rank per variant (gate-passing first, then qualityScore desc, then cost asc)
  const rankedIds = [...orderedSummaries]
    .sort((a, b) => {
      const aDone = a.itemsCompleted > 0 ? 1 : 0
      const bDone = b.itemsCompleted > 0 ? 1 : 0
      if (aDone !== bDone) return bDone - aDone
      if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
      if (b.qualityScore !== a.qualityScore) return b.qualityScore - a.qualityScore
      return (a.avgCostUsd ?? 999) - (b.avgCostUsd ?? 999)
    })
    .map((s) => s.variantId)
  const rankByVariantId = new Map(rankedIds.map((id, i) => [id, i + 1]))

  // Index trial=1 results by variantId -> itemId for live checkpoint pips
  const resultsByVariant = new Map<string, Map<string, RaceItemResult>>()
  if (activeRace) {
    for (const r of activeRace.results) {
      if (r.trial !== 1) continue
      const map = resultsByVariant.get(r.variantId) ?? new Map<string, RaceItemResult>()
      map.set(r.itemId, r)
      resultsByVariant.set(r.variantId, map)
    }
  }

  const winners = [...(activeRace?.scenarioWinners ?? [])].sort((a, b) =>
    a.scenarioType.localeCompare(b.scenarioType),
  )

  const dispatchCardH = 128 + Math.max(1, scenarios.length) * 38
  const modelsH =
    orderedSummaries.length > 0
      ? (orderedSummaries.length - 1) * MODEL_STEP + MODEL_H
      : MODEL_H
  const winnersH =
    winners.length > 0
      ? (winners.length - 1) * WINNER_STEP + WINNER_H
      : WINNER_H
  const contentHeight = Math.max(dispatchCardH, modelsH, winnersH, GATE_H, 340)

  const dispatchY = columnTopOffset(1, dispatchCardH, dispatchCardH, contentHeight)
  const modelStartY = columnTopOffset(
    orderedSummaries.length,
    MODEL_STEP,
    MODEL_H,
    contentHeight,
  )
  const gateY = columnTopOffset(1, GATE_H, GATE_H, contentHeight)
  const winnerStartY = columnTopOffset(
    winners.length,
    WINNER_STEP,
    WINNER_H,
    contentHeight,
  )

  const raceRunning = activeRace?.status === "running"
  const raceAwaitingJudge = activeRace?.status === "awaiting_judge"

  const gateFailed = orderedSummaries.filter(
    (s) => !s.gatePassed && s.itemsCompleted > 0,
  )
  const gatePassed = orderedSummaries.filter(
    (s) => s.gatePassed && s.itemsCompleted > 0,
  )

  const activeLanesCount = raceRunning
    ? orderedSummaries.filter((s) => s.itemsCompleted < s.itemsTotal).length
    : 0

  // Stage Column Headers (non-interactive architectural landmarks)
  const stageHeaders: Array<{
    id: string
    x: number
    data: StageHeaderNodeData
  }> = [
    {
      id: "header-dispatch",
      x: DISPATCH_X,
      data: {
        stepNum: "01",
        title: "Dispatch",
        meta: `${fallbackItemIds.length} prompts`,
        width: DISPATCH_W,
      },
    },
    {
      id: "header-lanes",
      x: MODEL_X,
      data: {
        stepNum: "02",
        title: "Model Lanes",
        meta: raceRunning
          ? `${activeLanesCount} racing`
          : `${orderedSummaries.length} competing`,
        width: MODEL_W,
      },
    },
    {
      id: "header-gate",
      x: GATE_X,
      data: {
        stepNum: "03",
        title: "Safety Gate",
        meta: raceRunning
          ? "Evaluating"
          : `${gatePassed.length}/${orderedSummaries.length} pass`,
        width: GATE_W,
      },
    },
    ...(winners.length > 0
      ? [
          {
            id: "header-leaders",
            x: WINNER_X,
            data: {
              stepNum: "04",
              title: "Scenario Leaders",
              meta: `${winners.length} ${winners.length === 1 ? "type" : "types"}`,
              width: WINNER_W,
            },
          },
        ]
      : []),
  ]

  for (const h of stageHeaders) {
    flowNodes.push({
      id: h.id,
      type: "stageHeader",
      position: { x: h.x, y: HEADER_Y },
      selectable: false,
      draggable: false,
      focusable: false,
      data: h.data,
    })
  }

  // Stage 01: Unified Harness & Suite Dispatch Node (Zero crossing spaghetti!)
  const latestHarnessEvent =
    liveFeed.find((e) => e.kind === "harness" || e.kind === "race") ?? null
  const latestMcp = mcpActivity[0] ?? null
  const latestHarnessLine = latestHarnessEvent
    ? latestHarnessEvent.title
    : latestMcp
      ? `${latestMcp.tool} · ${latestMcp.summary}`
      : undefined

  const harnessName =
    config.onboarding?.connectedHarnessName?.trim() || "Local Harness"

  const dispatchData: RaceDispatchNodeData = {
    datasetName: activeRace?.datasetName ?? config.activeDataset ?? "starter",
    stageLabel: activeRace?.stage ?? stage,
    executionMode:
      activeRace?.reproducibility?.executionMode ??
      config.executionMode ??
      "openrouter-direct",
    harnessName,
    sseConnected,
    raceStatus: activeRace?.status ?? "ready",
    activeLanesCount,
    pendingJudgeCount: activeRace?.pendingJudgeCount ?? 0,
    latestHarnessLine,
    scenarios,
    onInspectScenario: (scenarioType) => onInspect(scenarioType, null, null),
  }

  flowNodes.push({
    id: "race-dispatch",
    type: "dispatch",
    position: { x: DISPATCH_X, y: dispatchY },
    initialWidth: DISPATCH_W,
    initialHeight: dispatchCardH,
    data: dispatchData,
  })

  // Stage 02: Live Model Lanes
  const variantById = new Map(variants.map((v) => [v.id, v]))

  orderedSummaries.forEach((summary, idx) => {
    const variant = variantById.get(summary.variantId)
    const laneId = `lane-${summary.variantId}`
    const act = laneActivity[summary.variantId]
    const laneActForRun =
      raceRunning && act?.runId === activeRace?.id ? act : undefined
    const laneRunning = Boolean(
      raceRunning && summary.itemsCompleted < summary.itemsTotal,
    )
    const variantResults = resultsByVariant.get(summary.variantId)

    const pips: PromptPip[] = fallbackItemIds.map((itemId) => {
      const dsItem = itemById.get(itemId)
      const res = variantResults?.get(itemId)
      const scenarioType = dsItem?.scenarioType ?? res?.scenarioType ?? "analysis"

      if (
        laneActForRun &&
        laneActForRun.itemId === itemId &&
        laneActForRun.eventType !== "item_done"
      ) {
        return {
          itemId,
          scenarioType,
          status: "running",
          toolName: laneActForRun.toolName,
          step: laneActForRun.step,
        }
      }
      if (!res || res.status === "queued") {
        return { itemId, scenarioType, status: "queued" }
      }
      if (res.status === "running") {
        return { itemId, scenarioType, status: "running" }
      }
      if (
        raceAwaitingJudge &&
        res.status === "ok" &&
        !res.grade?.judge &&
        (dsItem?.rubric.length ?? 0) > 0
      ) {
        return {
          itemId,
          scenarioType,
          status: "awaiting_judge",
          latencyMs: res.latencyMs,
        }
      }
      return {
        itemId,
        scenarioType,
        status: res.grade?.passed ? "passed" : "failed",
        qualityScore: res.grade?.qualityScore,
        latencyMs: res.latencyMs,
      }
    })

    const rank = rankByVariantId.get(summary.variantId) ?? idx + 1
    const data: ModelLaneNodeData = {
      rank,
      isLeader: rank === 1,
      summary,
      propertyBadges: variant ? summarizeVariantProps(variant) : [],
      pips,
      isRunning: Boolean(raceRunning),
      isAwaitingJudge: Boolean(raceAwaitingJudge),
      liveActivity: laneActForRun,
      onInspect: () => onInspect(null, summary.variantId, null),
      onInspectItem: (itemId) => onInspect(null, summary.variantId, itemId),
    }

    flowNodes.push({
      id: laneId,
      type: "modelLane",
      position: { x: MODEL_X, y: modelStartY + idx * MODEL_STEP },
      initialWidth: MODEL_W,
      initialHeight: MODEL_H,
      data,
    })

    // Single clean non-crossing track wire from Dispatch -> Model Lane
    const failed = !summary.gatePassed && summary.itemsCompleted > 0
    const frontier =
      summary.gatePassed && summary.paretoOptimal && summary.itemsCompleted > 0

    const dispatchEdgeData: LiveTrackEdgeData = {
      tone: laneRunning
        ? "live"
        : failed
          ? "destructive"
          : frontier
            ? "frontier"
            : "neutral",
      active: laneRunning,
      dashed: failed && !laneRunning,
      liveLabel: laneRunning
        ? laneActForRun?.toolName
          ? laneActForRun.toolName
          : laneActForRun?.itemId
            ? laneActForRun.itemId
            : undefined
        : undefined,
    }

    flowEdges.push({
      id: `e-dispatch-${laneId}`,
      source: "race-dispatch",
      target: laneId,
      type: "liveTrack",
      data: dispatchEdgeData,
    })
  })

  // Stage 03: Hard Safety Gate
  const gateData: SafetyGateNodeData = {
    passedCount: gatePassed.length,
    failedCount: gateFailed.length,
    totalCount: orderedSummaries.length,
    isRunning: Boolean(raceRunning),
    failedNames: gateFailed.map((s) => s.variantName),
    maxErrorPct: Math.round(config.safetyGates.maxErrorRate * 100),
    maxMustNot: config.safetyGates.maxMustNotViolations,
  }
  flowNodes.push({
    id: "safety-gate",
    type: "safetyGate",
    position: { x: GATE_X, y: gateY },
    initialWidth: GATE_W,
    initialHeight: GATE_H,
    data: gateData,
  })

  for (const summary of orderedSummaries) {
    const failed = !summary.gatePassed && summary.itemsCompleted > 0
    const frontier =
      summary.gatePassed && summary.paretoOptimal && summary.itemsCompleted > 0
    const laneRunning = Boolean(
      raceRunning && summary.itemsCompleted > 0 && summary.itemsCompleted < summary.itemsTotal,
    )

    const gateEdgeData: LiveTrackEdgeData = {
      tone: failed
        ? "destructive"
        : frontier
          ? "frontier"
          : laneRunning
            ? "live"
            : "neutral",
      active: laneRunning,
      dashed: failed,
    }

    flowEdges.push({
      id: `e-lane-${summary.variantId}-gate`,
      source: `lane-${summary.variantId}`,
      target: "safety-gate",
      type: "liveTrack",
      data: gateEdgeData,
    })
  }

  // Stage 04: Per-Scenario Leaders (honest gate-aware styling!)
  winners.forEach((winner, idx) => {
    const winId = `winner-${winner.scenarioType}`
    const winnerSummary = winner.winnerVariantId
      ? summaryById.get(winner.winnerVariantId)
      : undefined
    const winnerGatePassed = Boolean(
      winnerSummary ? winnerSummary.gatePassed : gatePassed.length > 0,
    )

    const data: WinnerNodeData = {
      winner,
      winnerGatePassed,
      onInspect: () => onInspect(winner.scenarioType, null, null),
    }

    flowNodes.push({
      id: winId,
      type: "winner",
      position: { x: WINNER_X, y: winnerStartY + idx * WINNER_STEP },
      initialWidth: WINNER_W,
      initialHeight: WINNER_H,
      data,
    })

    const winEdgeData: LiveTrackEdgeData = {
      tone: winnerGatePassed ? "frontier" : "warning",
      dashed: !winnerGatePassed,
      active: Boolean(raceRunning),
    }

    flowEdges.push({
      id: `e-gate-${winId}`,
      source: "safety-gate",
      target: winId,
      type: "liveTrack",
      data: winEdgeData,
    })
  })

  const layoutSignature = [
    activeRace?.id ?? "preview",
    scenarios.map((s) => s.scenarioType).join(","),
    orderedSummaries.map((s) => s.variantId).join(","),
    winners.map((w) => w.scenarioType).join(","),
  ].join("|")

  return { nodes: flowNodes, edges: flowEdges, layoutSignature }
}

/* ------------------------ AutoFit + Floating HUD ------------------------ */

function AutoFitFlow({
  layoutSignature,
  fitTrigger,
  containerRef,
}: {
  layoutSignature: string
  fitTrigger?: string
  containerRef: React.RefObject<HTMLDivElement | null>
}) {
  const { fitView } = useReactFlow()
  const lastSigRef = useRef<string>("")
  const combinedSig = `${layoutSignature}::${fitTrigger ?? ""}`

  useEffect(() => {
    if (lastSigRef.current === combinedSig) return
    lastSigRef.current = combinedSig
    const raf = requestAnimationFrame(() => {
      void fitView({ padding: 0.08, duration: 220, maxZoom: 1.05 })
    })
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.08, duration: 160, maxZoom: 1.05 })
    }, 150)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [combinedSig, fitView])

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    let timer: number | undefined
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        void fitView({ padding: 0.08, duration: 160, maxZoom: 1.05 })
      }, 120)
    })
    observer.observe(el)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [containerRef, fitView])

  return null
}

function CanvasToolbarPanel({
  showMiniMap,
  onToggleMiniMap,
  isFullscreen,
  onToggleFullscreen,
}: {
  showMiniMap: boolean
  onToggleMiniMap: () => void
  isFullscreen?: boolean
  onToggleFullscreen?: () => void
}) {
  const { fitView } = useReactFlow()

  return (
    <Panel position="bottom-right" className="!m-3 flex items-center gap-1.5">
      <div className="hidden items-center gap-2.5 rounded-xl border border-border bg-card/90 px-3 py-1.5 text-[10.5px] text-muted-foreground shadow-[0_2px_10px_rgba(15,15,20,0.05)] backdrop-blur-sm sm:flex">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-live" />
          Live
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-frontier" />
          Pass
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-destructive" />
          Fail
        </span>
      </div>

      <div className="inline-flex items-center rounded-xl border border-border bg-card/90 p-0.5 shadow-[0_2px_10px_rgba(15,15,20,0.05)] backdrop-blur-sm">
        <button
          type="button"
          onClick={() =>
            void fitView({ padding: 0.08, duration: 240, maxZoom: 1.05 })
          }
          title="Fit race track to view"
          className="inline-flex h-7 items-center gap-1.5 rounded-[9px] px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <Scan className="size-3.5" />
          <span className="hidden sm:inline">Fit</span>
        </button>

        <button
          type="button"
          onClick={onToggleMiniMap}
          title="Toggle minimap"
          className={cn(
            "hidden h-7 items-center gap-1.5 rounded-[9px] px-2.5 text-[11px] font-medium transition-colors cursor-pointer md:inline-flex",
            showMiniMap
              ? "bg-secondary text-foreground"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <MapIcon className="size-3.5" />
          <span>Map</span>
        </button>

        {onToggleFullscreen ? (
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen race canvas"}
            className="inline-flex h-7 items-center gap-1.5 rounded-[9px] px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="size-3.5" />
            ) : (
              <Maximize2 className="size-3.5" />
            )}
            <span className="hidden sm:inline">
              {isFullscreen ? "Exit" : "Expand"}
            </span>
          </button>
        ) : null}
      </div>
    </Panel>
  )
}

/**
 * Interactive, live-SSE-safe React Flow Race Track Canvas shared by
 * Guided Wizard Step 3 and Dashboard Live Arena.
 *
 * Features hover-focus lane path highlighting, smooth live packet animation,
 * direct prompt-pip drilldown, and floating Studio HUD controls.
 */
export function RaceFlowCanvas({
  nodes: targetNodes,
  edges: targetEdges,
  layoutSignature,
  fitTrigger,
  onInspect,
  isFullscreen,
  onToggleFullscreen,
  className = "h-full w-full",
}: {
  nodes: Node[]
  edges: Edge[]
  layoutSignature: string
  fitTrigger?: string
  onInspect: (
    scenario: string | null,
    variantId: string | null,
    itemId?: string | null,
  ) => void
  isFullscreen?: boolean
  onToggleFullscreen?: () => void
  className?: string
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [hoveredVariantId, setHoveredVariantId] = useState<string | null>(null)
  const [hoveredScenario, setHoveredScenario] = useState<string | null>(null)
  const [showMiniMap, setShowMiniMap] = useState(false)

  // Decorate nodes with hover-focus highlight/dim state cleanly without shifting layout
  const decoratedNodes = useMemo(() => {
    return targetNodes.map((node) => {
      if (node.type === "dispatch") {
        const d = node.data as RaceDispatchNodeData
        return {
          ...node,
          data: {
            ...d,
            focusedScenario: hoveredScenario,
            onHoverScenario: setHoveredScenario,
          },
        }
      }
      if (node.type === "modelLane") {
        const d = node.data as ModelLaneNodeData
        const variantId = d.summary.variantId
        const isHovered = hoveredVariantId === variantId
        const dimmed = Boolean(hoveredVariantId && !isHovered)
        return {
          ...node,
          data: {
            ...d,
            highlighted: isHovered,
            dimmed,
            onHover: (hovered: boolean) =>
              setHoveredVariantId((prev) =>
                hovered ? variantId : prev === variantId ? null : prev,
              ),
          },
        }
      }
      if (node.type === "winner") {
        const d = node.data as WinnerNodeData
        const matchesVariant =
          hoveredVariantId && d.winner.winnerVariantId === hoveredVariantId
        const matchesScenario =
          hoveredScenario && d.winner.scenarioType === hoveredScenario
        const highlighted = Boolean(matchesVariant || matchesScenario)
        const dimmed = Boolean(
          (hoveredVariantId && !matchesVariant) ||
            (hoveredScenario && !matchesScenario),
        )
        return {
          ...node,
          data: {
            ...d,
            highlighted,
            dimmed,
          },
        }
      }
      return node
    })
  }, [targetNodes, hoveredVariantId, hoveredScenario])

  // Decorate edges with hover-focus path highlighting
  const decoratedEdges = useMemo(() => {
    if (!hoveredVariantId && !hoveredScenario) return targetEdges

    const winnerIdsForVariant = new Set<string>()
    if (hoveredVariantId) {
      for (const n of targetNodes) {
        if (n.type === "winner") {
          const d = n.data as WinnerNodeData
          if (d.winner.winnerVariantId === hoveredVariantId) {
            winnerIdsForVariant.add(n.id)
          }
        }
      }
    }

    return targetEdges.map((edge) => {
      const data = (edge.data ?? { tone: "neutral" }) as LiveTrackEdgeData
      let matches = false
      if (hoveredVariantId) {
        const laneNodeId = `lane-${hoveredVariantId}`
        matches =
          edge.target === laneNodeId ||
          edge.source === laneNodeId ||
          winnerIdsForVariant.has(edge.target)
      } else if (hoveredScenario) {
        matches =
          edge.source === "race-dispatch" ||
          edge.target === `winner-${hoveredScenario}`
      }
      return {
        ...edge,
        data: {
          ...data,
          highlighted: matches,
          dimmed: !matches,
        },
      }
    })
  }, [targetEdges, targetNodes, hoveredVariantId, hoveredScenario])

  const [nodes, setNodes, onNodesChange] = useNodesState(decoratedNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(decoratedEdges)

  useEffect(() => {
    setNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]))
      return decoratedNodes.map((next) => {
        const existing = prevById.get(next.id)
        if (!existing) return next
        return {
          ...existing,
          type: next.type,
          position: next.position,
          data: next.data,
          initialWidth: next.initialWidth,
          initialHeight: next.initialHeight,
        }
      })
    })
  }, [decoratedNodes, setNodes])

  useEffect(() => {
    setEdges(decoratedEdges)
  }, [decoratedEdges, setEdges])

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      if (node.type === "modelLane") {
        const data = node.data as ModelLaneNodeData
        onInspect(null, data.summary.variantId, null)
      } else if (node.type === "winner") {
        const data = node.data as WinnerNodeData
        onInspect(data.winner.scenarioType, null, null)
      }
    },
    [onInspect],
  )

  const handleNodeMouseEnter = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      if (node.type === "modelLane") {
        const data = node.data as ModelLaneNodeData
        setHoveredVariantId(data.summary.variantId)
        setHoveredScenario(null)
      } else if (node.type === "winner") {
        const data = node.data as WinnerNodeData
        setHoveredScenario(data.winner.scenarioType)
        setHoveredVariantId(null)
      }
    },
    [],
  )

  const handleNodeMouseLeave = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      if (node.type === "modelLane") {
        const data = node.data as ModelLaneNodeData
        setHoveredVariantId((prev) =>
          prev === data.summary.variantId ? null : prev,
        )
      } else if (node.type === "winner") {
        const data = node.data as WinnerNodeData
        setHoveredScenario((prev) =>
          prev === data.winner.scenarioType ? null : prev,
        )
      }
    },
    [],
  )

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={handleNodeMouseLeave}
        nodeTypes={raceNodeTypes}
        edgeTypes={raceEdgeTypes}
        fitView
        fitViewOptions={{ padding: 0.08, maxZoom: 1.05 }}
        minZoom={0.18}
        maxZoom={1.6}
        onlyRenderVisibleElements={false}
        zoomOnScroll={false}
        preventScrolling={false}
        nodesDraggable={false}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <AutoFitFlow
          layoutSignature={layoutSignature}
          fitTrigger={`${fitTrigger ?? ""}:${isFullscreen ? "fs" : "norm"}`}
          containerRef={containerRef}
        />
        <Background gap={24} size={1} color="#e5e5ea" />
        <Controls showInteractive={false} position="bottom-left" />
        {showMiniMap ? (
          <MiniMap
            position="top-right"
            pannable
            zoomable
            nodeStrokeWidth={2}
            maskColor="rgba(248, 248, 246, 0.72)"
            nodeColor={(n) => {
              if (n.type === "stageHeader") return "transparent"
              if (n.type === "dispatch") return "#18181b"
              if (n.type === "safetyGate") return "#71717a"
              if (n.type === "winner") {
                const d = n.data as WinnerNodeData
                return d.winnerGatePassed ? "#047857" : "#b45309"
              }
              if (n.type === "modelLane") {
                const d = n.data as ModelLaneNodeData
                if (!d.summary.gatePassed && d.summary.itemsCompleted > 0) {
                  return "#dc2626"
                }
                if (d.summary.paretoOptimal && d.summary.gatePassed) {
                  return "#047857"
                }
                return "#4338ca"
              }
              return "#d4d4dc"
            }}
          />
        ) : null}
        <CanvasToolbarPanel
          showMiniMap={showMiniMap}
          onToggleMiniMap={() => setShowMiniMap((v) => !v)}
          isFullscreen={isFullscreen}
          onToggleFullscreen={onToggleFullscreen}
        />
      </ReactFlow>
    </div>
  )
}
