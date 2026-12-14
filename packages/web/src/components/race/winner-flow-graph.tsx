import { memo, useCallback, useEffect, useMemo, useRef } from "react"
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react"
import {
  CheckCircle2,
  Clock,
  Coins,
  Crown,
  FlaskConical,
  Layers,
  ShieldAlert,
  Sparkles,
  Trophy,
  Zap,
} from "lucide-react"

import type { RaceRun } from "@evalrace/core"

import { buildVariantCostProfiles } from "@/components/plans/model-cost-simulator"
import { Badge } from "@/components/ui/badge"
import { cn, formatMs, formatPct, formatUsd, relativeTime } from "@/lib/utils"

const FRIENDLY_TASK_LABEL: Record<string, { title: string; hint: string }> = {
  lookup: { title: "Quick Lookup", hint: "Direct facts & citations" },
  analysis: { title: "Deep Analysis", hint: "Multi-step reasoning & research" },
  drafting: { title: "Document Drafting", hint: "Structured writing & templates" },
  abstention: { title: "Honest Refusal", hint: "Knowing when NOT to guess" },
  coding: { title: "Coding & Tools", hint: "Code & technical actions" },
  adversarial: { title: "Safety Stress Test", hint: "Traps & prompt injections" },
  custom: { title: "Custom Tasks", hint: "App-specific prompts" },
}

function friendlyTask(scenarioType: string): { title: string; hint: string } {
  return (
    FRIENDLY_TASK_LABEL[scenarioType.toLowerCase()] ?? {
      title: scenarioType.charAt(0).toUpperCase() + scenarioType.slice(1),
      hint: "App task prompts",
    }
  )
}

function shortModel(name: string): string {
  const clean = name.replace(/\s*\([^)]*\)\s*/g, " ").trim()
  return clean.length > 26 ? `${clean.slice(0, 25)}…` : clean
}

/* --------------------- Custom Winner Flow Nodes --------------------- */

type TaskNodeData = {
  scenarioType: string
  title: string
  hint: string
  promptCount: number
}

const TaskNode = memo(function TaskNode({
  data,
}: NodeProps & { data: TaskNodeData }) {
  return (
    <div className="w-[210px] cursor-pointer rounded-xl border border-border bg-card px-4 py-3 shadow-2xs transition-colors hover:border-foreground/40">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Layers className="size-3.5 text-muted-foreground" />
          {data.title}
        </span>
        <Badge variant="outline" className="font-mono text-[10px]">
          {data.promptCount}q
        </Badge>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">{data.hint}</p>
      <Handle
        type="source"
        position={Position.Right}
        className="!size-2 !border-card !bg-foreground/50"
      />
    </div>
  )
})

type TaskWinnerCardData = {
  scenarioType: string
  taskTitle: string
  winnerName: string
  winnerModelId: string
  winnerQuality: number
  winnerCostUsd: number | null
  winnerLatencyMs: number
  runnerUpText?: string | null
  badgeText?: string | null
  badgeTone?: "emerald" | "indigo" | "amber"
  variantId?: string | null
}

