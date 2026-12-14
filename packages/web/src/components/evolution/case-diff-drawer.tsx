import { useState } from "react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  DollarSign,
  GitCommitHorizontal,
  Wrench,
  XCircle,
} from "lucide-react"

import type { EvolutionCaseDiff, RaceItemResult } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { cn, formatMs, formatPct, formatUsd } from "@/lib/utils"

function SideCard({
  label,
  commitLabel,
  result,
  renderMode,
}: {
  label: "Before (Base A)" | "After (Head B)"
  commitLabel: string
  result: RaceItemResult
  renderMode: "markdown" | "plain"
}) {
  const passed = Boolean(result.grade?.passed)
  const hardFails = result.grade?.hardGateFailures ?? []
  const missingIncludes = result.grade?.missingIncludes ?? []
  const judgeChecks = result.grade?.judge?.checks ?? []

  return (
    <div
      className={cn(
        "flex flex-col rounded-xl border bg-card",
        passed ? "border-frontier-border/80" : "border-destructive-border/80",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-[10px]">
            {label}
          </Badge>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-foreground">
            <GitCommitHorizontal className="size-3 text-muted-foreground" />
            {commitLabel}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={passed ? "frontier" : "destructive"} className="text-[10px]">
            {passed ? (
              <CheckCircle2 className="mr-1 size-3" />
            ) : (
              <XCircle className="mr-1 size-3" />
            )}
            {passed ? "Pass" : "Fail"} · {formatPct(result.grade?.qualityScore ?? 0)}
          </Badge>
        </div>
      </div>

      {/* Telemetry & Tools */}
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-sidebar/40 px-4 py-2 font-mono text-[11px] text-muted-foreground tabular-nums">
        <span className="truncate font-sans text-xs font-medium text-foreground">
          {result.variantName}
        </span>
        <span className="inline-flex items-center gap-1">
          <Clock className="size-3" />
          {formatMs(result.latencyMs)}
        </span>
        <span className="inline-flex items-center gap-1">
          <DollarSign className="size-3" />
          {formatUsd(result.costUsd)}
        </span>
        <span className="inline-flex items-center gap-1">
          <Wrench className="size-3" />
          {result.toolCalls.length} tool call{result.toolCalls.length === 1 ? "" : "s"}
        </span>
      </div>

      {/* Tool Call Sequence */}
      {result.toolCalls.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2">
          {result.toolCalls.map((tc, i) => (
            <span
              key={`${tc.toolName}-${i}`}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px]",
                tc.ok
                  ? "border-border bg-sidebar text-foreground"
                  : "border-destructive-border bg-destructive-soft text-destructive",
              )}
            >
              #{tc.step} {tc.toolName}
              {tc.durationMs ? ` (${tc.durationMs}ms)` : ""}
            </span>
          ))}
        </div>
      ) : null}

      {/* Answer Content */}
      <div className="max-h-[420px] overflow-y-auto px-4 py-3.5 text-xs leading-relaxed text-foreground">
        {result.error && !result.answer ? (
          <div className="rounded-lg border border-destructive-border bg-destructive-soft/40 p-3 font-mono text-[11px] text-destructive">
            {result.error}
          </div>
        ) : renderMode === "markdown" ? (
          <div className="prose prose-xs max-w-none dark:prose-invert">
            <Markdown remarkPlugins={[remarkGfm]}>
              {result.answer || "_Empty response_"}
            </Markdown>
          </div>
        ) : (
          <pre className="whitespace-pre-wrap font-mono text-[11px] text-foreground/90">
            {result.answer || "(empty)"}
          </pre>
        )}
      </div>

      {/* Grading Diagnostics */}
      {(hardFails.length > 0 ||
        missingIncludes.length > 0 ||
        judgeChecks.length > 0) ? (
        <div className="flex flex-col gap-1.5 border-t border-border bg-sidebar/50 px-4 py-3 text-[11px]">
          {hardFails.map((f, i) => (
            <div key={i} className="flex items-start gap-1.5 text-destructive">
              <XCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{f}</span>
            </div>
          ))}
          {missingIncludes.length > 0 ? (
            <div className="text-muted-foreground">
              Missing required tokens:{" "}
              <span className="font-mono text-foreground">
                {missingIncludes.join(", ")}
              </span>
            </div>
          ) : null}
          {judgeChecks.length > 0 ? (
            <div className="mt-1 flex flex-col gap-1">
              {judgeChecks.map((jc) => (
                <div key={jc.id} className="flex items-start gap-1.5">
                  {jc.pass ? (
                    <CheckCircle2 className="mt-0.5 size-3 shrink-0 text-frontier" />
                  ) : (
                    <XCircle className="mt-0.5 size-3 shrink-0 text-destructive" />
                  )}
                  <span className="text-foreground/90">
                    {jc.criterion}
                    {jc.reasoning ? (
                      <span className="text-muted-foreground"> — {jc.reasoning}</span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function CaseDiffDrawer({
  open,
  onOpenChange,
  item,
  baseCommitLabel,
  headCommitLabel,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: EvolutionCaseDiff | null
  baseCommitLabel: string
  headCommitLabel: string
}) {
  const [renderMode, setRenderMode] = useState<"markdown" | "plain">("markdown")

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl"
      >
        <SheetHeader className="border-b border-border px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle className="text-base font-semibold tracking-tight">
                Before vs. After Diff · {item?.itemId ?? ""}
              </SheetTitle>
              {item ? (
                <Badge
                  variant={
                    item.outcome === "fixed" || item.outcome === "improved"
                      ? "frontier"
                      : item.outcome === "regressed" || item.outcome === "degraded"
                        ? "destructive"
                        : "secondary"
                  }
                  className="uppercase text-[10px]"
                >
                  {item.outcome}
                </Badge>
              ) : null}
              {item?.toolsChanged ? (
                <Badge variant="warning" className="text-[10px]">
                  Tool trace changed
                </Badge>
              ) : null}
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-border bg-sidebar p-0.5">
              {(["markdown", "plain"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setRenderMode(m)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-medium capitalize cursor-pointer",
                    renderMode === m
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <SheetDescription className="flex items-center gap-2 font-mono text-[11px]">
            <span>{baseCommitLabel}</span>
            <ArrowRight className="size-3" />
            <span>{headCommitLabel}</span>
            {item ? (
              <span className="ml-2 text-muted-foreground">
                · {item.scenarioType} · {item.area}
              </span>
            ) : null}
          </SheetDescription>
        </SheetHeader>

        {item ? (
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
            {/* Prompt Box */}
            <div className="rounded-xl border border-border bg-sidebar/60 px-4 py-3">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Test Question
              </span>
              <p className="mt-1 text-xs leading-relaxed text-foreground">
                {item.prompt}
              </p>
            </div>

            {/* Paired Delta Strip */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border bg-card px-3.5 py-2.5">
                <span className="text-[10px] font-medium uppercase text-muted-foreground">
                  Quality
                </span>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-xs tabular-nums">
                  <span>{formatPct(item.beforeQuality)}</span>
                  <ArrowRight className="size-3 text-muted-foreground" />
                  <span
                    className={cn(
                      "font-semibold",
                      item.qualityDelta > 0
                        ? "text-frontier"
                        : item.qualityDelta < 0
                          ? "text-destructive"
                          : "text-foreground",
                    )}
                  >
                    {formatPct(item.afterQuality)}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card px-3.5 py-2.5">
                <span className="text-[10px] font-medium uppercase text-muted-foreground">
                  Latency
                </span>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-xs tabular-nums">
                  <span>{formatMs(item.beforeLatencyMs)}</span>
                  <ArrowRight className="size-3 text-muted-foreground" />
                  <span
                    className={cn(
                      "font-semibold",
                      item.latencyDeltaMs < -100
                        ? "text-frontier"
                        : item.latencyDeltaMs > 300
                          ? "text-destructive"
                          : "text-foreground",
                    )}
                  >
                    {formatMs(item.afterLatencyMs)}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card px-3.5 py-2.5">
                <span className="text-[10px] font-medium uppercase text-muted-foreground">
                  Cost
                </span>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-xs tabular-nums">
                  <span>{formatUsd(item.beforeCostUsd)}</span>
                  <ArrowRight className="size-3 text-muted-foreground" />
                  <span className="font-semibold text-foreground">
                    {formatUsd(item.afterCostUsd)}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card px-3.5 py-2.5">
                <span className="text-[10px] font-medium uppercase text-muted-foreground">
                  Tool Calls
                </span>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-xs tabular-nums">
                  <span>{item.beforeTools.length}</span>
                  <ArrowRight className="size-3 text-muted-foreground" />
                  <span className="font-semibold text-foreground">
                    {item.afterTools.length}
                  </span>
                </div>
              </div>
            </div>

            {/* Side-by-Side Before & After Cards */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <SideCard
                label="Before (Base A)"
                commitLabel={baseCommitLabel}
                result={item.before}
                renderMode={renderMode}
              />
              <SideCard
                label="After (Head B)"
                commitLabel={headCommitLabel}
                result={item.after}
                renderMode={renderMode}
              />
            </div>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
