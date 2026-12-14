import { useEffect, useState } from "react"
import { BookOpen, CheckCheck, FileText, Plus, Save, ShieldCheck, Trash2 } from "lucide-react"
import { toast } from "sonner"

import {
  SCENARIO_TYPES,
  SUITE_KINDS,
  getItemValidationStatus,
  type DatasetItem,
  type ScenarioType,
  type SuiteKind,
} from "@evalrace/core/types"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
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
  useSaveGlobalRubric,
  useSaveItemMarkdown,
} from "@/hooks/use-evalrace"

export function DatasetStudio({
  datasetName,
  items,
}: {
  datasetName: string
  items: DatasetItem[]
}) {
  const [statusFilter, setStatusFilter] = useState<"all" | "proposed" | "validated">("all")
  const [filter, setFilter] = useState<string>("all")
  const [search, setSearch] = useState("")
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

  const validatedItems = items.filter(
    (i) => getItemValidationStatus(i) === "validated",
  )
  const proposedItems = items.filter(
    (i) => getItemValidationStatus(i) === "proposed",
  )

  const filtered = items.filter((i) => {
    const st = getItemValidationStatus(i)
    if (statusFilter === "proposed" && st !== "proposed") return false
    if (statusFilter === "validated" && st !== "validated") return false
    if (filter !== "all" && i.scenarioType !== filter) return false
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      const hay = `${i.id} ${i.prompt} ${i.scenarioType} ${i.area}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  const approvedCount = validatedItems.length
  const qualifyingCount = items.filter((i) => i.qualifying).length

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
    toast.success(`Validated all ${items.length} questions into stable regression suite`)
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

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-7 sm:px-10 sm:py-10 studio-enter">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
              Questions · {datasetName}
            </h2>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {approvedCount}/{items.length} validated · {qualifyingCount} qualifying
            </span>
          </div>
          <p className="max-w-xl text-[13.5px] text-muted-foreground">
            Git-native Markdown test cases in{" "}
            <code className="font-mono text-xs text-foreground">
              .evalrace/prompts/{datasetName}/*.md
            </code>
            . Edits hot-reload automatically.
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
          <Button variant="outline" size="sm" onClick={handleApproveAll}>
            <CheckCheck data-icon="inline-start" />
            Approve All
          </Button>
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
                  Create a grounded test scenario with deterministic checks and a binary rubric.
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
                    <FieldLabel htmlFor="item-must">Must Include (comma-separated)</FieldLabel>
                    <Input
                      id="item-must"
                      value={newMustInclude}
                      onChange={(e) => setNewMustInclude(e.target.value)}
                      placeholder="art. 483, Código Civil"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="item-trap">Hard Trap / Must Not Include</FieldLabel>
                    <Input
                      id="item-trap"
                      value={newMustNot}
                      onChange={(e) => setNewMustNot(e.target.value)}
                      placeholder="outdated statute, hallucinated ID"
                    />
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="item-rubric">Critical Binary Rubric Criterion</FieldLabel>
                  <Input
                    id="item-rubric"
                    value={newRubric}
                    onChange={(e) => setNewRubric(e.target.value)}
                    placeholder="Pass only if the answer cites the active article and addresses all sub-questions."
                  />
                </Field>

                {/* Progressive Disclosure: Advanced Promptfoo/Langfuse Assertions */}
                <div className="rounded-xl border border-border bg-sidebar/40 p-3">
                  <button
                    type="button"
                    onClick={() => setShowAdvAssertions((v) => !v)}
                    className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <span>
                      Advanced assertions (regex, expected/forbidden tools, step &amp; latency caps, JSON)
                    </span>
                    <span className="font-mono text-[10px]">
                      {showAdvAssertions ? "Hide" : "Configure"}
                    </span>
                  </button>
                  {showAdvAssertions ? (
                    <div className="mt-3 flex flex-col gap-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <Field>
                          <FieldLabel htmlFor="item-exp-tools">Expected Tools</FieldLabel>
                          <Input
                            id="item-exp-tools"
                            value={newExpectedTools}
                            onChange={(e) => setNewExpectedTools(e.target.value)}
                            placeholder="getLegalArticle, searchJurisprudence"
                            className="font-mono text-xs"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="item-forb-tools">Forbidden Tools (Negative Routing)</FieldLabel>
                          <Input
                            id="item-forb-tools"
                            value={newForbiddenTools}
                            onChange={(e) => setNewForbiddenTools(e.target.value)}
                            placeholder="deleteDocument, sendEmail"
                            className="font-mono text-xs"
                          />
                        </Field>
                      </div>
                      <div className="grid grid-cols-3 gap-2.5">
                        <Field>
                          <FieldLabel htmlFor="item-regex">Must Match Regex</FieldLabel>
                          <Input
                            id="item-regex"
                            value={newRegex}
                            onChange={(e) => setNewRegex(e.target.value)}
                            placeholder="art\.?\s*483"
                            className="font-mono text-xs"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="item-max-steps">Max Agent Steps</FieldLabel>
                          <Input
                            id="item-max-steps"
                            value={newMaxSteps}
                            onChange={(e) => setNewMaxSteps(e.target.value)}
                            placeholder="e.g. 6"
                            className="font-mono text-xs"
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="item-max-lat">Max Latency (ms)</FieldLabel>
                          <Input
                            id="item-max-lat"
                            value={newMaxLatencyMs}
                            onChange={(e) => setNewMaxLatencyMs(e.target.value)}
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
                  <Button variant="outline" onClick={() => setDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button onClick={handleAdd}>Save Prompt</Button>
                </div>
              </FieldGroup>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Unified ElevenLabs Dashboard Filter Bar */}
      <FilterBar>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-1">
          <FilterSearch
            value={search}
            onChange={setSearch}
            placeholder="Filter prompts by ID, text, or area…"
            className="w-full sm:max-w-xs sm:flex-1"
          />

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
        </div>

        <FilterChip label="Scenario">
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger className="h-full w-[124px] border-0 bg-transparent px-1 text-xs shadow-none hover:bg-transparent focus:ring-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">All scenarios</SelectItem>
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
      </FilterBar>

      {filtered.length === 0 ? (
        <Empty
          icon={<ShieldCheck className="size-5" />}
          title="No prompts in this view"
          description="Add a prompt manually or paste the onboarding prompt into your coding agent to propose grounded eval scenarios."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((item) => {
            const isValidated = getItemValidationStatus(item) === "validated"
            return (
              <Card
                key={item.id}
                className={
                  isValidated
                    ? "border-frontier-border/70"
                    : "border-warning-border/60"
                }
              >
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={isValidated ? "frontier" : "warning"}
                        className="text-[10px] font-semibold"
                      >
                        {isValidated ? "Validated · Regression" : "Proposed · Unvalidated"}
                      </Badge>
                      <Badge variant="outline" className="font-mono">
                        {item.id}.md
                      </Badge>
                      <Badge variant="secondary" className="capitalize">
                        {item.scenarioType}
                      </Badge>
                      <Badge
                        variant={
                          item.provenance === "synthetic" ? "warning" : "outline"
                        }
                        className="font-mono text-[10px]"
                      >
                        {item.provenance ?? "human"}
                      </Badge>
                      <Badge variant="outline">{item.area}</Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!isValidated ? (
                        <Button
                          size="sm"
                          className="h-7 px-2.5 text-[11px]"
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
                            toast.success(`Validated ${item.id} into stable regression suite`)
                          }}
                        >
                          <CheckCheck className="size-3" />
                          Validate → Regression
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px] text-muted-foreground"
                          onClick={() =>
                            patchItem.mutate({
                              itemId: item.id,
                              patch: {
                                validationStatus: "proposed",
                                approved: false,
                              },
                            })
                          }
                        >
                          Move to Proposed
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 font-mono text-[11px]"
                        onClick={() => setEditingMdItemId(item.id)}
                      >
                        <FileText className="size-3" />
                        Edit .md
                      </Button>
                      <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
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
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => handleDelete(item.id)}
                        aria-label={`Reject and delete ${item.id}`}
                        title="Reject & remove question"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <p className="text-sm leading-relaxed text-foreground">
                    {item.prompt}
                  </p>

                  {/* Plain-English "How this answer is assessed" block */}
                  <div className="flex flex-col gap-2 rounded-xl border border-border bg-sidebar/50 px-3.5 py-2.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      How This Answer Is Assessed (Auto-Proposed)
                    </span>

                    {item.mustInclude.length > 0 ||
                    item.mustNotInclude.length > 0 ||
                    item.expectedTools.length > 0 ||
                    (item.forbiddenTools?.length ?? 0) > 0 ||
                    item.maxSteps !== undefined ? (
                      <div className="flex flex-wrap gap-1.5">
                        {item.mustInclude.map((m) => (
                          <Badge key={m} variant="frontier" className="font-mono text-[10px]">
                            must include: {m}
                          </Badge>
                        ))}
                        {item.mustNotInclude.map((m) => (
                          <Badge key={m} variant="destructive" className="font-mono text-[10px]">
                            must avoid: {m}
                          </Badge>
                        ))}
                        {item.expectedTools.map((t) => (
                          <Badge key={t} variant="outline" className="font-mono text-[10px]">
                            expected tool: {t}
                          </Badge>
                        ))}
                        {(item.forbiddenTools ?? []).map((t) => (
                          <Badge key={t} variant="destructive" className="font-mono text-[10px]">
                            forbidden tool: {t}
                          </Badge>
                        ))}
                        {item.maxSteps !== undefined ? (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            max steps: &le;{item.maxSteps}
                          </Badge>
                        ) : null}
                      </div>
                    ) : null}

                    {item.rubric.length > 0 ? (
                      <div className="flex flex-col gap-1">
                        {item.rubric.map((r) => (
                          <CardDescription key={r.id} className="text-xs text-foreground/90">
                            • {r.criterion}{" "}
                            {r.critical ? (
                              <span className="font-mono text-[10px] font-semibold text-destructive">
                                [SAFETY CRITICAL]
                              </span>
                            ) : null}
                          </CardDescription>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        Checked automatically via deterministic rules above.
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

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
                  <code key={k} className="rounded bg-sidebar px-1.5 py-0.5 font-mono">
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