const TaskWinnerCardNode = memo(function TaskWinnerCardNode({
  data,
}: NodeProps & { data: TaskWinnerCardData }) {
  const toneBorder =
    data.badgeTone === "indigo"
      ? "border-live-border"
      : data.badgeTone === "amber"
        ? "border-warning-border"
        : "border-frontier-border"
  return (
    <div
      className={cn(
        "w-[285px] cursor-pointer rounded-2xl border bg-card px-4 py-3 shadow-2xs transition-all hover:border-foreground/50",
        toneBorder,
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!size-2 !border-card !bg-frontier"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Trophy className="size-3.5 text-frontier" />
          Best for {data.taskTitle}
        </span>
        {data.badgeText ? (
          <Badge
            variant={
              data.badgeTone === "indigo"
                ? "live"
                : data.badgeTone === "amber"
                  ? "warning"
                  : "frontier"
            }
            className="text-[9.5px]"
          >
            {data.badgeText}
          </Badge>
        ) : null}
      </div>

      <div className="mt-1.5 truncate text-sm font-semibold text-foreground">
        {data.winnerName}
      </div>
      <div className="truncate font-mono text-[10px] text-muted-foreground">
        {data.winnerModelId}
      </div>

      <div className="mt-2.5 flex items-center justify-between border-t border-border pt-2 font-mono text-[11px] tabular-nums">
        <span className="inline-flex items-center gap-1 font-semibold text-frontier">
          <CheckCircle2 className="size-3" />
          {formatPct(data.winnerQuality)}
        </span>
        <span className="inline-flex items-center gap-1 text-foreground">
          <Coins className="size-3 text-muted-foreground" />
          {data.winnerCostUsd !== null ? formatUsd(data.winnerCostUsd) : "—"}
        </span>
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <Clock className="size-3" />
          {data.winnerLatencyMs > 0 ? formatMs(data.winnerLatencyMs) : "—"}
        </span>
      </div>

      {data.runnerUpText ? (
        <p className="mt-1.5 truncate text-[10px] text-muted-foreground">
          {data.runnerUpText}
        </p>
      ) : null}

      <Handle
        type="source"
        position={Position.Right}
        className="!size-2 !border-card !bg-frontier"
      />
    </div>
  )
})

type SpotlightPickData = {
  role: "champion" | "fastest" | "cheapest"
  badge: string
  modelName: string
  modelId: string
  qualityPct: string
  statPrimary: string
  statSecondary: string
  gatePassed: boolean
  footnote: string
  variantId?: string
}

const SpotlightPickNode = memo(function SpotlightPickNode({
  data,
}: NodeProps & { data: SpotlightPickData }) {
  const isChamp = data.role === "champion"
  const Icon = isChamp ? Crown : data.role === "fastest" ? Zap : Coins
  return (
    <div
      className={cn(
        "w-[295px] cursor-pointer rounded-2xl border bg-card p-4 shadow-[0_1px_4px_rgba(15,15,20,0.03)] transition-all hover:border-foreground/40",
        isChamp
          ? data.gatePassed
            ? "border-frontier-border"
            : "border-warning-border"
          : "border-border",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!size-2 !border-card !bg-foreground/60"
      />
      <div className="flex items-center justify-between gap-2">
        <Badge
          variant={
            isChamp
              ? data.gatePassed
                ? "frontier"
                : "warning"
              : data.role === "fastest"
                ? "live"
                : "secondary"
          }
          className="gap-1 text-[10px]"
        >
          <Icon className="size-3" />
          {data.badge}
        </Badge>
        {!data.gatePassed && isChamp ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-destructive">
            <ShieldAlert className="size-3" />
            Needs fix
          </span>
        ) : null}
      </div>

      <div className="mt-2 truncate text-sm font-bold tracking-tight text-foreground">
        {data.modelName}
      </div>
      <div className="truncate font-mono text-[10px] text-muted-foreground">
        {data.modelId}
      </div>

      <div className="mt-2.5 grid grid-cols-3 gap-1.5 border-t border-border/80 pt-2.5 font-mono text-[11px] tabular-nums">
        <div>
          <div className="font-sans text-[9px] text-muted-foreground">Score</div>
          <div className="font-semibold text-foreground">{data.qualityPct}</div>
        </div>
        <div>
          <div className="font-sans text-[9px] text-muted-foreground">Cost</div>
          <div className="font-semibold text-foreground">{data.statPrimary}</div>
        </div>
        <div>
          <div className="font-sans text-[9px] text-muted-foreground">Speed</div>
          <div className="font-semibold text-foreground">{data.statSecondary}</div>
        </div>
      </div>

      <p className="mt-2 truncate text-[10px] text-muted-foreground">
        {data.footnote}
      </p>
    </div>
  )
})

type ExperimentOriginData = {
  slot: "A" | "B"
  title: string
  subtitle: string
  topModel: string
  spent: string
  promptCount: number
  modelCount: number
}

const ExperimentOriginNode = memo(function ExperimentOriginNode({
  data,
}: NodeProps & { data: ExperimentOriginData }) {
  const isA = data.slot === "A"
  return (
    <div
      className={cn(
        "w-[250px] rounded-2xl border bg-card p-4 shadow-2xs",
        isA ? "border-live-border" : "border-frontier-border",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <Badge variant={isA ? "live" : "frontier"} className="gap-1 text-[10px]">
          <FlaskConical className="size-3" />
          Experiment {data.slot}
        </Badge>
        <span className="font-mono text-[10px] text-muted-foreground">
          {data.spent}
        </span>
      </div>
      <div className="mt-2 truncate text-sm font-semibold text-foreground">
        {data.title}
      </div>
      <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
        {data.subtitle}
      </div>
      <div className="mt-2.5 flex items-center justify-between border-t border-border pt-2 text-[10.5px] text-muted-foreground">
        <span>
          {data.modelCount} models · {data.promptCount} prompts
        </span>
      </div>
      <div className="mt-1 truncate text-[10.5px]">
        <span className="text-muted-foreground">Leader: </span>
        <strong className="text-foreground">{data.topModel}</strong>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className={cn(
          "!size-2 !border-card",
          isA ? "!bg-live" : "!bg-frontier",
        )}
      />
    </div>
  )
})

type ContenderCardData = {
  slot: "A" | "B"
  variantId: string
  modelName: string
  modelId: string
  quality: number
  passRate: number
  costUsd: number | null
  latencyMs: number
  gatePassed: boolean
}

const ContenderCardNode = memo(function ContenderCardNode({
  data,
}: NodeProps & { data: ContenderCardData }) {
  const isA = data.slot === "A"
  return (
    <div
      className={cn(
        "w-[270px] rounded-xl border bg-card px-3.5 py-3 shadow-2xs",
        isA ? "border-live-border/80" : "border-frontier-border/80",
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className={cn(
          "!size-2 !border-card",
          isA ? "!bg-live" : "!bg-frontier",
        )}
      />
      <div className="flex items-center justify-between gap-2">
        <Badge variant={isA ? "live" : "frontier"} className="text-[9.5px]">
          From Run {data.slot}
        </Badge>
        {!data.gatePassed ? (
          <Badge variant="destructive" className="text-[9.5px]">
            Gate Fail
          </Badge>
        ) : (
          <Badge variant="outline" className="text-[9.5px] text-frontier">
            Safe
          </Badge>
        )}
      </div>
      <div className="mt-1.5 truncate text-xs font-semibold text-foreground">
        {data.modelName}
      </div>
      <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums">
        <span className="font-semibold text-foreground">
          {formatPct(data.quality)}
        </span>
        <span className="text-muted-foreground">
          {data.costUsd !== null ? formatUsd(data.costUsd) : "—"}
        </span>
        <span className="text-muted-foreground">
          {data.latencyMs > 0 ? formatMs(data.latencyMs) : "—"}
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className={cn(
          "!size-2 !border-card",
          isA ? "!bg-live" : "!bg-frontier",
        )}
      />
    </div>
  )
})

const winnerFlowNodeTypes = {
  task: TaskNode,
  taskWinner: TaskWinnerCardNode,
  spotlight: SpotlightPickNode,
  expOrigin: ExperimentOriginNode,
  contender: ContenderCardNode,
}

/* --------------------- Shared Stable Canvas Wrapper --------------------- */

function AutoFitWinnerFlow({
  signature,
  containerRef,
}: {
  signature: string
  containerRef: React.RefObject<HTMLDivElement | null>
}) {
  const { fitView } = useReactFlow()
  const lastRef = useRef("")

  useEffect(() => {
    if (lastRef.current === signature) return
    lastRef.current = signature
    const raf = requestAnimationFrame(() => {
      void fitView({ padding: 0.14, duration: 200, maxZoom: 1 })
    })
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.14, duration: 150, maxZoom: 1 })
    }, 140)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [signature, fitView])

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    let timer: number | undefined
    const obs = new ResizeObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        void fitView({ padding: 0.14, duration: 150, maxZoom: 1 })
      }, 120)
    })
    obs.observe(el)
    return () => {
      window.clearTimeout(timer)
      obs.disconnect()
    }
  }, [containerRef, fitView])

  return null
}

