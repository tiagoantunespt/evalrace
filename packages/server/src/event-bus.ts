import type { EvalTask, McpActivityEntry } from "@evalrace/core"

export type LiveServerEvent =
  | { type: "config_updated"; source: "ui" | "harness" | "mcp" | "fs"; at: string }
  | { type: "dataset_updated"; datasetName: string; source: "ui" | "harness" | "mcp" | "fs"; at: string }
  | { type: "plans_updated"; source: "ui" | "harness" | "mcp" | "fs"; at: string }
  | { type: "inventory_updated"; source: "ui" | "harness" | "mcp" | "fs"; at: string }
  | { type: "rubric_updated"; source: "ui" | "harness" | "mcp" | "fs"; at: string }
  | { type: "proposal_created"; proposalId: string; kind: string; title: string; source: string; at: string }
  | { type: "proposal_resolved"; proposalId: string; status: "approved" | "rejected"; at: string }
  | { type: "review_updated"; runId: string; resultId: string; at: string }
  | { type: "files_changed"; path: string; at: string }
  | { type: "harness_connected"; harnessName: string; at: string }
  | { type: "mcp_activity"; entry: McpActivityEntry }
  | { type: "task_updated"; task: EvalTask }
  | { type: "harness_session_update"; sessionId: string; status: string; line?: string }
  | { type: "race_started"; runId: string; stage: string }
  | {
      type: "race_lane_event"
      runId: string
      variantId: string
      itemId: string
      trial: number
      eventType: string
      detail?: Record<string, unknown>
    }
  | { type: "race_updated"; runId: string; spentUsd: number; status: string }
  | { type: "race_finished"; runId: string; status: string }

type Listener = (event: LiveServerEvent) => void

export class EvalRaceEventBus {
  private readonly listeners = new Set<Listener>()

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  emit(event: LiveServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}
