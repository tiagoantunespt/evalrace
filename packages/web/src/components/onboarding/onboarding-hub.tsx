import { useState } from "react"
import {
  CheckCircle2,
  Circle,
  Copy,
  Sparkles,
  Stethoscope,
} from "lucide-react"
import { toast } from "sonner"

import {
  AgentPromptModal,
  type AgentPromptPurpose,
} from "@/components/harness/agent-prompt-modal"
import { AppInventoryCard } from "@/components/inventory/app-inventory-card"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/input"
import { useSaveInventory } from "@/hooks/use-evalrace"
import { evalRaceApi, type WorkspaceStatusResponse } from "@/lib/api"
import { relativeTime } from "@/lib/utils"

export function OnboardingHub({
  status,
  onNavigate,
}: {
  status: WorkspaceStatusResponse
  onNavigate: (
    tab:
      | "brief"
      | "race"
      | "evolution"
      | "plans"
      | "approvals"
      | "onboarding"
      | "datasets"
      | "racers"
      | "settings",
  ) => void
}) {
  const [notes, setNotes] = useState("")
  const [modalPurpose, setModalPurpose] = useState<AgentPromptPurpose | null>(
    null,
  )

  const saveInventory = useSaveInventory()

  const { config, inspection, mcpUrl } = status
  const tenantId = (config.tenantId || "local").trim()
  const projectId = (
    config.projectId ||
    config.projectName
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") ||
    "default"
  ).trim()
  const mcpActivity = status.mcpActivity ?? []

  const copyText = async (value: string, label: string) => {
    await navigator.clipboard.writeText(value)
    toast.success(`Copied ${label}`)
  }

  const mcpJsonSnippet = JSON.stringify(
    {
      mcpServers: {
        evalrace: {
          url: mcpUrl,
        },
      },
    },
    null,
    2,
  )

  const checklist = [
    {
      id: "harness",
      title: "Connect coding agent",
      done: Boolean(config.onboarding.harnessConnectedAt),
      detail: config.onboarding.connectedHarnessName
        ? `${config.onboarding.connectedHarnessName} · ${relativeTime(config.onboarding.harnessConnectedAt)}`
        : "Add local MCP endpoint",
      action: () =>
        void evalRaceApi.pingHarness("Dashboard Test").then(() => {
          toast.success("MCP link verified")
        }),
      actionLabel: "Verify",
    },
    {
      id: "repo",
      title: "Detect agent & adapter",
      done: config.onboarding.repoAnalyzed || config.onboarding.adapterReady,
      detail:
        config.executionMode === "adapter" && config.adapterCommand
          ? "Real agent adapter active"
          : inspection.detectedStack.join(" · ") || "Direct API mode",
      action: () => onNavigate("settings"),
      actionLabel: "Configure",
    },
    {
      id: "dataset",
      title: "Approve eval prompts",
      done:
        config.onboarding.datasetReviewed ||
        status.datasets.some((d) => d.approvedCount > 0),
      detail: `${status.datasets.reduce((a, d) => a + d.approvedCount, 0)} approved prompts`,
      action: () => onNavigate("datasets"),
      actionLabel: "Review",
    },
    {
      id: "racers",
      title: "Pick competing models",
      done: config.racers.some((r) => r.enabled),
      detail: `${config.racers.filter((r) => r.enabled).length} models enabled`,
      action: () => onNavigate("racers"),
      actionLabel: "Models",
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-8 sm:px-10 sm:py-10 studio-enter">
      {/* Editorial Header */}
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
          Agent Setup
        </h2>
        <p className="max-w-xl text-[13.5px] leading-relaxed text-muted-foreground">
          Connect Claude Code, Codex, Antigravity, Gemini CLI, or Cursor over
          local MCP so updates sync live while you stay in control.
        </p>
      </div>

      {/* Flat Hairline-Divided 4-Step Progress Strip (No 4 Identical Boxes) */}
      <div className="grid grid-cols-1 divide-y divide-border/80 rounded-2xl border border-border bg-card md:grid-cols-4 md:divide-x md:divide-y-0">
        {checklist.map((step) => (
          <div
            key={step.id}
            className="flex flex-col justify-between gap-3 px-5 py-4"
          >
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-foreground">
                  {step.title}
                </span>
                {step.done ? (
                  <CheckCircle2 className="size-4 shrink-0 text-frontier" />
                ) : (
                  <Circle className="size-4 shrink-0 text-muted-foreground/35" />
                )}
              </div>
              <span className="text-xs text-muted-foreground">
                {step.detail}
              </span>
            </div>
            <button
              type="button"
              onClick={step.action}
              className="w-fit text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
            >
              {step.actionLabel} →
            </button>
          </div>
        ))}
      </div>

      {/* Main 2-Column Control Plane */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Left: Prompt Composer + Slack-style Live Feed */}
        <div className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-6 lg:col-span-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-[15px] font-semibold text-foreground">
                Ask your coding agent
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Generate a scoped prompt for{" "}
                <code className="font-mono text-foreground">
                  {tenantId}/{projectId}
                </code>
                .
              </p>
            </div>
          </div>

          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional instructions (e.g., Focus on multi-step tool calling, include local open-weight models…)"
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="rounded-full px-4"
              onClick={() => setModalPurpose("onboard")}
            >
              <Copy data-icon="inline-start" />
              Onboard &amp; Generate Prompts
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="rounded-full"
              onClick={() => setModalPurpose("pick-models")}
            >
              <Sparkles data-icon="inline-start" />
              Pick Models
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="rounded-full"
              onClick={() => setModalPurpose("diagnose")}
            >
              <Stethoscope data-icon="inline-start" />
              Diagnose Race
            </Button>
          </div>

          {/* Quiet Slack-style MCP Activity Feed */}
          <div className="border-t border-border/80 pt-4">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-2 font-medium text-foreground">
                <span className="size-1.5 rounded-full bg-frontier" />
                Live MCP activity
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {mcpActivity.length} call{mcpActivity.length === 1 ? "" : "s"}
              </span>
            </div>
            {mcpActivity.length > 0 ? (
              <div className="mt-3 flex max-h-40 flex-col divide-y divide-border/70 overflow-y-auto">
                {mcpActivity.slice(0, 8).map((act) => (
                  <div
                    key={act.id}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <span className="truncate text-muted-foreground">
                      <span className="font-mono text-[11px] font-medium text-foreground">
                        {act.tool}
                      </span>{" "}
                      · {act.summary}
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground/75">
                      {relativeTime(act.at)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                Paste a prompt into your agent chat — MCP tool calls will stream
                here live.
              </p>
            )}
          </div>
        </div>

        {/* Right: MCP Connection Snippets */}
        <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-6 lg:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-[15px] font-semibold text-foreground">
              Connect via MCP
            </h3>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-frontier">
              <span className="size-1.5 rounded-full bg-frontier" />
              {config.onboarding.harnessConnectedAt ? "Connected" : "Ready"}
            </span>
          </div>

          <div className="flex flex-col divide-y divide-border/70">
            {status.harnesses.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between gap-2 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <span>{h.name}</span>
                    {h.installed ? (
                      <span className="text-[10.5px] font-normal text-frontier">
                        Installed
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">
                    {h.mcpCommand}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() =>
                    void copyText(h.mcpCommand, `${h.name} MCP command`)
                  }
                >
                  <Copy />
                </Button>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-2 border-t border-border/80 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">JSON config</span>
              <button
                type="button"
                className="text-xs font-medium text-foreground hover:underline cursor-pointer"
                onClick={() => void copyText(mcpJsonSnippet, "MCP JSON")}
              >
                Copy JSON
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-border bg-sidebar/60 p-3 font-mono text-[11px] text-foreground">
              {mcpJsonSnippet}
            </pre>
          </div>
        </div>
      </div>

      {status.inventory ? (
        <AppInventoryCard
          inventory={status.inventory}
          onChange={(next) => saveInventory.mutate(next)}
          saving={saveInventory.isPending}
          mode="workspace"
        />
      ) : null}

      <AgentPromptModal
        open={modalPurpose !== null}
        onOpenChange={(open) => {
          if (!open) setModalPurpose(null)
        }}
        purpose={modalPurpose ?? "onboard"}
        projectName={config.projectName}
        tenantId={tenantId}
        projectId={projectId}
        domain={config.domain}
        mcpUrl={mcpUrl}
        initialNotes={notes}
      />
    </div>
  )
}
