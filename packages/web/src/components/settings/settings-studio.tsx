import { useState } from "react"
import { Bot, Check, ExternalLink, Plus, Save, Server, Trash2 } from "lucide-react"
import { toast } from "sonner"

import type {
  AgentTarget,
  ModelProviderConfig,
  ModelProviderKind,
} from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/controls"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input, Textarea } from "@/components/ui/input"
import {
  useOptimisticPatchConfig,
  useRaces,
  useSaveProviders,
} from "@/hooks/use-evalrace"
import type { ClientEvalRaceConfig } from "@/lib/api"
import { formatUsd, relativeTime } from "@/lib/utils"

const UI_PROVIDER_PRESETS: Array<{
  kind: ModelProviderKind
  label: string
  defaultId: string
  baseUrl: string
  apiKeyEnv: string
  authStyle: "bearer" | "api-key" | "x-api-key" | "none"
  apiVersion?: string
}> = [
  {
    kind: "microsoft-foundry",
    label: "Microsoft Foundry",
    defaultId: "microsoft-foundry",
    baseUrl: "https://<your-resource>.services.ai.azure.com/models",
    apiKeyEnv: "AZURE_AI_FOUNDRY_API_KEY",
    authStyle: "api-key",
    apiVersion: "2024-05-01-preview",
  },
  {
    kind: "openrouter",
    label: "OpenRouter",
    defaultId: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
    authStyle: "bearer",
  },
  {
    kind: "openai",
    label: "OpenAI",
    defaultId: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    authStyle: "bearer",
  },
  {
    kind: "anthropic",
    label: "Anthropic",
    defaultId: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    authStyle: "x-api-key",
    apiVersion: "2023-06-01",
  },
  {
    kind: "google",
    label: "Google Gemini",
    defaultId: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKeyEnv: "GEMINI_API_KEY",
    authStyle: "bearer",
  },
  {
    kind: "ollama",
    label: "Local Ollama",
    defaultId: "ollama-local",
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKeyEnv: "",
    authStyle: "none",
  },
  {
    kind: "openai-compatible",
    label: "Custom API",
    defaultId: "custom-api",
    baseUrl: "https://api.example.com/v1",
    apiKeyEnv: "INFERENCE_API_KEY",
    authStyle: "bearer",
  },
]