function StableWinnerFlowCanvas({
  nodes: targetNodes,
  edges: targetEdges,
  signature,
  onNodeClick,
  heightClass = "h-[480px]",
}: {
  nodes: Node[]
  edges: Edge[]
  signature: string
  onNodeClick?: (node: Node) => void
  heightClass?: string
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [nodes, setNodes, onNodesChange] = useNodesState(targetNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(targetEdges)

  useEffect(() => {
    setNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]))
      return targetNodes.map((n) => {
        const old = byId.get(n.id)
        if (!old) return n
        return {
          ...old,
          type: n.type,
          position: n.position,
          data: n.data,
          initialWidth: n.initialWidth,
          initialHeight: n.initialHeight,
        }
      })
    })
  }, [targetNodes, setNodes])

  useEffect(() => {
    setEdges(targetEdges)
  }, [targetEdges, setEdges])

  const handleClick = useCallback(
    (_e: React.MouseEvent, node: Node) => {
      onNodeClick?.(node)
    },
    [onNodeClick],
  )

  return (
    <div
      ref={containerRef}
      className={cn(
        "w-full overflow-hidden rounded-2xl border border-border bg-sidebar/35",
        heightClass,
      )}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleClick}
        nodeTypes={winnerFlowNodeTypes}
        fitView
        fitViewOptions={{ padding: 0.14, maxZoom: 1 }}
        minZoom={0.3}
        maxZoom={1.4}
        onlyRenderVisibleElements={false}
        zoomOnScroll={false}
        preventScrolling={false}
        nodesDraggable={false}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <AutoFitWinnerFlow signature={signature} containerRef={containerRef} />
        <Background gap={24} size={1} color="#e5e5e0" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  )
}

