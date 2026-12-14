import { useEffect, useMemo, useState } from "react"
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  PlugZap,
  ShieldCheck,
} from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/sheet"

export type AgentPromptPurpose =
  | "onboard"
  | "pick-models"
  | "diagnose"
  | "custom"

const PURPOSE_META: Record<
  AgentPromptPurpose,
  {
    title: string
    description: string
    placeholder: string
    chips: string[]
  }
> = {
  onboard: {
    title: "Ask Your Coding Agent to Set Up Evals",
    description:
      "Copy this prompt into Claude Code, Codex, Antigravity, or Gemini CLI. You stay in full control of the conversation while EvalRace updates live over MCP.",
    placeholder:
      "Optional extra focus (e.g., focus on multi-step tool-calling & abstention traps, include budget models under $0.30/M)…",
    chips: [
      "Include small local open-weight models",
      "Focus on multi-step tool-calling & edge cases",
      "Include Zero Data Retention (ZDR) privacy models",
    ],
  },
  "pick-models": {
    title: "Ask Your Coding Agent to Pick Candidate Models",
    description:
      "Paste this into your coding agent so it checks your configured model provider(s) (Microsoft Foundry, OpenRouter, OpenAI, Anthropic, Ollama, etc.) + Artificial Analysis and stages a lineup for your 1-click approval.",
    placeholder:
      "Optional preference (e.g., compare 2 budget models vs. 2 frontier models, or only open-weight models runnable locally)…",
    chips: [
      "Small open-weight models runnable locally (16–32GB)",
      "Best budget models under $0.30/1M tokens",
      "Top Frontier models with Zero Data Retention (ZDR)",
      "Compare low vs. medium reasoning effort",
    ],
  },
  diagnose: {
    title: "Ask Your Coding Agent to Diagnose Latest Race",
    description:
      "Paste this into your coding agent so it inspects failed answers, tool traces, and safety gate violations — then proposes fixes or new regression prompts.",
    placeholder:
      "Optional focus (e.g., explain why Qwen timed out on 2 prompts, or why Gemma failed critical rubric checks)…",
    chips: [
      "Explain every safety gate failure & timeout",
      "Audit tool-calling loops and latency spikes",
      "Turn concrete failures into new Proposed regression prompts",
    ],
  },
  custom: {
    title: "Ask Your Coding Agent",
    description:
      "Copy this scoped prompt into your coding agent chat. Changes are staged for your 1-click approval before touching workspace files.",
    placeholder: "Tell your coding agent what you want changed or investigated…",
    chips: [
      "Review .evalrace/eval-properties.json and tighten safety gates",
      "Propose 4 harder domain-grounded test prompts",
    ],
  },
}

export function buildAgentTaskPrompt(input: {
  purpose: AgentPromptPurpose
  projectName: string
  tenantId: string
  projectId: string
  domain?: string
  mcpUrl: string
  notes?: string
  runId?: string | null
}): string {
  const {
    purpose,
    projectName,
    tenantId,
    projectId,
    domain = "general",
    mcpUrl,
    notes,
    runId,
  } = input
  const extra = notes?.trim()

  const header = [
    `Use the local EvalRace MCP server (${mcpUrl}) for project "${projectName}" (tenantId: "${tenantId}", projectId: "${projectId}", domain: "${domain}").`,
    `Local project config & properties file: \`.evalrace/eval-properties.json\` (Markdown prompts live in \`.evalrace/prompts/\`).`,
    "",
  ]

  if (purpose === "pick-models") {
    return [
      ...header,
      "Task: Shortlist and propose the best candidate models (and provider/deployment properties) available on our configured inference provider(s) (e.g. Microsoft Foundry, OpenRouter, OpenAI, Anthropic, Google Gemini, local Ollama, or custom base URL).",
      ...(extra ? [`User preference: ${extra}`] : []),
      "",
      "Follow the `evalrace` skill: inspect our provider config via `evalrace_status`, browse models via `evalrace_list_models`, and stage the proposed lineup via `evalrace_configure_racers` for 1-click approval.",
    ].join("\n")
  }

  if (purpose === "diagnose") {
    return [
      ...header,
      `Task: Diagnose failures, safety gate violations, tool-calling issues, and cost/latency bottlenecks from ${runId ? `experiment \`${runId}\`` : "the latest EvalRace run"}.`,
      ...(extra ? [`Specific focus: ${extra}`] : []),
      "",
      "Steps:",
      `1. Call \`evalrace_get_race_results\`${runId ? ` with \`runId: "${runId}"\`` : ""} to inspect per-prompt answers, deterministic assertion misses, critical rubric failures, and tool traces.`,
      "2. Correlate the worst failures with the actual agent code, system prompt, and tools in this repository.",
      "3. Give me a concise, plain-English diagnosis: (a) root causes in agent code/prompts vs. model limitations, (b) concrete fixes we should apply, and (c) if helpful, stage new `Proposed` regression cases via `evalrace_upsert_dataset` so we guard against these failures going forward.",
      "4. Share clickable EvalRace UI URLs (`uiLinks.brief`, `uiLinks.race`, or `uiLinks.approvals`) when ready.",
    ].join("\n")
  }

  if (purpose === "onboard") {
    return [
      ...header,
      "Task: Follow the `evalrace` skill to inspect this repository automatically — detect our AI features, prompts, tools, and existing inference provider(s) (Microsoft Foundry, OpenRouter, OpenAI, Anthropic, Google Gemini, Ollama, or custom base URL / env vars), then stage ONE evaluation plan via `evalrace_propose_plan` for my approval and share the clickable UI link.",
      ...(extra ? [`Additional instructions: ${extra}`] : []),
    ].join("\n")
  }

  return [
    ...header,
    `Requested change: ${extra || "Inspect the project eval setup and suggest improvements."}`,
    "",
    "Rules:",
    "1. Use EvalRace MCP tools so all workspace edits are staged as HITL proposals for my 1-click approval.",
    "2. Keep any newly generated prompts tagged `validationStatus: \"proposed\"`.",
    "3. Share the clickable EvalRace UI URL (`uiLinks.approvals`) when ready.",
  ].join("\n")
}

