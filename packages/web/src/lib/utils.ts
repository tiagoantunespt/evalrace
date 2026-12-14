import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatUsd(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  if (value === 0) return "$0.0000"
  return `$${value.toFixed(digits)}`
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—"
  if (ms < 1_000) return `${Math.round(ms)}ms`
  return `${(ms / 1_000).toFixed(1)}s`
}

export function formatPct(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return "—"
  return `${(ratio * 100).toFixed(1)}%`
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "Never"
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000))
  if (diffSec < 10) return "just now"
  if (diffSec < 60) return `${diffSec}s ago`
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return new Date(iso).toLocaleDateString()
}

export function runMatchesAgent(
  run: { agentId?: string | null; datasetName: string },
  agentId: string | null | undefined,
  agents: ReadonlyArray<{ id: string; datasetName?: string }>,
): boolean {
  if (!agentId || agentId === "all") return true
  if (run.agentId) return run.agentId === agentId
  const agent = agents.find((a) => a.id === agentId)
  if (agent?.datasetName) {
    return run.datasetName === agent.datasetName
  }
  return false
}

export function resolveRunAgentName(
  run: { agentId?: string | null; agentName?: string | null; datasetName: string },
  agents: ReadonlyArray<{ id: string; name: string; datasetName?: string }>,
): string | null {
  if (run.agentName) return run.agentName
  if (run.agentId) {
    return agents.find((a) => a.id === run.agentId)?.name ?? run.agentId
  }
  const byDataset = agents.find(
    (a) => a.datasetName && a.datasetName === run.datasetName,
  )
  return byDataset?.name ?? null
}
