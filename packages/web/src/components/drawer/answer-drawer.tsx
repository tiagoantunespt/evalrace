import { useEffect, useMemo, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Coins,
  Clock,
  ShieldAlert,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trophy,
  Wrench,
  XCircle,
  Zap,
} from "lucide-react"

import type { DatasetItem, HumanReview, RaceItemResult, RaceRun } from "@evalrace/core"
import { FAILURE_TAXONOMY_PRESETS } from "@evalrace/core/types"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/switch"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  useOptimisticUpsertReview,
  useRaceReviews,
} from "@/hooks/use-evalrace"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

function ResultAnswerCard({
  result,
  isWinner,
  humanReview,
  onSaveReview,
}: {
  result: RaceItemResult
  isWinner: boolean
  humanReview: HumanReview | null
  onSaveReview: (body: {
    verdict?: "pass" | "fail" | null
    highlighted?: boolean
    failureTags?: string[]
    notes?: string
  }) => void
}) {
  const [showTools, setShowTools] = useState(false)
  const [showErrorTags, setShowErrorTags] = useState(
    Boolean(humanReview && (humanReview.verdict === "fail" || humanReview.failureTags.length > 0)),
  )
  const [noteDraft, setNoteDraft] = useState(humanReview?.notes ?? "")
  useEffect(() => {
    setNoteDraft(humanReview?.notes ?? "")
  }, [humanReview?.notes, result.id])

  const passed = Boolean(result.grade?.passed)
  const hardFails = result.grade?.hardGateFailures ?? []

  const toggleVerdict = (verdict: "pass" | "fail") => {
    if (verdict === "fail") setShowErrorTags(true)
    onSaveReview({
      verdict,
      failureTags: verdict === "pass" ? [] : (humanReview?.failureTags ?? []),
      notes: noteDraft,
    })
  }

  const toggleTag = (tag: string) => {
    const existing = humanReview?.failureTags ?? []
    const next = existing.includes(tag)
      ? existing.filter((t) => t !== tag)
      : [...existing, tag]
    onSaveReview({
      verdict: humanReview?.verdict ?? "fail",
      failureTags: next,
      notes: noteDraft,
    })
  }

  return (
    <div
      className={cn(
        "flex flex-col rounded-xl border bg-card",
        isWinner
          ? "border-frontier-border ring-1 ring-frontier/20"
          : hardFails.length > 0
            ? "border-destructive-border"
            : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">
              {result.variantName}
            </span>
            {isWinner ? (
              <Badge variant="frontier">
                <Trophy />
                Prompt Winner
              </Badge>
            ) : null}
          </div>
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            {result.modelId}
            {result.upstreamProviders.length
              ? ` · ${result.upstreamProviders.join(", ")}`
              : ""}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {result.cached ? (
            <Badge variant="outline" className="gap-1 font-mono text-[10px]">
              <Zap className="size-2.5" />
              CACHED
            </Badge>
          ) : null}
          {result.status === "running" ? (
            <Badge variant="live">Running…</Badge>
          ) : passed ? (
            <Badge variant="frontier">
              <CheckCircle2 />
              PASS · {formatPct(result.grade?.qualityScore)}
            </Badge>
          ) : (
            <Badge variant="destructive">
              <XCircle />
              FAIL · {formatPct(result.grade?.qualityScore ?? 0)}
            </Badge>
          )}
        </div>
      </div>

      {/* Metric strip */}
      <div className="flex flex-wrap items-center gap-4 border-b border-border bg-sidebar/60 px-4 py-2 font-mono text-[11px] text-muted-foreground tabular-nums">
        <span className="inline-flex items-center gap-1 text-foreground">
          <Coins className="size-3 text-muted-foreground" />
          {formatUsd(result.costUsd)}
        </span>
        <span className="inline-flex items-center gap-1">
          <Clock className="size-3" />
          {formatMs(result.latencyMs)}
          {result.ttftMs !== null ? ` (TTFT ${formatMs(result.ttftMs)})` : ""}
        </span>
        <span className="inline-flex items-center gap-1">
          <Wrench className="size-3" />
          {result.toolCalls.length} tools · {result.steps} steps
        </span>
        {result.usage.reasoningTokens ? (
          <span>{result.usage.reasoningTokens.toLocaleString()} reasoning tok</span>
        ) : null}
      </div>

      {/* Diagnostic callouts */}
      {hardFails.length > 0 || (result.grade?.missingIncludes.length ?? 0) > 0 || result.error ? (
        <div className="flex flex-col gap-1 border-b border-border bg-destructive-soft/50 px-4 py-2.5 text-xs text-destructive">
          {result.error ? (
            <p className="font-mono text-[11px]">Error: {result.error}</p>
          ) : null}
          {hardFails.length > 0 ? (
            <p className="inline-flex items-center gap-1.5 font-mono text-[11px]">
              <ShieldAlert className="size-3.5 shrink-0" />
              Gate fail: {hardFails.join(" · ")}
            </p>
          ) : null}
          {(result.grade?.missingIncludes.length ?? 0) > 0 ? (
            <p className="font-mono text-[11px]">
              Missing required: {result.grade?.missingIncludes.join(", ")}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Rendered Markdown answer */}
      <div className="max-h-[420px] overflow-y-auto px-4 py-3.5">
        {result.answer ? (
          <div className="eval-prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{result.answer}</ReactMarkdown>
          </div>
        ) : (
          <p className="text-xs italic text-muted-foreground">
            {result.status === "running"
              ? "Streaming model output…"
              : "No answer produced."}
          </p>
        )}
      </div>

      {/* Layer 1 Deterministic Assertion Breakdown */}
      {result.grade?.assertionResults && result.grade.assertionResults.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 border-t border-border bg-sidebar/20 px-4 py-2">
          {result.grade.assertionResults.map((a, idx) => (
            <Badge
              key={`${a.type}-${idx}`}
              variant={a.pass ? "frontier" : "destructive"}
              className="font-mono text-[10px]"
            >
              {a.pass ? "✓" : "✕"} {a.label}
              {a.detail ? ` (${a.detail})` : ""}
            </Badge>
          ))}
        </div>
      ) : null}

      {/* Binary LLM Judge rubric checks */}
      {result.grade?.judge && result.grade.judge.checks.length > 0 ? (
        <div className="border-t border-border bg-sidebar/40 px-4 py-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-foreground">
              Binary Rubric Judge ({result.grade.judge.passed}/{result.grade.judge.total})
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {result.grade.judge.modelId}
              {result.grade.judge.selfJudgeWarning ? " · same family" : ""}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            {result.grade.judge.checks.map((c) => (
              <div
                key={c.id}
                className="flex items-start gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-xs"
              >
                {c.pass ? (
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-frontier" />
                ) : (
                  <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                )}
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium text-foreground">{c.criterion}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {c.reasoning}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Human-in-the-Loop Grade, Star Highlight & Axial Failure Taxonomy */}
      <div className="border-t border-border bg-sidebar/30 px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              Human Verdict:
            </span>
            <button
              type="button"
              onClick={() =>
                onSaveReview({ highlighted: !humanReview?.highlighted })
              }
              title="Highlight / star gold example (used in DPO export)"
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer",
                humanReview?.highlighted
                  ? "border-amber-400 bg-amber-100 text-amber-800"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <Star
                className={cn(
                  "size-3",
                  humanReview?.highlighted && "fill-amber-500",
                )}
              />
              Star
            </button>
            <button
              type="button"
              onClick={() => toggleVerdict("pass")}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer",
                humanReview?.verdict === "pass"
                  ? "border-frontier bg-frontier-soft text-frontier"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <ThumbsUp className="size-3" />
              Pass
            </button>
            <button
              type="button"
              onClick={() => toggleVerdict("fail")}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer",
                humanReview?.verdict === "fail"
                  ? "border-destructive bg-destructive-soft text-destructive"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <ThumbsDown className="size-3" />
              Fail
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowErrorTags((v) => !v)}
            className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline cursor-pointer"
          >
            {showErrorTags
              ? "Hide tags"
              : humanReview?.failureTags.length
                ? `${humanReview.failureTags.length} tag(s)`
                : "Tag failure / note"}
          </button>
        </div>

        {showErrorTags ? (
          <div className="mt-2.5 flex flex-col gap-2">
            <div className="flex flex-wrap gap-1">
              {FAILURE_TAXONOMY_PRESETS.map((tag) => {
                const active = humanReview?.failureTags.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      "rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors cursor-pointer",
                      active
                        ? "border-destructive bg-destructive-soft text-destructive font-medium"
                        : "border-border bg-card text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tag}
                  </button>
                )
              })}
            </div>
            <div className="flex items-center gap-1.5">
              <Input
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Optional error analysis note…"
                className="h-7 text-[11px]"
              />
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() =>
                  onSaveReview({
                    verdict: humanReview?.verdict ?? (passed ? "pass" : "fail"),
                    failureTags: humanReview?.failureTags ?? [],
                    notes: noteDraft,
                  })
                }
              >
                Save Note
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Collapsible tool trajectory */}
      {result.toolCalls.length > 0 ? (
        <div className="border-t border-border px-4 py-2">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-1.5 text-[11px] text-muted-foreground"
            onClick={() => setShowTools((v) => !v)}
          >
            {showTools ? (
              <ChevronDown data-icon="inline-start" />
            ) : (
              <ChevronRight data-icon="inline-start" />
            )}
            Tool trajectory ({result.toolCalls.length})
          </Button>
          {showTools ? (
            <div className="mt-2 flex flex-col gap-1.5 pb-1">
              {result.toolCalls.map((call, idx) => (
                <div
                  key={`${call.step}-${call.toolName}-${idx}`}
                  className="rounded-lg border border-border bg-sidebar/60 px-2.5 py-1.5 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      #{call.step} {call.toolName}
                    </span>
                    <span className={call.ok ? "text-frontier" : "text-destructive"}>
                      {call.ok ? "ok" : call.error || "error"}
                      {call.durationMs ? ` · ${call.durationMs}ms` : ""}
                    </span>
                  </div>
                  {call.input ? (
                    <pre className="mt-1 max-h-20 overflow-auto text-[10px] text-muted-foreground">
                      {JSON.stringify(call.input)}
                    </pre>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function AnswerDrawer({
  open,
  onOpenChange,
  race,
  datasetItems,
  initialScenarioFilter,
  initialVariantFilter,
  initialItemId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  race: RaceRun | null
  datasetItems: DatasetItem[]
  initialScenarioFilter?: string | null
  initialVariantFilter?: string | null
  initialItemId?: string | null
}) {
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  useEffect(() => {
    if (initialItemId) setSelectedItemId(initialItemId)
  }, [initialItemId])
  const reviewsQuery = useRaceReviews(race?.id ?? null)
  const upsertReview = useOptimisticUpsertReview(race?.id ?? null)

  const reviewByResultId = useMemo(
    () => new Map((reviewsQuery.data?.reviews ?? []).map((r) => [r.resultId, r])),
    [reviewsQuery.data?.reviews],
  )
  const calibration = reviewsQuery.data?.calibration ?? null

  const filteredItemIds = useMemo(() => {
    if (!race) return []
    const itemMap = new Map(datasetItems.map((i) => [i.id, i]))
    return race.itemIds.filter((id) => {
      if (!initialScenarioFilter) return true
      const item = itemMap.get(id)
      const fromResult = race.results.find((r) => r.itemId === id)
      return (item?.scenarioType ?? fromResult?.scenarioType) === initialScenarioFilter
    })
  }, [race, datasetItems, initialScenarioFilter])

  const activeItemId =
    selectedItemId && filteredItemIds.includes(selectedItemId)
      ? selectedItemId
      : (filteredItemIds[0] ?? null)

  const activeDatasetItem = datasetItems.find((i) => i.id === activeItemId) ?? null

  const itemResults = useMemo(() => {
    if (!race || !activeItemId) return []
    return race.results
      .filter(
        (r) =>
          r.itemId === activeItemId &&
          r.trial === 1 &&
          (!initialVariantFilter || r.variantId === initialVariantFilter),
      )
      .sort((a, b) => {
        const aPass = a.grade?.passed ? 1 : 0
        const bPass = b.grade?.passed ? 1 : 0
        if (bPass !== aPass) return bPass - aPass
        const qDiff = (b.grade?.qualityScore ?? 0) - (a.grade?.qualityScore ?? 0)
        if (qDiff !== 0) return qDiff
        return (a.costUsd ?? Infinity) - (b.costUsd ?? Infinity)
      })
  }, [race, activeItemId, initialVariantFilter])

  const promptWinnerId =
    itemResults[0]?.grade?.passed ? itemResults[0].id : null

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <SheetTitle>
              Side-by-Side Answer &amp; Calibration Inspector
              {initialScenarioFilter ? ` · ${initialScenarioFilter}` : ""}
            </SheetTitle>
            {calibration && calibration.totalReviewed > 0 ? (
              <Badge
                variant={
                  calibration.cohensKappa !== null && calibration.cohensKappa >= 0.65
                    ? "frontier"
                    : "warning"
                }
                className="font-mono text-[10px]"
              >
                Human-Judge κ={calibration.cohensKappa ?? "—"} (
                {calibration.totalReviewed} graded ·{" "}
                {calibration.agreementRate !== null
                  ? `${Math.round(calibration.agreementRate * 100)}% agree`
                  : "—"}
                )
              </Badge>
            ) : null}
          </div>
          <SheetDescription>
            Compare rendered answers, grade Pass/Fail to calibrate your LLM judge (Cohen&apos;s κ), and tag failure modes.
          </SheetDescription>
        </SheetHeader>

        {!race || filteredItemIds.length === 0 ? (
          <div className="p-6 text-xs text-muted-foreground">
            Run a race first to inspect prompts and side-by-side model answers.
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Prompt selector strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-border bg-sidebar/60 px-6 py-2.5">
              {filteredItemIds.map((id) => {
                const active = id === activeItemId
                const itemRes = race.results.filter(
                  (r) => r.itemId === id && r.trial === 1,
                )
                const passCount = itemRes.filter((r) => r.grade?.passed).length
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSelectedItemId(id)}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs transition-colors cursor-pointer",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-foreground hover:bg-accent",
                    )}
                  >
                    <span>{id}</span>
                    <span
                      className={cn(
                        "text-[10px]",
                        active ? "text-primary-foreground/75" : "text-muted-foreground",
                      )}
                    >
                      {passCount}/{itemRes.length}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              <div className="flex flex-col gap-5">
                {/* Prompt card */}
                <div className="rounded-xl border border-border bg-sidebar/50 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="font-mono">
                      {activeItemId}
                    </Badge>
                    {activeDatasetItem ? (
                      <>
                        <Badge variant="secondary" className="capitalize">
                          {activeDatasetItem.scenarioType}
                        </Badge>
                        <Badge variant="outline">{activeDatasetItem.area}</Badge>
                      </>
                    ) : null}
                    {itemResults[0]?.grade?.passed ? (
                      <Badge variant="frontier">
                        <Trophy />
                        Winner: {itemResults[0].variantName}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-2.5 text-sm font-medium leading-relaxed text-foreground">
                    {activeDatasetItem?.prompt ?? itemResults[0]?.prompt}
                  </p>
                  {activeDatasetItem &&
                  (activeDatasetItem.mustInclude.length > 0 ||
                    activeDatasetItem.mustNotInclude.length > 0) ? (
                    <>
                      <Separator className="my-3" />
                      <div className="flex flex-wrap gap-2 text-[11px]">
                        {activeDatasetItem.mustInclude.map((m) => (
                          <Badge key={m} variant="frontier" className="font-mono">
                            must: {m}
                          </Badge>
                        ))}
                        {activeDatasetItem.mustNotInclude.map((m) => (
                          <Badge key={m} variant="destructive" className="font-mono">
                            trap: {m}
                          </Badge>
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>

                {/* Side-by-side answer cards */}
                <div
                  className={cn(
                    "grid gap-4",
                    itemResults.length > 1 ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1",
                  )}
                >
                  {itemResults.map((result) => (
                    <ResultAnswerCard
                      key={result.id}
                      result={result}
                      isWinner={result.id === promptWinnerId}
                      humanReview={reviewByResultId.get(result.id) ?? null}
                      onSaveReview={(body) =>
                        upsertReview.mutate({
                          resultId: result.id,
                          ...body,
                        })
                      }
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
