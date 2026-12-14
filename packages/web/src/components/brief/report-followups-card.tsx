import { useMemo, useState } from "react"
import { Check, Copy, Play, Plus } from "lucide-react"
import { toast } from "sonner"

import type { RaceRun } from "@evalrace/core"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn, formatPct } from "@/lib/utils"

type ChallengerChip = {
  modelId: string
  label: string
  group: "frontier" | "budget" | "local"
}

const CHALLENGER_CHIPS: ChallengerChip[] = [
  { modelId: "anthropic/claude-fable-5.2", label: "Claude Fable 5.2", group: "frontier" },
  { modelId: "google/gemini-4-carbon", label: "Gemini 4 Carbon", group: "frontier" },
  { modelId: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra", group: "frontier" },
  { modelId: "google/gemini-4-neon", label: "Gemini 4 Neon", group: "frontier" },
  { modelId: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5", group: "budget" },
  { modelId: "openai/gpt-6-luna-pro", label: "GPT-6 Luna Pro", group: "budget" },
  { modelId: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", group: "budget" },
  { modelId: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen", group: "budget" },
  { modelId: "qwen/qwen4-max", label: "Qwen4 Max", group: "local" },
  { modelId: "mistralai/mistral-small-2603", label: "Mistral Small 4", group: "local" },
  { modelId: "meta-llama/llama-4-maverick", label: "Llama 4 Maverick", group: "local" },
  { modelId: "meta-llama/llama-4-scout", label: "Llama 4 Scout", group: "local" },
]

function shortModelName(name: string): string {
  const clean = name.replace(/\s*\([^)]*\)\s*/g, " ").trim()
  return clean.length > 26 ? `${clean.slice(0, 25)}…` : clean
}

export function ReportFollowUpsCard({
  race,
  tenantId = "local",
  projectId,
  taskId,
  mcpUrl,
  onRunFinals,
  runningFinals = false,
  onOpenRacers,
}: {
  race: RaceRun
  tenantId?: string
  projectId: string
  taskId?: string | null
  mcpUrl?: string
  onRunFinals?: () => void
  runningFinals?: boolean
  onOpenRacers?: () => void
}) {
  const ranked = useMemo(
    () =>
      [...race.summaries]
        .filter((s) => s.itemsCompleted > 0)
        .sort((a, b) => {
          if (a.gatePassed !== b.gatePassed) return a.gatePassed ? -1 : 1
          return b.qualityScore - a.qualityScore || b.passRate - a.passRate
        }),
    [race.summaries],
  )

  const [championId, setChampionId] = useState<string>(
    ranked[0]?.variantId ?? "",
  )
  const [selectedChallengers, setSelectedChallengers] = useState<string[]>([])
  const [customNote, setCustomNote] = useState("")
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const champion =
    ranked.find((s) => s.variantId === championId) ?? ranked[0] ?? null

  if (!champion) return null

  const alreadyRacedModelIds = new Set(race.variants.map((v) => v.modelId))

  const buildMcpFollowUpPrompt = (opts: {
    goalTitle: string
    challengers?: string[]
    extraInstructions: string
  }): string => {
    const contextParts = [
      `tenantId: "${tenantId}"`,
      `projectId: "${projectId}"`,
      ...(taskId ? [`taskId: "${taskId}"`] : []),
      ...(mcpUrl ? [`MCP URL: ${mcpUrl}`] : []),
    ]
    const challengersLine =
      opts.challengers && opts.challengers.length > 0
        ? `Challengers to compare against the Champion: ${opts.challengers.map((m) => `\`${m}\``).join(", ")}`
        : null

    return [
      `Continue our EvalRace evaluation (${contextParts.join(" · ")}).`,
      `Previous Run ID: \`${race.id}\` (dataset: \`${race.datasetName}\`, mode: \`${race.reproducibility?.executionMode ?? "adapter"}\`).`,
      `Champion to Keep as Baseline: **${champion.variantName}** (\`${champion.modelId}\`, Quality ${formatPct(champion.qualityScore)}, Pass ${champion.passedCount}/${champion.itemsCompleted}).`,
      "",
      `Follow-up Run Goal — ${opts.goalTitle}:`,
      ...(challengersLine ? [challengersLine] : []),
      opts.extraInstructions,
      "",
      "Steps:",
      `1. Call \`evalrace_get_race_results\` for \`runId: "${race.id}"\` to inspect exact failures and per-scenario telemetry.`,
      `2. Call \`evalrace_list_models\` (and check https://artificialanalysis.ai/ if web search is available) to confirm live OpenRouter pricing & tool support for the new challenger models.`,
      `3. Keep \`${champion.modelId}\` as \`isBaseline: true\` and stage a clean HITL proposal (\`evalrace_configure_racers\` or \`evalrace_propose_plan\`) so I can approve and launch the follow-up race in one click.`,
      `4. Always share clickable EvalRace UI URLs (\`uiLinks.approvals\`, \`uiLinks.race\`, \`uiLinks.evolution\`) and render results via \`evalrace_get_race_results\`.`,
    ].join("\n")
  }

  const copyPrompt = async (key: string, text: string, label: string) => {
    await navigator.clipboard.writeText(text)
    setCopiedKey(key)
    toast.success(`Copied "${label}" prompt`)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  const toggleChallenger = (modelId: string) => {
    setSelectedChallengers((prev) =>
      prev.includes(modelId)
        ? prev.filter((id) => id !== modelId)
        : [...prev, modelId],
    )
  }

  const presets = [
    {
      id: "vs-frontier",
      label: "Frontier",
      title: `Compare against SOTA models`,
      desc: "Measure quality vs. cost against Claude Fable 5.2, Gemini 4 Carbon, and GPT-6.3 Astra.",
      challengers: [
        "anthropic/claude-fable-5.2",
        "google/gemini-4-carbon",
        "openai/gpt-6.3-astra",
      ].filter((m) => m !== champion.modelId),
      instructions:
        "Keep our current champion as the baseline and add top Frontier tool-capable challengers so we can measure the exact quality vs. cost tradeoff between our champion and SOTA models.",
    },
    {
      id: "vs-budget",
      label: "Budget",
      title: `Compare against fast budget models`,
      desc: "Check if a sub-$0.20/M model matches quality with lower latency and cost.",
      challengers: [
        "openai/gpt-6-luna-pro",
        "anthropic/claude-haiku-5.5",
        "deepseek/deepseek-v4.1-flash",
        "google/gemini-4-hydrogen",
      ].filter((m) => m !== champion.modelId),
      instructions:
        "Compare our current champion against the strongest fast, budget cloud models with tool support to see if a cheap cloud model beats it on latency, safety gates, or CPST.",
    },
    {
      id: "vs-local",
      label: "Open weights",
      title: `Compare against open-weight models`,
      desc: "Test self-hostable weights (Qwen4 Max, Mistral Small 4, Llama 4) for private deployments.",
      challengers: [
        "qwen/qwen4-max",
        "mistralai/mistral-small-2603",
        "meta-llama/llama-4-maverick",
        "meta-llama/llama-4-scout",
      ].filter((m) => m !== champion.modelId),
      instructions:
        "Keep our current champion as baseline and compare against other open-weight models that can be self-hosted for private/ZDR deployments.",
    },
    {
      id: "tune-props",
      label: "Tuning",
      title: `Tune reasoning & ZDR routing`,
      desc: "Keep this model fixed and compare reasoning effort levels and zero-data-retention routing.",
      challengers: [],
      instructions: `Keep \`${champion.modelId}\` fixed and stage 3–4 property variants of the same model: (1) default baseline, (2) reasoning.effort="low", (3) reasoning.effort="medium" or "high", and (4) provider.zdr=true + dataCollection="deny" so we can optimize latency, cost, and compliance.`,
    },
    {
      id: "diagnose-fix",
      label: "Fix & re-run",
      title: "Diagnose failures & track evolution",
      desc: champion.gatePassed
        ? "Inspect missed checks, improve the prompt or tools, and verify gains on Evolution."
        : `Inspect why ${shortModelName(champion.variantName)} failed the safety gate, fix the agent, and re-run.`,
      challengers: [],
      instructions: `Inspect the failing transcripts and tool trajectories from run \`${race.id}\` (especially for \`${champion.modelId}\`), identify the top root causes (e.g. timeouts, tool-call loops, missing required citations or facts), propose targeted agent/prompt fixes, and once approved re-run the same dataset so we can verify commit-by-commit improvement in Evolution.`,
    },
    {
      id: "stability-finals",
      label: "Reliability",
      title: "Confirm top 2 with 2× finals",
      desc: "Run the top 2 models across 2 trials per prompt to measure pass^2 consistency.",
      challengers: ranked.slice(0, 2).map((s) => s.modelId),
      instructions: `Promote the top 2 models (${ranked
        .slice(0, 2)
        .map((s) => `\`${s.modelId}\``)
        .join(" and ")}) into a 2-trial reliability run (\`trials: 2\`) on dataset \`${race.datasetName}\` so we can verify pass^2 consistency and McNemar significance.`,
      canDirectRun:
        Boolean(onRunFinals) && race.summaries.some((s) => s.gatePassed),
    },
  ]

  const customPromptText = buildMcpFollowUpPrompt({
    goalTitle:
      selectedChallengers.length > 0
        ? `Compare ${shortModelName(champion.variantName)} vs ${selectedChallengers.length} selected challenger${selectedChallengers.length === 1 ? "" : "s"}`
        : `Custom Follow-Up Run anchored on ${shortModelName(champion.variantName)}`,
    challengers: selectedChallengers,
    extraInstructions:
      customNote.trim() ||
      `Compare our champion \`${champion.modelId}\` against the selected challenger models on dataset \`${race.datasetName}\` with a clear head-to-head cost/quality report.`,
  })

  return (
    <div className="flex flex-col gap-6 rounded-2xl border border-border bg-card p-6 shadow-[0_1px_2px_rgba(15,15,20,0.02)]">
      {/* Header + Anchor Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-[15px] font-semibold tracking-tight text-foreground">
            Follow-up runs
          </h3>
          <p className="text-xs text-muted-foreground">
            Keep{" "}
            <strong className="font-medium text-foreground">
              {shortModelName(champion.variantName)}
            </strong>{" "}
            anchored as baseline and race new challengers or fix failures.
          </p>
        </div>

        {onOpenRacers ? (
          <Button
            size="sm"
            variant="outline"
            className="rounded-full text-xs"
            onClick={onOpenRacers}
          >
            <Plus data-icon="inline-start" />
            Manage models
          </Button>
        ) : null}
      </div>

      {ranked.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted-foreground">Baseline:</span>
          {ranked.map((s) => {
            const active = s.variantId === champion.variantId
            return (
              <button
                key={s.variantId}
                type="button"
                onClick={() => setChampionId(s.variantId)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs transition-all cursor-pointer",
                  active
                    ? "bg-primary font-medium text-primary-foreground"
                    : "bg-secondary text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{shortModelName(s.variantName)}</span>
                <span className="font-mono text-[10.5px] opacity-75">
                  {formatPct(s.qualityScore)}
                </span>
              </button>
            )
          })}
        </div>
      ) : null}

      {/* Clean Hairline Grid of Presets */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {presets.map((preset) => {
          const isCopied = copiedKey === preset.id
          const promptText = buildMcpFollowUpPrompt({
            goalTitle: preset.title,
            challengers: preset.challengers,
            extraInstructions: preset.instructions,
          })

          return (
            <div
              key={preset.id}
              className="flex flex-col justify-between gap-4 rounded-xl border border-border/80 bg-background/50 p-4 transition-colors hover:border-foreground/20 hover:bg-card"
            >
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {preset.label}
                </span>
                <h4 className="text-[13px] font-semibold leading-snug text-foreground">
                  {preset.title}
                </h4>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {preset.desc}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {preset.canDirectRun && onRunFinals ? (
                  <Button
                    size="sm"
                    className="h-7 rounded-full px-3 text-[11.5px]"
                    disabled={runningFinals}
                    onClick={onRunFinals}
                  >
                    <Play className="size-3" />
                    Run 2×
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 rounded-full px-3 text-[11.5px]"
                  onClick={() =>
                    void copyPrompt(preset.id, promptText, preset.label)
                  }
                >
                  {isCopied ? (
                    <Check className="size-3 text-frontier" />
                  ) : (
                    <Copy className="size-3" />
                  )}
                  {isCopied ? "Copied" : "Copy prompt"}
                </Button>
              </div>
            </div>
          )
        })}
      </div>

      {/* Custom Challenger Composer */}
      <div className="flex flex-col gap-3 border-t border-border/80 pt-5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-foreground">
            Or pick specific models to challenge{" "}
            {shortModelName(champion.variantName)}
          </span>
          {selectedChallengers.length > 0 ? (
            <button
              type="button"
              onClick={() => setSelectedChallengers([])}
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Clear ({selectedChallengers.length})
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {CHALLENGER_CHIPS.filter((c) => !alreadyRacedModelIds.has(c.modelId)).map(
            (chip) => {
              const active = selectedChallengers.includes(chip.modelId)
              return (
                <button
                  key={chip.modelId}
                  type="button"
                  onClick={() => toggleChallenger(chip.modelId)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-all cursor-pointer",
                    active
                      ? "border-primary bg-primary font-medium text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                  )}
                >
                  {active ? (
                    <Check className="size-3" />
                  ) : (
                    <Plus className="size-3 opacity-55" />
                  )}
                  <span>{chip.label}</span>
                </button>
              )
            },
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder="Optional instructions for your coding agent…"
            className="h-9 flex-1 text-xs"
          />
          <Button
            size="sm"
            className="h-9 shrink-0 rounded-full px-4"
            onClick={() =>
              void copyPrompt(
                "custom-followup",
                customPromptText,
                "Custom follow-up",
              )
            }
          >
            {copiedKey === "custom-followup" ? (
              <Check data-icon="inline-start" />
            ) : (
              <Copy data-icon="inline-start" />
            )}
            {copiedKey === "custom-followup" ? "Copied" : "Copy follow-up"}
          </Button>
        </div>
      </div>
    </div>
  )
}