export function AgentPromptModal({
  open,
  onOpenChange,
  purpose,
  projectName,
  tenantId,
  projectId,
  domain,
  mcpUrl,
  initialNotes = "",
  customTitle,
  customDescription,
  runId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  purpose: AgentPromptPurpose
  projectName: string
  tenantId: string
  projectId: string
  domain?: string
  mcpUrl: string
  initialNotes?: string
  customTitle?: string
  customDescription?: string
  runId?: string | null
}) {
  const [notes, setNotes] = useState(initialNotes)
  const [copied, setCopied] = useState(false)
  const [showMcpSetup, setShowMcpSetup] = useState(false)

  useEffect(() => {
    if (open) {
      setNotes(initialNotes)
      setCopied(false)
    }
  }, [open, initialNotes, purpose])

  const meta = PURPOSE_META[purpose]
  const promptText = useMemo(
    () =>
      buildAgentTaskPrompt({
        purpose,
        projectName,
        tenantId,
        projectId,
        domain,
        mcpUrl,
        notes,
        runId,
      }),
    [purpose, projectName, tenantId, projectId, domain, mcpUrl, notes, runId],
  )

  const mcpSnippets = [
    {
      label: "Claude Code",
      cmd: `claude mcp add evalrace --transport http ${mcpUrl}`,
    },
    {
      label: "Codex CLI",
      cmd: `codex mcp add evalrace --url ${mcpUrl}`,
    },
    {
      label: "Antigravity",
      cmd: `agy mcp add --type http evalrace ${mcpUrl}`,
    },
    {
      label: "Gemini CLI",
      cmd: `gemini mcp add evalrace --transport http ${mcpUrl}`,
    },
  ]

  const copyPrompt = async () => {
    await navigator.clipboard.writeText(promptText)
    setCopied(true)
    toast.success("Copied prompt — paste it into your coding agent chat")
    setTimeout(() => setCopied(false), 2500)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader className="pb-2">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <Badge variant="live" className="gap-1 text-[10px]">
              <Bot className="size-3" />
              Human-Controlled Agent Prompt
            </Badge>
            <Badge variant="outline" className="font-mono text-[10px]">
              {tenantId} / {projectId}
            </Badge>
          </div>
          <DialogTitle>{customTitle ?? meta.title}</DialogTitle>
          <DialogDescription>
            {customDescription ?? meta.description}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 pt-1">
          {/* Quick suggestion chips */}
          {meta.chips.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {meta.chips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setNotes(chip)}
                  className="rounded-full border border-border bg-sidebar/70 px-2.5 py-1 text-[11px] text-foreground/85 transition-colors hover:border-primary/40 hover:bg-accent cursor-pointer"
                >
                  {chip}
                </button>
              ))}
            </div>
          ) : null}

          {/* Optional extra instructions */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-medium text-muted-foreground">
              Optional instructions / preferences (updates prompt live)
            </label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={meta.placeholder}
              className="min-h-[64px] text-xs"
            />
          </div>

          {/* Transparent prompt preview */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-foreground">
                Prompt to paste into your coding agent
              </span>
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <ShieldCheck className="size-3 text-frontier" />
                Stages changes for your approval
              </span>
            </div>
            <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-sidebar/60 p-3.5 font-mono text-[11px] leading-relaxed text-foreground">
              {promptText}
            </pre>
          </div>

          {/* Primary Copy CTA */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              size="lg"
              className="flex-1"
              onClick={() => void copyPrompt()}
            >
              {copied ? (
                <>
                  <Check data-icon="inline-start" />
                  Copied! Paste into your agent chat — UI updates live
                </>
              ) : (
                <>
                  <Copy data-icon="inline-start" />
                  Copy Prompt for Coding Agent
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => onOpenChange(false)}
            >
              Done
            </Button>
          </div>

          {/* Collapsible MCP connect reminder (no background CLI execution) */}
          <div className="border-t border-border pt-3">
            <button
              type="button"
              onClick={() => setShowMcpSetup((v) => !v)}
              className="flex w-full items-center justify-between text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <PlugZap className="size-3" />
                Haven&apos;t connected EvalRace MCP yet? View copyable commands
              </span>
              {showMcpSetup ? (
                <ChevronDown className="size-3.5" />
              ) : (
                <ChevronRight className="size-3.5" />
              )}
            </button>
            {showMcpSetup ? (
              <div className="mt-2.5 flex flex-col gap-1.5">
                {mcpSnippets.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-sidebar/50 px-2.5 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="mr-2 text-[10.5px] font-semibold text-foreground">
                        {item.label}
                      </span>
                      <code className="font-mono text-[10px] text-muted-foreground">
                        {item.cmd}
                      </code>
                    </div>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      onClick={async () => {
                        await navigator.clipboard.writeText(item.cmd)
                        toast.success(`Copied ${item.label} MCP command`)
                      }}
                    >
                      <Copy className="size-3" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
