import { useEffect, useState } from "react"
import {
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  Database,
  Flag,
  FlaskConical,
  GitCompareArrows,
  Layers,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Plus,
  Settings,
  ShieldCheck,
} from "lucide-react"

import { ApprovalsStudio } from "@/components/approvals/approvals-studio"
import { DecisionBriefStudio } from "@/components/brief/decision-brief-studio"
import { DatasetStudio } from "@/components/datasets/dataset-studio"
import { EvolutionStudio } from "@/components/evolution/evolution-studio"
import { ExperimentsHub } from "@/components/experiments/experiments-hub"
import { ProjectLibraryStudio } from "@/components/library/project-library-studio"
import { GuidedWizard } from "@/components/onboarding/guided-wizard"
import { OnboardingHub } from "@/components/onboarding/onboarding-hub"
import { PlanTierStudio } from "@/components/plans/plan-tier-studio"
import { RaceStudio } from "@/components/race/race-studio"
import { RacersStudio } from "@/components/racers/racers-studio"
import { SettingsStudio } from "@/components/settings/settings-studio"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/controls"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import {
  useDatasetItems,
  useOptimisticPatchConfig,
  useRaces,
  useWorkspaceStatus,
} from "@/hooks/use-evalrace"
import { useLiveEvents } from "@/hooks/use-live-events"
import {
  buildStudioUrl,
  buildWizardUrl,
  useAppRouter,
  type StudioTab,
} from "@/lib/router"
import { cn, runMatchesAgent } from "@/lib/utils"

function handleSpaClick(
  e: React.MouseEvent<HTMLAnchorElement>,
  to: string,
  navigate: (url: string) => void,
  afterNavigate?: () => void,
) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
    return
  }
  e.preventDefault()
  navigate(to)
  afterNavigate?.()
}

const SIDEBAR_STORAGE_KEY = "evalrace:sidebar-collapsed"

function readInitialSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

