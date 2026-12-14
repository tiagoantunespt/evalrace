import { useState } from "react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  Check,
  CheckCircle2,
  Clock,
  FileCode2,
  FileText,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react"

import type { ConfigProposal } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  useApproveProposal,
  useProposals,
  useRejectProposal,
} from "@/hooks/use-evalrace"
import { cn } from "@/lib/utils"

const KIND_LABELS: Record<ConfigProposal["kind"], string> = {
  plan: "Bundled Evaluation Plan",
  onboarding: "Onboarding",
  config: "Guardrails & Config",
  dataset: "Markdown Eval Suite",
  racers: "OpenRouter Racers",
  plans: "SaaS Plan Tiers",
  rubric: "Global Rubric (.md)",
}

export function ApprovalsStudio() {
  const proposalsQuery = useProposals()
  const approve = useApproveProposal()
  const reject = useRejectProposal()

  const proposals = proposalsQuery.data?.proposals ?? []
  const pending = proposals.filter((p) => p.status === "pending")
  const history = proposals.filter((p) => p.status !== "pending")

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [showRawJson, setShowRawJson] = useState(false)

  const activeProposal =
    proposals.find((p) => p.id === selectedId) ??
    pending[0] ??
    history[0] ??
    null

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:gap-8 sm:px-10 sm:py-10 studio-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
              Approvals
            </h2>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {pending.length} pending
            </span>
          </div>
          <p className="max-w-xl text-[13.5px] text-muted-foreground">
            Proposals staged by your coding agent appear here first. Nothing writes to{" "}
            <code className="font-mono text-xs text-foreground">
              .evalrace/
            </code>{" "}
            until you approve.
          </p>
        </div>
      </div>

      {proposals.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <CheckCircle2 className="size-8 text-muted-foreground/40" />
            <p className="text-sm font-medium text-foreground">
              No staged proposals yet
            </p>
            <p className="max-w-md text-xs text-muted-foreground">
              Connect your coding harness in{" "}
              <span className="font-medium text-foreground">
                Harness &amp; Onboard
              </span>{" "}
              and ask it to propose Markdown eval cases, OpenRouter racers, or SaaS
              plan tiers. Every proposal will appear here for review.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Queue */}
          <div className="flex flex-col gap-4 lg:col-span-4">
            {pending.length > 0 ? (
              <div className="flex flex-col gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Pending Review ({pending.length})
                </span>
                {pending.map((p) => (
                  <ProposalQueueCard
                    key={p.id}
                    proposal={p}
                    active={activeProposal?.id === p.id}
                    onSelect={() => {
                      setSelectedId(p.id)
                      setRejectReason("")
                    }}
                  />
                ))}
              </div>
            ) : null}

            {history.length > 0 ? (
              <div className="flex flex-col gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Reviewed History ({history.length})
                </span>
                {history.map((p) => (
                  <ProposalQueueCard
                    key={p.id}
                    proposal={p}
                    active={activeProposal?.id === p.id}
                    onSelect={() => {
                      setSelectedId(p.id)
                      setRejectReason("")
                    }}
                  />
                ))}
              </div>
            ) : null}
          </div>

          {/* Right Inspection Pane */}
          <div className="lg:col-span-8">
            {activeProposal ? (
              <Card>
                <CardHeader className="border-b border-border pb-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="text-[10px]">
                          {KIND_LABELS[activeProposal.kind]}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px]">
                          {activeProposal.source}
                        </Badge>
                        <StatusPill status={activeProposal.status} />
                      </div>
                      <CardTitle className="mt-1 text-sm">
                        {activeProposal.title}
                      </CardTitle>
                      {activeProposal.summary ? (
                        <CardDescription className="text-xs">
                          {activeProposal.summary}
                        </CardDescription>
                      ) : null}
                    </div>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setShowRawJson((v) => !v)}
                    >
                      <FileCode2 data-icon="inline-start" />
                      {showRawJson ? "Markdown Preview" : "Inspect Raw JSON"}
                    </Button>
                  </div>

                  {/* Target files list */}
                  {activeProposal.targetFiles.length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        Files to write:
                      </span>
                      {activeProposal.targetFiles.slice(0, 6).map((file) => (
                        <span
                          key={file}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-sidebar px-2 py-0.5 font-mono text-[10px] text-foreground"
                        >
                          <FileText className="size-2.5 text-muted-foreground" />
                          {file}
                        </span>
                      ))}
                      {activeProposal.targetFiles.length > 6 ? (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          +{activeProposal.targetFiles.length - 6} more
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </CardHeader>

                <CardContent className="flex flex-col gap-4 pt-4">
                  {/* Preview surface */}
                  <div className="max-h-[460px] overflow-y-auto rounded-xl border border-border bg-sidebar/50 p-4">
                    {showRawJson ? (
                      <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-foreground">
                        {JSON.stringify(activeProposal.payload, null, 2)}
                      </pre>
                    ) : (
                      <div className="eval-prose text-xs">
                        <Markdown remarkPlugins={[remarkGfm]}>
                          {activeProposal.markdownPreview ||
                            "```json\n" +
                              JSON.stringify(activeProposal.payload, null, 2) +
                              "\n```"}
                        </Markdown>
                      </div>
                    )}
                  </div>

                  {activeProposal.rejectionReason ? (
                    <div className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                      <span className="font-semibold">Rejection feedback: </span>
                      {activeProposal.rejectionReason}
                    </div>
                  ) : null}

                  {/* Human Approve / Reject Controls */}
                  {activeProposal.status === "pending" ? (
                    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          onClick={() => approve.mutate(activeProposal.id)}
                          disabled={approve.isPending}
                        >
                          <Check data-icon="inline-start" />
                          Approve &amp; Write Files
                        </Button>
                        <div className="flex flex-1 items-center gap-2">
                          <Input
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Optional rejection note for harness (e.g. add abstention/edge-case tests, lower cost cap)…"
                            className="h-8 text-xs"
                          />
                          <Button
                            variant="outline"
                            onClick={() =>
                              reject.mutate({
                                id: activeProposal.id,
                                reason: rejectReason || undefined,
                              })
                            }
                            disabled={reject.isPending}
                          >
                            <X data-icon="inline-start" />
                            Reject
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}

function ProposalQueueCard({
  proposal,
  active,
  onSelect,
}: {
  proposal: ConfigProposal
  active: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full flex-col gap-1.5 rounded-xl border p-3 text-left transition-all cursor-pointer",
        active
          ? "border-primary bg-card shadow-2xs"
          : "border-border bg-card hover:bg-sidebar",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          {KIND_LABELS[proposal.kind]}
        </span>
        <StatusPill status={proposal.status} />
      </div>
      <span className="line-clamp-2 text-xs font-semibold text-foreground">
        {proposal.title}
      </span>
      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <span>{proposal.source}</span>
        <span className="font-mono tabular-nums">
          {proposal.targetFiles.length} file
          {proposal.targetFiles.length === 1 ? "" : "s"}
        </span>
      </div>
    </button>
  )
}

function StatusPill({ status }: { status: ConfigProposal["status"] }) {
  if (status === "approved") {
    return (
      <Badge variant="frontier" className="gap-1 text-[10px]">
        <CheckCircle2 className="size-2.5" />
        Approved
      </Badge>
    )
  }
  if (status === "rejected") {
    return (
      <Badge variant="destructive" className="gap-1 text-[10px]">
        <XCircle className="size-2.5" />
        Rejected
      </Badge>
    )
  }
  return (
    <Badge variant="warning" className="gap-1 text-[10px]">
      <Clock className="size-2.5" />
      Pending
    </Badge>
  )
}
