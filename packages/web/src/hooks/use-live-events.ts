import { useEffect, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import type { McpActivityEntry } from "@evalrace/core"

import { queryKeys } from "@/hooks/use-evalrace"

export type LiveLaneActivity = {
  runId: string
  variantId: string
  itemId: string
  eventType: string
  step?: number
  toolName?: string
  status?: string
  passed?: boolean
  qualityScore?: number
  costUsd?: number | null
  updatedAt: number
}

export type LiveFeedEvent = {
  id: string
  kind: "harness" | "lane" | "race" | "sync"
  tone: "live" | "frontier" | "destructive" | "warning" | "neutral"
  title: string
  detail?: string
  actor?: string
  runId?: string
  variantId?: string
  itemId?: string
  at: number
}

const MAX_FEED_EVENTS = 80
let feedCounter = 0

function makeFeedId(prefix: string): string {
  feedCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${feedCounter}`
}

function parseSseData<T>(event: Event): T | null {
  try {
    return JSON.parse((event as MessageEvent).data) as T
  } catch {
    return null
  }
}

/**
 * Connects to `/api/events` SSE so live React Flow lane animations, real-time
 * harness MCP telemetry, and TanStack Query caches synchronize instantaneously.
 */
export function useLiveEvents() {
  const qc = useQueryClient()
  const [connected, setConnected] = useState(false)
  const [laneActivity, setLaneActivity] = useState<
    Record<string, LiveLaneActivity>
  >({})
  const [liveFeed, setLiveFeed] = useState<LiveFeedEvent[]>([])

  useEffect(() => {
    const pushFeed = (entry: Omit<LiveFeedEvent, "id" | "at"> & { at?: number }) => {
      const next: LiveFeedEvent = {
        ...entry,
        id: makeFeedId(entry.kind),
        at: entry.at ?? Date.now(),
      }
      setLiveFeed((prev) => [next, ...prev].slice(0, MAX_FEED_EVENTS))
    }

    const source = new EventSource("/api/events")

    source.addEventListener("connected", () => setConnected(true))
    source.onerror = () => setConnected(false)

    source.addEventListener("config_updated", (e) => {
      const data = parseSseData<{ source?: string }>(e)
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: ["estimate"] })
      if (data?.source === "mcp" || data?.source === "harness") {
        toast.success("Harness updated EvalRace configuration")
        pushFeed({
          kind: "harness",
          tone: "live",
          title: "Updated workspace configuration",
          actor: "Harness",
        })
      }
    })

    source.addEventListener("dataset_updated", (e) => {
      const data = parseSseData<{ datasetName: string; source?: string }>(e)
      if (!data) return
      void qc.invalidateQueries({
        queryKey: queryKeys.dataset(data.datasetName),
      })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      if (data.source === "mcp" || data.source === "harness") {
        toast.success(`Harness synced dataset "${data.datasetName}" for review`)
        pushFeed({
          kind: "harness",
          tone: "live",
          title: `Synced dataset "${data.datasetName}"`,
          actor: "Harness",
        })
      }
    })

    source.addEventListener("proposal_created", (e) => {
      const data = parseSseData<{
        title: string
        kind?: string
        source: string
      }>(e)
      void qc.invalidateQueries({ queryKey: queryKeys.proposals })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      if (data) {
        toast.info(`${data.source} staged proposal: ${data.title}`, {
          description:
            "Review & approve in the Approvals tab before changes apply.",
        })
        pushFeed({
          kind: "harness",
          tone: "warning",
          title: `Staged ${data.kind ?? "change"}: ${data.title}`,
          actor: data.source,
        })
      }
    })

    source.addEventListener("proposal_resolved", (e) => {
      const data = parseSseData<{ status?: "approved" | "rejected" }>(e)
      void qc.invalidateQueries({ queryKey: queryKeys.proposals })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: queryKeys.plans })
      void qc.invalidateQueries({ queryKey: queryKeys.rubric })
      void qc.invalidateQueries({ queryKey: ["dataset"] })
      if (data?.status) {
        pushFeed({
          kind: "sync",
          tone: data.status === "approved" ? "frontier" : "neutral",
          title: `Proposal ${data.status}`,
          actor: "Review",
        })
      }
    })

    source.addEventListener("plans_updated", () => {
      void qc.invalidateQueries({ queryKey: queryKeys.plans })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    })

    source.addEventListener("inventory_updated", () => {
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    })

    source.addEventListener("rubric_updated", () => {
      void qc.invalidateQueries({ queryKey: queryKeys.rubric })
      pushFeed({
        kind: "sync",
        tone: "neutral",
        title: "Synced rubric.md grading criteria",
        actor: "Workspace",
      })
    })

    source.addEventListener("review_updated", (e) => {
      const data = parseSseData<{ runId: string }>(e)
      if (data) {
        void qc.invalidateQueries({ queryKey: queryKeys.reviews(data.runId) })
      }
    })

    source.addEventListener("files_changed", (e) => {
      const data = parseSseData<{ path?: string }>(e)
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: queryKeys.proposals })
      void qc.invalidateQueries({ queryKey: queryKeys.plans })
      void qc.invalidateQueries({ queryKey: queryKeys.rubric })
      void qc.invalidateQueries({ queryKey: queryKeys.library })
      void qc.invalidateQueries({ queryKey: ["library-file"] })
      void qc.invalidateQueries({ queryKey: ["dataset"] })
      void qc.invalidateQueries({ queryKey: ["item-markdown"] })
      if (data?.path) {
        pushFeed({
          kind: "sync",
          tone: "neutral",
          title: `File synced: ${data.path}`,
          actor: ".evalrace",
        })
      }
    })

    source.addEventListener("harness_connected", (e) => {
      const data = parseSseData<{ harnessName: string }>(e)
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: queryKeys.harnessSessions })
      if (data) {
        toast.success(`${data.harnessName} connected to dashboard`)
        pushFeed({
          kind: "harness",
          tone: "frontier",
          title: `${data.harnessName} connected over MCP`,
          actor: data.harnessName,
        })
      }
    })

    source.addEventListener("mcp_activity", (e) => {
      const data = parseSseData<{ entry?: McpActivityEntry }>(e)
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      if (data?.entry) {
        pushFeed({
          kind: "harness",
          tone: "live",
          title: data.entry.summary,
          detail: data.entry.tool,
          actor: data.entry.harnessName,
          at: Date.parse(data.entry.at) || Date.now(),
        })
      }
    })

    source.addEventListener("task_updated", () => {
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    })

    source.addEventListener("harness_session_update", (e) => {
      const data = parseSseData<{ status?: string; line?: string }>(e)
      void qc.invalidateQueries({ queryKey: queryKeys.harnessSessions })
      if (data?.line) {
        pushFeed({
          kind: "harness",
          tone: "neutral",
          title: data.line,
          actor: "Harness",
        })
      }
    })

    source.addEventListener("race_started", (e) => {
      const data = parseSseData<{ runId: string; stage?: string }>(e)
      void qc.invalidateQueries({ queryKey: queryKeys.races })
      if (data) {
        void qc.invalidateQueries({ queryKey: queryKeys.race(data.runId) })
        pushFeed({
          kind: "race",
          tone: "live",
          title: `Started ${data.stage ?? "qualifying"} race`,
          detail: data.runId,
          runId: data.runId,
          actor: "Runner",
        })
      }
    })

    source.addEventListener("race_lane_event", (e) => {
      const data = parseSseData<{
        runId: string
        variantId: string
        itemId: string
        eventType: string
        detail?: {
          step?: number
          toolName?: string
          status?: string
          passed?: boolean
          qualityScore?: number
          costUsd?: number | null
        }
      }>(e)
      if (!data) return
      setLaneActivity((prev) => ({
        ...prev,
        [data.variantId]: {
          runId: data.runId,
          variantId: data.variantId,
          itemId: data.itemId,
          eventType: data.eventType,
          step: data.detail?.step,
          toolName: data.detail?.toolName,
          status: data.detail?.status,
          passed: data.detail?.passed,
          qualityScore: data.detail?.qualityScore,
          costUsd: data.detail?.costUsd,
          updatedAt: Date.now(),
        },
      }))

      if (data.eventType === "tool_call" && data.detail?.toolName) {
        pushFeed({
          kind: "lane",
          tone: "live",
          title: `Tool ${data.detail.toolName}`,
          detail: `step ${data.detail.step ?? 1} · ${data.itemId}`,
          runId: data.runId,
          variantId: data.variantId,
          itemId: data.itemId,
        })
      } else if (data.eventType === "running") {
        pushFeed({
          kind: "lane",
          tone: "neutral",
          title: `Dispatching ${data.itemId}`,
          runId: data.runId,
          variantId: data.variantId,
          itemId: data.itemId,
        })
      } else if (data.eventType === "item_done") {
        const passed = Boolean(data.detail?.passed)
        const qPct =
          typeof data.detail?.qualityScore === "number"
            ? `${Math.round(data.detail.qualityScore * 100)}%`
            : null
        pushFeed({
          kind: "lane",
          tone: passed ? "frontier" : "destructive",
          title: `${data.itemId} ${passed ? "passed" : "failed"}${qPct ? ` · ${qPct}` : ""}`,
          detail:
            typeof data.detail?.costUsd === "number"
              ? `$${data.detail.costUsd.toFixed(4)}`
              : undefined,
          runId: data.runId,
          variantId: data.variantId,
          itemId: data.itemId,
        })
      }
    })

    source.addEventListener("race_updated", (e) => {
      const data = parseSseData<{ runId: string }>(e)
      if (data) {
        void qc.invalidateQueries({ queryKey: queryKeys.race(data.runId) })
      }
      void qc.invalidateQueries({ queryKey: queryKeys.races })
    })

    source.addEventListener("race_finished", (e) => {
      const data = parseSseData<{ runId: string; status: string }>(e)
      if (data) {
        void qc.invalidateQueries({ queryKey: queryKeys.race(data.runId) })
        toast.success(
          `Race ${data.status === "completed" ? "completed" : data.status}`,
        )
        pushFeed({
          kind: "race",
          tone:
            data.status === "completed"
              ? "frontier"
              : data.status === "awaiting_judge"
                ? "warning"
                : "destructive",
          title:
            data.status === "awaiting_judge"
              ? "Awaiting harness blind judgment"
              : `Race ${data.status}`,
          detail: data.runId,
          runId: data.runId,
          actor: "Runner",
        })
      }
      void qc.invalidateQueries({ queryKey: queryKeys.races })
      void qc.invalidateQueries({ queryKey: queryKeys.library })
      void qc.invalidateQueries({ queryKey: ["evolution"] })
      void qc.invalidateQueries({ queryKey: ["evolution-diff"] })
    })

    return () => {
      source.close()
    }
  }, [qc])

  return { connected, laneActivity, liveFeed }
}