export function App() {
  const { route, pathname, search, navigate } = useAppRouter()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    readInitialSidebarCollapsed,
  )

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0")
      } catch {
        // Ignore storage restrictions
      }
      return next
    })
  }

  // Keyboard shortcut: Cmd+B / Ctrl+B toggles desktop sidebar collapse
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "b") return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return
      }
      e.preventDefault()
      toggleSidebarCollapsed()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const statusQuery = useWorkspaceStatus()
  const racesQuery = useRaces()
  const status = statusQuery.data
  const workspaceAgents = status?.agents ?? []
  const [selectedAgentId, setSelectedAgentId] = useState<string>("all")

  // Reset selectedAgentId cleanly if the selected agent is removed
  useEffect(() => {
    if (
      selectedAgentId !== "all" &&
      workspaceAgents.length > 0 &&
      !workspaceAgents.some((a) => a.id === selectedAgentId)
    ) {
      setSelectedAgentId("all")
    }
  }, [selectedAgentId, workspaceAgents])

  const activeAgentObj =
    selectedAgentId !== "all"
      ? (workspaceAgents.find((a) => a.id === selectedAgentId) ?? null)
      : null
  const activeDatasetName =
    activeAgentObj?.datasetName &&
    status?.datasets.some((d) => d.name === activeAgentObj.datasetName)
      ? activeAgentObj.datasetName
      : (status?.config.activeDataset ?? "starter")
  const datasetQuery = useDatasetItems(activeDatasetName)
  const patchConfig = useOptimisticPatchConfig()

  const { connected: sseConnected, laneActivity, liveFeed } = useLiveEvents()

  // Close mobile drawer on route changes
  useEffect(() => {
    setMobileMenuOpen(false)
  }, [pathname, search])

  // Resolve bare "/" once races load: fresh repos go to /wizard/setup, existing repos to /overview.
  useEffect(() => {
    if (route.kind === "root" && !racesQuery.isLoading && racesQuery.data) {
      const hasRaces = racesQuery.data.races.length > 0
      navigate(hasRaces ? "/overview" : "/wizard/setup", { replace: true })
    }
  }, [route.kind, racesQuery.isLoading, racesQuery.data, navigate])

  const openNewEvaluation = () => {
    setMobileMenuOpen(false)
    navigate(buildWizardUrl(1, { fresh: true }))
  }

  const goStudio = (
    tab: StudioTab,
    opts?: {
      runId?: string | null
      compareMode?: boolean
      filePath?: string | null
      replace?: boolean
    },
  ) => {
    setMobileMenuOpen(false)
    navigate(buildStudioUrl(tab, opts), { replace: opts?.replace })
  }

  if (statusQuery.isError || racesQuery.isError) {
    const err = statusQuery.error ?? racesQuery.error
    return (
      <div className="flex h-dvh items-center justify-center bg-background p-6">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          <div className="flex size-11 items-center justify-center rounded-2xl border border-destructive-border bg-destructive-soft text-destructive">
            <Flag className="size-4" />
          </div>
          <div className="flex flex-col gap-1.5">
            <h1 className="font-display text-lg font-semibold text-foreground">
              EvalRace server unreachable
            </h1>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              {err instanceof Error
                ? err.message
                : "Make sure the local EvalRace server is running on 127.0.0.1."}
            </p>
          </div>
          <Button
            size="lg"
            onClick={() => {
              void statusQuery.refetch()
              void racesQuery.refetch()
            }}
          >
            Retry connection
          </Button>
        </div>
      </div>
    )
  }

  if (
    statusQuery.isLoading ||
    !status ||
    racesQuery.isLoading ||
    route.kind === "root"
  ) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3.5">
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
            <Flag className="size-4" />
          </div>
          <p className="text-xs font-medium text-muted-foreground">
            Loading workspace…
          </p>
        </div>
      </div>
    )
  }

  const { config, datasets, pendingProposalCount, responseCacheCount, plans } =
    status
  const enabledRacersCount = config.racers.filter((r) => r.enabled).length
  const datasetItems = datasetQuery.data?.items ?? []

  // ==================== WIZARD ROUTES (/wizard, /wizard/setup..decision) ====================
  if (route.kind === "wizard") {
    return (
      <GuidedWizard
        status={status}
        datasetItems={datasetItems}
        laneActivity={laneActivity}
        liveFeed={liveFeed}
        sseConnected={sseConnected}
        initialStep={route.step}
        initialAgentId={selectedAgentId}
        fresh={route.fresh}
        onStepChange={(nextStep) => {
          navigate(buildWizardUrl(nextStep))
        }}
        onEnterStudio={(nextTab, runId) => {
          goStudio(nextTab ?? "brief", { runId })
        }}
      />
    )
  }

  const tab: StudioTab = route.tab
  const activeRunId = route.runId
  const compareMode = Boolean(route.compareMode)
  const libraryFilePath = route.filePath ?? null

  const tenantSlug = (config.tenantId || "local").trim() || "local"
  const projectSlug =
    (config.projectId || config.projectName || "default")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "default"
  const allRaces = racesQuery.data?.races ?? []
  const scopedRaces = allRaces.filter((r) =>
    runMatchesAgent(r, selectedAgentId, workspaceAgents),
  )
  const raceCount = scopedRaces.length
  const hasMultiAgents = workspaceAgents.length >= 2
  const runningRace =
    allRaces.find(
      (r) => r.status === "running" || r.status === "awaiting_judge",
    ) ?? null
  const runningTotalSlots = runningRace?.results.length ?? 0
  const runningCompletedSlots =
    runningRace?.results.filter(
      (r) => r.status !== "queued" && r.status !== "running",
    ).length ?? 0
  const runningProgressPct =
    runningTotalSlots > 0
      ? Math.round((runningCompletedSlots / runningTotalSlots) * 100)
      : 0

  const primaryNav: Array<{
    id: StudioTab
    label: string
    icon: typeof Flag
    count?: string
    highlight?: boolean
  }> = [
    { id: "brief", label: "Overview", icon: Compass },
    {
      id: "experiments",
      label: "Experiments",
      icon: FlaskConical,
      count: raceCount > 0 ? String(raceCount) : undefined,
    },
    {
      id: "library",
      label: "Files",
      icon: BookOpen,
      count:
        datasetItems.length + raceCount > 0
          ? String(datasetItems.length + raceCount)
          : undefined,
    },
    {
      id: "plans",
      label: "Pricing",
      icon: Layers,
      count: plans?.length ? `${plans.length}` : undefined,
    },
    ...(pendingProposalCount > 0
      ? [
          {
            id: "approvals" as const,
            label: "Approvals",
            icon: ShieldCheck,
            count: String(pendingProposalCount),
            highlight: true,
          },
        ]
      : []),
  ]

  const workspaceNav: Array<{
    id: StudioTab
    label: string
    icon: typeof Flag
    count?: string
  }> = [
    { id: "race", label: "Live Arena", icon: Flag },
    {
      id: "evolution",
      label: "Evolution",
      icon: GitCompareArrows,
      count: raceCount >= 2 ? String(raceCount) : undefined,
    },
    ...(pendingProposalCount === 0
      ? [{ id: "approvals" as const, label: "Approvals", icon: ShieldCheck }]
      : []),
    {
      id: "datasets",
      label: "Questions",
      icon: Database,
      count: datasetItems.length > 0 ? String(datasetItems.length) : undefined,
    },
    {
      id: "racers",
      label: "Models",
      icon: Cpu,
      count: enabledRacersCount > 0 ? String(enabledRacersCount) : undefined,
    },
    {
      id: "onboarding",
      label: "Agent Setup",
      icon: PlugZap,
      count: config.onboarding.harnessConnectedAt ? "Live" : undefined,
    },
    { id: "settings", label: "Settings", icon: Settings },
  ]

  const allNav = [...primaryNav, ...workspaceNav]
  const currentTitle =
    allNav.find((item) => item.id === tab)?.label ?? "Overview"

  const isWorkspaceTabActive = workspaceNav.some((item) => item.id === tab)

  const renderSidebarBody = (inMobileDrawer: boolean) => {
    const collapsed = !inMobileDrawer && sidebarCollapsed
    return (
      <div className="flex h-full flex-col bg-sidebar">
        {/* Workspace Identity Header */}
        <div
          className={cn(
            "flex flex-col gap-3 pt-4 pb-3",
            collapsed ? "items-center px-2" : "px-3.5",
            inMobileDrawer && "pr-12",
          )}
        >
          <a
            href={buildStudioUrl("library")}
            onClick={(e) =>
              handleSpaClick(e, buildStudioUrl("library"), navigate, () =>
                setMobileMenuOpen(false),
              )
            }
            title={
              collapsed
                ? `${config.projectName} (${tenantSlug}/${projectSlug}) — Browse files`
                : "Browse project files"
            }
            aria-label={config.projectName}
            className={cn(
              "group flex items-center rounded-xl transition-colors hover:bg-accent/80 cursor-pointer",
              collapsed
                ? "size-10 justify-center p-0"
                : "w-full gap-2.5 px-2 py-1.5 text-left",
            )}
          >
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(15,15,20,0.14)]">
              <Flag className="size-3.5" />
            </div>
            {!collapsed ? (
              <div className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold tracking-tight text-foreground">
                  {config.projectName}
                </span>
                <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                  {tenantSlug}/{projectSlug}
                </span>
              </div>
            ) : null}
          </a>

          {/* Adaptive Multi-Agent Switcher (only shown when repo has 2+ agents) */}
          {hasMultiAgents ? (
            collapsed ? (
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                title={`Agent scope: ${activeAgentObj ? activeAgentObj.name : `All agents (${workspaceAgents.length})`} — Click to expand`}
                aria-label="Switch active agent"
                className={cn(
                  "relative flex size-9 items-center justify-center rounded-lg border transition-colors cursor-pointer",
                  activeAgentObj
                    ? "border-primary/30 bg-card text-foreground shadow-[0_1px_2px_rgba(15,15,20,0.05)]"
                    : "border-sidebar-border bg-card/70 text-muted-foreground hover:bg-card hover:text-foreground",
                )}
              >
                <Bot className="size-4" />
                {activeAgentObj ? (
                  <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-frontier" />
                ) : null}
              </button>
            ) : (
              <div className="flex flex-col gap-1">
                <span className="px-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/75">
                  Agent
                </span>
                <Select
                  value={selectedAgentId}
                  onValueChange={(nextId) => {
                    setSelectedAgentId(nextId)
                    setMobileMenuOpen(false)
                  }}
                >
                  <SelectTrigger className="h-9 w-full rounded-xl border-sidebar-border bg-card px-2.5 text-xs font-medium shadow-[0_1px_1px_rgba(15,15,20,0.02)]">
                    <span className="flex min-w-0 items-center gap-2">
                      <Bot className="size-3.5 shrink-0 text-muted-foreground" />
                      <SelectValue />
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="all">
                        All agents ({workspaceAgents.length})
                      </SelectItem>
                      {workspaceAgents.map((ag) => {
                        const cnt = allRaces.filter((r) =>
                          runMatchesAgent(r, ag.id, workspaceAgents),
                        ).length
                        return (
                          <SelectItem key={ag.id} value={ag.id}>
                            {ag.name}
                            {cnt > 0 ? ` (${cnt})` : ""}
                          </SelectItem>
                        )
                      })}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            )
          ) : null}

          <a
            href={buildWizardUrl(1, { fresh: true })}
            onClick={(e) =>
              handleSpaClick(
                e,
                buildWizardUrl(1, { fresh: true }),
                navigate,
                () => setMobileMenuOpen(false),
              )
            }
            title={collapsed ? "New Experiment" : undefined}
            aria-label="New Experiment"
            className={cn(
              "flex items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground shadow-[0_1px_2px_rgba(14,14,18,0.12)] transition-all hover:bg-primary/88 active:scale-[0.985] cursor-pointer",
              collapsed ? "size-9" : "h-10 w-full gap-2 px-3.5 lg:h-9",
            )}
          >
            <Plus className="size-3.5" />
            {!collapsed ? <span>New Experiment</span> : null}
          </a>
        </div>

        {/* Navigation Groups */}
        <nav
          aria-label="Studio navigation"
          className={cn(
            "flex flex-1 flex-col overflow-y-auto py-2",
            collapsed ? "items-center gap-3 px-2" : "gap-5 px-3",
          )}
        >
          <div
            className={cn(
              "flex flex-col gap-0.5",
              collapsed ? "w-full items-center" : "",
            )}
          >
            {!collapsed ? (
              <span className="px-2.5 pb-1.5 text-[10.5px] font-medium text-muted-foreground/80">
                Studio
              </span>
            ) : null}
            {primaryNav.map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              const href = buildStudioUrl(item.id)
              return (
                <a
                  key={item.id}
                  href={href}
                  onClick={(e) =>
                    handleSpaClick(e, href, navigate, () =>
                      setMobileMenuOpen(false),
                    )
                  }
                  aria-current={active ? "page" : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  title={
                    collapsed
                      ? item.count
                        ? `${item.label} (${item.count})`
                        : item.label
                      : undefined
                  }
                  className={cn(
                    "group relative flex items-center rounded-lg text-[13px] transition-all cursor-pointer",
                    collapsed
                      ? "size-9 justify-center"
                      : "h-10 w-full justify-between px-2.5 lg:h-9",
                    active
                      ? "bg-card font-medium text-foreground shadow-[0_1px_2px_rgba(15,15,20,0.05)] ring-1 ring-border/90"
                      : "font-normal text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "flex items-center",
                      !collapsed && "gap-2.5 truncate",
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-[15px] shrink-0 transition-colors",
                        active
                          ? "text-foreground"
                          : "text-muted-foreground/80 group-hover:text-foreground",
                      )}
                    />
                    {!collapsed ? (
                      <span className="truncate">{item.label}</span>
                    ) : null}
                  </span>
                  {collapsed && item.highlight ? (
                    <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-warning" />
                  ) : null}
                  {!collapsed && item.count ? (
                    <span
                      className={cn(
                        "font-mono text-[10.5px] tabular-nums",
                        item.highlight
                          ? "rounded-full bg-warning-soft px-2 py-0.5 font-semibold text-warning ring-1 ring-warning-border"
                          : active
                            ? "text-foreground/70"
                            : "text-muted-foreground/75",
                      )}
                    >
                      {item.count}
                    </span>
                  ) : null}
                </a>
              )
            })}
          </div>

          <div
            className={cn(
              "flex flex-col gap-0.5 border-t border-sidebar-border",
              collapsed ? "w-full items-center pt-3" : "pt-4",
            )}
          >
            {!collapsed ? (
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="flex h-8 w-full items-center justify-between rounded-md px-2.5 text-[10.5px] font-medium text-muted-foreground/80 transition-colors hover:text-foreground lg:h-7 cursor-pointer"
              >
                <span>Workspace</span>
                {advancedOpen || isWorkspaceTabActive || inMobileDrawer ? (
                  <ChevronDown className="size-3" />
                ) : (
                  <ChevronRight className="size-3" />
                )}
              </button>
            ) : null}

            {collapsed || advancedOpen || isWorkspaceTabActive || inMobileDrawer ? (
              <div
                className={cn(
                  "flex flex-col gap-0.5",
                  collapsed ? "w-full items-center" : "mt-1",
                )}
              >
                {workspaceNav.map((item) => {
                  const Icon = item.icon
                  const active = tab === item.id
                  const href = buildStudioUrl(item.id)
                  return (
                    <a
                      key={item.id}
                      href={href}
                      onClick={(e) =>
                        handleSpaClick(e, href, navigate, () =>
                          setMobileMenuOpen(false),
                        )
                      }
                      aria-current={active ? "page" : undefined}
                      aria-label={collapsed ? item.label : undefined}
                      title={
                        collapsed
                          ? item.count
                            ? `${item.label} (${item.count})`
                            : item.label
                          : undefined
                      }
                      className={cn(
                        "group relative flex items-center rounded-lg text-[12.5px] transition-all cursor-pointer",
                        collapsed
                          ? "size-9 justify-center"
                          : "h-9 w-full justify-between px-2.5 lg:h-8",
                        active
                          ? "bg-card font-medium text-foreground shadow-[0_1px_2px_rgba(15,15,20,0.05)] ring-1 ring-border/90"
                          : "font-normal text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                      )}
                    >
                      <span
                        className={cn(
                          "flex items-center",
                          !collapsed && "gap-2.5 truncate",
                        )}
                      >
                        <Icon
                          className={cn(
                            "shrink-0 transition-colors",
                            collapsed ? "size-[15px]" : "size-3.5",
                            active
                              ? "text-foreground"
                              : "text-muted-foreground/75 group-hover:text-foreground",
                          )}
                        />
                        {!collapsed ? (
                          <span className="truncate">{item.label}</span>
                        ) : null}
                      </span>
                      {collapsed && item.count === "Live" ? (
                        <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-frontier" />
                      ) : null}
                      {!collapsed && item.count ? (
                        <span
                          className={cn(
                            "font-mono text-[10px] tabular-nums",
                            item.count === "Live"
                              ? "font-medium text-frontier"
                              : "text-muted-foreground/75",
                          )}
                        >
                          {item.count}
                        </span>
                      ) : null}
                    </a>
                  )
                })}
              </div>
            ) : null}
          </div>
        </nav>

        {/* Running Experiment Card in Sidebar (when an experiment is active) */}
        {runningRace ? (
          <div
            className={cn(
              "border-t border-sidebar-border py-2.5",
              collapsed ? "flex justify-center px-2" : "px-3",
            )}
          >
            <a
              href={buildWizardUrl(3)}
              onClick={(e) =>
                handleSpaClick(e, buildWizardUrl(3), navigate, () =>
                  setMobileMenuOpen(false),
                )
              }
              title={
                runningRace.status === "running"
                  ? `Running: ${runningRace.datasetName} (${runningCompletedSlots}/${runningTotalSlots})`
                  : `Awaiting judge: ${runningRace.datasetName}`
              }
              className={cn(
                "block rounded-xl border transition-colors cursor-pointer",
                runningRace.status === "running"
                  ? "border-live-border bg-live-soft/60 hover:bg-live-soft"
                  : "border-warning-border bg-warning-soft/60 hover:bg-warning-soft",
                collapsed ? "flex size-9 items-center justify-center p-0" : "px-3 py-2.5",
              )}
            >
              {collapsed ? (
                <span
                  className={cn(
                    "size-2.5 rounded-full animate-pulse",
                    runningRace.status === "running" ? "bg-live" : "bg-warning",
                  )}
                />
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 text-[11px] font-semibold",
                        runningRace.status === "running"
                          ? "text-live"
                          : "text-warning",
                      )}
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full animate-pulse",
                          runningRace.status === "running"
                            ? "bg-live"
                            : "bg-warning",
                        )}
                      />
                      {runningRace.status === "running"
                        ? "Experiment running"
                        : "Awaiting judge"}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                      {runningCompletedSlots}/{runningTotalSlots}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[11.5px] font-medium text-foreground">
                    {runningRace.datasetName}
                  </div>
                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-card/80">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-300",
                        runningRace.status === "running"
                          ? "bg-live"
                          : "bg-warning",
                      )}
                      style={{
                        width: `${Math.max(
                          runningProgressPct,
                          runningRace.status === "running" ? 8 : 100,
                        )}%`,
                      }}
                    />
                  </div>
                </>
              )}
            </a>
          </div>
        ) : null}

        {/* Quiet Slack-style Presence Footer */}
        <div
          className={cn(
            "border-t border-sidebar-border py-3",
            collapsed ? "flex justify-center px-2" : "px-4",
          )}
        >
          <a
            href={buildStudioUrl("onboarding")}
            onClick={(e) =>
              handleSpaClick(e, buildStudioUrl("onboarding"), navigate, () =>
                setMobileMenuOpen(false),
              )
            }
            title={
              collapsed
                ? `${sseConnected ? "Live sync" : "Reconnecting"} · ${config.onboarding.connectedHarnessName ?? "MCP ready"}`
                : undefined
            }
            aria-label={
              collapsed
                ? `${sseConnected ? "Live sync" : "Reconnecting"} (${config.onboarding.connectedHarnessName ?? "MCP ready"})`
                : undefined
            }
            className={cn(
              "flex items-center text-[11px] text-muted-foreground transition-colors hover:text-foreground cursor-pointer",
              collapsed
                ? "size-8 justify-center rounded-lg hover:bg-accent/70"
                : "w-full justify-between",
            )}
          >
            <span className="inline-flex items-center gap-2">
              <span
                className={cn(
                  "size-2 rounded-full",
                  !collapsed && "size-1.5",
                  sseConnected ? "bg-frontier" : "bg-warning",
                )}
              />
              {!collapsed ? (
                <span>{sseConnected ? "Live sync" : "Reconnecting"}</span>
              ) : null}
            </span>
            {!collapsed ? (
              <span className="font-mono text-[10px] text-muted-foreground/80">
                {config.onboarding.connectedHarnessName ?? "MCP ready"}
              </span>
            ) : null}
          </a>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-background text-foreground">
      {/* Desktop Collapsible Workspace Rail */}
      <aside
        aria-label="Workspace sidebar"
        className={cn(
          "hidden shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-out lg:flex",
          sidebarCollapsed ? "w-[64px]" : "w-[244px]",
        )}
      >
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile / Tablet Slide-Over Navigation Drawer */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="left" className="p-0 lg:hidden">
          <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
          {renderSidebarBody(true)}
        </SheetContent>
      </Sheet>

      {/* Main Studio Surface */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {/* Responsive Vercel-style Top Breadcrumb Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-background/90 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 text-[13px] sm:gap-2.5">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-accent/70 lg:hidden cursor-pointer"
            >
              <Menu className="size-4" />
            </button>

            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label={
                sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
              }
              aria-expanded={!sidebarCollapsed}
              title={
                sidebarCollapsed
                  ? "Expand sidebar (⌘B)"
                  : "Collapse sidebar (⌘B)"
              }
              className="-ml-1.5 hidden size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground lg:inline-flex cursor-pointer"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="size-4" />
              ) : (
                <PanelLeftClose className="size-4" />
              )}
            </button>

            <a
              href="/overview"
              onClick={(e) => handleSpaClick(e, "/overview", navigate)}
              className="hidden font-medium text-muted-foreground transition-colors hover:text-foreground sm:inline"
            >
              EvalRace
            </a>
            {hasMultiAgents && activeAgentObj ? (
              <>
                <span className="hidden text-border sm:inline">/</span>
                <button
                  type="button"
                  onClick={() => setSelectedAgentId("all")}
                  title="Click to switch back to All agents"
                  className="inline-flex max-w-[130px] items-center gap-1 rounded-md bg-sidebar px-1.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <Bot className="size-3 shrink-0 text-muted-foreground" />
                  <span className="truncate">{activeAgentObj.name}</span>
                </button>
              </>
            ) : null}
            <span className="hidden text-border sm:inline">/</span>
            {tab === "experiments" && (activeRunId || compareMode) ? (
              <>
                <a
                  href="/experiments"
                  onClick={(e) => handleSpaClick(e, "/experiments", navigate)}
                  className="hidden text-muted-foreground transition-colors hover:text-foreground sm:inline"
                >
                  Experiments
                </a>
                <span className="hidden text-border sm:inline">/</span>
                <h1 className="truncate font-sans text-[13px] font-medium tracking-tight text-foreground">
                  {compareMode ? "Compare" : activeRunId}
                </h1>
              </>
            ) : (
              <h1 className="truncate font-sans text-[13px] font-medium tracking-tight text-foreground">
                {currentTitle}
              </h1>
            )}

            {datasets.length > 1 ? (
              <div className="ml-1 hidden md:block">
                <Select
                  value={activeDatasetName}
                  onValueChange={(value) =>
                    patchConfig.mutate({ activeDataset: value })
                  }
                >
                  <SelectTrigger className="h-8 w-[168px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {datasets.map((ds) => (
                        <SelectItem key={ds.name} value={ds.name}>
                          {ds.name} ({ds.itemCount})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {runningRace ? (
              <a
                href={buildWizardUrl(3)}
                onClick={(e) =>
                  handleSpaClick(e, buildWizardUrl(3), navigate)
                }
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-opacity hover:opacity-85 cursor-pointer",
                  runningRace.status === "running"
                    ? "border-live-border bg-live-soft text-live"
                    : "border-warning-border bg-warning-soft text-warning",
                )}
                title={`View live experiment: ${runningRace.datasetName}`}
              >
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full animate-pulse",
                    runningRace.status === "running" ? "bg-live" : "bg-warning",
                  )}
                />
                <span>
                  {runningRace.status === "running" ? "Running" : "Judging"}
                </span>
                <span className="hidden font-mono text-[11px] tabular-nums sm:inline">
                  {runningCompletedSlots}/{runningTotalSlots}
                </span>
              </a>
            ) : null}

            {pendingProposalCount > 0 ? (
              <a
                href="/approvals"
                onClick={(e) => handleSpaClick(e, "/approvals", navigate)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-warning-border bg-warning-soft px-2.5 text-xs font-medium text-warning transition-opacity hover:opacity-85 cursor-pointer"
              >
                <span className="size-1.5 rounded-full bg-warning" />
                <span className="sm:hidden">{pendingProposalCount}</span>
                <span className="hidden sm:inline">
                  {pendingProposalCount} pending approval
                  {pendingProposalCount === 1 ? "" : "s"}
                </span>
              </a>
            ) : null}

            <a
              href="/setup"
              onClick={(e) => handleSpaClick(e, "/setup", navigate)}
              className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground shadow-[0_1px_1px_rgba(15,15,20,0.02)] transition-colors hover:bg-accent/60 cursor-pointer"
              title="Agent MCP connection"
            >
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  config.onboarding.harnessConnectedAt
                    ? "bg-frontier"
                    : "bg-muted-foreground/45",
                )}
              />
              <span className="max-w-[92px] truncate sm:max-w-none">
                {config.onboarding.connectedHarnessName ?? "Connect"}
              </span>
            </a>
          </div>
        </header>

        {/* Active View */}
        <main className="min-h-0 flex-1 overflow-y-auto">
          {tab === "brief" ? (
            <DecisionBriefStudio
              datasetItems={datasetItems}
              plans={plans ?? []}
              agents={workspaceAgents}
              selectedAgentId={selectedAgentId}
              onSelectAgentId={setSelectedAgentId}
              pendingProposalCount={pendingProposalCount}
              activeRunId={activeRunId}
              tenantId={tenantSlug}
              projectId={projectSlug}
              mcpUrl={status.mcpUrl}
              onSelectRunId={(id) =>
                goStudio("brief", { runId: id, replace: true })
              }
              onNavigate={(nextTab) => goStudio(nextTab)}
              onOpenWizard={openNewEvaluation}
            />
          ) : tab === "experiments" ? (
            <ExperimentsHub
              tenantId={tenantSlug}
              projectId={projectSlug}
              datasetItems={datasetItems}
              agents={workspaceAgents}
              selectedAgentId={selectedAgentId}
              onSelectAgentId={setSelectedAgentId}
              selectedRunId={activeRunId}
              compareMode={compareMode}
              onSelectRunId={(id) => goStudio("experiments", { runId: id })}
              onOpenCompare={() =>
                goStudio("experiments", { compareMode: true })
              }
              onBackToList={() => goStudio("experiments")}
              onOpenArena={(id) => goStudio("race", { runId: id })}
              onOpenLibraryFile={(relPath) =>
                goStudio("library", { filePath: relPath })
              }
              onOpenPricing={(id) => goStudio("plans", { runId: id })}
              onOpenWizard={openNewEvaluation}
            />
          ) : tab === "library" ? (
            <ProjectLibraryStudio
              initialFilePath={libraryFilePath}
              onConsumeInitialFilePath={() =>
                goStudio("library", { replace: true })
              }
              mcpUrl={status.mcpUrl}
              onOpenExperiment={(runId) =>
                goStudio("experiments", { runId })
              }
              onCompareExperiments={() =>
                goStudio("experiments", { compareMode: true })
              }
            />
          ) : tab === "race" ? (
            <RaceStudio
              config={config}
              datasetName={activeDatasetName}
              selectedAgentId={selectedAgentId}
              datasetItems={datasetItems}
              activeRunId={activeRunId}
              onSelectRunId={(id) =>
                goStudio("race", { runId: id, replace: true })
              }
              laneActivity={laneActivity}
              liveFeed={liveFeed}
              mcpActivity={status.mcpActivity}
              sseConnected={sseConnected}
              responseCacheCount={responseCacheCount}
              onOpenPlanStudio={() =>
                goStudio("plans", { runId: activeRunId })
              }
            />
          ) : tab === "evolution" ? (
            <EvolutionStudio
              config={config}
              onOpenRace={(id) => goStudio("race", { runId: id })}
            />
          ) : tab === "plans" ? (
            <PlanTierStudio
              activeRunId={activeRunId}
              onSelectRunId={(id) =>
                goStudio("plans", { runId: id, replace: true })
              }
            />
          ) : tab === "approvals" ? (
            <ApprovalsStudio />
          ) : tab === "onboarding" ? (
            <OnboardingHub
              status={status}
              onNavigate={(nextTab) => goStudio(nextTab)}
            />
          ) : tab === "datasets" ? (
            <DatasetStudio
              datasetName={activeDatasetName}
              items={datasetItems}
              agents={workspaceAgents}
              selectedAgentId={selectedAgentId}
              onOpenRun={(runId) => goStudio("experiments", { runId })}
            />
          ) : tab === "racers" ? (
            <RacersStudio
              config={config}
              tenantId={tenantSlug}
              projectId={projectSlug}
              mcpUrl={status.mcpUrl}
            />
          ) : (
            <SettingsStudio
              config={config}
              agents={workspaceAgents}
              onOpenRace={(id) => goStudio("race", { runId: id })}
            />
          )}
        </main>

        {/* Mobile Bottom Navigation Bar (thumbs-first, hidden on desktop lg+) */}
        <nav
          aria-label="Mobile quick navigation"
          className="grid shrink-0 grid-cols-5 items-center border-t border-border/80 bg-background/95 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden"
        >
          {(
            [
              { id: "brief" as const, label: "Overview", icon: Compass },
              {
                id: "experiments" as const,
                label: "Runs",
                icon: FlaskConical,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            const href = buildStudioUrl(item.id)
            return (
              <a
                key={item.id}
                href={href}
                onClick={(e) => handleSpaClick(e, href, navigate)}
                className={cn(
                  "flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-lg text-[10.5px] font-medium transition-colors",
                  active ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <Icon className="size-4" />
                <span>{item.label}</span>
              </a>
            )
          })}

          {/* Centered Quick New Experiment Action */}
          <a
            href={buildWizardUrl(1, { fresh: true })}
            onClick={(e) =>
              handleSpaClick(e, buildWizardUrl(1, { fresh: true }), navigate)
            }
            aria-label="New Experiment"
            className="mx-auto flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(15,15,20,0.18)] active:scale-95"
          >
            <Plus className="size-4" />
          </a>

          <a
            href={buildStudioUrl("race")}
            onClick={(e) => handleSpaClick(e, buildStudioUrl("race"), navigate)}
            className={cn(
              "flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-lg text-[10.5px] font-medium transition-colors",
              tab === "race" ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <Flag className="size-4" />
            <span>Arena</span>
          </a>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={cn(
              "flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-lg text-[10.5px] font-medium transition-colors cursor-pointer",
              mobileMenuOpen ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <Menu className="size-4" />
            <span>More</span>
          </button>
        </nav>
      </div>
    </div>
  )
}