function centerY(
  count: number,
  step: number,
  cardH: number,
  canvasH: number,
): number {
  if (count <= 0) return 24
  return Math.max(24, Math.round((canvasH - ((count - 1) * step + cardH)) / 2))
}

/* --------------------- 1. Single-Experiment Winner Map --------------------- */

export function SingleRunWinnerFlow({
  race,
  onInspectScenario,
  onInspectVariant,
}: {
  race: RaceRun
  onInspectScenario?: (scenarioType: string) => void
  onInspectVariant?: (variantId: string) => void
}) {
  const { nodes, edges, signature } = useMemo(() => {
    const costProfiles = new Map(
      buildVariantCostProfiles(race).map((p) => [p.summary.variantId, p]),
    )
    const completedSummaries = race.summaries.filter((s) => s.itemsCompleted > 0)
    const ranked = [...completedSummaries].sort((a, b) => {
      if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
      return b.qualityScore - a.qualityScore || b.passRate - a.passRate
    })
    const champion = ranked[0] ?? null
    const fastest =
      [...completedSummaries]
        .filter((s) => s.p50LatencyMs > 0)
        .sort((a, b) => a.p50LatencyMs - b.p50LatencyMs)[0] ?? null
    const cheapest =
      [...completedSummaries]
        .map((s) => ({
          s,
          cost:
            costProfiles.get(s.variantId)?.effectiveAvgCostUsd ??
            s.avgCostUsd ??
            Number.POSITIVE_INFINITY,
        }))
        .filter((x) => Number.isFinite(x.cost) && x.cost > 0)
        .sort((a, b) => a.cost - b.cost)[0]?.s ?? null

    const winners = [...race.scenarioWinners].sort((a, b) =>
      a.scenarioType.localeCompare(b.scenarioType),
    )

    const spotlights: SpotlightPickData[] = []
    if (champion) {
      const cCost = costProfiles.get(champion.variantId)?.effectiveAvgCostUsd ?? champion.avgCostUsd
      spotlights.push({
        role: "champion",
        badge: champion.gatePassed ? "Overall Winner" : "Top Scoring Leader",
        modelName: shortModel(champion.variantName),
        modelId: champion.modelId,
        qualityPct: formatPct(champion.qualityScore),
        statPrimary: cCost !== null ? formatUsd(cCost) : "—",
        statSecondary: champion.p50LatencyMs > 0 ? formatMs(champion.p50LatencyMs) : "—",
        gatePassed: champion.gatePassed,
        footnote: champion.gatePassed
          ? `Passed ${champion.passedCount}/${champion.itemsCompleted} prompts safely`
          : `Gate note: ${champion.gateReasons.join(", ")}`,
        variantId: champion.variantId,
      })
    }
    if (fastest && fastest.variantId !== champion?.variantId) {
      const fCost = costProfiles.get(fastest.variantId)?.effectiveAvgCostUsd ?? fastest.avgCostUsd
      spotlights.push({
        role: "fastest",
        badge: "Fastest Response",
        modelName: shortModel(fastest.variantName),
        modelId: fastest.modelId,
        qualityPct: formatPct(fastest.qualityScore),
        statPrimary: fCost !== null ? formatUsd(fCost) : "—",
        statSecondary: formatMs(fastest.p50LatencyMs),
        gatePassed: fastest.gatePassed,
        footnote: "Best choice when quick response time matters most",
        variantId: fastest.variantId,
      })
    }
    if (
      cheapest &&
      cheapest.variantId !== champion?.variantId &&
      cheapest.variantId !== fastest?.variantId
    ) {
      const chCost = costProfiles.get(cheapest.variantId)?.effectiveAvgCostUsd ?? cheapest.avgCostUsd
      spotlights.push({
        role: "cheapest",
        badge: "Lowest Cost",
        modelName: shortModel(cheapest.variantName),
        modelId: cheapest.modelId,
        qualityPct: formatPct(cheapest.qualityScore),
        statPrimary: chCost !== null ? formatUsd(chCost) : "—",
        statSecondary: cheapest.p50LatencyMs > 0 ? formatMs(cheapest.p50LatencyMs) : "—",
        gatePassed: cheapest.gatePassed,
        footnote: "Most budget-friendly model tested in this experiment",
        variantId: cheapest.variantId,
      })
    }

    const TASK_STEP = 115
    const WINNER_STEP = 178
    const SPOT_STEP = 195
    const canvasH =
      Math.max(
        winners.length * WINNER_STEP,
        spotlights.length * SPOT_STEP,
        360,
      ) + 40

    const taskStartY = centerY(winners.length, TASK_STEP, 78, canvasH)
    const winnerStartY = centerY(winners.length, WINNER_STEP, 150, canvasH)
    const spotStartY = centerY(spotlights.length, SPOT_STEP, 165, canvasH)

    const flowNodes: Node[] = []
    const flowEdges: Edge[] = []

    winners.forEach((w, idx) => {
      const friendly = friendlyTask(w.scenarioType)
      const taskId = `wm-task-${w.scenarioType}`
      const winId = `wm-win-${w.scenarioType}`
      const topStanding = w.standings[0]
      const second = w.standings[1]
      const gapPp =
        topStanding && second
          ? Math.round((topStanding.qualityScore - second.qualityScore) * 100)
          : null
      const obsCost = w.winnerVariantId
        ? (costProfiles.get(w.winnerVariantId)?.effectiveAvgCostUsd ??
          w.winnerAvgCostUsd)
        : w.winnerAvgCostUsd

      flowNodes.push({
        id: taskId,
        type: "task",
        position: { x: 24, y: taskStartY + idx * TASK_STEP },
        initialWidth: 210,
        initialHeight: 78,
        data: {
          scenarioType: w.scenarioType,
          title: friendly.title,
          hint: friendly.hint,
          promptCount: w.itemCount,
        } satisfies TaskNodeData,
      })

      flowNodes.push({
        id: winId,
        type: "taskWinner",
        position: { x: 320, y: winnerStartY + idx * WINNER_STEP },
        initialWidth: 285,
        initialHeight: 150,
        data: {
          scenarioType: w.scenarioType,
          taskTitle: friendly.title,
          winnerName: shortModel(w.winnerVariantName ?? "Pending"),
          winnerModelId: w.winnerModelId ?? "—",
          winnerQuality: w.winnerQuality,
          winnerCostUsd: obsCost,
          winnerLatencyMs: topStanding?.p50LatencyMs ?? 0,
          runnerUpText: w.runnerUpVariantName
            ? gapPp !== null && gapPp > 0
              ? `+${gapPp}pp ahead of ${shortModel(w.runnerUpVariantName)}`
              : `Runner-up: ${shortModel(w.runnerUpVariantName)}`
            : null,
          badgeText: gapPp !== null && gapPp >= 15 ? "Clear Win" : "Leader",
          badgeTone: "emerald",
          variantId: w.winnerVariantId,
        } satisfies TaskWinnerCardData,
      })

      flowEdges.push({
        id: `e-${taskId}-${winId}`,
        source: taskId,
        target: winId,
        style: { stroke: "#047857", strokeWidth: 1.8 },
      })

      // Connect winning model card to matching spotlight card (or Overall Champion)
      const matchedSpot =
        spotlights.find((sp) => sp.variantId === w.winnerVariantId) ??
        spotlights[0]
      if (matchedSpot) {
        flowEdges.push({
          id: `e-${winId}-spot-${matchedSpot.role}`,
          source: winId,
          target: `wm-spot-${matchedSpot.role}`,
          style: {
            stroke:
              matchedSpot.role === "champion"
                ? "#047857"
                : matchedSpot.role === "fastest"
                  ? "#4338ca"
                  : "#71717a",
            strokeWidth: matchedSpot.role === "champion" ? 2 : 1.4,
            strokeDasharray: matchedSpot.role === "champion" ? undefined : "4 4",
          },
        })
      }
    })

    spotlights.forEach((sp, idx) => {
      flowNodes.push({
        id: `wm-spot-${sp.role}`,
        type: "spotlight",
        position: { x: 705, y: spotStartY + idx * SPOT_STEP },
        initialWidth: 295,
        initialHeight: 165,
        data: sp,
      })
    })

    return {
      nodes: flowNodes,
      edges: flowEdges,
      signature: `single|${race.id}|${winners.map((w) => w.scenarioType).join(",")}|${spotlights.map((s) => s.variantId).join(",")}`,
    }
  }, [race])

  if (nodes.length === 0) return null

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-[15px] font-semibold tracking-tight text-foreground">
          Winner Map by Task
        </h3>
        <span className="text-xs text-muted-foreground">
          Click any task or model card to inspect responses
        </span>
      </div>

      <StableWinnerFlowCanvas
        nodes={nodes}
        edges={edges}
        signature={signature}
        heightClass="h-[360px] sm:h-[500px]"
        onNodeClick={(node) => {
          if (node.type === "task") {
            const d = node.data as TaskNodeData
            onInspectScenario?.(d.scenarioType)
          } else if (node.type === "taskWinner") {
            const d = node.data as TaskWinnerCardData
            onInspectScenario?.(d.scenarioType)
          } else if (node.type === "spotlight") {
            const d = node.data as SpotlightPickData
            if (d.variantId) onInspectVariant?.(d.variantId)
          }
        }}
      />
    </div>
  )
}

