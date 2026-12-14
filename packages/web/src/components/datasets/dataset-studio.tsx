import { useEffect, useMemo, useState } from "react"
import {
  ArrowUpRight,
  Award,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  FlaskConical,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"

import type { AgentTarget, RaceItemResult, RaceRun } from "@evalrace/core"
import {
  SCENARIO_TYPES,
  SUITE_KINDS,
  getItemValidationStatus,
  type DatasetItem,
  type ScenarioType,
  type SuiteKind,
} from "@evalrace/core/types"

import { AnswerDrawer } from "@/components/drawer/answer-drawer"
import { Button } from "@/components/ui/button"
import {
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
import {
  Empty,
  Field,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input, Textarea } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import {
  useGlobalRubric,
  useItemMarkdown,
  useOptimisticPatchConfig,
  useOptimisticPatchDatasetItem,
  useOptimisticPutDataset,
  useRaces,
  useSaveGlobalRubric,
  useSaveItemMarkdown,
} from "@/hooks/use-evalrace"
import { cn, formatMs, formatPct, formatUsd, runMatchesAgent } from "@/lib/utils"

type SortMode = "default" | "hardest" | "highest-quality" | "most-passes"

type ModelQuestionPerf = {
  variantId: string
  variantName: string
  modelId: string
  totalCount: number
  passCount: number
  passRate: number
  passed: boolean
  avgQuality: number | null
  avgLatencyMs: number | null
  avgCostUsd: number | null
  hasError: boolean
  latestRunId: string
}

type QuestionPerformance = {
  runsTested: number
  latestRunId: string | null
  models: ModelQuestionPerf[]
  passingCount: number
  totalModels: number
  bestPassing: ModelQuestionPerf | null
  highestQuality: ModelQuestionPerf | null
  avgPassRate: number | null
  avgQuality: number | null
}

function shortModelName(name: string): string {
  return name
    .replace(/\s*\(Local[^)]*\)/gi, "")
    .replace(/\s*\([^)]*GB[^)]*\)/gi, "")
    .trim()
}

function formatRunLabel(run: RaceRun): string {
  const date = new Date(run.createdAt)
  const stamp = Number.isFinite(date.getTime())
    ? date.toLocaleDateString([], { month: "short", day: "numeric" })
    : ""
  return `${run.stage} · ${run.variants.length}m${stamp ? ` · ${stamp}` : ""}`
}

function computeQuestionPerfMap(
  items: DatasetItem[],
  runs: RaceRun[],
  scopeRunId: string,
): {
  byItemId: Map<string, QuestionPerformance>
  matrixModels: Array<{
    variantId: string
    variantName: string
    modelId: string
    overallPassRate: number
    overallQuality: number
  }>
} {
  const activeRuns =
    scopeRunId === "all"
      ? runs
      : runs.filter((r) => r.id === scopeRunId)

  const byItemId = new Map<string, QuestionPerformance>()
  const globalModelStats = new Map<
    string,
    {
      variantId: string
      variantName: string
      modelId: string
      passCount: number
      totalCount: number
      qualitySum: number
      qualityCount: number
    }
  >()

  // Collect all variants appearing in activeRuns (preserving order of newest run)
  for (const run of activeRuns) {
    for (const v of run.variants) {
      if (!globalModelStats.has(v.id)) {
        globalModelStats.set(v.id, {
          variantId: v.id,
          variantName: v.name,
          modelId: v.modelId,
          passCount: 0,
          totalCount: 0,
          qualitySum: 0,
          qualityCount: 0,
        })
      }
    }
  }

  for (const item of items) {
    const matchingRunIds = new Set<string>()
    let latestRunId: string | null = null

    // Track per-variant results across activeRuns for this question
    const perVariant = new Map<
      string,
      {
        variantId: string
        variantName: string
        modelId: string
        results: Array<{ res: RaceItemResult; runId: string }>
      }
    >()

    // Also count how many total runs (across all dataset runs) tested this item
    for (const run of runs) {
      if (run.results.some((r) => r.itemId === item.id && r.status !== "queued")) {
        matchingRunIds.add(run.id)
        if (!latestRunId) latestRunId = run.id
      }
    }

    for (const run of activeRuns) {
      const variantById = new Map(run.variants.map((v) => [v.id, v]))
      for (const res of run.results) {
        if (res.itemId !== item.id) continue
        if (res.status === "queued" || res.status === "running") continue
        const variant = variantById.get(res.variantId)
        const existing = perVariant.get(res.variantId) ?? {
          variantId: res.variantId,
          variantName: variant?.name ?? res.variantId,
          modelId: variant?.modelId ?? res.modelId,
          results: [],
        }
        existing.results.push({ res, runId: run.id })
        perVariant.set(res.variantId, existing)
      }
    }

    const models: ModelQuestionPerf[] = []
    for (const entry of perVariant.values()) {
      const totalCount = entry.results.length
      let passCount = 0
      let qualitySum = 0
      let qualityCount = 0
      let latencySum = 0
      let latencyCount = 0
      let costSum = 0
      let costCount = 0
      let hasError = false

      for (const { res } of entry.results) {
        const isPassed = Boolean(res.grade?.passed)
        if (isPassed) passCount += 1
        if (typeof res.grade?.qualityScore === "number") {
          qualitySum += res.grade.qualityScore
          qualityCount += 1
        }
        if (typeof res.latencyMs === "number" && res.latencyMs > 0) {
          latencySum += res.latencyMs
          latencyCount += 1
        }
        if (typeof res.costUsd === "number") {
          costSum += res.costUsd
          costCount += 1
        }
        if (res.status === "error" || res.status === "timeout") {
          hasError = true
        }
      }

      const passRate = totalCount > 0 ? passCount / totalCount : 0
      const avgQuality = qualityCount > 0 ? qualitySum / qualityCount : null
      const avgLatencyMs = latencyCount > 0 ? latencySum / latencyCount : null
      const avgCostUsd = costCount > 0 ? costSum / costCount : null
      const passed = totalCount > 0 && passRate >= 0.5 && passCount > 0

      models.push({
        variantId: entry.variantId,
        variantName: entry.variantName,
        modelId: entry.modelId,
        totalCount,
        passCount,
        passRate,
        passed,
        avgQuality,
        avgLatencyMs,
        avgCostUsd,
        hasError,
        latestRunId: entry.results[0]?.runId ?? activeRuns[0]?.id ?? "",
      })

      const g = globalModelStats.get(entry.variantId)
      if (g) {
        g.passCount += passCount
        g.totalCount += totalCount
        g.qualitySum += qualitySum
        g.qualityCount += qualityCount
      }
    }

    // Sort: passing models first, then highest quality, then highest passRate, then lowest latency
    models.sort((a, b) => {
      if (a.passed !== b.passed) return a.passed ? -1 : 1
      if (a.passRate !== b.passRate) return b.passRate - a.passRate
      const qa = a.avgQuality ?? -1
      const qb = b.avgQuality ?? -1
      if (qa !== qb) return qb - qa
      const la = a.avgLatencyMs ?? Number.MAX_SAFE_INTEGER
      const lb = b.avgLatencyMs ?? Number.MAX_SAFE_INTEGER
      return la - lb
    })

    const passingModels = models.filter((m) => m.passed)
    const bestPassing = passingModels[0] ?? null
    const highestQuality =
      [...models].sort(
        (a, b) => (b.avgQuality ?? -1) - (a.avgQuality ?? -1),
      )[0] ?? null

    const avgPassRate =
      models.length > 0
        ? models.reduce((acc, m) => acc + m.passRate, 0) / models.length
        : null
    const scored = models.filter((m) => m.avgQuality !== null)
    const avgQuality =
      scored.length > 0
        ? scored.reduce((acc, m) => acc + (m.avgQuality ?? 0), 0) /
          scored.length
        : null

    byItemId.set(item.id, {
      runsTested: matchingRunIds.size,
      latestRunId:
        scopeRunId !== "all" ? scopeRunId : latestRunId,
      models,
      passingCount: passingModels.length,
      totalModels: models.length,
      bestPassing,
      highestQuality,
      avgPassRate,
      avgQuality,
    })
  }

  const matrixModels = [...globalModelStats.values()]
    .filter((g) => g.totalCount > 0)
    .map((g) => ({
      variantId: g.variantId,
      variantName: g.variantName,
      modelId: g.modelId,
      overallPassRate: g.totalCount > 0 ? g.passCount / g.totalCount : 0,
      overallQuality: g.qualityCount > 0 ? g.qualitySum / g.qualityCount : 0,
    }))
    .sort((a, b) => {
      if (b.overallPassRate !== a.overallPassRate) {
        return b.overallPassRate - a.overallPassRate
      }
      return b.overallQuality - a.overallQuality
    })

  return { byItemId, matrixModels }
}

