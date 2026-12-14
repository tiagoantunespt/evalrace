import { execFileSync } from "node:child_process"
import crypto from "node:crypto"

import {
  loadWorkspaceConfig,
  saveWorkspaceConfig,
  type DetectedHarness,
  type HarnessSession,
  type McpActivityEntry,
} from "@evalrace/core"

import type { EvalRaceDatabase } from "./db.js"
import type { EvalRaceEventBus } from "./event-bus.js"

function findBinaryOnPath(bin: string): string | null {
  const cmd = process.platform === "win32" ? "where" : "which"
  try {
    const out = execFileSync(cmd, [bin], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split(/\r?\n/)[0]
      ?.trim()
    return out || null
  } catch {
    return null
  }
}

/**
 * Returns copyable MCP connection commands for popular local coding agents.
 * EvalRace never spawns or executes coding-agent CLIs in the background —
 * the developer always stays in direct control inside their own agent chat.
 */
export function detectInstalledHarnesses(
  serverBaseUrl: string,
): DetectedHarness[] {
  const mcpUrl = `${serverBaseUrl}/mcp`
  const agy = findBinaryOnPath("agy") ?? findBinaryOnPath("antigravity")
  const claude = findBinaryOnPath("claude")
  const codex = findBinaryOnPath("codex")
  const gemini = findBinaryOnPath("gemini")

  return [
    {
      id: "antigravity",
      name: "Antigravity",
      installed: Boolean(agy),
      binaryPath: agy,
      mcpCommand: `agy mcp add --type http evalrace ${mcpUrl}`,
    },
    {
      id: "claude",
      name: "Claude Code",
      installed: Boolean(claude),
      binaryPath: claude,
      mcpCommand: `claude mcp add evalrace --transport http ${mcpUrl}`,
    },
    {
      id: "codex",
      name: "OpenAI Codex CLI",
      installed: Boolean(codex),
      binaryPath: codex,
      mcpCommand: `codex mcp add evalrace --url ${mcpUrl}`,
    },
    {
      id: "gemini",
      name: "Gemini CLI",
      installed: Boolean(gemini),
      binaryPath: gemini,
      mcpCommand: `gemini mcp add evalrace --transport http ${mcpUrl}`,
    },
  ]
}

export class HarnessManager {
  private readonly activityLog: McpActivityEntry[] = []

  constructor(
    private readonly repoPath: string,
    _db: EvalRaceDatabase,
    private readonly bus: EvalRaceEventBus,
    _getServerBaseUrl: () => string,
  ) {}

  recordHeartbeat(harnessName: string): void {
    const config = loadWorkspaceConfig(this.repoPath)
    const now = new Date().toISOString()
    saveWorkspaceConfig(this.repoPath, {
      ...config,
      onboarding: {
        ...config.onboarding,
        harnessConnectedAt: now,
        connectedHarnessName: harnessName,
      },
    })
    this.bus.emit({ type: "harness_connected", harnessName, at: now })
    this.bus.emit({ type: "config_updated", source: "harness", at: now })
  }

  recordMcpActivity(input: {
    tool: string
    harnessName?: string
    summary: string
    uiUrl?: string
  }): McpActivityEntry {
    const entry: McpActivityEntry = {
      id: `act_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
      tool: input.tool,
      harnessName: input.harnessName?.trim() || "Connected Agent",
      summary: input.summary,
      at: new Date().toISOString(),
      ...(input.uiUrl ? { uiUrl: input.uiUrl } : {}),
    }
    this.activityLog.unshift(entry)
    if (this.activityLog.length > 30) this.activityLog.pop()
    this.bus.emit({ type: "mcp_activity", entry })
    return entry
  }

  listMcpActivity(): McpActivityEntry[] {
    return [...this.activityLog]
  }

  listSessions(): HarnessSession[] {
    return []
  }
}
