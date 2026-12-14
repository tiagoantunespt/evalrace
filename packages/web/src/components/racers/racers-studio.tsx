import { useState } from "react"
import {
  CopyPlus,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Trophy,
} from "lucide-react"
import { toast } from "sonner"

import {
  OPENROUTER_PROVIDER_SORTS,
  REASONING_EFFORTS,
  type OpenRouterModel,
  type RacerVariant,
} from "@evalrace/core/types"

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
  FilterBar,
  FilterChip,
  FilterSearch,
  FilterSegmented,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/controls"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input, Textarea } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { AgentPromptModal } from "@/components/harness/agent-prompt-modal"
import {
  useOpenRouterModels,
  useOptimisticPutRacers,
} from "@/hooks/use-evalrace"
import type { ClientEvalRaceConfig } from "@/lib/api"

export function RacersStudio({
  config,
  tenantId,
  projectId,
  mcpUrl,
}: {
  config: ClientEvalRaceConfig
  tenantId: string
  projectId: string
  mcpUrl: string
}) {
  const configuredProviders =
    config.providers && config.providers.length > 0
      ? config.providers
      : [
          {
            id: "openrouter",
            name: "OpenRouter",
            kind: "openrouter" as const,
            baseUrl: "https://openrouter.ai/api/v1",
          },
        ]
  const [selectedProviderId, setSelectedProviderId] = useState(
    config.defaultProviderId || configuredProviders[0]?.id || "openrouter",
  )
  const [customModelId, setCustomModelId] = useState("")
  const [customDeploymentName, setCustomDeploymentName] = useState("")
  const [search, setSearch] = useState("")
  const [domain, setDomain] = useState(
    ["legal", "coding", "agentic", "reasoning", "general"].includes(
      config.domain,
    )
      ? config.domain
      : "general",
  )
  const [tier, setTier] = useState("all")
  const [toolsOnly, setToolsOnly] = useState(true)
  const [maxPrice, setMaxPrice] = useState<string>("")
  const [editingVariantId, setEditingVariantId] = useState<string | null>(null)
  const [promptModalOpen, setPromptModalOpen] = useState(false)

  const parsedMaxPrice =
    maxPrice.trim() && Number.isFinite(Number(maxPrice)) ? Number(maxPrice) : null

  const modelsQuery = useOpenRouterModels({
    providerId: selectedProviderId,
    domain,
    q: search,
    tier,
    toolsOnly,
    maxPrice: parsedMaxPrice,
  })
  const putRacers = useOptimisticPutRacers()

  const editingVariant =
    config.racers.find((r) => r.id === editingVariantId) ?? null

  const updateRacer = (id: string, patch: Partial<RacerVariant>) => {
    putRacers.mutate(
      config.racers.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    )
  }

  const setBaseline = (id: string) => {
    putRacers.mutate(
      config.racers.map((r) => ({ ...r, isBaseline: r.id === id })),
    )
    toast.success("Baseline model updated")
  }

  const removeRacer = (id: string) => {
    putRacers.mutate(config.racers.filter((r) => r.id !== id))
  }

  const duplicateRacer = (variant: RacerVariant) => {
    const copy: RacerVariant = {
      ...variant,
      id: `${variant.id}-${Date.now().toString(36).slice(-4)}`,
      name: `${variant.name} (alt)`,
      isBaseline: false,
      properties: { ...variant.properties },
    }
    putRacers.mutate([...config.racers, copy])
    setEditingVariantId(copy.id)
  }

  const addFromCatalog = (model: OpenRouterModel) => {
    const slug = model.id.replace(/[^a-zA-Z0-9._-]+/g, "-")
    const existing = config.racers.some((r) => r.id === slug)
    const id = existing ? `${slug}-${Date.now().toString(36).slice(-3)}` : slug
    const next: RacerVariant = {
      id,
      name: model.name.replace(/^[^:]+:\s*/, ""),
      modelId: model.id,
      providerId: selectedProviderId,
      enabled: true,
      isBaseline: config.racers.length === 0,
      stripReasoning: false,
      properties: model.supportsReasoning
        ? { reasoning: { effort: "low" } }
        : {},
      notes:
        model.promptPerMillion > 0
          ? `$${model.promptPerMillion}/M in · $${model.completionPerMillion}/M out`
          : selectedProviderId,
    }
    putRacers.mutate([...config.racers, next])
    toast.success(`Added ${next.name}`)
  }

  const addCustomDeployment = () => {
    const modelId = customModelId.trim()
    if (!modelId) return
    const dep = customDeploymentName.trim()
    const slug = (dep || modelId).replace(/[^a-zA-Z0-9._-]+/g, "-")
    const existing = config.racers.some((r) => r.id === slug)
    const id = existing ? `${slug}-${Date.now().toString(36).slice(-3)}` : slug
    const providerObj = configuredProviders.find(
      (p) => p.id === selectedProviderId,
    )
    const next: RacerVariant = {
      id,
      name: dep ? `${dep} (${providerObj?.name ?? selectedProviderId})` : modelId,
      modelId,
      providerId: selectedProviderId,
      ...(dep ? { deploymentName: dep } : {}),
      enabled: true,
      isBaseline: config.racers.length === 0,
      stripReasoning: false,
      properties: {},
      notes: providerObj ? `${providerObj.name} (${providerObj.kind})` : undefined,
    }
    putRacers.mutate([...config.racers, next])
    setCustomModelId("")
    setCustomDeploymentName("")
    toast.success(`Added ${next.name}`)
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-7 sm:px-10 sm:py-10 studio-enter">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
            Models &amp; Providers
          </h2>
          <p className="max-w-xl text-[13.5px] text-muted-foreground">
            Compare models across OpenRouter, Microsoft Foundry, OpenAI,
            Anthropic, Google Gemini, local Ollama, or custom endpoints.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => setPromptModalOpen(true)}
        >
          <Sparkles data-icon="inline-start" />
          Ask Agent to Pick Racers
        </Button>

        <AgentPromptModal
          open={promptModalOpen}
          onOpenChange={setPromptModalOpen}
          purpose="pick-models"
          projectName={config.projectName}
          tenantId={tenantId}
          projectId={projectId}
          domain={domain}
          mcpUrl={mcpUrl}
        />
      </div>

      {/* Active Competitors */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {config.racers.map((variant) => (
          <Card key={variant.id} className={variant.enabled ? "" : "opacity-60"}>
            <CardHeader className="pb-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle className="truncate">{variant.name}</CardTitle>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    {variant.modelId}
                  </p>
                </div>
                <Switch
                  checked={variant.enabled}
                  onCheckedChange={(checked) =>
                    updateRacer(variant.id, { enabled: checked })
                  }
                />
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-1.5">
                {variant.isBaseline ? (
                  <Badge variant="default">Baseline</Badge>
                ) : null}
                {variant.providerId ? (
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    {configuredProviders.find((p) => p.id === variant.providerId)
                      ?.name ?? variant.providerId}
                  </Badge>
                ) : null}
                {variant.deploymentName ? (
                  <Badge variant="outline" className="font-mono text-[10px]">
                    dep: {variant.deploymentName}
                  </Badge>
                ) : null}
                {variant.properties.reasoning?.effort ? (
                  <Badge variant="outline" className="font-mono">
                    effort: {variant.properties.reasoning.effort}
                  </Badge>
                ) : null}
                {variant.properties.provider?.zdr ? (
                  <Badge variant="frontier">ZDR</Badge>
                ) : null}
                {variant.properties.temperature !== undefined ? (
                  <Badge variant="outline" className="font-mono">
                    temp: {variant.properties.temperature}
                  </Badge>
                ) : null}
              </div>

              {variant.notes ? (
                <CardDescription className="truncate">{variant.notes}</CardDescription>
              ) : null}

              <div className="flex items-center justify-between border-t border-border pt-2.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setEditingVariantId(variant.id)}
                >
                  <SlidersHorizontal data-icon="inline-start" />
                  Properties
                </Button>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="Set as statistical baseline"
                    onClick={() => setBaseline(variant.id)}
                  >
                    <Star
                      className={variant.isBaseline ? "fill-primary text-primary" : ""}
                    />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="Duplicate variant to compare properties"
                    onClick={() => duplicateRacer(variant)}
                  >
                    <CopyPlus />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="Remove racer"
                    onClick={() => removeRacer(variant.id)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Multi-Provider Live Model Catalog */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>
                Model Catalog ·{" "}
                {configuredProviders.find((p) => p.id === selectedProviderId)
                  ?.name ?? selectedProviderId}
              </CardTitle>
              <CardDescription>
                Browse models from any configured provider (configure Microsoft
                Foundry, OpenRouter, Ollama, or custom gateways in Settings),
                enriched with{" "}
                {config.hasArtificialAnalysisKey
                  ? "Artificial Analysis API"
                  : "domain benchmark priors"}
                .
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {configuredProviders.length > 1 ? (
                <Select
                  value={selectedProviderId}
                  onValueChange={setSelectedProviderId}
                >
                  <SelectTrigger className="h-8 w-[190px] text-xs font-medium">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {configuredProviders.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name} ({p.kind})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : null}
              <Badge variant="outline" className="font-mono tabular-nums">
                {modelsQuery.data?.total ?? 0} models
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {modelsQuery.data?.catalogWarning ? (
            <div className="rounded-lg border border-warning-border bg-warning-soft/50 px-3 py-2 text-xs text-foreground">
              {modelsQuery.data.catalogWarning}
            </div>
          ) : null}

          {/* Quick custom model / Microsoft Foundry deployment entry */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-sidebar/40 p-2.5">
            <Input
              value={customModelId}
              onChange={(e) => setCustomModelId(e.target.value)}
              placeholder="Add any model ID manually (e.g. gpt-5, claude-sonnet-5, qwen3:32b)…"
              className="h-8 min-w-[220px] flex-1 bg-card font-mono text-xs"
            />
            <Input
              value={customDeploymentName}
              onChange={(e) => setCustomDeploymentName(e.target.value)}
              placeholder="Deployment (optional)"
              className="h-8 w-full bg-card font-mono text-xs sm:w-[190px]"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 bg-card text-xs"
              disabled={!customModelId.trim()}
              onClick={addCustomDeployment}
            >
              Add to Race
            </Button>
          </div>

          <FilterBar>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-1">
              <FilterSearch
                value={search}
                onChange={setSearch}
                placeholder="Search models (claude, gemini, gpt, qwen…)"
                className="w-full sm:max-w-xs sm:flex-1"
              />

              <FilterSegmented
                value={tier}
                onChange={setTier}
                options={[
                  { id: "all", label: "All" },
                  { id: "budget", label: "Budget" },
                  { id: "mid", label: "Mid" },
                  { id: "frontier", label: "Frontier" },
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <FilterChip label="Index">
                <Select value={domain} onValueChange={setDomain}>
                  <SelectTrigger className="h-full w-[116px] border-0 bg-transparent px-1 text-xs shadow-none hover:bg-transparent focus:ring-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="legal">Legal</SelectItem>
                      <SelectItem value="coding">Coding</SelectItem>
                      <SelectItem value="agentic">Agentic</SelectItem>
                      <SelectItem value="reasoning">Reasoning</SelectItem>
                      <SelectItem value="general">General</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FilterChip>

              <FilterChip label="Max $/1M">
                <input
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  placeholder="Any"
                  className="w-12 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground/70 outline-none"
                />
              </FilterChip>

              <FilterChip label="Tools">
                <Switch checked={toolsOnly} onCheckedChange={setToolsOnly} />
              </FilterChip>
            </div>
          </FilterBar>

          <div className="max-h-[420px] overflow-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-border bg-sidebar text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Model</th>
                  <th className="px-3 py-2.5 font-medium">Tier</th>
                  <th className="px-3 py-2.5 font-medium">Index</th>
                  <th className="px-3 py-2.5 font-medium">In / Out ($/1M)</th>
                  <th className="px-3 py-2.5 font-medium">Context</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(modelsQuery.data?.models ?? []).slice(0, 60).map((m) => (
                  <tr key={m.id} className="hover:bg-sidebar/50">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-foreground">{m.name}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {m.id}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge variant="outline" className="capitalize">
                        {m.tier}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      {m.benchmarkScore ? (
                        <Badge
                          variant={
                            m.benchmarkSource === "artificial-analysis"
                              ? "frontier"
                              : "secondary"
                          }
                          className="font-mono tabular-nums"
                          title={
                            m.benchmarkSource === "artificial-analysis"
                              ? "Live Artificial Analysis API score"
                              : "Offline family prior (add ARTIFICIAL_ANALYSIS_API_KEY in Settings for live Artificial Analysis scores)"
                          }
                        >
                          <Trophy />
                          {m.benchmarkScore}
                          {m.benchmarkSource === "family-prior" ? (
                            <span className="ml-1 text-[10px] font-sans font-normal opacity-75">
                              prior
                            </span>
                          ) : null}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums">
                      ${m.promptPerMillion.toFixed(2)} / ${m.completionPerMillion.toFixed(2)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-muted-foreground tabular-nums">
                      {Math.round(m.contextLength / 1000)}k
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => addFromCatalog(m)}
                      >
                        <Plus data-icon="inline-start" />
                        Add
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Variant Property Editor Sheet */}
      <Sheet
        open={Boolean(editingVariant)}
        onOpenChange={(open) => {
          if (!open) setEditingVariantId(null)
        }}
      >
        <SheetContent className="max-w-md">
          <SheetHeader>
            <SheetTitle>Configure Racer Properties</SheetTitle>
            <SheetDescription>
              {editingVariant?.modelId} — saved optimistically to .evalrace/config.json.
            </SheetDescription>
          </SheetHeader>
          {editingVariant ? (
            <div className="flex-1 overflow-y-auto p-6">
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="racer-name">Display Name</FieldLabel>
                  <Input
                    id="racer-name"
                    value={editingVariant.name}
                    onChange={(e) =>
                      updateRacer(editingVariant.id, { name: e.target.value })
                    }
                  />
                </Field>

                <Field>
                  <FieldLabel>Reasoning Effort</FieldLabel>
                  <Select
                    value={editingVariant.properties.reasoning?.effort ?? "default"}
                    onValueChange={(v) =>
                      updateRacer(editingVariant.id, {
                        properties: {
                          ...editingVariant.properties,
                          reasoning:
                            v === "default"
                              ? undefined
                              : {
                                  ...editingVariant.properties.reasoning,
                                  effort: v as (typeof REASONING_EFFORTS)[number],
                                },
                        },
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="default">Model default</SelectItem>
                        {REASONING_EFFORTS.map((eff) => (
                          <SelectItem key={eff} value={eff}>
                            {eff}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>

                <Field>
                  <FieldLabel htmlFor="racer-temp">Temperature</FieldLabel>
                  <Input
                    id="racer-temp"
                    type="number"
                    step="0.1"
                    min="0"
                    max="2"
                    value={editingVariant.properties.temperature ?? ""}
                    placeholder="Model default"
                    onChange={(e) => {
                      const val = e.target.value === "" ? undefined : Number(e.target.value)
                      updateRacer(editingVariant.id, {
                        properties: { ...editingVariant.properties, temperature: val },
                      })
                    }}
                  />
                </Field>

                <Field>
                  <FieldLabel>OpenRouter Provider Sort</FieldLabel>
                  <Select
                    value={editingVariant.properties.provider?.sort ?? "default"}
                    onValueChange={(v) =>
                      updateRacer(editingVariant.id, {
                        properties: {
                          ...editingVariant.properties,
                          provider: {
                            ...editingVariant.properties.provider,
                            sort:
                              v === "default"
                                ? undefined
                                : (v as (typeof OPENROUTER_PROVIDER_SORTS)[number]),
                          },
                        },
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="default">Default</SelectItem>
                        {OPENROUTER_PROVIDER_SORTS.map((s) => (
                          <SelectItem key={s} value={s}>
                            {s}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>

                <Field>
                  <div className="flex items-center justify-between">
                    <FieldLabel>Zero Data Retention (ZDR)</FieldLabel>
                    <Switch
                      checked={Boolean(editingVariant.properties.provider?.zdr)}
                      onCheckedChange={(checked) =>
                        updateRacer(editingVariant.id, {
                          properties: {
                            ...editingVariant.properties,
                            provider: {
                              ...editingVariant.properties.provider,
                              zdr: checked || undefined,
                              dataCollection: checked ? "deny" : undefined,
                            },
                          },
                        })
                      }
                    />
                  </div>
                  <FieldDescription>
                    Restricts routing strictly to ZDR endpoints with data_collection=deny.
                  </FieldDescription>
                </Field>

                <Field>
                  <div className="flex items-center justify-between">
                    <FieldLabel>Strip Reasoning Between Steps</FieldLabel>
                    <Switch
                      checked={editingVariant.stripReasoning}
                      onCheckedChange={(checked) =>
                        updateRacer(editingVariant.id, { stripReasoning: checked })
                      }
                    />
                  </div>
                  <FieldDescription>
                    Keep off on native OpenRouter to preserve signed reasoning_details across tool calls.
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="racer-sys-prompt">
                    System Prompt Override (Prompt A/B Testing)
                  </FieldLabel>
                  <Textarea
                    id="racer-sys-prompt"
                    value={editingVariant.systemPromptOverride ?? ""}
                    placeholder="Optional: override the workspace system prompt for this variant only to A/B test prompts on the same model…"
                    className="min-h-[110px] font-mono text-xs"
                    onChange={(e) =>
                      updateRacer(editingVariant.id, {
                        systemPromptOverride: e.target.value || undefined,
                      })
                    }
                  />
                  <FieldDescription>
                    Duplicate a model and paste a new system prompt here to race Prompt A vs. Prompt B side-by-side in the Matrix.
                  </FieldDescription>
                </Field>
              </FieldGroup>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}