export function DatasetStudio({
  datasetName,
  items,
  agents = [],
  selectedAgentId = "all",
  onOpenRun,
}: {
  datasetName: string
  items: DatasetItem[]
  agents?: AgentTarget[]
  selectedAgentId?: string
  onOpenRun?: (runId: string) => void
}) {
  const [statusFilter, setStatusFilter] = useState<
    "all" | "proposed" | "validated"
  >("all")
  const [filter, setFilter] = useState<string>("all")
  const [sortMode, setSortMode] = useState<SortMode>("default")
  const [search, setSearch] = useState("")
  const [selectedRunScope, setSelectedRunScope] = useState<string>("latest")
  const [matrixOpen, setMatrixOpen] = useState(true)
  const [expandedCriteria, setExpandedCriteria] = useState<
    Record<string, boolean>
  >({})

  // Answer inspector drawer state
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerRaceId, setDrawerRaceId] = useState<string | null>(null)
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null)
  const [drawerVariantId, setDrawerVariantId] = useState<string | null>(null)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingMdItemId, setEditingMdItemId] = useState<string | null>(null)
  const [mdDraft, setMdDraft] = useState("")
  const [rubricOpen, setRubricOpen] = useState(false)
  const [rubricDraft, setRubricDraft] = useState("")

  const [newId, setNewId] = useState("")
  const [newPrompt, setNewPrompt] = useState("")
  const [newScenario, setNewScenario] = useState<ScenarioType>("analysis")
  const [newSuiteKind, setNewSuiteKind] = useState<SuiteKind>("capability")
  const [newArea, setNewArea] = useState("general")
  const [newMustInclude, setNewMustInclude] = useState("")
  const [newMustNot, setNewMustNot] = useState("")
  const [newRubric, setNewRubric] = useState("")
  const [showAdvAssertions, setShowAdvAssertions] = useState(false)
  const [newRegex, setNewRegex] = useState("")
  const [newExpectedTools, setNewExpectedTools] = useState("")
  const [newForbiddenTools, setNewForbiddenTools] = useState("")
  const [newMaxSteps, setNewMaxSteps] = useState("")
  const [newMaxLatencyMs, setNewMaxLatencyMs] = useState("")
  const [newIsJson, setNewIsJson] = useState(false)

  const racesQuery = useRaces()
  const patchItem = useOptimisticPatchDatasetItem(datasetName)
  const putDataset = useOptimisticPutDataset(datasetName)
  const patchConfig = useOptimisticPatchConfig()

  const itemMdQuery = useItemMarkdown(datasetName, editingMdItemId)
  const saveItemMd = useSaveItemMarkdown(datasetName)
  const rubricQuery = useGlobalRubric()
  const saveRubric = useSaveGlobalRubric()

  useEffect(() => {
    if (itemMdQuery.data?.markdown !== undefined) {
      setMdDraft(itemMdQuery.data.markdown)
    }
  }, [itemMdQuery.data?.markdown, editingMdItemId])

  useEffect(() => {
    if (rubricQuery.data?.markdown !== undefined && rubricOpen) {
      setRubricDraft(rubricQuery.data.markdown)
    }
  }, [rubricQuery.data?.markdown, rubricOpen])

  // Runs relevant to this dataset (and active agent when scoped)
  const datasetRuns = useMemo(() => {
    const allRaces = racesQuery.data?.races ?? []
    const idSet = new Set(items.map((i) => i.id))
    return allRaces.filter(
      (r) =>
        runMatchesAgent(r, selectedAgentId, agents) &&
        (r.datasetName === datasetName ||
          r.results.some((res) => idSet.has(res.itemId))),
    )
  }, [racesQuery.data?.races, datasetName, items, selectedAgentId, agents])

  const resolvedRunScopeId = useMemo(() => {
    if (datasetRuns.length === 0) return "all"
    if (selectedRunScope === "latest") return datasetRuns[0]!.id
    if (selectedRunScope === "all") return "all"
    return datasetRuns.some((r) => r.id === selectedRunScope)
      ? selectedRunScope
      : datasetRuns[0]!.id
  }, [datasetRuns, selectedRunScope])

  const selectedSingleRun: RaceRun | null = useMemo(() => {
    if (resolvedRunScopeId === "all") return null
    return datasetRuns.find((r) => r.id === resolvedRunScopeId) ?? null
  }, [datasetRuns, resolvedRunScopeId])

  const drawerRace: RaceRun | null = useMemo(() => {
    if (drawerRaceId) {
      const exact = datasetRuns.find((r) => r.id === drawerRaceId)
      if (exact) return exact
    }
    return selectedSingleRun ?? datasetRuns[0] ?? null
  }, [datasetRuns, drawerRaceId, selectedSingleRun])

  const { byItemId: perfByItemId, matrixModels } = useMemo(
    () => computeQuestionPerfMap(items, datasetRuns, resolvedRunScopeId),
    [items, datasetRuns, resolvedRunScopeId],
  )

  const openQuestionInspector = (
    itemId: string,
    variantId: string | null = null,
    runId: string | null = null,
  ) => {
    setDrawerRaceId(runId ?? selectedSingleRun?.id ?? datasetRuns[0]?.id ?? null)
    setDrawerItemId(itemId)
    setDrawerVariantId(variantId)
    setDrawerOpen(true)
  }

  const validatedItems = items.filter(
    (i) => getItemValidationStatus(i) === "validated",
  )
  const proposedItems = items.filter(
    (i) => getItemValidationStatus(i) === "proposed",
  )

  const filtered = useMemo(() => {
    const base = items.filter((i) => {
      const st = getItemValidationStatus(i)
      if (statusFilter === "proposed" && st !== "proposed") return false
      if (statusFilter === "validated" && st !== "validated") return false
      if (filter !== "all" && i.scenarioType !== filter) return false
      if (search.trim()) {
        const q = search.trim().toLowerCase()
        const hay =
          `${i.id} ${i.prompt} ${i.scenarioType} ${i.area}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    if (sortMode === "default") return base

    return [...base].sort((a, b) => {
      const pa = perfByItemId.get(a.id)
      const pb = perfByItemId.get(b.id)
      if (sortMode === "hardest") {
        const ra = pa?.avgPassRate ?? 2
        const rb = pb?.avgPassRate ?? 2
        if (ra !== rb) return ra - rb
        return (pa?.avgQuality ?? 2) - (pb?.avgQuality ?? 2)
      }
      if (sortMode === "highest-quality") {
        const qa = pa?.bestPassing?.avgQuality ?? pa?.highestQuality?.avgQuality ?? -1
        const qb = pb?.bestPassing?.avgQuality ?? pb?.highestQuality?.avgQuality ?? -1
        return qb - qa
      }
      if (sortMode === "most-passes") {
        return (pb?.passingCount ?? -1) - (pa?.passingCount ?? -1)
      }
      return 0
    })
  }, [items, statusFilter, filter, search, sortMode, perfByItemId])

  const approvedCount = validatedItems.length
  const qualifyingCount = items.filter((i) => i.qualifying).length

  const toggleCriteria = (id: string, defaultOpen: boolean) => {
    setExpandedCriteria((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? defaultOpen),
    }))
  }

  const handleApproveAll = () => {
    putDataset.mutate(
      items.map((item) => ({
        ...item,
        validationStatus: "validated" as const,
        approved: true,
        suiteKind: "regression" as const,
        reviewedBy: item.reviewedBy || "human",
      })),
    )
    patchConfig.mutate({ onboarding: { datasetReviewed: true } as never })
    toast.success(
      `Validated all ${items.length} questions into stable regression suite`,
    )
  }

  const handleDelete = (itemId: string) => {
    putDataset.mutate(items.filter((i) => i.id !== itemId))
    toast("Prompt removed")
  }

  const handleAdd = () => {
    if (!newPrompt.trim()) {
      toast.error("Prompt text is required")
      return
    }
    const id =
      newId.trim() ||
      `${newScenario}-${String(items.length + 1).padStart(2, "0")}`
    const nextItem: DatasetItem = {
      id,
      prompt: newPrompt.trim(),
      scenarioType: newScenario,
      suiteKind: newSuiteKind,
      provenance: "human",
      validationStatus: "validated",
      reviewedBy: "human",
      area: newArea.trim() || "general",
      qualifying: true,
      approved: true,
      mustInclude: newMustInclude
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      mustNotInclude: newMustNot
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      mustMatchRegex: newRegex
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      mustNotMatchRegex: [],
      ...(newIsJson ? { isJson: true } : {}),
      ...(Number(newMaxLatencyMs) > 0
        ? { maxLatencyMs: Math.round(Number(newMaxLatencyMs)) }
        : {}),
      ...(Number(newMaxSteps) > 0
        ? { maxSteps: Math.round(Number(newMaxSteps)) }
        : {}),
      expectedTools: newExpectedTools
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      ...(newForbiddenTools.trim()
        ? {
            forbiddenTools: newForbiddenTools
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          }
        : {}),
      rubric: newRubric.trim()
        ? [
            {
              id: "check-1",
              criterion: newRubric.trim(),
              critical: true,
            },
          ]
        : [],
    }
    putDataset.mutate([...items, nextItem])
    setNewId("")
    setNewPrompt("")
    setNewMustInclude("")
    setNewMustNot("")
    setNewRubric("")
    setDialogOpen(false)
    toast.success(`Added prompt "${id}"`)
  }

  const hasRunTelemetry = datasetRuns.length > 0 && matrixModels.length > 0

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-7 sm:px-10 sm:py-10 studio-enter">
      {/* Calm Editorial Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
              Questions · {datasetName}
            </h2>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {approvedCount}/{items.length} validated · {qualifyingCount} pilot
              {datasetRuns.length > 0
                ? ` · ${datasetRuns.length} run${datasetRuns.length === 1 ? "" : "s"}`
                : ""}
            </span>
          </div>
          <p className="max-w-xl text-[13.5px] text-muted-foreground">
            Git-native Markdown test cases in{" "}
            <code className="font-mono text-xs text-foreground">
              .evalrace/prompts/{datasetName}/*.md
            </code>{" "}
            with live per-question model quality across runs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRubricOpen(true)}
          >
            <BookOpen data-icon="inline-start" />
            rubric.md
          </Button>
          {proposedItems.length > 0 ? (
            <Button variant="outline" size="sm" onClick={handleApproveAll}>
              <CheckCheck data-icon="inline-start" />
              Validate All
            </Button>
          ) : null}
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button size="sm">
                <Plus data-icon="inline-start" />
                Add Prompt
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Add Eval Prompt</DialogTitle>
                <DialogDescription>
                  Create a grounded test scenario with deterministic checks and
                  a binary rubric.
                </DialogDescription>
              </DialogHeader>
              <FieldGroup>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Field>
                    <FieldLabel htmlFor="item-id">Prompt ID</FieldLabel>
                    <Input
                      id="item-id"
                      value={newId}
                      onChange={(e) => setNewId(e.target.value)}
                      placeholder="e.g. civ-01"
                    />
                  </Field>
                  <Field>
                    <FieldLabel>Suite Kind</FieldLabel>
                    <Select
                      value={newSuiteKind}
                      onValueChange={(v) => setNewSuiteKind(v as SuiteKind)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {SUITE_KINDS.map((k) => (
                            <SelectItem key={k} value={k}>
                              {k}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field>
                    <FieldLabel>Scenario Type</FieldLabel>
                    <Select
                      value={newScenario}
                      onValueChange={(v) => setNewScenario(v as ScenarioType)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {SCENARIO_TYPES.map((st) => (
                            <SelectItem key={st} value={st}>
                              {st}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="item-area">Domain Area</FieldLabel>
                  <Input
                    id="item-area"
                    value={newArea}
                    onChange={(e) => setNewArea(e.target.value)}
                    placeholder="e.g. civil, architecture, billing"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="item-prompt">User Prompt</FieldLabel>
                  <Textarea
                    id="item-prompt"
                    value={newPrompt}
                    onChange={(e) => setNewPrompt(e.target.value)}
                    placeholder="Exact realistic prompt your agent should answer…"
                  />
                </Field>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="item-must">
                      Must Include (comma-separated)
                    </FieldLabel>
                    <Input
                      id="item-must"
                      value={newMustInclude}
                      onChange={(e) => setNewMustInclude(e.target.value)}
                      placeholder="art. 483, Código Civil"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="item-trap">
                      Hard Trap / Must Not Include
                    </FieldLabel>
                    <Input
                      id="item-trap"
                      value={newMustNot}
                      onChange={(e) => setNewMustNot(e.target.value)}
                      placeholder="outdated statute, hallucinated ID"
                    />
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="item-rubric">
                    Critical Binary Rubric Criterion
                  </FieldLabel>
                  <Input
                    id="item-rubric"
                    value={newRubric}
                    onChange={(e) => setNewRubric(e.target.value)}
                    placeholder="Pass only if the answer cites the active article and addresses all sub-questions."
                  />
                </Field>

                {/* Progressive Disclosure: Advanced Assertions */}
                <div className="rounded-xl border border-border bg-sidebar/40 p-3">
                  <button
                    type="button"
                    onClick={() => setShowAdvAssertions((v) => !v)}
                    className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <span>
                      Advanced assertions (regex, expected/forbidden tools, step
                      &amp; latency caps, JSON)
                    </span>
                    <span className="font-mono text-[10px]">
                      {showAdvAssertions ? "Hide" : "Configure"}
                    </span>
                  </button>
                  {showAdvAssertions ? (
                    <div className="mt-3 flex flex-col gap-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <Field>
                          <FieldLabel htmlFor="item-exp-tools">
                            Expected Tools
                          </FieldLabel>
                          <Input
                            id="item-exp-tools"
                            value={newExpectedTools}
                            onChange={(e) =>
                              setNewExpectedTools(e.target.value)
                            }
                            placeholder="getLegalArticle, searchJurisprudence"
                            className="font-mono text-xs"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="item-forb-tools">
                            Forbidden Tools (Negative Routing)
                          </FieldLabel>
                          <Input
                            id="item-forb-tools"
                            value={newForbiddenTools}
                            onChange={(e) =>
                              setNewForbiddenTools(e.target.value)
                            }
                            placeholder="deleteDocument, sendEmail"
                            className="font-mono text-xs"
                          />
                        </Field>
                      </div>
                      <div className="grid grid-cols-3 gap-2.5">
                        <Field>
                          <FieldLabel htmlFor="item-regex">
                            Must Match Regex
                          </FieldLabel>
                          <Input
                            id="item-regex"
                            value={newRegex}
                            onChange={(e) => setNewRegex(e.target.value)}
                            placeholder="art\.?\s*483"
                            className="font-mono text-xs"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="item-max-steps">
                            Max Agent Steps
                          </FieldLabel>
                          <Input
                            id="item-max-steps"
                            value={newMaxSteps}
                            onChange={(e) => setNewMaxSteps(e.target.value)}
                            placeholder="e.g. 6"
                            className="font-mono text-xs"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="item-max-lat">
                            Max Latency (ms)
                          </FieldLabel>
                          <Input
                            id="item-max-lat"
                            value={newMaxLatencyMs}
                            onChange={(e) =>
                              setNewMaxLatencyMs(e.target.value)
                            }
                            placeholder="e.g. 15000"
                            className="font-mono text-xs"
                          />
                        </Field>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                        <Switch
                          checked={newIsJson}
                          onCheckedChange={setNewIsJson}
                        />
                        <span>Require valid JSON output (`isJson: true`)</span>
                      </label>
                    </div>
                  ) : null}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    variant="outline"
                    onClick={() => setDialogOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button onClick={handleAdd}>Save Prompt</Button>
                </div>
              </FieldGroup>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* ElevenLabs Dashboard Filter Bar: Full-Width Search + Single Balanced Control Rail */}
      <div className="flex flex-col gap-2.5">
        <FilterSearch
          size="lg"
          value={search}
          onChange={setSearch}
          placeholder="Search questions by ID, prompt, or area…"
          rightMeta={`${filtered.length}/${items.length}`}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <FilterSegmented
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { id: "all", label: "All", count: items.length },
                {
                  id: "proposed",
                  label: "Proposed",
                  count: proposedItems.length,
                  dotClassName: "bg-warning",
                },
                {
                  id: "validated",
                  label: "Validated",
                  count: validatedItems.length,
                  dotClassName: "bg-frontier",
                },
              ]}
            />

            {datasetRuns.length > 0 ? (
              <FilterChip
                label="Run"
                active={selectedRunScope !== "latest"}
              >
                <Select
                  value={selectedRunScope}
                  onValueChange={setSelectedRunScope}
                >
                  <SelectTrigger className="h-full max-w-[220px] border-0 bg-transparent px-1 font-mono text-[11.5px] font-medium text-foreground shadow-none hover:bg-transparent focus:ring-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="latest">
                        Latest ({formatRunLabel(datasetRuns[0]!)})
                      </SelectItem>
                      {datasetRuns.length > 1 ? (
                        <SelectItem value="all">
                          All {datasetRuns.length} runs (avg)
                        </SelectItem>
                      ) : null}
                      {datasetRuns.slice(1).map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {formatRunLabel(r)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FilterChip>
            ) : null}

            <FilterChip label="Scenario" active={filter !== "all"}>
              <Select value={filter} onValueChange={setFilter}>
                <SelectTrigger className="h-full border-0 bg-transparent px-1 text-xs font-medium text-foreground shadow-none hover:bg-transparent focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All</SelectItem>
                    {SCENARIO_TYPES.filter((st) =>
                      items.some((i) => i.scenarioType === st),
                    ).map((st) => (
                      <SelectItem key={st} value={st} className="capitalize">
                        {st}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </FilterChip>

            {search.trim() ||
            statusFilter !== "all" ||
            filter !== "all" ||
            sortMode !== "default" ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("")
                  setStatusFilter("all")
                  setFilter("all")
                  setSortMode("default")
                }}
                className="px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
              >
                Reset
              </button>
            ) : null}
          </div>

          {hasRunTelemetry ? (
            <FilterChip label="Sort" active={sortMode !== "default"}>
              <Select
                value={sortMode}
                onValueChange={(v) => setSortMode(v as SortMode)}
              >
                <SelectTrigger className="h-full border-0 bg-transparent px-1 text-xs font-medium text-foreground shadow-none hover:bg-transparent focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="default">Default</SelectItem>
                    <SelectItem value="hardest">Hardest first</SelectItem>
                    <SelectItem value="highest-quality">Top quality</SelectItem>
                    <SelectItem value="most-passes">Most passes</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </FilterChip>
          ) : null}
        </div>
      </div>

      {/* High-Signal Question × Model Quality Heatmap Matrix */}
      {hasRunTelemetry && filtered.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(15,15,20,0.02)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 px-5 py-3.5">
            <button
              type="button"
              onClick={() => setMatrixOpen((v) => !v)}
              className="flex items-center gap-2 text-left cursor-pointer"
            >
              {matrixOpen ? (
                <ChevronDown className="size-3.5 text-muted-foreground" />
              ) : (
                <ChevronRight className="size-3.5 text-muted-foreground" />
              )}
              <span className="font-display text-[13.5px] font-semibold tracking-tight text-foreground">
                Pass &amp; Quality by Question
              </span>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {filtered.length} questions · {matrixModels.length} models
              </span>
            </button>

            <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-frontier" />
                Best pass
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-frontier/40" />
                Pass
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-destructive/55" />
                Fail
              </span>
              {selectedSingleRun && onOpenRun ? (
                <button
                  type="button"
                  onClick={() => onOpenRun(selectedSingleRun.id)}
                  className="inline-flex items-center gap-1 font-medium text-foreground transition-opacity hover:opacity-75 cursor-pointer"
                >
                  Open run
                  <ArrowUpRight className="size-3" />
                </button>
              ) : null}
            </div>
          </div>

          {matrixOpen ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border/70 bg-sidebar/40 text-[11px] font-medium text-muted-foreground">
                    <th className="sticky left-0 z-10 min-w-[200px] bg-sidebar/95 px-5 py-2.5 backdrop-blur-sm">
                      Question
                    </th>
                    {matrixModels.map((m) => (
                      <th
                        key={m.variantId}
                        className="min-w-[104px] px-2.5 py-2.5 text-center font-medium"
                        title={`${m.variantName} (${m.modelId})`}
                      >
                        <div className="truncate max-w-[128px] mx-auto text-foreground/90">
                          {shortModelName(m.variantName)}
                        </div>
                        <div className="font-mono text-[10px] font-normal text-muted-foreground tabular-nums">
                          {formatPct(m.overallPassRate)} pass
                        </div>
                      </th>
                    ))}
                    <th className="min-w-[140px] px-4 py-2.5 text-right">
                      Top Passing
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filtered.map((item) => {
                    const perf = perfByItemId.get(item.id)
                    const byVariant = new Map(
                      (perf?.models ?? []).map((m) => [m.variantId, m]),
                    )
                    const bestId = perf?.bestPassing?.variantId ?? null

                    return (
                      <tr
                        key={item.id}
                        className="transition-colors hover:bg-sidebar/30"
                      >
                        <td className="sticky left-0 z-10 bg-card/95 px-5 py-2.5 backdrop-blur-sm">
                          <button
                            type="button"
                            onClick={() => openQuestionInspector(item.id, null)}
                            className="group flex max-w-[240px] flex-col text-left cursor-pointer"
                          >
                            <span className="font-mono text-[11px] font-medium text-foreground group-hover:underline">
                              {item.id}
                            </span>
                            <span className="truncate text-[11px] text-muted-foreground">
                              {item.prompt}
                            </span>
                          </button>
                        </td>

                        {matrixModels.map((col) => {
                          const cell = byVariant.get(col.variantId)
                          if (!cell) {
                            return (
                              <td
                                key={col.variantId}
                                className="px-2 py-2 text-center font-mono text-[11px] text-muted-foreground/45"
                              >
                                —
                              </td>
                            )
                          }
                          const isTop = bestId === col.variantId
                          const qualityLabel =
                            cell.avgQuality !== null
                              ? formatPct(cell.avgQuality)
                              : cell.passed
                                ? "Pass"
                                : "Fail"

                          return (
                            <td key={col.variantId} className="px-1.5 py-2">
                              <button
                                type="button"
                                onClick={() =>
                                  openQuestionInspector(
                                    item.id,
                                    col.variantId,
                                    cell.latestRunId,
                                  )
                                }
                                title={`${cell.variantName} · ${cell.passed ? "Passed" : "Failed"} (${cell.passCount}/${cell.totalCount}) · Quality ${qualityLabel}${cell.avgLatencyMs ? ` · ${formatMs(cell.avgLatencyMs)}` : ""}${cell.avgCostUsd !== null ? ` · ${formatUsd(cell.avgCostUsd)}` : ""}`}
                                className={cn(
                                  "flex w-full items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-mono text-[11.5px] tabular-nums transition-all cursor-pointer",
                                  isTop
                                    ? "bg-frontier-soft font-semibold text-frontier ring-1 ring-frontier-border hover:brightness-95"
                                    : cell.passed
                                      ? "bg-frontier-soft/45 font-medium text-foreground hover:bg-frontier-soft/75"
                                      : "bg-destructive-soft/55 text-destructive/85 hover:bg-destructive-soft",
                                )}
                              >
                                {isTop ? (
                                  <Award className="size-3 shrink-0" />
                                ) : cell.passed ? (
                                  <Check className="size-3 shrink-0 text-frontier" />
                                ) : null}
                                <span>{qualityLabel}</span>
                              </button>
                            </td>
                          )
                        })}

                        <td className="px-4 py-2 text-right">
                          {perf?.bestPassing ? (
                            <button
                              type="button"
                              onClick={() =>
                                openQuestionInspector(
                                  item.id,
                                  perf.bestPassing!.variantId,
                                  perf.bestPassing!.latestRunId,
                                )
                              }
                              className="inline-flex items-center justify-end gap-1.5 text-[11.5px] font-medium text-foreground transition-opacity hover:opacity-75 cursor-pointer"
                            >
                              <span className="max-w-[110px] truncate">
                                {shortModelName(perf.bestPassing.variantName)}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-frontier tabular-nums">
                                {perf.bestPassing.avgQuality !== null
                                  ? formatPct(perf.bestPassing.avgQuality)
                                  : "Pass"}
                              </span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">
                              No passing model
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Clean Editorial Question List (Unified Flat Surface — Zero Nested Cards or Pill Soup) */}
      {filtered.length === 0 ? (
        <Empty
          icon={<ShieldCheck className="size-5" />}
          title="No prompts in this view"
          description="Add a prompt manually or paste the onboarding prompt into your coding agent to propose grounded eval scenarios."
        />
      ) : (
        <div className="divide-y divide-border/80 overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(15,15,20,0.02)]">
          {filtered.map((item) => {
            const isValidated = getItemValidationStatus(item) === "validated"
            const perf = perfByItemId.get(item.id)
            const hasPerf = Boolean(perf && perf.models.length > 0)

            const deterministicCount =
              item.mustInclude.length +
              item.mustNotInclude.length +
              item.expectedTools.length +
              (item.forbiddenTools?.length ?? 0) +
              (item.maxSteps !== undefined ? 1 : 0) +
              (item.isJson ? 1 : 0)
            const criticalRubricCount = item.rubric.filter(
              (r) => r.critical,
            ).length
            const totalCriteriaCount = deterministicCount + item.rubric.length

            // Default expanded only when no run results exist yet; compact 1-line summary when model bars are shown
            const defaultCriteriaOpen = !hasPerf
            const isCriteriaOpen =
              expandedCriteria[item.id] ?? defaultCriteriaOpen

            const criteriaSummaryParts: string[] = []
            if (deterministicCount > 0) {
              criteriaSummaryParts.push(
                `${deterministicCount} deterministic check${deterministicCount === 1 ? "" : "s"}`,
              )
            }
            if (item.expectedTools.length > 0) {
              criteriaSummaryParts.push(
                `tools: ${item.expectedTools.join(", ")}`,
              )
            }
            if (item.rubric.length > 0) {
              criteriaSummaryParts.push(
                `${item.rubric.length} rubric rule${item.rubric.length === 1 ? "" : "s"}${criticalRubricCount > 0 ? ` (${criticalRubricCount} critical)` : ""}`,
              )
            }

            return (
              <article
                key={item.id}
                className="flex flex-col gap-4 px-5 py-5 transition-colors hover:bg-sidebar/20 sm:px-6"
              >
                {/* Row 1: Quiet Metadata Line + Unobtrusive Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          isValidated ? "bg-frontier" : "bg-warning",
                        )}
                      />
                      {isValidated ? "Validated" : "Proposed"}
                    </span>
                    <span className="text-border">·</span>
                    <span className="font-mono text-[11.5px] text-muted-foreground">
                      {item.id}.md
                    </span>
                    <span className="text-border">·</span>
                    <span className="capitalize text-muted-foreground">
                      {item.scenarioType}
                    </span>
                    {item.area ? (
                      <>
                        <span className="text-border">·</span>
                        <span className="text-muted-foreground">
                          {item.area}
                        </span>
                      </>
                    ) : null}
                    {item.provenance && item.provenance !== "human" ? (
                      <>
                        <span className="text-border">·</span>
                        <span className="font-mono text-[11px] text-muted-foreground/80">
                          {item.provenance}
                        </span>
                      </>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {!isValidated ? (
                      <Button
                        size="sm"
                        className="h-7 px-2.5 text-[11.5px]"
                        onClick={() => {
                          patchItem.mutate({
                            itemId: item.id,
                            patch: {
                              validationStatus: "validated",
                              approved: true,
                              suiteKind: "regression",
                              reviewedBy: "human",
                            },
                          })
                          toast.success(
                            `Validated ${item.id} into stable regression suite`,
                          )
                        }}
                      >
                        <CheckCheck className="size-3" />
                        Validate
                      </Button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          patchItem.mutate({
                            itemId: item.id,
                            patch: {
                              validationStatus: "proposed",
                              approved: false,
                            },
                          })
                        }
                        className="rounded-md px-2 py-1 text-[11.5px] text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground cursor-pointer"
                      >
                        Demote
                      </button>
                    )}

                    <label className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground cursor-pointer">
                      <span>Pilot</span>
                      <Switch
                        checked={item.qualifying}
                        onCheckedChange={(checked) =>
                          patchItem.mutate({
                            itemId: item.id,
                            patch: { qualifying: checked },
                          })
                        }
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => setEditingMdItemId(item.id)}
                      title={`Edit ${item.id}.md`}
                      aria-label={`Edit ${item.id}.md`}
                      className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground cursor-pointer"
                    >
                      <FileText className="size-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      title="Delete question"
                      aria-label={`Delete ${item.id}`}
                      className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive-soft hover:text-destructive cursor-pointer"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>

                {/* Row 2: Hero Question Prompt */}
                <p className="text-[15px] font-medium leading-relaxed text-foreground">
                  {item.prompt}
                </p>

                {/* Row 3: Per-Question Model Pass & Quality Bars (Linked to Runs) */}
                {hasPerf && perf ? (
                  <div className="flex flex-col gap-2.5 pt-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                        <span className="font-medium text-foreground tabular-nums">
                          {perf.passingCount}/{perf.totalModels} passed
                        </span>
                        {perf.bestPassing ? (
                          <>
                            <span className="text-border">·</span>
                            <span>
                              Best:{" "}
                              <span className="font-medium text-foreground">
                                {shortModelName(perf.bestPassing.variantName)}
                              </span>{" "}
                              <span className="font-mono text-frontier tabular-nums">
                                {perf.bestPassing.avgQuality !== null
                                  ? formatPct(perf.bestPassing.avgQuality)
                                  : "Pass"}
                              </span>
                            </span>
                          </>
                        ) : perf.highestQuality ? (
                          <>
                            <span className="text-border">·</span>
                            <span>
                              Highest quality (failed gate):{" "}
                              <span className="font-medium text-foreground">
                                {shortModelName(
                                  perf.highestQuality.variantName,
                                )}
                              </span>{" "}
                              <span className="font-mono text-destructive/90 tabular-nums">
                                {perf.highestQuality.avgQuality !== null
                                  ? formatPct(perf.highestQuality.avgQuality)
                                  : "0%"}
                              </span>
                            </span>
                          </>
                        ) : null}
                        {perf.runsTested > 0 ? (
                          <>
                            <span className="text-border">·</span>
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums">
                              <FlaskConical className="size-3" />
                              {perf.runsTested} run
                              {perf.runsTested === 1 ? "" : "s"}
                            </span>
                          </>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-3 text-[11.5px]">
                        <button
                          type="button"
                          onClick={() =>
                            openQuestionInspector(
                              item.id,
                              null,
                              perf.latestRunId,
                            )
                          }
                          className="inline-flex items-center gap-1 font-medium text-foreground transition-opacity hover:opacity-75 cursor-pointer"
                        >
                          <Eye className="size-3" />
                          Inspect answers
                        </button>
                        {perf.latestRunId && onOpenRun ? (
                          <button
                            type="button"
                            onClick={() => onOpenRun(perf.latestRunId!)}
                            className="inline-flex items-center gap-0.5 text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                          >
                            Run
                            <ArrowUpRight className="size-3" />
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {/* Sleek Horizontal Model Quality Bars */}
                    <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                      {perf.models.map((m) => {
                        const isBest =
                          perf.bestPassing?.variantId === m.variantId
                        const pctWidth = Math.max(
                          4,
                          Math.min(100, Math.round((m.avgQuality ?? 0) * 100)),
                        )
                        return (
                          <button
                            key={m.variantId}
                            type="button"
                            onClick={() =>
                              openQuestionInspector(
                                item.id,
                                m.variantId,
                                m.latestRunId,
                              )
                            }
                            className="group flex flex-col gap-1 rounded-lg px-2 py-1.5 -mx-2 text-left transition-colors hover:bg-sidebar/70 cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={cn(
                                    "size-1.5 shrink-0 rounded-full",
                                    m.passed
                                      ? "bg-frontier"
                                      : "bg-destructive/70",
                                  )}
                                />
                                <span
                                  className={cn(
                                    "truncate",
                                    isBest
                                      ? "font-semibold text-foreground"
                                      : "font-medium text-foreground/85",
                                  )}
                                >
                                  {shortModelName(m.variantName)}
                                </span>
                                {isBest ? (
                                  <span className="shrink-0 font-mono text-[10px] font-medium text-frontier">
                                    Best
                                  </span>
                                ) : null}
                              </span>

                              <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                                <span
                                  className={cn(
                                    "font-semibold",
                                    m.passed
                                      ? "text-foreground"
                                      : "text-destructive/85",
                                  )}
                                >
                                  {m.avgQuality !== null
                                    ? formatPct(m.avgQuality)
                                    : m.passed
                                      ? "Pass"
                                      : "Fail"}
                                </span>
                                {m.avgLatencyMs !== null ? (
                                  <span className="text-muted-foreground">
                                    {formatMs(m.avgLatencyMs)}
                                  </span>
                                ) : null}
                                {m.avgCostUsd !== null ? (
                                  <span className="hidden text-muted-foreground sm:inline">
                                    {formatUsd(m.avgCostUsd)}
                                  </span>
                                ) : null}
                              </span>
                            </div>

                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/60">
                              <div
                                className={cn(
                                  "h-full rounded-full transition-all duration-300",
                                  m.passed
                                    ? isBest
                                      ? "bg-frontier"
                                      : "bg-frontier/65"
                                    : "bg-destructive/50",
                                )}
                                style={{ width: `${pctWidth}%` }}
                              />
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Row 4: Clean Hairline Assessment Criteria (No Nested Card, No Pill Soup) */}
                {totalCriteriaCount > 0 ? (
                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => toggleCriteria(item.id, defaultCriteriaOpen)}
                      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                    >
                      {isCriteriaOpen ? (
                        <ChevronDown className="size-3.5" />
                      ) : (
                        <ChevronRight className="size-3.5" />
                      )}
                      <span className="font-medium text-foreground/80">
                        Assessment criteria
                      </span>
                      {criteriaSummaryParts.length > 0 ? (
                        <span className="text-muted-foreground">
                          · {criteriaSummaryParts.join(" · ")}
                        </span>
                      ) : null}
                    </button>

                    {isCriteriaOpen ? (
                      <div className="mt-2.5 flex flex-col gap-2 border-l-2 border-border/90 pl-3.5 text-xs">
                        {deterministicCount > 0 ? (
                          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-muted-foreground">
                            {item.mustInclude.length > 0 ? (
                              <span>
                                <span className="text-foreground/70">
                                  Must include:
                                </span>{" "}
                                <code className="font-mono text-[11.5px] text-foreground">
                                  {item.mustInclude.join(", ")}
                                </code>
                              </span>
                            ) : null}
                            {item.mustNotInclude.length > 0 ? (
                              <span>
                                <span className="text-destructive/85">
                                  Must avoid:
                                </span>{" "}
                                <code className="font-mono text-[11.5px] text-destructive/90">
                                  {item.mustNotInclude.join(", ")}
                                </code>
                              </span>
                            ) : null}
                            {item.expectedTools.length > 0 ? (
                              <span>
                                <span className="text-foreground/70">
                                  Expected tools:
                                </span>{" "}
                                <code className="font-mono text-[11.5px] text-foreground">
                                  {item.expectedTools.join(", ")}
                                </code>
                              </span>
                            ) : null}
                            {(item.forbiddenTools?.length ?? 0) > 0 ? (
                              <span>
                                <span className="text-destructive/85">
                                  Forbidden tools:
                                </span>{" "}
                                <code className="font-mono text-[11.5px] text-destructive/90">
                                  {item.forbiddenTools!.join(", ")}
                                </code>
                              </span>
                            ) : null}
                            {item.maxSteps !== undefined ? (
                              <span>
                                <span className="text-foreground/70">
                                  Max steps:
                                </span>{" "}
                                <code className="font-mono text-[11.5px] text-foreground">
                                  &le;{item.maxSteps}
                                </code>
                              </span>
                            ) : null}
                          </div>
                        ) : null}

                        {item.rubric.length > 0 ? (
                          <ul className="flex flex-col gap-1 text-[12.5px] leading-relaxed text-foreground/85">
                            {item.rubric.map((r) => (
                              <li
                                key={r.id}
                                className="flex items-baseline gap-2"
                              >
                                <span
                                  className={cn(
                                    "mt-1.5 size-1 shrink-0 rounded-full",
                                    r.critical
                                      ? "bg-destructive"
                                      : "bg-muted-foreground/50",
                                  )}
                                />
                                <span>
                                  {r.criterion}
                                  {r.critical ? (
                                    <span className="ml-1.5 text-[11px] font-medium text-destructive">
                                      Critical
                                    </span>
                                  ) : null}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            )
          })}
        </div>
      )}

      {/* Side-by-Side Answer Inspector Drawer (linked from heatmap & per-question bars) */}
      <AnswerDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        race={drawerRace}
        datasetItems={items}
        initialScenarioFilter={null}
        initialVariantFilter={drawerVariantId}
        initialItemId={drawerItemId}
      />

      {/* Markdown Case File Editor Sheet */}
      <Sheet
        open={Boolean(editingMdItemId)}
        onOpenChange={(open) => {
          if (!open) setEditingMdItemId(null)
        }}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle className="font-mono text-sm">
              .evalrace/prompts/{datasetName}/{editingMdItemId}.md
            </SheetTitle>
            <SheetDescription>
              Edit YAML frontmatter, prompt, binary rubric checks (use [!] for
              critical safety gates), and notes directly in Markdown.
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col gap-3 p-6">
            <Textarea
              value={mdDraft}
              onChange={(e) => setMdDraft(e.target.value)}
              className="min-h-[460px] flex-1 font-mono text-xs leading-relaxed"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span>Suite Kind presets:</span>
                {SUITE_KINDS.map((k) => (
                  <code
                    key={k}
                    className="rounded bg-sidebar px-1.5 py-0.5 font-mono"
                  >
                    {k}
                  </code>
                ))}
              </div>
              <Button
                size="sm"
                disabled={saveItemMd.isPending || !editingMdItemId}
                onClick={() => {
                  if (!editingMdItemId) return
                  saveItemMd.mutate(
                    { itemId: editingMdItemId, markdown: mdDraft },
                    { onSuccess: () => setEditingMdItemId(null) },
                  )
                }}
              >
                <Save data-icon="inline-start" />
                Save Markdown File
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Global Rubric (.evalrace/rubric.md) Sheet */}
      <Sheet open={rubricOpen} onOpenChange={setRubricOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle className="font-mono text-sm">
              .evalrace/rubric.md
            </SheetTitle>
            <SheetDescription>
              Git-native global grading policy, safety gate anchors, and judge
              calibration standard shared across your team and coding harnesses.
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col gap-3 p-6">
            <Textarea
              value={rubricDraft}
              onChange={(e) => setRubricDraft(e.target.value)}
              className="min-h-[460px] flex-1 font-mono text-xs leading-relaxed"
            />
            <div className="flex justify-end">
              <Button
                size="sm"
                disabled={saveRubric.isPending}
                onClick={() =>
                  saveRubric.mutate(rubricDraft, {
                    onSuccess: () => setRubricOpen(false),
                  })
                }
              >
                <Save data-icon="inline-start" />
                Save rubric.md
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
