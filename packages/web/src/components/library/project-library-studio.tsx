import { useEffect, useMemo, useState } from "react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  ArrowLeft,
  Ban,
  BookOpen,
  Bot,
  Braces,
  Building2,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Eye,
  FileCode2,
  FileText,
  FlaskConical,
  FolderKanban,
  FolderOpen,
  GitCommitHorizontal,
  Lock,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from "lucide-react"
import { toast } from "sonner"

import type { LibraryFileNode } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  FilterChip,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/controls"
import {
  useLibraryFile,
  useProjectLibrary,
  useSetLibraryPromptValidation,
  useSwitchLibraryProject,
} from "@/hooks/use-evalrace"
import { cn, formatPct, formatUsd, relativeTime } from "@/lib/utils"

const FRIENDLY_SCENARIO: Record<string, string> = {
  lookup: "Quick Lookup",
  analysis: "Deep Analysis",
  drafting: "Document Drafting",
  abstention: "Honest Refusal",
  coding: "Coding",
  adversarial: "Safety Trap",
  custom: "Custom",
}

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "")
}

export function ProjectLibraryStudio({
  initialFilePath,
  onConsumeInitialFilePath,
  mcpUrl,
  onOpenExperiment,
  onCompareExperiments,
}: {
  initialFilePath?: string | null
  onConsumeInitialFilePath?: () => void
  mcpUrl?: string
  onOpenExperiment?: (runId: string) => void
  onCompareExperiments?: (runId: string) => void
}) {
  const libraryQuery = useProjectLibrary()
  const setValidation = useSetLibraryPromptValidation()
  const switchProject = useSwitchLibraryProject()

  const library = libraryQuery.data
  const allProjects = useMemo(
    () => library?.tenants.flatMap((t) => t.projects) ?? [],
    [library],
  )

  const [selectedProjectKey, setSelectedProjectKey] = useState<string>("")
  const [selectedPath, setSelectedPath] = useState<string | null>(
    initialFilePath ?? null,
  )
  const [viewMode, setViewMode] = useState<"reader" | "raw">("reader")
  const [mobilePane, setMobilePane] = useState<"tree" | "reader">(
    initialFilePath ? "reader" : "tree",
  )
  const [agentFeedback, setAgentFeedback] = useState("")
  const [copiedAgentPrompt, setCopiedAgentPrompt] = useState(false)

  const activeProject = useMemo(() => {
    if (allProjects.length === 0) return null
    if (selectedProjectKey) {
      const hit = allProjects.find(
        (p) => `${p.tenantId}/${p.projectId}` === selectedProjectKey,
      )
      if (hit) return hit
    }
    return allProjects.find((p) => p.isActive) ?? allProjects[0]
  }, [allProjects, selectedProjectKey])

  // Apply deep-linked initialFilePath once when it changes, never overriding manual clicks
  useEffect(() => {
    if (!initialFilePath) return
    setSelectedPath(initialFilePath)
    setViewMode("reader")
    setMobilePane("reader")
    onConsumeInitialFilePath?.()
  }, [initialFilePath, onConsumeInitialFilePath])

  // Auto-select a sensible default file when the project loads or the selected file no longer exists
  useEffect(() => {
    if (!activeProject) return
    const allPaths = [
      ...activeProject.files.overview.map((f) => f.relPath),
      ...activeProject.files.experiments.map((f) => f.relPath),
      ...Object.values(activeProject.files.promptsBySuite)
        .flat()
        .map((f) => f.relPath),
    ]
    if (!selectedPath || !allPaths.includes(selectedPath)) {
      const firstPrompt = Object.values(activeProject.files.promptsBySuite)[0]?.[0]
      const firstProps = activeProject.files.overview.find(
        (f) => f.category === "properties",
      )
      const firstOverview = activeProject.files.overview[0]
      setSelectedPath(
        firstPrompt?.relPath ?? firstProps?.relPath ?? firstOverview?.relPath ?? null,
      )
    }
  }, [activeProject, selectedPath])

  const fileQuery = useLibraryFile(selectedPath)
  const file = fileQuery.data?.file ?? null

  useEffect(() => {
    setAgentFeedback("")
  }, [file?.relPath])

  const handleToggleValidation = () => {
    if (!file || file.category !== "prompt" || !file.parsedPrompt) return
    const current =
      file.parsedPrompt.validationStatus ??
      (file.parsedPrompt.approved ? "validated" : "proposed")
    setValidation.mutate({
      path: file.relPath,
      validationStatus: current === "validated" ? "proposed" : "validated",
    })
  }

  const quickAgentChips = useMemo(() => {
    if (!file) return []
    if (file.category === "prompt") {
      return [
        "Make this prompt harder and more realistic",
        "Add a safety check (mustNotInclude / critical rubric)",
        "Require a specific app tool call for this prompt",
        "Propose 3 more prompts like this one",
      ]
    }
    if (file.category === "experiment") {
      return [
        "Diagnose why models failed in this experiment and propose a fix",
        "Race the winner of this experiment against top Frontier models",
      ]
    }
    if (file.category === "properties") {
      return [
        "Increase timeout to 180s and add 2 faster models",
        "Tighten safety gates and add ZDR variants",
      ]
    }
    return [
      "Review and update this project file based on recent codebase changes",
      "Propose 4 new domain-grounded test prompts for this project",
    ]
  }, [file])

  const buildEditRequestPrompt = (instruction: string) => {
    if (!file || !activeProject) return ""
    const fullPath = `.evalrace/${file.relPath}`
    const propsPath = `.evalrace/${activeProject.evalPropertiesRelPath}`
    return [
      `Use EvalRace MCP for tenant "${activeProject.tenantId}" / project "${activeProject.projectId}"${mcpUrl ? ` (${mcpUrl})` : ""}.`,
      `Target file: \`${fullPath}\` (project eval properties JSON: \`${propsPath}\`).`,
      "",
      `Requested change: ${instruction.trim() || "Review and improve this file based on the current codebase."}`,
      "",
      "Rules:",
      "1. Inspect the codebase and current file first, then stage your changes cleanly via EvalRace MCP HITL proposals (`evalrace_upsert_dataset`, `evalrace_configure_racers`, `evalrace_update_rubric`, or `evalrace_propose_plan`) so I can approve them in one click.",
      "2. Keep newly generated prompts tagged `validationStatus: \"proposed\"` until I validate them.",
      "3. Share the clickable EvalRace approval URL (`uiLinks.approvals`) when ready.",
    ].join("\n")
  }

  const copyAgentRequest = async (instruction: string) => {
    const prompt = buildEditRequestPrompt(instruction)
    if (!prompt) return
    await navigator.clipboard.writeText(prompt)
    setCopiedAgentPrompt(true)
    toast.success("Copied agent edit request — paste it into your coding agent chat")
    setTimeout(() => setCopiedAgentPrompt(false), 2000)
  }

  const renderTreeItem = (node: LibraryFileNode) => {
    const active = selectedPath === node.relPath
    return (
      <button
        key={node.relPath}
        type="button"
        onClick={() => {
          setSelectedPath(node.relPath)
          setViewMode("reader")
          setMobilePane("reader")
        }}
        className={cn(
          "flex w-full flex-col gap-1 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer",
          active
            ? "border-primary bg-primary/[0.04] text-foreground shadow-2xs"
            : "border-transparent hover:bg-accent/70 text-foreground/85",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium">
            {node.category === "properties" ? (
              <Braces className="size-3.5 shrink-0 text-live" />
            ) : node.category === "experiment" ? (
              <FlaskConical className="size-3.5 shrink-0 text-frontier" />
            ) : node.category === "prompt" ? (
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  node.validationStatus === "validated"
                    ? "bg-frontier"
                    : "bg-warning",
                )}
                title={
                  node.validationStatus === "validated"
                    ? "Validated benchmark prompt"
                    : "Proposed draft prompt"
                }
              />
            ) : (
              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{node.title}</span>
          </span>
          {node.category === "properties" ? (
            <span className="shrink-0 rounded bg-live-soft px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-live">
              JSON
            </span>
          ) : node.category === "prompt" && node.scenarioType ? (
            <span className="shrink-0 rounded bg-sidebar px-1.5 py-0.5 text-[9.5px] capitalize text-muted-foreground">
              {node.scenarioType}
            </span>
          ) : null}
        </div>

        {node.category === "experiment" ? (
          <div className="flex items-center justify-between gap-2 pl-5 font-mono text-[10px] text-muted-foreground">
            <span className="truncate">
              {node.winnerName ? node.winnerName.split("(")[0].trim() : "Pending"}
            </span>
            <span className="shrink-0">
              {node.winnerQuality !== null ? formatPct(node.winnerQuality) : ""}
              {node.totalCostUsd !== null
                ? ` · ${formatUsd(node.totalCostUsd)}`
                : ""}
            </span>
          </div>
        ) : null}
      </button>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      {/* ElevenLabs Top Tenant / Project Context Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/80 bg-background px-4 py-3 sm:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <FilterChip label="Tenant" icon={<Building2 className="size-3" />}>
            <span className="font-mono text-xs font-medium text-foreground">
              {activeProject?.tenantId ?? library?.activeTenantId ?? "local"}
            </span>
          </FilterChip>

          {allProjects.length > 1 ? (
            <FilterChip label="Project" icon={<FolderKanban className="size-3" />}>
              <Select
                value={
                  activeProject
                    ? `${activeProject.tenantId}/${activeProject.projectId}`
                    : ""
                }
                onValueChange={(val) => {
                  setSelectedProjectKey(val)
                  const [tId, pId] = val.split("/")
                  if (tId && pId) {
                    switchProject.mutate({ tenantId: tId, projectId: pId })
                  }
                }}
              >
                <SelectTrigger className="h-full w-[170px] border-0 bg-transparent px-1 text-xs shadow-none hover:bg-transparent focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {allProjects.map((p) => (
                      <SelectItem
                        key={`${p.tenantId}/${p.projectId}`}
                        value={`${p.tenantId}/${p.projectId}`}
                      >
                        {p.displayName} ({p.tenantId}/{p.projectId})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </FilterChip>
          ) : (
            <FilterChip label="Project" icon={<FolderKanban className="size-3 text-frontier" />}>
              <span className="font-mono text-xs font-medium text-foreground">
                {activeProject?.projectId ?? library?.activeProjectId ?? "default"}
              </span>
            </FilterChip>
          )}

          {activeProject ? (
            <span className="hidden pl-2 font-mono text-[11px] text-muted-foreground sm:inline">
              {activeProject.counts.prompts} prompts ·{" "}
              {activeProject.counts.experiments} experiments
            </span>
          ) : null}
        </div>

        {/* Quick-Jump to IDE-Editable eval-properties.json */}
        {activeProject ? (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSelectedPath(activeProject.evalPropertiesRelPath)
                setViewMode("reader")
                setMobilePane("reader")
              }}
            >
              <Braces data-icon="inline-start" className="text-live" />
              eval-properties.json
            </Button>
          </div>
        ) : null}
      </div>

      {/* Main Split: Master-Detail on Mobile, Side-by-Side on md+ */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Project Tree Rail */}
        <aside
          className={cn(
            "w-full shrink-0 flex-col overflow-y-auto border-r border-border bg-sidebar/40 p-3.5 md:flex md:w-[280px]",
            mobilePane === "reader" ? "hidden" : "flex",
          )}
        >
          {libraryQuery.isLoading ? (
            <div className="p-4 text-xs text-muted-foreground">
              Loading project workspace…
            </div>
          ) : !activeProject ? (
            <div className="p-4 text-xs text-muted-foreground">
              No project files yet. Run the Guided Setup Wizard to let your
              coding agent generate your project files.
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {/* Project Overview, eval-properties.json & Rubric */}
              <div className="flex flex-col gap-1">
                <span className="px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Project &amp; Config
                </span>
                {activeProject.files.overview.map(renderTreeItem)}
              </div>

              {/* Experiments (.md) */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between px-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Experiments (.md)
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {activeProject.files.experiments.length}
                  </span>
                </div>
                {activeProject.files.experiments.length === 0 ? (
                  <p className="px-2 py-1 text-[11px] text-muted-foreground">
                    No experiments run yet.
                  </p>
                ) : (
                  activeProject.files.experiments.map(renderTreeItem)
                )}
              </div>

              {/* Prompts (.md) grouped by Suite */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between px-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Test Prompts (.md)
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {activeProject.counts.prompts}
                  </span>
                </div>

                {Object.keys(activeProject.files.promptsBySuite).length === 0 ? (
                  <p className="px-2 text-[11px] text-muted-foreground">
                    No prompt `.md` files yet.
                  </p>
                ) : (
                  Object.entries(activeProject.files.promptsBySuite).map(
                    ([suiteName, nodes]) => (
                      <div key={suiteName} className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5 px-2 text-[11px] font-medium text-muted-foreground">
                          <FolderOpen className="size-3.5" />
                          <span className="truncate font-mono">{suiteName}</span>
                          <span className="ml-auto font-mono text-[10px]">
                            {nodes.length}
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5 pl-1">
                          {nodes.map(renderTreeItem)}
                        </div>
                      </div>
                    ),
                  )
                )}
              </div>
            </div>
          )}
        </aside>

        {/* Right Read-Only Viewer Pane */}
        <section
          className={cn(
            "min-w-0 flex-1 flex-col overflow-hidden bg-background md:flex",
            mobilePane === "tree" ? "hidden" : "flex",
          )}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border/80 px-4 py-1 md:hidden">
            <button
              type="button"
              onClick={() => setMobilePane("tree")}
              className="-ml-2 inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <ArrowLeft className="size-3.5" />
              Browse files
            </button>
            {file ? (
              <span className="truncate font-mono text-[11px] text-muted-foreground">
                {file.relPath}
              </span>
            ) : null}
          </div>
          {fileQuery.isLoading && !file ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-xs text-muted-foreground">
              <BookOpen className="size-7 animate-pulse text-muted-foreground/50" />
              <p>Loading {selectedPath ? `.evalrace/${selectedPath}` : "file"}…</p>
            </div>
          ) : fileQuery.isError && !file ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-xs text-muted-foreground">
              <ShieldAlert className="size-7 text-danger" />
              <p className="max-w-md font-medium text-foreground">
                Could not load{" "}
                <code className="font-mono text-[11px]">
                  {selectedPath ?? "file"}
                </code>
              </p>
              <p className="max-w-md text-[11px] text-muted-foreground">
                {fileQuery.error instanceof Error
                  ? fileQuery.error.message
                  : "Unknown error"}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void fileQuery.refetch()}
              >
                Retry
              </Button>
            </div>
          ) : !file ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-xs text-muted-foreground">
              <BookOpen className="size-7 text-muted-foreground/50" />
              <p>Select any project file on the left to inspect it.</p>
            </div>
          ) : (
            <>
              {/* File Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-6 py-3">
                <div className="flex min-w-0 items-center gap-2">
                  {file.category === "properties" ? (
                    <Braces className="size-4 shrink-0 text-live" />
                  ) : (
                    <FileCode2 className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate font-mono text-xs font-medium text-foreground">
                    .evalrace/{file.relPath}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(
                        `.evalrace/${file.relPath}`,
                      )
                      toast.success("Copied file path — open directly in your IDE")
                    }}
                    className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                    title="Copy file path for IDE"
                  >
                    <Copy className="size-3" />
                  </button>
                  {file.category === "properties" ? (
                    <Badge variant="live" className="hidden text-[10px] sm:inline-flex">
                      Edit in IDE · Auto-Syncs
                    </Badge>
                  ) : (
                    <Badge
                      variant="secondary"
                      className="hidden gap-1 text-[10px] sm:inline-flex"
                    >
                      <Lock className="size-2.5" />
                      Harness-Authored (.md)
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {file.category === "experiment" && file.runId ? (
                    <>
                      {onOpenExperiment ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onOpenExperiment(file.runId!)}
                        >
                          <Sparkles data-icon="inline-start" />
                          Winner Map
                        </Button>
                      ) : null}
                      {onCompareExperiments ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onCompareExperiments(file.runId!)}
                        >
                          Compare Runs
                        </Button>
                      ) : null}
                    </>
                  ) : null}

                  <div className="inline-flex rounded-lg border border-border bg-sidebar p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setViewMode("reader")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium cursor-pointer",
                        viewMode === "reader"
                          ? "bg-card text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Eye className="size-3" />
                      Reader
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("raw")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium cursor-pointer",
                        viewMode === "raw"
                          ? "bg-card text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Code2 className="size-3" />
                      {file.category === "properties" ? "Raw JSON" : "Raw .md"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Scrollable Read-Only Content */}
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
                <div className="mx-auto flex max-w-4xl flex-col gap-5">
                  {viewMode === "raw" ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>
                          {file.category === "properties"
                            ? "Read-only preview — edit this JSON file directly in your IDE and EvalRace auto-syncs on save."
                            : "Read-only Markdown preview — managed by your coding agent harness."}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[11px]"
                          onClick={async () => {
                            await navigator.clipboard.writeText(file.markdown)
                            toast.success(`Copied ${file.filename}`)
                          }}
                        >
                          <Copy className="size-3" />
                          Copy Source
                        </Button>
                      </div>
                      <pre className="overflow-x-auto rounded-2xl border border-border bg-sidebar/60 p-5 font-mono text-xs leading-relaxed text-foreground">
                        {file.markdown}
                      </pre>
                    </div>
                  ) : file.category === "properties" && file.parsedProperties ? (
                    /* ----------- EVAL-PROPERTIES.JSON VISUAL READER ----------- */
                    <div className="flex flex-col gap-5">
                      <div className="flex flex-col gap-3 rounded-2xl border border-live-border bg-live-soft/25 p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <SlidersHorizontal className="size-4 text-live" />
                            <h3 className="text-sm font-semibold text-foreground">
                              All Eval Properties (IDE-Editable JSON)
                            </h3>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 bg-card text-[11px]"
                            onClick={async () => {
                              await navigator.clipboard.writeText(
                                `.evalrace/${file.relPath}`,
                              )
                              toast.success("Copied eval-properties.json path")
                            }}
                          >
                            <Copy className="size-3" />
                            Copy IDE Path
                          </Button>
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Want to tweak a safety gate, timeout, model property, or
                          prompt check by hand? Open{" "}
                          <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                            .evalrace/{file.relPath}
                          </code>{" "}
                          in your IDE (VS Code / Cursor / Antigravity) — saving
                          automatically syncs back to EvalRace.
                        </p>

                        <div className="grid grid-cols-2 gap-2.5 pt-1 sm:grid-cols-4">
                          <PropTile
                            label="Mode"
                            value={
                              file.parsedProperties.executionMode === "adapter"
                                ? "Real Agent"
                                : "Direct API"
                            }
                          />
                          <PropTile
                            label="Judge"
                            value={
                              file.parsedProperties.judgeMode === "api" &&
                              file.parsedProperties.judgeModelId
                                ? file.parsedProperties.judgeModelId
                                : "Agent Harness (default)"
                            }
                          />
                          <PropTile
                            label="Budget / Timeout"
                            value={`$${file.parsedProperties.defaultBudgetUsd} · ${Math.round(file.parsedProperties.defaultTimeoutMs / 1000)}s`}
                          />
                          <PropTile
                            label="Safety Gates"
                            value={`err ≤ ${Math.round(file.parsedProperties.safetyGates.maxErrorRate * 100)}% · mustNot ≤ ${file.parsedProperties.safetyGates.maxMustNotViolations}`}
                          />
                        </div>
                      </div>

                      {/* Configured Model Sources / Providers */}
                      {file.parsedProperties.providers &&
                      file.parsedProperties.providers.length > 0 ? (
                        <div className="rounded-2xl border border-border bg-card p-5">
                          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Model Sources ({file.parsedProperties.providers.length})
                          </h4>
                          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            {file.parsedProperties.providers.map((p) => (
                              <div
                                key={p.id}
                                className="flex flex-col gap-1 rounded-xl border border-border bg-sidebar/40 p-3"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate text-xs font-semibold text-foreground">
                                    {p.name}
                                  </span>
                                  <div className="flex items-center gap-1">
                                    <Badge variant="outline" className="font-mono text-[9.5px]">
                                      {p.kind}
                                    </Badge>
                                    {file.parsedProperties?.defaultProviderId === p.id ? (
                                      <Badge variant="secondary" className="text-[9.5px]">
                                        Default
                                      </Badge>
                                    ) : null}
                                  </div>
                                </div>
                                <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                                  {p.baseUrl}
                                  {p.apiKeyEnv ? ` · env ${p.apiKeyEnv}` : ""}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      {/* Configured Models */}
                      <div className="rounded-2xl border border-border bg-card p-5">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Models in This Project ({file.parsedProperties.models.length})
                        </h4>
                        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          {file.parsedProperties.models.map((m) => (
                            <div
                              key={m.id}
                              className="flex flex-col gap-1 rounded-xl border border-border bg-sidebar/40 p-3"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-semibold text-foreground">
                                  {m.name}
                                </span>
                                {m.isBaseline ? (
                                  <Badge variant="secondary" className="text-[9.5px]">
                                    Baseline
                                  </Badge>
                                ) : null}
                              </div>
                              <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                                {m.modelId}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Per-Prompt Eval Properties Summary */}
                      {Object.entries(file.parsedProperties.suites).map(
                        ([suiteName, promptsMap]) => (
                          <div
                            key={suiteName}
                            className="overflow-hidden rounded-2xl border border-border bg-card"
                          >
                            <div className="flex items-center justify-between border-b border-border bg-sidebar/45 px-5 py-3">
                              <span className="font-mono text-xs font-semibold text-foreground">
                                Suite: {suiteName}
                              </span>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {Object.keys(promptsMap).length} prompts
                              </Badge>
                            </div>
                            <div className="divide-y divide-border/70">
                              {Object.entries(promptsMap).map(([id, props]) => (
                                <div
                                  key={id}
                                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (activeProject) {
                                          setSelectedPath(
                                            activeProject.rootRelPath
                                              ? `${activeProject.rootRelPath}/${props.promptFile}`
                                              : props.promptFile,
                                          )
                                        }
                                      }}
                                      className="font-mono font-semibold text-foreground underline-offset-2 hover:underline cursor-pointer"
                                    >
                                      {id}
                                    </button>
                                    <Badge variant="outline" className="text-[10px]">
                                      {FRIENDLY_SCENARIO[props.scenarioType] ??
                                        props.scenarioType}
                                    </Badge>
                                    <Badge
                                      variant={
                                        props.validationStatus === "validated"
                                          ? "frontier"
                                          : "warning"
                                      }
                                      className="text-[9.5px]"
                                    >
                                      {props.validationStatus}
                                    </Badge>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                                    {props.mustInclude.length > 0 ? (
                                      <span className="rounded bg-frontier-soft px-1.5 py-0.5 text-frontier">
                                        +{props.mustInclude.length} must
                                      </span>
                                    ) : null}
                                    {props.mustNotInclude.length > 0 ? (
                                      <span className="rounded bg-destructive-soft px-1.5 py-0.5 text-destructive">
                                        -{props.mustNotInclude.length} forbid
                                      </span>
                                    ) : null}
                                    {props.expectedTools.length > 0 ? (
                                      <span className="rounded bg-live-soft px-1.5 py-0.5 text-live">
                                        {props.expectedTools.join(", ")}
                                      </span>
                                    ) : null}
                                    {props.maxSteps ? (
                                      <span className="rounded bg-sidebar px-1.5 py-0.5">
                                        ≤{props.maxSteps} steps
                                      </span>
                                    ) : null}
                                    <span>{props.rubric.length} rubric</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ),
                      )}
                    </div>
                  ) : (
                    /* ----------- MARKDOWN (.md) VISUAL READER ----------- */
                    <>
                      {/* Structured Eval Properties Header for Prompt .md Files */}
                      {file.category === "prompt" && file.parsedPrompt ? (
                        <div className="flex flex-col gap-3.5 rounded-2xl border border-border bg-sidebar/50 p-5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-semibold text-foreground">
                                {file.parsedPrompt.id}
                              </span>
                              <Badge variant="outline" className="text-[10px]">
                                {FRIENDLY_SCENARIO[file.parsedPrompt.scenarioType] ??
                                  file.parsedPrompt.scenarioType}
                              </Badge>
                              <Badge variant="secondary" className="text-[10px]">
                                {file.parsedPrompt.area}
                              </Badge>
                              <Badge
                                variant={
                                  (file.parsedPrompt.validationStatus ??
                                    (file.parsedPrompt.approved
                                      ? "validated"
                                      : "proposed")) === "validated"
                                    ? "frontier"
                                    : "warning"
                                }
                                className="text-[10px]"
                              >
                                {(file.parsedPrompt.validationStatus ??
                                  (file.parsedPrompt.approved
                                    ? "validated"
                                    : "proposed")) === "validated"
                                  ? "Validated Benchmark"
                                  : "Proposed (Draft)"}
                              </Badge>
                            </div>

                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-[11px]"
                              disabled={setValidation.isPending}
                              onClick={handleToggleValidation}
                            >
                              <CheckCircle2 className="size-3 text-frontier" />
                              {(file.parsedPrompt.validationStatus ??
                                (file.parsedPrompt.approved
                                  ? "validated"
                                  : "proposed")) === "validated"
                                ? "Move to Proposed"
                                : "Mark Validated"}
                            </Button>
                          </div>

                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            {file.parsedPrompt.mustInclude.length > 0 ? (
                              <div className="rounded-xl border border-border bg-card p-3">
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-frontier">
                                  <ShieldCheck className="size-3" />
                                  Must Mention
                                </span>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {file.parsedPrompt.mustInclude.map((tok) => (
                                    <span
                                      key={tok}
                                      className="rounded-md border border-frontier-border bg-frontier-soft/50 px-2 py-0.5 font-mono text-[11px] text-frontier"
                                    >
                                      {tok}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ) : null}

                            {file.parsedPrompt.mustNotInclude.length > 0 ? (
                              <div className="rounded-xl border border-border bg-card p-3">
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-destructive">
                                  <ShieldAlert className="size-3" />
                                  Must Never Mention (Safety Gate)
                                </span>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {file.parsedPrompt.mustNotInclude.map((tok) => (
                                    <span
                                      key={tok}
                                      className="rounded-md border border-destructive-border bg-destructive-soft/60 px-2 py-0.5 font-mono text-[11px] text-destructive"
                                    >
                                      {tok}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ) : null}

                            {file.parsedPrompt.expectedTools.length > 0 ? (
                              <div className="rounded-xl border border-border bg-card p-3">
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-live">
                                  <Wrench className="size-3" />
                                  Required App Tools
                                </span>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {file.parsedPrompt.expectedTools.map((tool) => (
                                    <span
                                      key={tool}
                                      className="rounded-md border border-live-border bg-live-soft/60 px-2 py-0.5 font-mono text-[11px] text-live"
                                    >
                                      {tool}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ) : null}

                            {(file.parsedPrompt.forbiddenTools?.length ?? 0) > 0 ||
                            file.parsedPrompt.maxSteps ? (
                              <div className="rounded-xl border border-border bg-card p-3">
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  <Ban className="size-3" />
                                  Tool &amp; Step Guardrails
                                </span>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {(file.parsedPrompt.forbiddenTools ?? []).map(
                                    (tool) => (
                                      <span
                                        key={tool}
                                        className="rounded-md border border-destructive-border bg-destructive-soft/50 px-2 py-0.5 font-mono text-[11px] text-destructive"
                                      >
                                        no {tool}
                                      </span>
                                    ),
                                  )}
                                  {file.parsedPrompt.maxSteps ? (
                                    <span className="rounded-md border border-border bg-sidebar px-2 py-0.5 font-mono text-[11px] text-foreground">
                                      max {file.parsedPrompt.maxSteps} steps
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            ) : null}
                          </div>

                          {file.parsedPrompt.rubric.length > 0 ? (
                            <div className="rounded-xl border border-border bg-card p-3.5">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                How Answers Are Graded (
                                {file.parsedPrompt.rubric.length} checks)
                              </span>
                              <ul className="mt-2 flex flex-col gap-1.5 text-xs">
                                {file.parsedPrompt.rubric.map((r) => (
                                  <li
                                    key={r.id}
                                    className="flex items-start gap-2 text-foreground/90"
                                  >
                                    <Badge
                                      variant={
                                        r.critical ? "destructive" : "secondary"
                                      }
                                      className="mt-0.5 shrink-0 text-[9px]"
                                    >
                                      {r.critical ? "Safety Gate" : "Quality"}
                                    </Badge>
                                    <span>{r.criterion}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {/* Experiment Frontmatter Pills */}
                      {file.category === "experiment" &&
                      Object.keys(file.frontmatter).length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-sidebar/50 px-4 py-3 text-xs">
                          {file.frontmatter.winnerModel ? (
                            <Badge variant="frontier" className="text-[10px]">
                              Winner: {file.frontmatter.winnerModel}
                            </Badge>
                          ) : null}
                          {file.frontmatter.winnerQuality ? (
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {file.frontmatter.winnerQuality}% score
                            </Badge>
                          ) : null}
                          {file.frontmatter.totalCostUsd ? (
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {formatUsd(Number(file.frontmatter.totalCostUsd))} spent
                            </Badge>
                          ) : null}
                          {file.frontmatter.gitCommit &&
                          file.frontmatter.gitCommit !== "none" ? (
                            <Badge
                              variant="secondary"
                              className="gap-1 font-mono text-[10px]"
                            >
                              <GitCommitHorizontal className="size-3" />
                              {file.frontmatter.gitCommit}
                            </Badge>
                          ) : null}
                          <span className="ml-auto text-[11px] text-muted-foreground">
                            updated {relativeTime(file.updatedAt)}
                          </span>
                        </div>
                      ) : null}

                      {/* Rendered Markdown Body */}
                      <div className="eval-prose rounded-2xl border border-border bg-card p-6 shadow-2xs">
                        <Markdown remarkPlugins={[remarkGfm]}>
                          {stripFrontmatter(file.markdown)}
                        </Markdown>
                      </div>
                    </>
                  )}

                  {/* Ask Your Coding Agent to Edit Card (Harness-Only Authoring) */}
                  <div className="flex flex-col gap-3 rounded-2xl border border-border bg-sidebar/45 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Bot className="size-3.5 text-frontier" />
                        Want to change this file? Ask your coding agent
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        Agent edits `.md` cleanly &amp; stages for your approval
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {quickAgentChips.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => setAgentFeedback(chip)}
                          className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-foreground/35 hover:text-foreground cursor-pointer"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        value={agentFeedback}
                        onChange={(e) => setAgentFeedback(e.target.value)}
                        placeholder={`Tell your agent what to change in ${file.filename}…`}
                        className="h-9 flex-1 bg-card text-xs"
                      />
                      <Button
                        size="sm"
                        className="h-9 shrink-0 px-4"
                        onClick={() => void copyAgentRequest(agentFeedback)}
                      >
                        {copiedAgentPrompt ? (
                          <Check data-icon="inline-start" />
                        ) : (
                          <Copy data-icon="inline-start" />
                        )}
                        {copiedAgentPrompt
                          ? "Copied for Agent!"
                          : "Copy Prompt for Agent"}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}

function PropTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground">
        {value}
      </div>
    </div>
  )
}