export function SettingsStudio({
  config,
  agents: resolvedAgents = [],
  onOpenRace,
}: {
  config: ClientEvalRaceConfig
  agents?: AgentTarget[]
  onOpenRace: (runId: string) => void
}) {
  const [openRouterKey, setOpenRouterKey] = useState(config.openRouterApiKey)
  const [aaKey, setAaKey] = useState(config.artificialAnalysisApiKey)
  const [adapterCommand, setAdapterCommand] = useState(config.adapterCommand ?? "")
  const [adapterCwd, setAdapterCwd] = useState(config.adapterCwd ?? "")
  const [verifierCommand, setVerifierCommand] = useState(config.verifierCommand ?? "")
  const [judgeMode, setJudgeMode] = useState<"harness" | "api">(
    config.judgeMode ?? "harness",
  )
  const [judgeModelId, setJudgeModelId] = useState(config.judgeModelId ?? "")
  const [systemPrompt, setSystemPrompt] = useState(config.systemPrompt ?? "")
  const [budgetUsd, setBudgetUsd] = useState(String(config.defaultBudgetUsd))
  const [concurrency, setConcurrency] = useState(String(config.defaultConcurrency))
  const [providers, setProviders] = useState<ModelProviderConfig[]>(
    config.providers && config.providers.length > 0
      ? config.providers
      : [
          {
            id: "openrouter",
            name: "OpenRouter",
            kind: "openrouter",
            baseUrl: "https://openrouter.ai/api/v1",
            apiKeyEnv: "OPENROUTER_API_KEY",
            authStyle: "bearer",
          },
        ],
  )
  const [defaultProviderId, setDefaultProviderId] = useState(
    config.defaultProviderId || config.providers?.[0]?.id || "openrouter",
  )
  const [agentsDraft, setAgentsDraft] = useState<AgentTarget[]>(
    config.agents && config.agents.length > 0 ? config.agents : resolvedAgents,
  )

  const addAgent = () => {
    const idx = agentsDraft.length + 1
    setAgentsDraft((prev) => [
      ...prev,
      {
        id: `agent-${idx}`,
        name: `Agent ${idx}`,
        description: "",
        executionMode: config.executionMode,
        adapterCommand: config.adapterCommand ?? "",
        datasetName: config.activeDataset,
      },
    ])
  }

  const updateAgent = (index: number, patch: Partial<AgentTarget>) => {
    setAgentsDraft((prev) =>
      prev.map((a, i) => (i === index ? { ...a, ...patch } : a)),
    )
  }

  const removeAgent = (index: number) => {
    setAgentsDraft((prev) => prev.filter((_, i) => i !== index))
  }

  const handleSaveAgents = () => {
    const cleaned = agentsDraft
      .filter((a) => a.id.trim() && a.name.trim())
      .map((a) => ({
        ...a,
        id: a.id.trim(),
        name: a.name.trim(),
        description: a.description?.trim() ?? "",
        adapterCommand: a.adapterCommand?.trim() || undefined,
        datasetName: a.datasetName?.trim() || undefined,
        entrypoint: a.entrypoint?.trim() || undefined,
      }))
    patchConfig.mutate(
      { agents: cleaned },
      {
        onSuccess: () => {
          toast.success(
            cleaned.length > 0
              ? `Saved ${cleaned.length} agent target${cleaned.length === 1 ? "" : "s"}`
              : "Cleared multi-agent list (single-agent mode)",
          )
        },
      },
    )
  }

  const patchConfig = useOptimisticPatchConfig()
  const saveProviders = useSaveProviders()
  const racesQuery = useRaces()

  const addProviderPreset = (kind: ModelProviderKind) => {
    const preset = UI_PROVIDER_PRESETS.find((p) => p.kind === kind)
    if (!preset) return
    const existingIds = new Set(providers.map((p) => p.id))
    const id = existingIds.has(preset.defaultId)
      ? `${preset.defaultId}-${providers.length + 1}`
      : preset.defaultId
    const next: ModelProviderConfig = {
      id,
      name: preset.label,
      kind: preset.kind,
      baseUrl: preset.baseUrl,
      ...(preset.apiKeyEnv ? { apiKeyEnv: preset.apiKeyEnv } : {}),
      authStyle: preset.authStyle,
      ...(preset.apiVersion ? { apiVersion: preset.apiVersion } : {}),
    }
    setProviders((prev) => [...prev, next])
  }

  const updateProvider = (
    id: string,
    patch: Partial<ModelProviderConfig>,
  ) => {
    setProviders((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    )
  }

  const removeProvider = (id: string) => {
    if (providers.length <= 1) {
      toast.error("Keep at least one model provider configured")
      return
    }
    const next = providers.filter((p) => p.id !== id)
    setProviders(next)
    if (defaultProviderId === id && next[0]) {
      setDefaultProviderId(next[0].id)
    }
  }

  const handleSave = async () => {
    try {
      await saveProviders.mutateAsync({ providers, defaultProviderId })
      await patchConfig.mutateAsync({
        openRouterApiKey: openRouterKey,
        artificialAnalysisApiKey: aaKey,
        adapterCommand: adapterCommand.trim() || undefined,
        adapterCwd: adapterCwd.trim() || undefined,
        verifierCommand: verifierCommand.trim() || undefined,
        judgeMode,
        judgeModelId: judgeMode === "api" ? judgeModelId.trim() || undefined : undefined,
        systemPrompt: systemPrompt.trim() || undefined,
        defaultBudgetUsd: Number(budgetUsd) || 2,
        defaultConcurrency: Number(concurrency) || 2,
      })
      toast.success("Settings saved cleanly")
    } catch {
      // Mutation hooks surface toast errors
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-7 sm:px-10 sm:py-10 studio-enter">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
            Settings &amp; Providers
          </h2>
          <p className="max-w-xl text-[13.5px] text-muted-foreground">
            All configuration stays local on your machine and syncs live over MCP.
          </p>
        </div>
        <Button
          onClick={() => void handleSave()}
          disabled={patchConfig.isPending || saveProviders.isPending}
        >
          <Save data-icon="inline-start" />
          Save Changes
        </Button>
      </div>

      {/* Model Sources / Inference Providers */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Server className="size-4 text-live" />
                <CardTitle>Model Sources &amp; Inference Providers</CardTitle>
              </div>
              <CardDescription className="mt-1">
                Connect Microsoft Foundry (Azure AI), OpenRouter, OpenAI, Anthropic,
                Google Gemini, local Ollama, or any OpenAI-compatible base URL.
                Only env variable names are stored in{" "}
                <code className="font-mono text-foreground">
                  .evalrace/eval-properties.json
                </code>{" "}
                (never raw secrets).
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {UI_PROVIDER_PRESETS.map((preset) => (
                <Button
                  key={preset.kind}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => addProviderPreset(preset.kind)}
                >
                  <Plus className="size-3" />
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {providers.map((p) => {
            const isDefault = defaultProviderId === p.id
            const keyReady =
              p.authStyle === "none" ||
              Boolean(config.providerKeyStatus?.[p.id])
            return (
              <div
                key={p.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-sidebar/35 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={p.name}
                      onChange={(e) =>
                        updateProvider(p.id, { name: e.target.value })
                      }
                      className="h-8 w-[200px] bg-card text-xs font-semibold"
                    />
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {p.kind}
                    </Badge>
                    <Badge
                      variant={keyReady ? "frontier" : "warning"}
                      className="text-[10px]"
                    >
                      {p.authStyle === "none"
                        ? "No Key Needed"
                        : keyReady
                          ? "Key Ready"
                          : `Set ${p.apiKeyEnv || "API Key"}`}
                    </Badge>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={isDefault ? "default" : "outline"}
                      className="h-7 text-[11px]"
                      onClick={() => setDefaultProviderId(p.id)}
                    >
                      {isDefault ? <Check className="size-3" /> : null}
                      {isDefault ? "Default Source" : "Set Default"}
                    </Button>
                    {providers.length > 1 ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => removeProvider(p.id)}
                        title="Remove provider"
                      >
                        <Trash2 className="size-3.5 text-muted-foreground" />
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                  <div className="md:col-span-5">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      Base URL
                    </label>
                    <Input
                      value={p.baseUrl}
                      onChange={(e) =>
                        updateProvider(p.id, { baseUrl: e.target.value })
                      }
                      className="h-8 bg-card font-mono text-[11px]"
                      placeholder="https://<resource>.services.ai.azure.com/models"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      API Key Env Var
                    </label>
                    <Input
                      value={p.apiKeyEnv ?? ""}
                      onChange={(e) =>
                        updateProvider(p.id, {
                          apiKeyEnv: e.target.value.trim() || undefined,
                        })
                      }
                      className="h-8 bg-card font-mono text-[11px]"
                      placeholder="AZURE_AI_FOUNDRY_API_KEY"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      Auth Header
                    </label>
                    <Select
                      value={p.authStyle ?? "bearer"}
                      onValueChange={(val) =>
                        updateProvider(p.id, {
                          authStyle: val as ModelProviderConfig["authStyle"],
                        })
                      }
                    >
                      <SelectTrigger className="h-8 bg-card font-mono text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="bearer">Bearer</SelectItem>
                          <SelectItem value="api-key">api-key</SelectItem>
                          <SelectItem value="x-api-key">x-api-key</SelectItem>
                          <SelectItem value="none">none</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      API Version (opt)
                    </label>
                    <Input
                      value={p.apiVersion ?? ""}
                      onChange={(e) =>
                        updateProvider(p.id, {
                          apiVersion: e.target.value.trim() || undefined,
                        })
                      }
                      className="h-8 bg-card font-mono text-[11px]"
                      placeholder="2024-05-01-preview"
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </CardContent>
      </Card>

      {/* Multi-Agent Targets Card */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bot className="size-4 text-muted-foreground" />
              Agents (Multi-Agent Targets)
            </CardTitle>
            <CardDescription className="mt-1">
              Optional. Configure 2+ agents if this repository contains multiple
              distinct AI agents — unlocks the sidebar Agent Switcher, per-agent
              adapters, and scoped views. Leave empty for single-agent repos.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={addAgent}>
              <Plus className="size-3.5" />
              Add Agent
            </Button>
            <Button
              size="sm"
              onClick={handleSaveAgents}
              disabled={patchConfig.isPending}
            >
              <Save className="size-3.5" />
              Save Agents
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {agentsDraft.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Single-agent mode active. Click <strong>Add Agent</strong> if this
              repo has multiple agents (e.g., SQL Analytics Agent, Support
              Triage Agent).
            </p>
          ) : (
            agentsDraft.map((ag, idx) => (
              <div
                key={`${ag.id}-${idx}`}
                className="flex flex-col gap-3 rounded-xl border border-border bg-sidebar/30 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">
                    {ag.name || `Agent ${idx + 1}`}
                  </span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => removeAgent(idx)}
                    aria-label={`Remove ${ag.name}`}
                  >
                    <Trash2 className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                  <div className="md:col-span-3">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      Agent ID
                    </label>
                    <Input
                      value={ag.id}
                      onChange={(e) => updateAgent(idx, { id: e.target.value })}
                      className="h-8 bg-card font-mono text-[11px]"
                      placeholder="sql-agent"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      Display Name
                    </label>
                    <Input
                      value={ag.name}
                      onChange={(e) =>
                        updateAgent(idx, { name: e.target.value })
                      }
                      className="h-8 bg-card text-xs"
                      placeholder="SQL Analytics Agent"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      Dataset Suite (opt)
                    </label>
                    <Input
                      value={ag.datasetName ?? ""}
                      onChange={(e) =>
                        updateAgent(idx, {
                          datasetName: e.target.value.trim() || undefined,
                        })
                      }
                      className="h-8 bg-card font-mono text-[11px]"
                      placeholder="sql-agent"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      Mode Override
                    </label>
                    <Select
                      value={ag.executionMode ?? "inherit"}
                      onValueChange={(v) =>
                        updateAgent(idx, {
                          executionMode:
                            v === "inherit"
                              ? undefined
                              : (v as "adapter" | "openrouter-direct"),
                        })
                      }
                    >
                      <SelectTrigger className="h-8 bg-card text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="inherit">Inherit repo</SelectItem>
                          <SelectItem value="adapter">Local adapter</SelectItem>
                          <SelectItem value="openrouter-direct">
                            Direct API
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="md:col-span-12">
                    <label className="mb-1 block text-[10.5px] font-medium text-muted-foreground">
                      Adapter Command Override (optional — defaults to repo
                      adapter with request.agentId)
                    </label>
                    <Input
                      value={ag.adapterCommand ?? ""}
                      onChange={(e) =>
                        updateAgent(idx, {
                          adapterCommand: e.target.value || undefined,
                        })
                      }
                      className="h-8 bg-card font-mono text-[11px]"
                      placeholder="npx tsx .evalrace/adapter.ts (leave blank to share repo adapter)"
                    />
                  </div>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Execution Mode & Repo Adapter</CardTitle>
            <CardDescription>
              Use your local NDJSON adapter to race your real tool-using agent, or Direct OpenRouter for instant prompt-level races.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel>Runner Mode</FieldLabel>
                <ToggleGroup
                  type="single"
                  value={config.executionMode}
                  onValueChange={(v) => {
                    if (v === "adapter" || v === "openrouter-direct") {
                      patchConfig.mutate({ executionMode: v })
                    }
                  }}
                >
                  <ToggleGroupItem value="adapter">Local Repo Adapter</ToggleGroupItem>
                  <ToggleGroupItem value="openrouter-direct">Direct Model API</ToggleGroupItem>
                </ToggleGroup>
              </Field>

              <Field>
                <FieldLabel htmlFor="adapter-cmd">Adapter Command (NDJSON stdio)</FieldLabel>
                <Input
                  id="adapter-cmd"
                  className="font-mono text-xs"
                  value={adapterCommand}
                  onChange={(e) => setAdapterCommand(e.target.value)}
                  placeholder="npx tsx .evalrace/adapter.ts"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="adapter-cwd">Adapter Working Directory (optional)</FieldLabel>
                <Input
                  id="adapter-cwd"
                  className="font-mono text-xs"
                  value={adapterCwd}
                  onChange={(e) => setAdapterCwd(e.target.value)}
                  placeholder="apps/web"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="verifier-cmd">Custom Verifier Hook Command (Layer 2)</FieldLabel>
                <Input
                  id="verifier-cmd"
                  className="font-mono text-xs"
                  value={verifierCommand}
                  onChange={(e) => setVerifierCommand(e.target.value)}
                  placeholder="Optional script reading { item, answer } JSON"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="sys-prompt">Direct Mode System Prompt</FieldLabel>
                <Textarea
                  id="sys-prompt"
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder="Used when Runner Mode is Direct OpenRouter…"
                />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>API Keys, Judge & Cost Guardrails</CardTitle>
            <CardDescription>
              Env vars (`OPENROUTER_API_KEY`, `ARTIFICIAL_ANALYSIS_API_KEY`) are read automatically if left blank here. Keys entered below are stored strictly in gitignored `.evalrace/.secrets.json` (mode 0600), never in `config.json`.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor="or-key">OpenRouter API Key</FieldLabel>
                  <Badge variant={config.hasOpenRouterKey ? "frontier" : "warning"}>
                    {config.hasOpenRouterKey ? "Configured" : "Missing"}
                  </Badge>
                </div>
                <Input
                  id="or-key"
                  type="password"
                  value={openRouterKey}
                  onChange={(e) => setOpenRouterKey(e.target.value)}
                  placeholder="sk-or-v1-… (or set OPENROUTER_API_KEY)"
                />
              </Field>

              <Field>
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor="aa-key">Artificial Analysis API Key (Optional)</FieldLabel>
                  <Badge variant={config.hasArtificialAnalysisKey ? "frontier" : "outline"}>
                    {config.hasArtificialAnalysisKey ? "Live API" : "Curated fallback"}
                  </Badge>
                </div>
                <Input
                  id="aa-key"
                  type="password"
                  value={aaKey}
                  onChange={(e) => setAaKey(e.target.value)}
                  placeholder="Optional key for live Artificial Analysis scores"
                />
              </Field>

              <Field>
                <FieldLabel>Rubric Judge (Layer 3)</FieldLabel>
                <ToggleGroup
                  type="single"
                  value={judgeMode}
                  onValueChange={(v) => {
                    if (v === "harness" || v === "api") {
                      setJudgeMode(v)
                      patchConfig.mutate({
                        judgeMode: v,
                        ...(v === "harness" ? { judgeModelId: undefined } : {}),
                      })
                    }
                  }}
                >
                  <ToggleGroupItem value="harness">
                    Coding Agent Harness (Default)
                  </ToggleGroupItem>
                  <ToggleGroupItem value="api">External API Judge</ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription>
                  {judgeMode === "harness"
                    ? "Your connected coding agent grades blinded answers independently via MCP ($0 extra API cost). Synced to .evalrace/rubric.md."
                    : "Runs an external OpenRouter model at temperature 0 for large suites or CI. Synced to .evalrace/rubric.md."}
                </FieldDescription>
              </Field>

              {judgeMode === "api" ? (
                <Field>
                  <FieldLabel htmlFor="judge-model">
                    External API Judge Model ID
                  </FieldLabel>
                  <Input
                    id="judge-model"
                    className="font-mono text-xs"
                    value={judgeModelId}
                    onChange={(e) => setJudgeModelId(e.target.value)}
                    placeholder="e.g. anthropic/claude-sonnet-5"
                  />
                  <FieldDescription>
                    Pin a model from a different provider family than your tested models.
                  </FieldDescription>
                </Field>
              ) : null}

              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel htmlFor="budget-cap">Default Budget Cap ($)</FieldLabel>
                  <Input
                    id="budget-cap"
                    type="number"
                    step="0.25"
                    min="0.05"
                    className="font-mono"
                    value={budgetUsd}
                    onChange={(e) => setBudgetUsd(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="concurrency">Concurrency</FieldLabel>
                  <Input
                    id="concurrency"
                    type="number"
                    min="1"
                    max="8"
                    className="font-mono"
                    value={concurrency}
                    onChange={(e) => setConcurrency(e.target.value)}
                  />
                </Field>
              </div>
            </FieldGroup>
          </CardContent>
        </Card>
      </div>

      {/* Run History */}
      <Card>
        <CardHeader>
          <CardTitle>Local Race History (SQLite)</CardTitle>
          <CardDescription>
            Stored locally in .evalrace/runs.sqlite. Click any run to reload its React Flow race graph.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {(racesQuery.data?.races ?? []).length === 0 ? (
            <p className="text-xs text-muted-foreground">No races recorded yet.</p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-border bg-sidebar text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Run</th>
                    <th className="px-3 py-2.5 font-medium">Stage</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 font-medium">Leader</th>
                    <th className="px-3 py-2.5 font-medium">Spent</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(racesQuery.data?.races ?? []).map((run) => (
                    <tr key={run.id} className="hover:bg-sidebar/50">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-foreground">{run.datasetName}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">
                          {run.id} · {relativeTime(run.createdAt)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 capitalize">{run.stage}</td>
                      <td className="px-3 py-2.5">
                        <Badge
                          variant={
                            run.status === "completed"
                              ? "frontier"
                              : run.status === "running"
                                ? "live"
                                : "warning"
                          }
                        >
                          {run.status === "awaiting_judge"
                            ? "awaiting judge"
                            : run.status}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 font-medium">
                        {run.summaries[0]?.variantName ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums">
                        {formatUsd(run.spentUsd)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onOpenRace(run.id)}
                          >
                            Open Graph
                          </Button>
                          <Button variant="ghost" size="icon-sm" asChild>
                            <a
                              href={`/api/races/${encodeURIComponent(run.id)}/export/html`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <ExternalLink />
                            </a>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