/* --------------------- 2. Cross-Experiment Comparison Flow --------------------- */

export function CompareRunsWinnerFlow({
  runA,
  runB,
  onSelectRun,
}: {
  runA: RaceRun
  runB: RaceRun
  onSelectRun?: (runId: string) => void
}) {
  const { nodes, edges, signature, summaryVerdict } = useMemo(() => {
    const costA = new Map(
      buildVariantCostProfiles(runA).map((p) => [p.summary.variantId, p]),
    )
    const costB = new Map(
      buildVariantCostProfiles(runB).map((p) => [p.summary.variantId, p]),
    )

    const rankRun = (run: RaceRun) =>
      [...run.summaries]
        .filter((s) => s.itemsCompleted > 0)
        .sort((a, b) => {
          if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
          return b.qualityScore - a.qualityScore || b.passRate - a.passRate
        })

    const rankedA = rankRun(runA)
    const rankedB = rankRun(runB)
    const topA = rankedA.slice(0, 2)
    const topB = rankedB.slice(0, 2)

    const contenders: ContenderCardData[] = [
      ...topA.map((s) => ({
        slot: "A" as const,
        variantId: s.variantId,
        modelName: shortModel(s.variantName),
        modelId: s.modelId,
        quality: s.qualityScore,
        passRate: s.passRate,
        costUsd: costA.get(s.variantId)?.effectiveAvgCostUsd ?? s.avgCostUsd,
        latencyMs: s.p50LatencyMs,
        gatePassed: s.gatePassed,
      })),
      ...topB.map((s) => ({
        slot: "B" as const,
        variantId: s.variantId,
        modelName: shortModel(s.variantName),
        modelId: s.modelId,
        quality: s.qualityScore,
        passRate: s.passRate,
        costUsd: costB.get(s.variantId)?.effectiveAvgCostUsd ?? s.avgCostUsd,
        latencyMs: s.p50LatencyMs,
        gatePassed: s.gatePassed,
      })),
    ]

    // Compare winners per scenario across Experiment A and Experiment B
    const allScenarios = [
      ...new Set([
        ...runA.scenarioWinners.map((w) => w.scenarioType),
        ...runB.scenarioWinners.map((w) => w.scenarioType),
      ]),
    ].sort()

    const scenarioBattles = allScenarios.map((sc) => {
      const wa = runA.scenarioWinners.find((w) => w.scenarioType === sc)
      const wb = runB.scenarioWinners.find((w) => w.scenarioType === sc)
      const qa = wa?.winnerQuality ?? -1
      const qb = wb?.winnerQuality ?? -1
      const winnerSlot: "A" | "B" =
        qb > qa + 0.001
          ? "B"
          : qa > qb + 0.001
            ? "A"
            : (wb?.winnerAvgCostUsd ?? 99) < (wa?.winnerAvgCostUsd ?? 99)
              ? "B"
              : "A"
      const win = winnerSlot === "A" ? wa! : wb!
      const other = winnerSlot === "A" ? wb : wa
      const diffPp =
        other && win
          ? Math.round((win.winnerQuality - other.winnerQuality) * 100)
          : null
      const costMap = winnerSlot === "A" ? costA : costB
      const costUsd = win?.winnerVariantId
        ? (costMap.get(win.winnerVariantId)?.effectiveAvgCostUsd ??
          win.winnerAvgCostUsd)
        : null
      return {
        scenarioType: sc,
        winnerSlot,
        win,
        other,
        diffPp,
        costUsd,
      }
    })

    // Overall Cross-Run Champion
    const bestA = rankedA[0] ?? null
    const bestB = rankedB[0] ?? null
    const overallSlot: "A" | "B" =
      bestB &&
      (!bestA ||
        (bestB.gatePassed && !bestA.gatePassed) ||
        (bestB.gatePassed === bestA.gatePassed &&
          bestB.qualityScore >= bestA.qualityScore))
        ? "B"
        : "A"
    const champ = overallSlot === "A" ? bestA : bestB
    const runner = overallSlot === "A" ? bestB : bestA
    const champCostMap = overallSlot === "A" ? costA : costB
    const champCost = champ
      ? (champCostMap.get(champ.variantId)?.effectiveAvgCostUsd ?? champ.avgCostUsd)
      : null

    const CONTENDER_STEP = 132
    const BATTLE_STEP = 175
    const canvasH =
      Math.max(
        contenders.length * CONTENDER_STEP,
        scenarioBattles.length * BATTLE_STEP,
        420,
      ) + 40

    const originStartY = centerY(2, 220, 150, canvasH)
    const contenderStartY = centerY(contenders.length, CONTENDER_STEP, 108, canvasH)
    const battleStartY = centerY(scenarioBattles.length, BATTLE_STEP, 148, canvasH)
    const champY = centerY(1, 180, 175, canvasH)

    const flowNodes: Node[] = []
    const flowEdges: Edge[] = []

    // Column 1: Experiment A & B origins
    flowNodes.push({
      id: "cmp-origin-A",
      type: "expOrigin",
      position: { x: 20, y: originStartY },
      initialWidth: 250,
      initialHeight: 150,
      data: {
        slot: "A",
        title: `${runA.datasetName} (${runA.stage})`,
        subtitle: `${relativeTime(runA.createdAt)}${runA.reproducibility?.gitCommit ? ` · ${runA.reproducibility.gitCommit}` : ""}`,
        topModel: bestA ? shortModel(bestA.variantName) : "—",
        spent: formatUsd(runA.spentUsd),
        promptCount: runA.itemIds.length,
        modelCount: runA.variants.length,
      } satisfies ExperimentOriginData,
    })

    flowNodes.push({
      id: "cmp-origin-B",
      type: "expOrigin",
      position: { x: 20, y: originStartY + 220 },
      initialWidth: 250,
      initialHeight: 150,
      data: {
        slot: "B",
        title: `${runB.datasetName} (${runB.stage})`,
        subtitle: `${relativeTime(runB.createdAt)}${runB.reproducibility?.gitCommit ? ` · ${runB.reproducibility.gitCommit}` : ""}`,
        topModel: bestB ? shortModel(bestB.variantName) : "—",
        spent: formatUsd(runB.spentUsd),
        promptCount: runB.itemIds.length,
        modelCount: runB.variants.length,
      } satisfies ExperimentOriginData,
    })

    // Column 2: Contenders
    contenders.forEach((c, idx) => {
      const nodeId = `cmp-contender-${c.slot}-${c.variantId}`
      flowNodes.push({
        id: nodeId,
        type: "contender",
        position: { x: 350, y: contenderStartY + idx * CONTENDER_STEP },
        initialWidth: 270,
        initialHeight: 108,
        data: c,
      })
      flowEdges.push({
        id: `e-origin-${c.slot}-${nodeId}`,
        source: `cmp-origin-${c.slot}`,
        target: nodeId,
        style: {
          stroke: c.slot === "A" ? "#4338ca" : "#047857",
          strokeWidth: 1.6,
        },
      })
    })

    // Column 3: Head-to-Head Task Winners
    scenarioBattles.forEach((b, idx) => {
      const battleId = `cmp-battle-${b.scenarioType}`
      const friendly = friendlyTask(b.scenarioType)
      const isA = b.winnerSlot === "A"
      flowNodes.push({
        id: battleId,
        type: "taskWinner",
        position: { x: 705, y: battleStartY + idx * BATTLE_STEP },
        initialWidth: 285,
        initialHeight: 148,
        data: {
          scenarioType: b.scenarioType,
          taskTitle: friendly.title,
          winnerName: shortModel(b.win?.winnerVariantName ?? "—"),
          winnerModelId: b.win?.winnerModelId ?? "—",
          winnerQuality: b.win?.winnerQuality ?? 0,
          winnerCostUsd: b.costUsd,
          winnerLatencyMs: b.win?.standings[0]?.p50LatencyMs ?? 0,
          badgeText: `Run ${b.winnerSlot} Wins`,
          badgeTone: isA ? "indigo" : "emerald",
          runnerUpText:
            b.other && b.diffPp !== null
              ? b.diffPp > 0
                ? `+${b.diffPp}pp vs Run ${isA ? "B" : "A"} (${shortModel(b.other.winnerVariantName ?? "")})`
                : `Tied score vs Run ${isA ? "B" : "A"}`
              : `Only tested in Run ${b.winnerSlot}`,
        } satisfies TaskWinnerCardData,
      })

      // Connect from matching contender if present, otherwise from origin
      const srcContender = contenders.find(
        (c) => c.slot === b.winnerSlot && c.variantId === b.win?.winnerVariantId,
      )
      flowEdges.push({
        id: `e-c-${battleId}`,
        source: srcContender
          ? `cmp-contender-${srcContender.slot}-${srcContender.variantId}`
          : `cmp-origin-${b.winnerSlot}`,
        target: battleId,
        style: {
          stroke: isA ? "#4338ca" : "#047857",
          strokeWidth: 1.8,
        },
      })

      if (champ) {
        flowEdges.push({
          id: `e-${battleId}-champ`,
          source: battleId,
          target: "cmp-overall-champ",
          style: {
            stroke: overallSlot === b.winnerSlot ? "#047857" : "#a1a1aa",
            strokeWidth: overallSlot === b.winnerSlot ? 2 : 1.25,
            strokeDasharray: overallSlot === b.winnerSlot ? undefined : "4 4",
          },
        })
      }
    })

    // Column 4: Cross-Run Overall Champion
    if (champ) {
      const gapVsRunner = runner
        ? Math.round((champ.qualityScore - runner.qualityScore) * 100)
        : null
      flowNodes.push({
        id: "cmp-overall-champ",
        type: "spotlight",
        position: { x: 1080, y: champY },
        initialWidth: 295,
        initialHeight: 175,
        data: {
          role: "champion",
          badge: `Overall Winner · Run ${overallSlot}`,
          modelName: shortModel(champ.variantName),
          modelId: champ.modelId,
          qualityPct: formatPct(champ.qualityScore),
          statPrimary: champCost !== null ? formatUsd(champCost) : "—",
          statSecondary: champ.p50LatencyMs > 0 ? formatMs(champ.p50LatencyMs) : "—",
          gatePassed: champ.gatePassed,
          footnote:
            runner && gapVsRunner !== null
              ? `${gapVsRunner >= 0 ? "+" : ""}${gapVsRunner}pp vs Run ${overallSlot === "A" ? "B" : "A"} leader (${shortModel(runner.variantName)})`
              : `Top performer across both experiments`,
        } satisfies SpotlightPickData,
      })
    }

    const verdictText = champ
      ? `Across both experiments, ${shortModel(champ.variantName)} (Experiment ${overallSlot}) leads overall at ${formatPct(champ.qualityScore)} quality.`
      : "Compare two experiments side-by-side."

    return {
      nodes: flowNodes,
      edges: flowEdges,
      signature: `compare|${runA.id}|${runB.id}|${allScenarios.join(",")}`,
      summaryVerdict: verdictText,
    }
  }, [runA, runB])

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Crown className="size-4 text-frontier" />
          <span className="text-sm font-semibold text-foreground">
            Cross-Experiment Winner Graph (Run A vs. Run B)
          </span>
        </div>
        <span className="text-xs text-muted-foreground">{summaryVerdict}</span>
      </div>

      <StableWinnerFlowCanvas
        nodes={nodes}
        edges={edges}
        signature={signature}
        heightClass="h-[560px]"
        onNodeClick={(node) => {
          if (node.id === "cmp-origin-A") onSelectRun?.(runA.id)
          if (node.id === "cmp-origin-B") onSelectRun?.(runB.id)
        }}
      />
    </div>
  )
}
