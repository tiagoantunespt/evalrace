import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Edit3,
  ExternalLink,
  FileCode2,
  FileText,
  Flag,
  GitCompareArrows,
  KeyRound,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRight,
  Play,
  Radio,
  Scale,
  ShieldCheck,
  Sparkles,
  Square,
  TrendingDown,
  Wrench,
  X,
} from "lucide-react"
import { toast } from "sonner"

import type {
  AppInventory,
  ConfigProposal,
  DatasetItem,
  ModelProviderConfig,
  PlanTier,
  RaceRun,
  RacerVariant,
} from "@evalrace/core"
import { computeDecisionBrief } from "@evalrace/core/brief"
import { computePlanTierRecommendations } from "@evalrace/core/plans"

import { ReportFollowUpsCard } from "@/components/brief/report-followups-card"
import { RaceDumbbellCard } from "@/components/charts/dumbbell-comparison-card"
import { ScenarioRadarCard } from "@/components/charts/scenario-radar-card"
import { AnswerDrawer } from "@/components/drawer/answer-drawer"
import { AppInventoryCard } from "@/components/inventory/app-inventory-card"
import { LiveRaceFeed } from "@/components/race/live-race-feed"
import { ModelLeaderboardTable } from "@/components/race/model-leaderboard-table"
import { ParetoChart } from "@/components/race/pareto-chart"
import {
  RaceFlowCanvas,
  buildRaceGraphLayout,
} from "@/components/race/race-graph-layout"
import { formatGateReason } from "@/components/race/race-nodes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FilterSegmented, UnderlineTabs } from "@/components/ui/controls"
import { Input, Textarea } from "@/components/ui/input"
import {
  useApplyRecommendation,
  useApproveProposal,
  useEvolutionTimeline,
  useOptimisticPatchConfig,
  usePromoteFinalists,
  useProposals,
  useRaceReviews,
  useRaceRun,
  useRaces,
  useRejectProposal,
  useStartRace,
  useStopRace,
} from "@/hooks/use-evalrace"
import type { LiveFeedEvent, LiveLaneActivity } from "@/hooks/use-live-events"
import type { WorkspaceStatusResponse } from "@/lib/api"
import { cn, formatMs, formatPct, formatUsd, relativeTime } from "@/lib/utils"

type WizardStep = 1 | 2 | 3 | 4
type ModelPref = "balanced" | "budget" | "frontier" | "zdr"
type TargetMode = "agent" | "direct"
type Step2Tab = "questions" | "models" | "setup"
type Step4Tab = "overview" | "charts" | "plans" | "next"

const GOAL_PRESETS: Array<{ short: string; full: string }> = [
  {
    short: "Best quality for price",
    full: "Find the best quality-for-price model for this agent",
  },
  {
    short: "Model per plan tier",
    full: "Recommend the best model for each paid plan tier (Free, Pro, Team)",
  },
  {
    short: "Cheaper alternative",
    full: "Find cheaper alternatives that match our current model",
  },
  {
    short: "Hardest user prompts",
    full: "Test accuracy and safety on our hardest real user questions",
  },
]

const MODEL_PREFS: Array<{ id: ModelPref; label: string; hint: string }> = [
  { id: "balanced", label: "Balanced", hint: "Budget, mid & frontier" },
  { id: "budget", label: "Budget", hint: "Lowest cost per call" },
  { id: "frontier", label: "Frontier", hint: "Highest accuracy" },
  { id: "zdr", label: "ZDR", hint: "Zero data retention only" },
]

function extractPlanDetails(proposals: ConfigProposal[]) {
  const bundled = proposals.find((p) => p.kind === "plan") ?? null
  if (!bundled) return null
  const p = bundled.payload as {
    objective?: string
    estimatedPilotCostUsd?: number
    budgetCapUsd?: number
    externalProviders?: string[]
    containsSensitiveData?: boolean
    onboarding?: {
      projectName?: string
      domain?: string
      executionMode?: "adapter" | "openrouter-direct"
      adapterCommand?: string
      adapterCwd?: string
    }
    inventory?: AppInventory
    adapterFile?: {
      filename?: string
      command?: string
      cwd?: string
      code?: string
    }
    dataset?: {
      datasetName?: string
      items?: DatasetItem[]
    }
    providers?: ModelProviderConfig[]
    defaultProviderId?: string
    racers?: RacerVariant[]
    plans?: PlanTier[]
  }
  return { proposal: bundled, ...p }
}

type Props = {
  status: WorkspaceStatusResponse
  datasetItems: DatasetItem[]
  laneActivity: Record<string, LiveLaneActivity>
  liveFeed?: LiveFeedEvent[]
  sseConnected?: boolean
  initialStep?: WizardStep | null
  initialAgentId?: string | null
  fresh?: boolean
  onStepChange?: (step: WizardStep) => void
  onEnterStudio: (
    tab?: "brief" | "race" | "evolution" | "plans" | "approvals",
    runId?: string | null,
  ) => void
}

export function GuidedWizard({
  status,
  datasetItems,
  laneActivity,
  liveFeed = [],
  sseConnected = true,
  initialStep = null,
  initialAgentId = null,
  fresh = false,
  onStepChange,
  onEnterStudio,
}: Props) {
  const { config, harnesses, mcpUrl, plans, agents = [] } = status
  const [targetAgentId, setTargetAgentId] = useState<string>(() => {
    if (initialAgentId && initialAgentId !== "all") return initialAgentId
    if (config.activeAgentId && config.activeAgentId !== "all") {
      return config.activeAgentId
    }
    return agents[0]?.id ?? "all"
  })
  const selectedTargetAgent =
    targetAgentId !== "all"
      ? (agents.find((a) => a.id === targetAgentId) ?? null)
      : null
  const installedHarnesses = harnesses.filter((h) => h.installed)

  const proposalsQuery = useProposals()
  const racesQuery = useRaces()
  const approveProposal = useApproveProposal()
  const applyRecommendation = useApplyRecommendation()
  const rejectProposal = useRejectProposal()
  const patchConfig = useOptimisticPatchConfig()
  const stopRace = useStopRace()

  const pendingProposals = useMemo(
    () =>
      (proposalsQuery.data?.proposals ?? []).filter(
        (p) => p.status === "pending",
      ),
    [proposalsQuery.data?.proposals],
  )
  const planDetails = useMemo(
    () => extractPlanDetails(pendingProposals),
    [pendingProposals],
  )

  const [activeRunId, setActiveRunId] = useState<string | null>(
    () => racesQuery.data?.races[0]?.id ?? null,
  )
  const raceQuery = useRaceRun(activeRunId)
  const activeRace: RaceRun | null =
    raceQuery.data?.race ?? racesQuery.data?.races[0] ?? null
  const reviewsQuery = useRaceReviews(activeRace?.id ?? null)
  const evolutionQuery = useEvolutionTimeline({
    dataset: activeRace?.datasetName,
  })
  const latestEvolutionDiff = evolutionQuery.data?.latestDiff ?? null

  const [step, setStepState] = useState<WizardStep>(() => {
    if (fresh) return 1
    if (initialStep) return initialStep
    if (status.pendingProposalCount > 0) return 2
    if (status.activeRaceCount > 0) return 3
    return 1
  })

  const setStep = useCallback(
    (next: WizardStep) => {
      setStepState(next)
      onStepChange?.(next)
    },
    [onStepChange],
  )

  useEffect(() => {
    if (initialStep && initialStep !== step) {
      setStepState(initialStep)
    }
  }, [initialStep])

  const startRace = useStartRace((race) => {
    setActiveRunId(race.id)
    setStep(3)
  })
  const promoteFinalists = usePromoteFinalists((race) => {
    setActiveRunId(race.id)
    setStep(3)
  })

  // Step 1 state
  const [goal, setGoal] = useState<string>(GOAL_PRESETS[0].full)
  const [modelPref, setModelPref] = useState<ModelPref>("balanced")
  const [targetMode, setTargetMode] = useState<TargetMode>("agent")
  const [mcpGuideTab, setMcpGuideTab] = useState<
    "antigravity" | "claude" | "codex" | "cursor"
  >(
    installedHarnesses[0]?.id === "claude"
      ? "claude"
      : installedHarnesses[0]?.id === "codex"
        ? "codex"
        : "antigravity",
  )
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [showAdvancedEval, setShowAdvancedEval] = useState(false)
  const [showMcpConnect, setShowMcpConnect] = useState(
    !config.onboarding.harnessConnectedAt,
  )
  const [showPromptPreview, setShowPromptPreview] = useState(false)
  const [advSuiteDepth, setAdvSuiteDepth] = useState<
    "pilot" | "standard" | "deep"
  >("pilot")
  const [advTrials, setAdvTrials] = useState<1 | 2 | 3>(1)
  const [advRedTeam, setAdvRedTeam] = useState(true)
  const [advJudgeModel, setAdvJudgeModel] = useState("")

  // Step 2 state
  const [step2Tab, setStep2Tab] = useState<Step2Tab>("questions")
  const [showAdapterCode, setShowAdapterCode] = useState(false)
  const [showAllProposalsRaw, setShowAllProposalsRaw] = useState(false)
  const [budgetCapInput, setBudgetCapInput] = useState<string>(
    String(config.defaultBudgetUsd ?? 2),
  )
  const [apiKeyDraft, setApiKeyDraft] = useState("")
  const [rejectNote, setRejectNote] = useState("")
  const [showRejectBox, setShowRejectBox] = useState(false)
  const [approvingAndRunning, setApprovingAndRunning] = useState(false)

  // Step 3 & 4 state
  const [step3View, setStep3View] = useState<"graph" | "cards">("graph")
  const [step4Tab, setStep4Tab] = useState<Step4Tab>("overview")
  const [showCaveats, setShowCaveats] = useState(false)

  // Per-question review state
  const [itemDecisions, setItemDecisions] = useState<
    Record<string, "proposed" | "validated" | "rejected">
  >({})
  const [itemEdits, setItemEdits] = useState<
    Record<string, Partial<DatasetItem>>
  >({})
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [editPromptDraft, setEditPromptDraft] = useState("")
  const [editMustDraft, setEditMustDraft] = useState("")
  const [editRubricDraft, setEditRubricDraft] = useState("")
  const [inventoryDraft, setInventoryDraft] = useState<AppInventory | null>(
    null,
  )

  useEffect(() => {
    setInventoryDraft(planDetails?.inventory ?? null)
    setItemDecisions({})
    setItemEdits({})
    setEditingItemId(null)
  }, [planDetails?.proposal.id])

  // Answer inspector drawer
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerScenario, setDrawerScenario] = useState<string | null>(null)
  const [drawerVariant, setDrawerVariant] = useState<string | null>(null)
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null)

  const openInspector = (
    scenario: string | null,
    variant: string | null,
    itemId: string | null = null,
  ) => {
    setDrawerScenario(scenario)
    setDrawerVariant(variant)
    setDrawerItemId(itemId)
    setDrawerOpen(true)
  }

  useEffect(() => {
    if (planDetails?.budgetCapUsd) {
      setBudgetCapInput(String(planDetails.budgetCapUsd))
    }
  }, [planDetails?.budgetCapUsd])

  // Auto-advance Step 1 -> Step 2 when a harness stages a new proposal
  const prevPendingCount = useRef(pendingProposals.length)
  useEffect(() => {
    if (
      step === 1 &&
      pendingProposals.length > prevPendingCount.current &&
      pendingProposals.length > 0
    ) {
      setStep(2)
    }
    prevPendingCount.current = pendingProposals.length
  }, [pendingProposals.length, step])

  // Auto-advance Step 3 -> Step 4 once when a running race completes (stay during awaiting_judge)
  const prevRaceStatusRef = useRef<string | null>(activeRace?.status ?? null)
  const autoAdvancedRunRef = useRef<string | null>(null)
  useEffect(() => {
    const prevStatus = prevRaceStatusRef.current
    const currStatus = activeRace?.status ?? null
    if (
      step === 3 &&
      activeRace &&
      activeRace.id === activeRunId &&
      (prevStatus === "running" || prevStatus === "awaiting_judge") &&
      currStatus === "completed" &&
      autoAdvancedRunRef.current !== activeRace.id
    ) {
      autoAdvancedRunRef.current = activeRace.id
      setStep(4)
    }
    prevRaceStatusRef.current = currStatus
  }, [step, activeRace, activeRunId, setStep])

  const recommendations = useMemo(() => {
    if (!activeRace) return []
    return computePlanTierRecommendations({
      tiers: plans ?? [],
      variants: activeRace.variants,
      summaries: activeRace.summaries,
      scenarioWinners: activeRace.scenarioWinners,
    })
  }, [plans, activeRace])

  const brief = useMemo(() => {
    if (!activeRace) return null
    return computeDecisionBrief({
      run: activeRace,
      datasetItems,
      reviews: reviewsQuery.data?.reviews ?? [],
      recommendations,
    })
  }, [activeRace, datasetItems, reviewsQuery.data?.reviews, recommendations])

  const [feedOpen, setFeedOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1280 : true,
  )
  const [raceFullscreen, setRaceFullscreen] = useState(false)

  useEffect(() => {
    if (!raceFullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRaceFullscreen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [raceFullscreen])

  const handleInspect = useCallback(
    (
      scenario: string | null,
      variantId: string | null,
      itemId: string | null = null,
    ) => {
      openInspector(scenario, variantId, itemId)
    },
    [],
  )

  const {
    nodes: flowNodes,
    edges: flowEdges,
    layoutSignature,
  } = useMemo(
    () =>
      buildRaceGraphLayout({
        activeRace,
        config,
        datasetItems,
        laneActivity,
        liveFeed,
        mcpActivity: status.mcpActivity ?? [],
        sseConnected,
        onInspect: handleInspect,
      }),
    [
      activeRace,
      config,
      datasetItems,
      laneActivity,
      liveFeed,
      status.mcpActivity,
      sseConnected,
      handleInspect,
    ],
  )

  const tenantId = config.tenantId || "local"
  const projectId = config.projectId || config.projectName
  const activeTask = status.activeTask
  const isPolicyAppliedForRace = Boolean(
    config.appliedPolicy &&
      activeRace &&
      config.appliedPolicy.runId === activeRace.id,
  )

  const modelPrefDesc =
    modelPref === "budget"
      ? "Budget-first models plus our current baseline."
      : modelPref === "frontier"
        ? "Top frontier accuracy models plus our current baseline."
        : modelPref === "zdr"
          ? "Privacy-safe / Zero Data Retention models plus our current baseline."
          : "Balanced mix: current baseline + budget + mid-tier + frontier models."

  const advLines: string[] = []
  if (advSuiteDepth !== "pilot") {
    advLines.push(
      `Suite depth: ${advSuiteDepth === "standard" ? "Standard (10–14 questions)" : "Deep + Red-Team (15–20 questions)"}`,
    )
  }
  if (advTrials > 1) {
    advLines.push(`Trials per question: ${advTrials}x`)
  }
  if (!advRedTeam) {
    advLines.push("Skip adversarial/red-team traps")
  }
  if (advJudgeModel.trim()) {
    advLines.push(`External API judge model: "${advJudgeModel.trim()}"`)
  }

  const manualPrompt = [
    `Use the \`evalrace\` skill and local EvalRace MCP (${mcpUrl}) for project "${projectId}" (tenantId: "${tenantId}", taskId: "${activeTask.id}", repoPath: ${config.repoPath}).`,
    ``,
    ...(selectedTargetAgent
      ? [
          `Target agent: "${selectedTargetAgent.name}" (agentId: "${selectedTargetAgent.id}"${selectedTargetAgent.entrypoint ? `, entrypoint: ${selectedTargetAgent.entrypoint}` : ""})`,
        ]
      : []),
    `Goal: ${goal}`,
    `Mode: ${targetMode === "agent" ? "Test our real application agent + tools (auto-detect entrypoint)" : "Direct model API comparison"}`,
    `Model preference: ${modelPrefDesc}`,
    `Budget cap: $${Number(budgetCapInput) || 2}`,
    ...(advLines.length > 0 ? [`Preferences: ${advLines.join(" · ")}`] : []),
    ``,
    `Please follow the \`evalrace\` skill to:`,
    `1. Inspect this repository automatically — detect our AI features, prompts, tools, and existing model provider(s) (Microsoft Foundry, OpenRouter, OpenAI, Anthropic, Google Gemini, local Ollama, or custom base URL / env vars / deployments).`,
    `2. Propose realistic domain test questions and candidate models for my 1-click approval via \`evalrace_propose_plan\`, and share the clickable EvalRace UI link.`,
  ].join("\n")

  const resumePrompt = [
    `Resume EvalRace task "${activeTask.id}" for project "${tenantId}/${projectId}" (${mcpUrl}).`,
    `1. Call \`evalrace_status\` with \`tenantId: "${tenantId}"\`, \`projectId: "${projectId}"\`, \`taskId: "${activeTask.id}"\` and \`evalrace_list_proposals\` to inspect what is already completed or pending.`,
    `2. Continue from the last checkpoint (${activeTask.stage}: ${activeTask.lastUpdate}) without duplicating finished work.`,
    `3. Report progress via \`evalrace_report_task\` and keep me updated with clickable EvalRace UI URLs.`,
  ].join("\n")

  const mcpCommandByTab: Record<
    "antigravity" | "claude" | "codex" | "cursor",
    { label: string; cmd: string }
  > = {
    antigravity: {
      label: "Antigravity",
      cmd: `agy mcp add --type http evalrace ${mcpUrl}`,
    },
    claude: {
      label: "Claude Code",
      cmd: `claude mcp add evalrace --transport http ${mcpUrl}`,
    },
    codex: {
      label: "Codex",
      cmd: `codex mcp add evalrace --url ${mcpUrl}`,
    },
    cursor: {
      label: "Cursor",
      cmd: JSON.stringify(
        { mcpServers: { evalrace: { url: mcpUrl } } },
        null,
        2,
      ),
    },
  }
  const activeMcpTab = mcpCommandByTab[mcpGuideTab]
  const mcpActivity = status.mcpActivity ?? []

  const copyText = async (value: string, label: string) => {
    await navigator.clipboard.writeText(value)
    toast.success(`Copied ${label}`)
  }

  const handleSaveApiKey = () => {
    if (!apiKeyDraft.trim()) return
    patchConfig.mutate(
      { openRouterApiKey: apiKeyDraft.trim() },
      {
        onSuccess: () => {
          setApiKeyDraft("")
          toast.success("OpenRouter API key saved")
        },
      },
    )
  }

  const buildApprovalOptions = (proposalId: string) => {
    if (planDetails?.proposal.id !== proposalId) return undefined
    const items = planDetails.dataset?.items ?? []
    const acceptedItemIds = items
      .filter((i) => (itemDecisions[i.id] ?? "proposed") !== "rejected")
      .map((i) => i.id)
    const validatedItemIds = items
      .filter((i) => itemDecisions[i.id] === "validated")
      .map((i) => i.id)
    return {
      acceptedItemIds,
      validatedItemIds,
      editedItems: itemEdits,
      ...(inventoryDraft ? { editedInventory: inventoryDraft } : {}),
    }
  }

  const handleApproveAndRun = async () => {
    setApprovingAndRunning(true)
    try {
      if (apiKeyDraft.trim()) {
        await patchConfig.mutateAsync({ openRouterApiKey: apiKeyDraft.trim() })
        setApiKeyDraft("")
      }
      for (const p of pendingProposals) {
        const opts = buildApprovalOptions(p.id)
        await approveProposal.mutateAsync(opts ? { id: p.id, ...opts } : p.id)
      }
      const cap = Number(budgetCapInput)
      startRace.mutate({
        ...(selectedTargetAgent ? { agentId: selectedTargetAgent.id } : {}),
        stage: "qualifying",
        trials: 1,
        budgetUsd:
          Number.isFinite(cap) && cap > 0 ? cap : config.defaultBudgetUsd,
        useCache: true,
      })
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not start comparison",
      )
    } finally {
      setApprovingAndRunning(false)
    }
  }

  const handleApproveOnly = async () => {
    setApprovingAndRunning(true)
    try {
      for (const p of pendingProposals) {
        const opts = buildApprovalOptions(p.id)
        await approveProposal.mutateAsync(opts ? { id: p.id, ...opts } : p.id)
      }
    } finally {
      setApprovingAndRunning(false)
    }
  }

  const handleRejectPending = async () => {
    for (const p of pendingProposals) {
      await rejectProposal.mutateAsync({
        id: p.id,
        reason:
          rejectNote.trim() || "Please revise based on repository feedback.",
      })
    }
    setRejectNote("")
    setShowRejectBox(false)
    setStep(1)
  }

  const stepsMeta: Array<{ num: WizardStep; label: string }> = [
    { num: 1, label: "Setup" },
    { num: 2, label: "Review" },
    { num: 3, label: "Race" },
    { num: 4, label: "Decision" },
  ]

  const proposedIsAdapter = Boolean(
    planDetails?.adapterFile ||
      planDetails?.onboarding?.executionMode === "adapter" ||
      (pendingProposals.length === 0 && config.executionMode === "adapter"),
  )
  const proposedRacers =
    planDetails?.racers ?? config.racers.filter((r) => r.enabled)
  const proposedItems = planDetails?.dataset?.items ?? datasetItems
  const proposedPlans = planDetails?.plans ?? plans ?? []

  // Provider-aware credential check: never prompt for OpenRouter when the repo
  // or proposed racers use another provider (e.g., Microsoft Foundry, OpenAI,
  // Anthropic, Google Gemini, local Ollama, or an app adapter with its own env).
  const detectedProviders = status.inspection?.detectedProviders ?? []
  const hasDetectedNonOpenRouterProvider = detectedProviders.some(
    (d) => d.kind !== "openrouter" && (d.hasKeyInEnv || d.kind === "ollama"),
  )
  const effectiveProviders: ModelProviderConfig[] =
    planDetails?.providers && planDetails.providers.length > 0
      ? planDetails.providers
      : config.providers && config.providers.length > 0
        ? config.providers
        : []
  const effectiveDefaultProviderId =
    planDetails?.defaultProviderId ||
    config.defaultProviderId ||
    effectiveProviders[0]?.id ||
    "openrouter"

  const requiredProviders = useMemo(() => {
    // In adapter mode, the repo's own adapter runs with the repo's provider/env.
    // Don't require an OpenRouter key unless the adapter explicitly lacks any detected provider.
    if (proposedIsAdapter && hasDetectedNonOpenRouterProvider) {
      return [] as ModelProviderConfig[]
    }
    const providerIds = new Set<string>()
    for (const r of proposedRacers) {
      if (r.providerId) {
        providerIds.add(r.providerId)
      } else if (!hasDetectedNonOpenRouterProvider || effectiveProviders.some((p) => p.id === effectiveDefaultProviderId && p.kind !== "openrouter")) {
        providerIds.add(effectiveDefaultProviderId)
      }
    }
    if (providerIds.size === 0 && !hasDetectedNonOpenRouterProvider) {
      providerIds.add(effectiveDefaultProviderId)
    }
    return [...providerIds]
      .map((id) => effectiveProviders.find((p) => p.id === id))
      .filter((p): p is ModelProviderConfig => Boolean(p))
  }, [
    effectiveDefaultProviderId,
    effectiveProviders,
    hasDetectedNonOpenRouterProvider,
    proposedIsAdapter,
    proposedRacers,
  ])

  const missingProviders = useMemo(() => {
    return requiredProviders.filter((p) => {
      if (p.authStyle === "none" || p.kind === "ollama") return false
      if (config.providerKeyStatus?.[p.id]) return false
      if (p.kind === "openrouter" && config.hasOpenRouterKey) return false
      if (detectedProviders.some((d) => d.kind === p.kind && d.hasKeyInEnv)) {
        return false
      }
      // If the repo already has another configured provider (e.g. Microsoft Foundry)
      // and OpenRouter is only present as the unconfigured fallback, don't ask for OpenRouter.
      if (
        p.kind === "openrouter" &&
        hasDetectedNonOpenRouterProvider &&
        !planDetails?.providers?.some((pp) => pp.kind === "openrouter")
      ) {
        return false
      }
      return true
    })
  }, [
    config.hasOpenRouterKey,
    config.providerKeyStatus,
    detectedProviders,
    hasDetectedNonOpenRouterProvider,
    planDetails?.providers,
    requiredProviders,
  ])

  const needsOpenRouterKey =
    missingProviders.length === 1 && missingProviders[0]?.kind === "openrouter"
  const missingOtherProviders = missingProviders.filter(
    (p) => p.kind !== "openrouter",
  )

  const isRunningRace = activeRace?.status === "running"
  const isAwaitingJudge = activeRace?.status === "awaiting_judge"
  const totalSlots = activeRace?.results.length ?? 0
  const completedSlots =
    activeRace?.results.filter(
      (r) => r.status !== "queued" && r.status !== "running",
    ).length ?? 0
  const progressPct =
    totalSlots > 0 ? Math.round((completedSlots / totalSlots) * 100) : 0
  const anyGatePassed = Boolean(
    activeRace && activeRace.summaries.some((s) => s.gatePassed && s.itemsCompleted > 0),
  )
  const connectedHarnessLabel =
    config.onboarding.connectedHarnessName?.trim() || "Local Harness"

  const hasCustomizedAdvanced =
    advSuiteDepth !== "pilot" ||
    advTrials > 1 ||
    Boolean(advJudgeModel.trim()) ||
    !advRedTeam

  const validatedCount = proposedItems.filter(
    (i) => itemDecisions[i.id] === "validated",
  ).length
  const rejectedCount = proposedItems.filter(
    (i) => itemDecisions[i.id] === "rejected",
  ).length

  return (
    <div
      className={cn(
        "flex w-full flex-col overflow-x-hidden bg-background text-foreground",
        step === 3 ? "h-dvh overflow-hidden" : "min-h-dvh",
      )}
    >
      {/* ElevenLabs × Vercel Minimal Studio Header */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/75 bg-background/90 px-4 backdrop-blur-md sm:h-16 sm:px-10">
        {/* Vercel diagonal-slash breadcrumb */}
        <div className="flex min-w-0 items-center gap-2 text-[13px] sm:gap-2.5">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(15,15,20,0.12)]">
            <Flag className="size-3.5" />
          </div>
          <span className="font-semibold tracking-tight text-foreground">
            EvalRace
          </span>
          <span className="hidden text-border sm:inline">/</span>
          <span className="hidden max-w-[160px] truncate text-muted-foreground sm:inline">
            {config.projectName}
          </span>
        </div>

        {/* Calm Minimal 4-Step Stepper */}
        <nav
          aria-label="Guided onboarding steps"
          className="hidden items-center gap-1 md:flex"
        >
          {stepsMeta.map((s, idx) => {
            const active = step === s.num
            const done =
              !fresh &&
              ((s.num === 1 &&
                (pendingProposals.length > 0 ||
                  config.onboarding.repoAnalyzed)) ||
                (s.num === 2 &&
                  pendingProposals.length === 0 &&
                  config.onboarding.datasetReviewed) ||
                (s.num === 3 &&
                  Boolean(activeRace && activeRace.status !== "running")))
            return (
              <div key={s.num} className="flex items-center">
                <button
                  type="button"
                  onClick={() => setStep(s.num)}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs transition-all cursor-pointer",
                    active
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-5 items-center justify-center rounded-full font-mono text-[10.5px] font-medium transition-colors",
                      active
                        ? "bg-primary text-primary-foreground"
                        : done
                          ? "bg-frontier-soft text-frontier"
                          : "border border-border bg-card text-muted-foreground",
                    )}
                  >
                    {done && !active ? (
                      <Check className="size-3" />
                    ) : (
                      s.num
                    )}
                  </span>
                  <span>{s.label}</span>
                </button>
                {idx < stepsMeta.length - 1 ? (
                  <span className="mx-1 h-px w-4 bg-border" />
                ) : null}
              </div>
            )
          })}
        </nav>

        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 rounded-full px-3 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => onEnterStudio("brief", activeRace?.id ?? null)}
        >
          Dashboard
          <ArrowRight data-icon="inline-end" />
        </Button>
      </header>

      {/* Mobile Compact 4-Step Progress Bar (visible below md) */}
      <nav
        aria-label="Mobile wizard steps"
        className="grid grid-cols-4 gap-1 border-b border-border/75 bg-background px-3 py-2 md:hidden"
      >
        {stepsMeta.map((s) => {
          const active = step === s.num
          const done =
            !fresh &&
            ((s.num === 1 &&
              (pendingProposals.length > 0 ||
                config.onboarding.repoAnalyzed)) ||
              (s.num === 2 &&
                pendingProposals.length === 0 &&
                config.onboarding.datasetReviewed) ||
              (s.num === 3 &&
                Boolean(activeRace && activeRace.status !== "running")))
          return (
            <button
              key={s.num}
              type="button"
              onClick={() => setStep(s.num)}
              className={cn(
                "flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs transition-colors cursor-pointer",
                active
                  ? "bg-secondary font-medium text-foreground"
                  : "text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-full font-mono text-[10px]",
                  active
                    ? "bg-primary text-primary-foreground"
                    : done
                      ? "bg-frontier-soft text-frontier"
                      : "border border-border bg-card text-muted-foreground",
                )}
              >
                {done && !active ? <Check className="size-2.5" /> : s.num}
              </span>
              <span className="truncate">{s.label}</span>
            </button>
          )
        })}
      </nav>

      {/* Main Guided Canvas */}
      <main
        className={cn(
          "flex flex-1 flex-col",
          step === 3
            ? "min-h-0 overflow-hidden p-0"
            : "items-center justify-start px-4 py-6 sm:px-10 sm:py-10",
        )}
      >
        <div
          className={cn(
            "w-full",
            step !== 3 && "studio-enter",
            step === 1
              ? "max-w-[660px]"
              : step === 2
                ? "max-w-4xl"
                : step === 3
                  ? "flex min-h-0 flex-1 flex-col overflow-hidden"
                  : "max-w-5xl",
          )}
        >
          {/* ==================== STEP 1: SETUP (ELEVENLABS PROMPT STUDIO) ==================== */}
          {step === 1 ? (
            <div className="flex flex-col gap-9">
              {/* Calm Editorial Heading */}
              <div className="flex flex-col gap-2.5">
                <h1 className="font-display text-[28px] font-semibold leading-[1.15] tracking-tight text-foreground sm:text-[32px]">
                  Evaluate {config.projectName}
                </h1>
                <p className="max-w-lg text-[15px] leading-relaxed text-muted-foreground">
                  Describe what you want to decide, paste the prompt into your
                  coding agent, and review the plan before running.
                </p>
              </div>

              {/* Unified ElevenLabs Studio Composer Surface */}
              <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_2px_16px_rgba(15,15,20,0.03)] sm:rounded-3xl">
                {/* Section 1: Goal Composer */}
                <div className="flex flex-col gap-4 p-4 sm:p-7">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="wizard-goal-input"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      Evaluation goal
                    </label>
                    <span className="font-mono text-[11px] text-muted-foreground/75">
                      {tenantId}/{projectId}
                    </span>
                  </div>

                  <Textarea
                    id="wizard-goal-input"
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder="What are you trying to decide in plain English?"
                    className="min-h-[76px] resize-none rounded-2xl border-border/80 bg-background/60 px-4 py-3 text-[15px] leading-relaxed shadow-none focus-visible:bg-card"
                  />

                  {/* Short Crisp Suggestion Pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {GOAL_PRESETS.map((preset) => {
                      const selected = goal === preset.full
                      return (
                        <button
                          key={preset.short}
                          type="button"
                          onClick={() => setGoal(preset.full)}
                          className={cn(
                            "rounded-full px-3 py-1.5 text-xs transition-all cursor-pointer",
                            selected
                              ? "bg-primary font-medium text-primary-foreground"
                              : "bg-secondary/80 text-muted-foreground hover:bg-accent hover:text-foreground",
                          )}
                        >
                          {preset.short}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Section 2: Clean Inline Settings */}
                <div className="flex flex-col gap-5 border-t border-border/75 px-4 py-5 sm:px-7">
                  {/* Target Agent Picker (only shown when repo has 2+ agents) */}
                  {agents.length >= 2 ? (
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        Target agent
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {agents.map((ag) => {
                          const active = targetAgentId === ag.id
                          return (
                            <button
                              key={ag.id}
                              type="button"
                              onClick={() => setTargetAgentId(ag.id)}
                              className={cn(
                                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                                active
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                              )}
                            >
                              <Bot className="size-3" />
                              {ag.name}
                            </button>
                          )
                        })}
                        <button
                          type="button"
                          onClick={() => setTargetAgentId("all")}
                          className={cn(
                            "rounded-full border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                            targetAgentId === "all"
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                          )}
                        >
                          All / New agent
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {/* Target Mode + Model Mix in calm horizontal rhythm */}
                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        What to test
                      </span>
                      <div className="inline-flex rounded-full border border-border bg-sidebar p-1">
                        <button
                          type="button"
                          onClick={() => setTargetMode("agent")}
                          className={cn(
                            "flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                            targetMode === "agent"
                              ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,15,20,0.06)]"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          Real Agent + Tools
                        </button>
                        <button
                          type="button"
                          onClick={() => setTargetMode("direct")}
                          className={cn(
                            "flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                            targetMode === "direct"
                              ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,15,20,0.06)]"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          Direct Models
                        </button>
                      </div>
                      <span className="text-[11.5px] text-muted-foreground/85">
                        {targetMode === "agent"
                          ? "Runs your actual app tools & retrieval locally."
                          : "Fast prompt-only model comparison (no app tools)."}
                      </span>
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        Model mix
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {MODEL_PREFS.map((pref) => {
                          const active = modelPref === pref.id
                          return (
                            <button
                              key={pref.id}
                              type="button"
                              onClick={() => setModelPref(pref.id)}
                              title={pref.hint}
                              className={cn(
                                "rounded-full border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                                active
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                              )}
                            >
                              {pref.label}
                            </button>
                          )
                        })}
                      </div>
                      <span className="text-[11.5px] text-muted-foreground/85">
                        {MODEL_PREFS.find((p) => p.id === modelPref)?.hint}
                      </span>
                    </div>
                  </div>

                  {/* Quiet Progressive Disclosure: Advanced Options */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedEval((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                    >
                      {showAdvancedEval ? (
                        <ChevronDown className="size-3.5" />
                      ) : (
                        <ChevronRight className="size-3.5" />
                      )}
                      <span>Advanced options</span>
                      {hasCustomizedAdvanced ? (
                        <span className="ml-1 size-1.5 rounded-full bg-frontier" />
                      ) : null}
                    </button>

                    {showAdvancedEval ? (
                      <div className="mt-4 grid grid-cols-1 gap-4 rounded-2xl border border-border/80 bg-sidebar/45 p-4 sm:grid-cols-2">
                        <div className="flex flex-col gap-1.5">
                          <span className="text-[11.5px] font-medium text-foreground">
                            Suite size
                          </span>
                          <div className="flex gap-1">
                            {(
                              [
                                { id: "pilot", label: "Pilot (6–10)" },
                                { id: "standard", label: "Std (10–14)" },
                                { id: "deep", label: "Deep (15+)" },
                              ] as const
                            ).map((d) => (
                              <button
                                key={d.id}
                                type="button"
                                onClick={() => setAdvSuiteDepth(d.id)}
                                className={cn(
                                  "flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer",
                                  advSuiteDepth === d.id
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-card text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {d.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <span className="text-[11.5px] font-medium text-foreground">
                            Trials per question
                          </span>
                          <div className="flex gap-1">
                            {([1, 2, 3] as const).map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => setAdvTrials(t)}
                                className={cn(
                                  "flex-1 rounded-lg border px-2 py-1.5 font-mono text-[11px] font-medium transition-colors cursor-pointer",
                                  advTrials === t
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-card text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {t}×
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <span className="text-[11.5px] font-medium text-foreground">
                            External judge model (optional)
                          </span>
                          <Input
                            value={advJudgeModel}
                            onChange={(e) => setAdvJudgeModel(e.target.value)}
                            placeholder="Blank = $0 blind harness judging"
                            className="h-8 font-mono text-[11.5px]"
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2">
                          <div className="flex flex-col">
                            <span className="text-[11.5px] font-medium text-foreground">
                              Red-team probes
                            </span>
                            <span className="text-[10.5px] text-muted-foreground">
                              Refusal &amp; injection traps
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setAdvRedTeam((v) => !v)}
                            className={cn(
                              "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                              advRedTeam
                                ? "border-frontier-border bg-frontier-soft text-frontier"
                                : "border-border bg-sidebar text-muted-foreground",
                            )}
                          >
                            {advRedTeam ? "On" : "Off"}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Section 3: Universal Agent Handoff Footer */}
                <div className="flex flex-col gap-4 border-t border-border/80 bg-sidebar/55 px-4 py-5 sm:px-7">
                  {/* Single Universal Prompt Info + Quiet Toggles */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-muted-foreground">
                      Same prompt works in Claude Code, Antigravity, Codex,
                      Cursor &amp; Gemini CLI
                    </span>

                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      <button
                        type="button"
                        onClick={() => setShowMcpConnect((v) => !v)}
                        className="transition-colors hover:text-foreground cursor-pointer"
                      >
                        {showMcpConnect ? "Hide MCP setup" : "Connect MCP"}
                      </button>
                      <span className="text-border">·</span>
                      <button
                        type="button"
                        onClick={() => setShowPromptPreview((v) => !v)}
                        className="transition-colors hover:text-foreground cursor-pointer"
                      >
                        {showPromptPreview ? "Hide prompt" : "Preview prompt"}
                      </button>
                    </div>
                  </div>

                  {/* Collapsible One-Time MCP Connect (per-client command ONLY lives here) */}
                  {showMcpConnect ? (
                    <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          One-time local MCP setup
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {(
                            ["antigravity", "claude", "codex", "cursor"] as const
                          ).map((id) => {
                            const active = mcpGuideTab === id
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => setMcpGuideTab(id)}
                                className={cn(
                                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-all cursor-pointer",
                                  active
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-secondary/80 text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {mcpCommandByTab[id].label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 rounded-xl border border-border/80 bg-sidebar/50 px-3 py-2">
                        <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground">
                          {activeMcpTab.cmd}
                        </code>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 shrink-0 rounded-lg px-2.5 text-[11.5px]"
                          onClick={() =>
                            void copyText(
                              activeMcpTab.cmd,
                              `${activeMcpTab.label} MCP command`,
                            )
                          }
                        >
                          <Copy className="size-3" />
                          Copy
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {/* Collapsible Prompt Preview */}
                  {showPromptPreview ? (
                    <pre className="max-h-44 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-card p-3.5 font-mono text-[11px] leading-relaxed text-foreground/85">
                      {manualPrompt}
                    </pre>
                  ) : null}

                  {/* Single Signature ElevenLabs Universal Pill CTA */}
                  <Button
                    size="lg"
                    className="h-11 w-full rounded-full text-[13.5px] font-medium"
                    onClick={async () => {
                      await copyText(manualPrompt, "evaluation prompt")
                      setCopiedPrompt(true)
                      setTimeout(() => setCopiedPrompt(false), 2600)
                    }}
                  >
                    {copiedPrompt ? (
                      <>
                        <Check className="size-4" />
                        Copied — paste into your coding agent chat
                      </>
                    ) : (
                      <>
                        <Copy className="size-4" />
                        Copy evaluation prompt
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {/* Quiet Slack-style Live Sync Stream */}
              <div className="flex flex-col gap-3 px-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-2 text-muted-foreground">
                    <span className="relative flex size-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-frontier opacity-50" />
                      <span className="relative inline-flex size-2 rounded-full bg-frontier" />
                    </span>
                    <span className="text-foreground/90">
                      {config.onboarding.harnessConnectedAt
                        ? `Connected to ${config.onboarding.connectedHarnessName ?? "coding agent"}`
                        : "Waiting for your coding agent over local MCP"}
                    </span>
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      void copyText(resumePrompt, "resume prompt")
                    }
                    className="text-xs text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                  >
                    Copy resume prompt
                  </button>
                </div>

                {mcpActivity.length > 0 ? (
                  <div className="flex flex-col divide-y divide-border/70 rounded-2xl border border-border bg-card">
                    {mcpActivity.slice(0, 5).map((act) => (
                      <div
                        key={act.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono text-[11px] font-medium text-foreground">
                            {act.tool}
                          </span>
                          <span className="mx-2 text-border">·</span>
                          <span className="text-muted-foreground">
                            {act.summary}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground/80">
                          {relativeTime(act.at)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Continuation Link if plan is already staged or approved */}
              {pendingProposals.length > 0 ? (
                <div className="flex items-center justify-between rounded-2xl border border-frontier-border bg-frontier-soft/50 px-5 py-3.5">
                  <span className="text-[13px] font-medium text-foreground">
                    Your agent staged {pendingProposals.length} plan proposal
                    {pendingProposals.length === 1 ? "" : "s"} for review.
                  </span>
                  <Button size="sm" onClick={() => setStep(2)}>
                    Review plan
                    <ArrowRight data-icon="inline-end" />
                  </Button>
                </div>
              ) : datasetItems.length > 0 && config.racers.length > 0 ? (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="text-xs text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                  >
                    Existing suite ready ({datasetItems.length} questions ·{" "}
                    {config.racers.filter((r) => r.enabled).length} models) —
                    continue to Review →
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* ==================== STEP 2: REVIEW PLAN ==================== */}
          {step === 2 ? (
            <div className="flex flex-col gap-8">
              {/* Calm Editorial Header */}
              <div className="flex flex-wrap items-end justify-between gap-6">
                <div className="flex flex-col gap-2">
                  <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    <span
                      className={cn(
                        "size-2 rounded-full",
                        pendingProposals.length > 0
                          ? "bg-warning"
                          : "bg-frontier",
                      )}
                    />
                    <span>
                      {pendingProposals.length > 0
                        ? "Approval required before running"
                        : "Plan approved and ready"}
                    </span>
                  </div>
                  <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
                    {planDetails?.objective ?? "Review your evaluation plan"}
                  </h1>
                  <p className="max-w-xl text-[13.5px] text-muted-foreground">
                    Check the questions, competing models, and spend cap. You
                    can validate, edit, or drop any prompt before starting.
                  </p>
                </div>

                {/* Inline Spend Cap */}
                <div className="flex items-center gap-2.5 rounded-full border border-border bg-card px-4 py-1.5">
                  <span className="text-xs text-muted-foreground">
                    Budget cap
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    $
                  </span>
                  <input
                    value={budgetCapInput}
                    onChange={(e) => setBudgetCapInput(e.target.value)}
                    aria-label="Hard spend cap USD"
                    className="w-14 bg-transparent font-mono text-[13px] font-medium text-foreground outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* Vercel-Style Flat Metric Summary Strip */}
              <div className="grid grid-cols-2 divide-y divide-border/80 rounded-2xl border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                <div className="flex flex-col gap-1 px-5 py-4">
                  <span className="text-[11px] text-muted-foreground">Mode</span>
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                    {proposedIsAdapter ? (
                      <Bot className="size-3.5 text-frontier" />
                    ) : (
                      <Cpu className="size-3.5 text-muted-foreground" />
                    )}
                    {proposedIsAdapter ? "Real Agent" : "Direct API"}
                  </span>
                </div>
                <div className="flex flex-col gap-1 px-5 py-4">
                  <span className="text-[11px] text-muted-foreground">
                    Questions
                  </span>
                  <span className="font-mono text-[13px] font-medium text-foreground tabular-nums">
                    {proposedItems.length - rejectedCount} active
                    {validatedCount > 0 ? ` · ${validatedCount} verified` : ""}
                  </span>
                </div>
                <div className="flex flex-col gap-1 px-5 py-4">
                  <span className="text-[11px] text-muted-foreground">
                    Models
                  </span>
                  <span className="font-mono text-[13px] font-medium text-foreground tabular-nums">
                    {proposedRacers.length} competing
                  </span>
                </div>
                <div className="flex flex-col gap-1 px-5 py-4">
                  <span className="text-[11px] text-muted-foreground">
                    Plan tiers
                  </span>
                  <span className="font-mono text-[13px] font-medium text-foreground tabular-nums">
                    {proposedPlans.length > 0
                      ? `${proposedPlans.length} tiers`
                      : "Default"}
                  </span>
                </div>
              </div>

              {/* Pixel-Aligned Vercel Underline Sub-Navigation */}
              <UnderlineTabs
                value={step2Tab}
                onChange={setStep2Tab}
                items={[
                  {
                    id: "questions",
                    label: "Questions",
                    count: proposedItems.length,
                  },
                  {
                    id: "models",
                    label: "Models",
                    count: proposedRacers.length,
                  },
                  { id: "setup", label: "Adapter & Plans" },
                ]}
                rightSlot={
                  step2Tab === "questions" && pendingProposals.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setShowAllProposalsRaw((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                    >
                      <FileText className="size-3.5" />
                      {showAllProposalsRaw ? "Structured list" : "View raw .md"}
                    </button>
                  ) : undefined
                }
              />

              {/* TAB: QUESTIONS */}
              {step2Tab === "questions" ? (
                showAllProposalsRaw && pendingProposals.length > 0 ? (
                  <div className="eval-prose flex flex-col gap-4 rounded-2xl border border-border bg-card p-6 text-xs">
                    {pendingProposals.map((prop) => (
                      <div key={prop.id}>
                        <Markdown remarkPlugins={[remarkGfm]}>
                          {prop.markdownPreview}
                        </Markdown>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="divide-y divide-border/80 overflow-hidden rounded-2xl border border-border bg-card">
                    {proposedItems.map((rawItem) => {
                      const edit = itemEdits[rawItem.id]
                      const item = edit ? { ...rawItem, ...edit } : rawItem
                      const decision = itemDecisions[item.id] ?? "proposed"
                      const isRejected = decision === "rejected"
                      const isValidated = decision === "validated"
                      const isEditing = editingItemId === item.id

                      return (
                        <div
                          key={item.id}
                          className={cn(
                            "flex flex-col gap-3 px-6 py-4.5 transition-colors",
                            isRejected && "bg-sidebar/40 opacity-55",
                            isValidated && "bg-frontier-soft/25",
                          )}
                        >
                          {isEditing ? (
                            <div className="flex flex-col gap-3">
                              <Textarea
                                value={editPromptDraft}
                                onChange={(e) =>
                                  setEditPromptDraft(e.target.value)
                                }
                                className="min-h-[72px] text-[13px]"
                                placeholder="Question prompt"
                              />
                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <Input
                                  value={editMustDraft}
                                  onChange={(e) =>
                                    setEditMustDraft(e.target.value)
                                  }
                                  className="h-9 font-mono text-xs"
                                  placeholder="Must include (comma-separated)"
                                />
                                <Textarea
                                  value={editRubricDraft}
                                  onChange={(e) =>
                                    setEditRubricDraft(e.target.value)
                                  }
                                  className="min-h-[40px] text-xs"
                                  placeholder="Rubric criteria (one per line)"
                                />
                              </div>
                              <div className="flex justify-end gap-2">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setEditingItemId(null)}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  size="sm"
                                  onClick={() => {
                                    const nextRubric = editRubricDraft
                                      .split("\n")
                                      .map((l) => l.trim())
                                      .filter((l) => l.length >= 3)
                                      .map((criterion, idx) => ({
                                        id:
                                          item.rubric[idx]?.id ??
                                          `check_${idx + 1}`,
                                        criterion,
                                        critical:
                                          item.rubric[idx]?.critical ??
                                          idx === 0,
                                      }))
                                    setItemEdits((prev) => ({
                                      ...prev,
                                      [item.id]: {
                                        prompt:
                                          editPromptDraft.trim() || item.prompt,
                                        mustInclude: editMustDraft
                                          .split(",")
                                          .map((s) => s.trim())
                                          .filter(Boolean),
                                        rubric: nextRubric,
                                      },
                                    }))
                                    setEditingItemId(null)
                                  }}
                                >
                                  Save changes
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <p
                                  className={cn(
                                    "text-[13.5px] leading-relaxed text-foreground",
                                    isRejected && "line-through",
                                  )}
                                >
                                  {item.prompt}
                                </p>
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted-foreground">
                                  <span className="capitalize text-foreground/75">
                                    {item.scenarioType}
                                  </span>
                                  <span className="text-border">·</span>
                                  <span className="font-mono text-[11px]">
                                    {item.id}.md
                                  </span>
                                  {item.rubric.length > 0 ? (
                                    <>
                                      <span className="text-border">·</span>
                                      <span className="truncate">
                                        {item.rubric[0].criterion}
                                        {item.rubric.length > 1
                                          ? ` (+${item.rubric.length - 1})`
                                          : ""}
                                      </span>
                                    </>
                                  ) : null}
                                </div>
                              </div>

                              {pendingProposals.length > 0 ? (
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setItemDecisions((prev) => ({
                                        ...prev,
                                        [item.id]:
                                          prev[item.id] === "validated"
                                            ? "proposed"
                                            : "validated",
                                      }))
                                    }
                                    className={cn(
                                      "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                                      isValidated
                                        ? "border-frontier-border bg-frontier-soft text-frontier"
                                        : "border-border bg-card text-muted-foreground hover:text-foreground",
                                    )}
                                  >
                                    {isValidated ? "Verified" : "Verify"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingItemId(item.id)
                                      setEditPromptDraft(item.prompt)
                                      setEditMustDraft(
                                        item.mustInclude.join(", "),
                                      )
                                      setEditRubricDraft(
                                        item.rubric
                                          .map((r) => r.criterion)
                                          .join("\n"),
                                      )
                                    }}
                                    className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                                  >
                                    <Edit3 className="inline size-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setItemDecisions((prev) => ({
                                        ...prev,
                                        [item.id]:
                                          prev[item.id] === "rejected"
                                            ? "proposed"
                                            : "rejected",
                                      }))
                                    }
                                    className={cn(
                                      "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                                      isRejected
                                        ? "border-border bg-card text-foreground"
                                        : "border-transparent text-muted-foreground hover:text-destructive",
                                    )}
                                  >
                                    {isRejected ? "Restore" : "Drop"}
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )
              ) : null}

              {/* TAB: MODELS */}
              {step2Tab === "models" ? (
                <div className="divide-y divide-border/80 overflow-hidden rounded-2xl border border-border bg-card">
                  {proposedRacers.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-medium text-foreground">
                            {r.name}
                          </span>
                          {r.isBaseline ? (
                            <Badge variant="secondary">Baseline</Badge>
                          ) : null}
                          {r.properties.provider?.zdr ? (
                            <Badge variant="frontier">ZDR</Badge>
                          ) : null}
                        </div>
                        <span className="mt-0.5 block font-mono text-xs text-muted-foreground">
                          {r.modelId}
                        </span>
                      </div>
                      {r.notes ? (
                        <span className="text-xs text-muted-foreground">
                          {r.notes}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {/* TAB: ADAPTER, INVENTORY & PLANS */}
              {step2Tab === "setup" ? (
                <div className="flex flex-col gap-6">
                  {planDetails?.adapterFile ? (
                    <div className="rounded-2xl border border-border bg-card p-6">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <h3 className="text-sm font-semibold text-foreground">
                            Real Agent Adapter
                          </h3>
                          <p className="font-mono text-xs text-muted-foreground">
                            {planDetails.adapterFile.command}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setShowAdapterCode((v) => !v)}
                        >
                          <FileCode2 data-icon="inline-start" />
                          {showAdapterCode ? "Hide code" : "Inspect adapter"}
                        </Button>
                      </div>
                      {showAdapterCode ? (
                        <pre className="mt-4 max-h-64 overflow-auto rounded-xl border border-border bg-sidebar p-4 font-mono text-[11px] leading-relaxed text-foreground">
                          {planDetails.adapterFile.code}
                        </pre>
                      ) : null}
                    </div>
                  ) : !proposedIsAdapter ? (
                    <div className="rounded-2xl border border-border bg-sidebar/50 px-5 py-4 text-xs leading-relaxed text-muted-foreground">
                      This plan compares models directly via API prompt without
                      your app tools. To test your real agent instead, request
                      changes below or switch mode in Setup.
                    </div>
                  ) : null}

                  {proposedPlans.length > 0 ? (
                    <div className="divide-y divide-border/80 overflow-hidden rounded-2xl border border-border bg-card">
                      {proposedPlans.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between px-6 py-4 text-[13px]"
                        >
                          <div>
                            <div className="font-medium text-foreground">
                              {t.name}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {t.expectedQueriesPerMonth} queries/mo
                              {t.requireZeroDataRetention
                                ? " · ZDR required"
                                : ""}
                            </div>
                          </div>
                          <span className="font-mono text-xs font-medium text-foreground">
                            {t.monthlyPrice === 0
                              ? "Free"
                              : `${t.currency === "EUR" ? "€" : "$"}${t.monthlyPrice}/mo`}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {inventoryDraft ?? status.inventory ? (
                    <AppInventoryCard
                      inventory={(inventoryDraft ?? status.inventory)!}
                      onChange={(next) => setInventoryDraft(next)}
                      mode="review"
                    />
                  ) : null}
                </div>
              ) : null}

              {/* Provider-aware credential check — only shown when an active provider lacks credentials */}
              {needsOpenRouterKey ? (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-warning-border bg-warning-soft/50 px-5 py-4">
                  <div className="flex items-center gap-2.5 text-[13px] font-medium text-foreground">
                    <KeyRound className="size-4 text-warning" />
                    <span>Add your OpenRouter API key to run the race</span>
                  </div>
                  <div className="flex flex-1 items-center gap-2 sm:max-w-sm">
                    <Input
                      type="password"
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      placeholder="sk-or-v1-…"
                      className="h-9 bg-card font-mono text-xs"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleSaveApiKey}
                      disabled={!apiKeyDraft.trim()}
                    >
                      Save
                    </Button>
                  </div>
                </div>
              ) : missingOtherProviders.length > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-warning-border bg-warning-soft/50 px-5 py-4">
                  <div className="flex items-center gap-2.5 text-[13px] font-medium text-foreground">
                    <KeyRound className="size-4 shrink-0 text-warning" />
                    <span>
                      Missing credentials for{" "}
                      {missingOtherProviders.map((p) => p.name).join(", ")}. Set{" "}
                      <code className="font-mono text-xs">
                        {missingOtherProviders
                          .map((p) => p.apiKeyEnv || "API_KEY")
                          .join(", ")}
                      </code>{" "}
                      in your repo <code className="font-mono text-xs">.env</code>{" "}
                      or configure in Settings.
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Serene Docked Bottom Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  {pendingProposals.length > 0 ? (
                    <>
                      <button
                        type="button"
                        onClick={handleApproveOnly}
                        className="transition-colors hover:text-foreground cursor-pointer"
                      >
                        Approve files only
                      </button>
                      <span className="text-border">·</span>
                      <button
                        type="button"
                        onClick={() => setShowRejectBox((v) => !v)}
                        className="transition-colors hover:text-destructive cursor-pointer"
                      >
                        Request changes
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground cursor-pointer"
                    >
                      <ArrowLeft className="size-3.5" />
                      Back to setup
                    </button>
                  )}
                </div>

                <Button
                  size="lg"
                  className="px-6"
                  disabled={approvingAndRunning || startRace.isPending}
                  onClick={
                    pendingProposals.length > 0
                      ? handleApproveAndRun
                      : () => {
                          const cap = Number(budgetCapInput)
                          startRace.mutate({
                            ...(selectedTargetAgent
                              ? { agentId: selectedTargetAgent.id }
                              : {}),
                            stage: "qualifying",
                            trials: 1,
                            budgetUsd:
                              Number.isFinite(cap) && cap > 0
                                ? cap
                                : config.defaultBudgetUsd,
                            useCache: true,
                          })
                        }
                  }
                >
                  {approvingAndRunning || startRace.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Play className="size-3.5" />
                  )}
                  {pendingProposals.length > 0
                    ? "Approve & Start Race"
                    : "Start Race"}
                </Button>
              </div>

              {showRejectBox ? (
                <div className="flex items-center gap-2 rounded-2xl border border-border bg-card p-3">
                  <Input
                    value={rejectNote}
                    onChange={(e) => setRejectNote(e.target.value)}
                    placeholder="Tell your agent what to revise…"
                    className="h-9 text-xs"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleRejectPending}
                  >
                    <X className="size-3.5" />
                    Send back
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* ==================== STEP 3: FULLSCREEN LIVE RACE CONTROL ==================== */}
          {step === 3 ? (
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col overflow-hidden bg-background",
                raceFullscreen && "fixed inset-0 z-50 h-dvh w-screen",
              )}
            >
              {/* Sleek Single-Line Race Control Telemetry Bar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-border/80 bg-background/95 px-4 py-2.5 backdrop-blur-md sm:px-6">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5 sm:gap-3">
                  <span className="inline-flex items-center gap-2 text-[13px] font-semibold tracking-tight text-foreground">
                    {isRunningRace ? (
                      <Loader2 className="size-3.5 animate-spin text-live" />
                    ) : isAwaitingJudge ? (
                      <Scale className="size-3.5 text-warning" />
                    ) : !activeRace ? (
                      <Radio className="size-3.5 text-muted-foreground" />
                    ) : anyGatePassed ? (
                      <CheckCircle2 className="size-3.5 text-frontier" />
                    ) : (
                      <AlertTriangle className="size-3.5 text-warning" />
                    )}
                    <span>
                      {isRunningRace
                        ? "Racing live"
                        : isAwaitingJudge
                          ? "Harness judging"
                          : !activeRace
                            ? "Ready on grid"
                            : "Race complete"}
                    </span>
                  </span>

                  {/* Compact Live Progress Bar */}
                  {activeRace ? (
                    <>
                      <div className="hidden items-center gap-2 sm:flex">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all duration-300",
                              isRunningRace
                                ? "bg-live"
                                : isAwaitingJudge
                                  ? "bg-warning"
                                  : anyGatePassed
                                    ? "bg-frontier"
                                    : "bg-destructive",
                            )}
                            style={{ width: `${Math.max(progressPct, isRunningRace ? 6 : 0)}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                          {completedSlots}/{totalSlots}
                        </span>
                      </div>
                      <span className="text-border">·</span>
                      <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                        <strong className="font-medium text-foreground">
                          {formatUsd(activeRace.spentUsd)}
                        </strong>{" "}
                        / {formatUsd(activeRace.budgetUsd, 2)}
                      </span>
                    </>
                  ) : null}

                  <span className="hidden text-border md:inline">·</span>
                  <span className="hidden items-center gap-1.5 font-mono text-[11px] text-muted-foreground md:inline-flex">
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        isRunningRace
                          ? "bg-live race-live-pulse animate-pulse"
                          : sseConnected
                            ? "bg-frontier"
                            : "bg-muted-foreground/40",
                      )}
                    />
                    {connectedHarnessLabel}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <FilterSegmented
                    value={step3View}
                    onChange={setStep3View}
                    options={[
                      { id: "graph", label: "Track" },
                      { id: "cards", label: "Lanes" },
                    ]}
                  />

                  <Button
                    type="button"
                    size="sm"
                    variant={feedOpen ? "secondary" : "outline"}
                    aria-label="Live Feed"
                    aria-pressed={feedOpen}
                    onClick={() => setFeedOpen((v) => !v)}
                    className="gap-1.5"
                  >
                    <PanelRight className="size-3.5" />
                    <span className="hidden sm:inline">Live Feed</span>
                    {isRunningRace ? (
                      <span className="size-1.5 rounded-full bg-live race-live-pulse animate-pulse" />
                    ) : null}
                  </Button>

                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    onClick={() => setRaceFullscreen((v) => !v)}
                    title={
                      raceFullscreen
                        ? "Exit fullscreen (Esc)"
                        : "Fullscreen live race"
                    }
                    className="hidden sm:inline-flex"
                  >
                    {raceFullscreen ? <Minimize2 /> : <Maximize2 />}
                  </Button>

                  {isRunningRace && activeRace ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => stopRace.mutate(activeRace.id)}
                    >
                      <Square className="size-3" />
                      Stop
                    </Button>
                  ) : !activeRace ? (
                    <Button
                      size="sm"
                      disabled={startRace.isPending}
                      onClick={() => {
                        const cap = Number(budgetCapInput)
                        startRace.mutate({
                          stage: "qualifying",
                          trials: 1,
                          budgetUsd:
                            Number.isFinite(cap) && cap > 0
                              ? cap
                              : config.defaultBudgetUsd,
                          useCache: true,
                        })
                      }}
                    >
                      <Play className="size-3" />
                      Start Race
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setStep(4)}>
                      View Decision
                      <ArrowRight data-icon="inline-end" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Fullscreen Split Stage: Interactive React Flow Track + Collapsible Live Feed Rail */}
              <div className="relative flex min-h-0 flex-1 overflow-hidden">
                <div className="relative min-w-0 flex-1 overflow-hidden bg-sidebar/25">
                  {step3View === "graph" ? (
                    <RaceFlowCanvas
                      nodes={flowNodes}
                      edges={flowEdges}
                      layoutSignature={layoutSignature}
                      fitTrigger={feedOpen ? "feed-open" : "feed-closed"}
                      onInspect={handleInspect}
                      isFullscreen={raceFullscreen}
                      onToggleFullscreen={() => setRaceFullscreen((v) => !v)}
                      className="h-full w-full"
                    />
                  ) : (
                    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
                      <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 md:grid-cols-2">
                        {(activeRace?.summaries ?? []).map((s) => {
                          const pctDone =
                            s.itemsTotal > 0
                              ? Math.round(
                                  (s.itemsCompleted / s.itemsTotal) * 100,
                                )
                              : 0
                          const act = laneActivity[s.variantId]
                          return (
                            <button
                              key={s.variantId}
                              type="button"
                              onClick={() => openInspector(null, s.variantId)}
                              className="flex flex-col gap-3.5 rounded-2xl border border-border bg-card p-5 text-left transition-all hover:border-foreground/25 cursor-pointer"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-semibold text-foreground">
                                    {s.variantName}
                                  </div>
                                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                                    {s.modelId}
                                  </div>
                                </div>
                                {!s.gatePassed && s.itemsCompleted > 0 ? (
                                  <Badge variant="destructive">Gate fail</Badge>
                                ) : s.paretoOptimal && s.itemsCompleted > 0 ? (
                                  <Badge variant="frontier">Frontier</Badge>
                                ) : null}
                              </div>

                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                                <div
                                  className={cn(
                                    "h-full rounded-full transition-all duration-300",
                                    !s.gatePassed
                                      ? "bg-destructive"
                                      : s.paretoOptimal
                                        ? "bg-frontier"
                                        : "bg-primary",
                                  )}
                                  style={{ width: `${Math.max(4, pctDone)}%` }}
                                />
                              </div>

                              <div className="flex items-center justify-between font-mono text-xs text-muted-foreground tabular-nums">
                                <span>
                                  {s.passedCount}/{s.itemsCompleted} passed ·{" "}
                                  <strong className="font-medium text-foreground">
                                    {formatPct(s.qualityScore)}
                                  </strong>
                                </span>
                                <span>
                                  {formatUsd(s.avgCostUsd)} ·{" "}
                                  {formatMs(s.p50LatencyMs)}
                                </span>
                              </div>

                              {!s.gatePassed &&
                              (s.gateReasons?.length ?? 0) > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {(s.gateReasons ?? []).map((reason) => (
                                    <span
                                      key={reason}
                                      className="rounded-md bg-destructive-soft px-2 py-0.5 font-mono text-[10.5px] text-destructive"
                                    >
                                      {formatGateReason(reason)}
                                    </span>
                                  ))}
                                </div>
                              ) : isRunningRace && act?.toolName ? (
                                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-live">
                                  <Wrench className="size-3" />
                                  Calling {act.toolName}…
                                </span>
                              ) : null}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Single Responsive Live Harness & Race Feed Rail (Docked xl+, Drawer < xl) */}
                {feedOpen ? (
                  <>
                    <button
                      type="button"
                      aria-label="Close live feed overlay"
                      onClick={() => setFeedOpen(false)}
                      className="absolute inset-0 z-20 bg-foreground/15 backdrop-blur-[1px] xl:hidden"
                    />
                    <div className="absolute inset-y-0 right-0 z-30 flex w-[min(90vw,336px)] border-l border-border shadow-2xl xl:static xl:z-auto xl:w-[324px] xl:shrink-0 xl:border-border/80 xl:shadow-none">
                      <LiveRaceFeed
                        activeRace={activeRace}
                        laneActivity={laneActivity}
                        liveFeed={liveFeed}
                        mcpActivity={mcpActivity}
                        harnessName={connectedHarnessLabel}
                        sseConnected={sseConnected}
                        onInspect={(sc, vid, iid) => {
                          if (window.innerWidth < 1280) setFeedOpen(false)
                          handleInspect(sc, vid, iid)
                        }}
                        onClose={() => setFeedOpen(false)}
                      />
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* ==================== STEP 4: DECISION (FOCUSED, TABBED, ZERO OVERLOAD) ==================== */}
          {step === 4 ? (
            <div className="flex flex-col gap-8">
              {brief && activeRace ? (
                <>
                  {/* Editorial Verdict Header */}
                  <div className="flex flex-col gap-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                          <span
                            className={cn(
                              "size-2 rounded-full",
                              brief.isInconclusive
                                ? "bg-warning"
                                : "bg-frontier",
                            )}
                          />
                          {brief.isInconclusive
                            ? "Directional result"
                            : `${brief.confidence.charAt(0).toUpperCase()}${brief.confidence.slice(1)} confidence`}
                        </span>
                        <span className="text-border">·</span>
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {brief.sampleSize} prompts × {brief.trials}
                        </span>
                        <span className="text-border">·</span>
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {formatUsd(activeRace.spentUsd)} spent
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {brief.isInconclusive &&
                        activeRace.summaries.some((s) => s.gatePassed) ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-full"
                            disabled={promoteFinalists.isPending}
                            onClick={() =>
                              promoteFinalists.mutate({
                                runId: activeRace.id,
                                trials: 2,
                                budgetUsd: activeRace.budgetUsd,
                              })
                            }
                          >
                            <Sparkles data-icon="inline-start" />
                            Confirm with 2× Finals
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant={isPolicyAppliedForRace ? "outline" : "default"}
                          className="rounded-full px-4"
                          disabled={
                            applyRecommendation.isPending ||
                            isPolicyAppliedForRace
                          }
                          onClick={() =>
                            applyRecommendation.mutate({ runId: activeRace.id })
                          }
                        >
                          {isPolicyAppliedForRace ? (
                            <CheckCircle2
                              data-icon="inline-start"
                              className="text-frontier"
                            />
                          ) : (
                            <ShieldCheck data-icon="inline-start" />
                          )}
                          {isPolicyAppliedForRace
                            ? "Recommendation Applied"
                            : "Approve Recommendation"}
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      <h1 className="font-display text-2xl font-semibold leading-snug tracking-tight text-foreground sm:text-[30px]">
                        {brief.headline}
                      </h1>
                      <p className="max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
                        {brief.summary}
                      </p>
                    </div>

                    {/* Collapsible Honest Caveats (calm, zero clutter) */}
                    {brief.inconclusiveReasons.length > 0 ? (
                      <div>
                        <button
                          type="button"
                          onClick={() => setShowCaveats((v) => !v)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-warning transition-opacity hover:opacity-80 cursor-pointer"
                        >
                          <AlertTriangle className="size-3.5" />
                          <span>
                            {brief.inconclusiveReasons.length} note
                            {brief.inconclusiveReasons.length === 1 ? "" : "s"}{" "}
                            before shipping
                          </span>
                          {showCaveats ? (
                            <ChevronDown className="size-3.5" />
                          ) : (
                            <ChevronRight className="size-3.5" />
                          )}
                        </button>
                        {showCaveats ? (
                          <ul className="mt-2.5 flex flex-col gap-1.5 rounded-2xl border border-warning-border bg-warning-soft/45 px-5 py-3.5 text-xs leading-relaxed text-foreground/85">
                            {brief.inconclusiveReasons.map((r, i) => (
                              <li key={i} className="flex items-start gap-2">
                                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-warning" />
                                <span>{r}</span>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Compact Evolution Diff Inline Strip */}
                    {latestEvolutionDiff &&
                    latestEvolutionDiff.headRunId === activeRace.id ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <GitCompareArrows className="size-3.5 text-muted-foreground" />
                          <span className="font-medium text-foreground">
                            {latestEvolutionDiff.headline}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            +{latestEvolutionDiff.fixedCount} fixed · -
                            {latestEvolutionDiff.regressedCount} regressed
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onEnterStudio("evolution", activeRace.id)
                          }
                          className="font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                        >
                          View evolution →
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {/* Pixel-Aligned Vercel Underline Tabs for Focused Exploration */}
                  <UnderlineTabs
                    value={step4Tab}
                    onChange={setStep4Tab}
                    items={[
                      { id: "overview", label: "Standings & Evidence" },
                      { id: "charts", label: "Charts" },
                      ...(recommendations.length > 0
                        ? [{ id: "plans" as const, label: "Plan Tiers" }]
                        : []),
                      { id: "next", label: "Next Runs" },
                    ]}
                  />

                  {/* TAB: STANDINGS & EVIDENCE */}
                  {step4Tab === "overview" ? (
                    <div className="flex flex-col gap-7">
                      <ModelLeaderboardTable
                        race={activeRace}
                        onSelectVariant={(variantId) =>
                          openInspector(null, variantId)
                        }
                      />

                      {/* Clean 2-Column Verified Evidence Pair */}
                      {brief.bestExample || brief.notableFailure ? (
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                          {brief.bestExample ? (
                            <button
                              type="button"
                              onClick={() =>
                                openInspector(
                                  null,
                                  null,
                                  brief.bestExample!.itemId,
                                )
                              }
                              className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-5 text-left transition-all hover:border-frontier-border cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="inline-flex items-center gap-1.5 font-medium text-frontier">
                                  <span className="size-1.5 rounded-full bg-frontier" />
                                  Strongest answer ·{" "}
                                  {brief.bestExample.variantName}
                                </span>
                                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                  {formatMs(brief.bestExample.latencyMs)}
                                </span>
                              </div>
                              <p className="text-[13px] font-medium text-foreground">
                                {brief.bestExample.promptPreview}
                              </p>
                              <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                                {brief.bestExample.answerPreview}
                              </p>
                            </button>
                          ) : null}

                          {brief.notableFailure ? (
                            <button
                              type="button"
                              onClick={() =>
                                openInspector(
                                  null,
                                  null,
                                  brief.notableFailure!.itemId,
                                )
                              }
                              className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-5 text-left transition-all hover:border-destructive-border cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="inline-flex items-center gap-1.5 font-medium text-destructive">
                                  <span className="size-1.5 rounded-full bg-destructive" />
                                  Failure to inspect ·{" "}
                                  {brief.notableFailure.variantName}
                                </span>
                                <span className="text-[11px] text-muted-foreground">
                                  Inspect →
                                </span>
                              </div>
                              <p className="text-[13px] font-medium text-foreground">
                                {brief.notableFailure.promptPreview}
                              </p>
                              <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                                {brief.notableFailure.answerPreview}
                              </p>
                              <span className="text-[11.5px] text-destructive">
                                {brief.notableFailure.reason}
                              </span>
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* TAB: CHARTS */}
                  {step4Tab === "charts" ? (
                    <div className="flex flex-col gap-6">
                      <ParetoChart
                        summaries={activeRace.summaries}
                        variants={activeRace.variants}
                        results={activeRace.results}
                        onSelectVariant={(variantId) =>
                          openInspector(null, variantId)
                        }
                      />
                      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                        <div className="lg:col-span-7">
                          <RaceDumbbellCard
                            race={activeRace}
                            onInspectScenario={(scenario) =>
                              openInspector(scenario, null)
                            }
                            onInspectVariant={(variantId) =>
                              openInspector(null, variantId)
                            }
                          />
                        </div>
                        <div className="lg:col-span-5">
                          <ScenarioRadarCard
                            race={activeRace}
                            onSelectVariant={(variantId) =>
                              openInspector(null, variantId)
                            }
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* TAB: PLAN TIERS */}
                  {step4Tab === "plans" && recommendations.length > 0 ? (
                    <div className="flex flex-col gap-4">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>Suggested model allocation per pricing tier</span>
                        <button
                          type="button"
                          onClick={() => onEnterStudio("plans", activeRace.id)}
                          className="font-medium text-foreground hover:underline cursor-pointer"
                        >
                          Tune margin sliders →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                        {recommendations.map((rec) => (
                          <div
                            key={rec.tier.id}
                            className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-[13px] font-semibold text-foreground">
                                {rec.tier.name}
                              </span>
                              <span className="font-mono text-xs text-muted-foreground">
                                {rec.tier.monthlyPrice === 0
                                  ? "Free"
                                  : `${rec.tier.currency === "EUR" ? "€" : "$"}${rec.tier.monthlyPrice}/mo`}
                              </span>
                            </div>
                            <div>
                              <div className="text-sm font-semibold text-foreground">
                                {rec.singleModel?.variantName ?? "No safe pick"}
                              </div>
                              <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                                {rec.singleModel?.modelId ?? "—"}
                              </div>
                            </div>
                            {rec.singleModel ? (
                              <div className="flex items-center justify-between border-t border-border/80 pt-3 font-mono text-xs tabular-nums">
                                <span className="text-muted-foreground">
                                  {formatUsd(rec.singleModel.avgCostUsd)}/req
                                </span>
                                <span className="font-medium text-frontier">
                                  {rec.singleModel.effectiveMarginPct !== null
                                    ? `${rec.singleModel.effectiveMarginPct}% margin`
                                    : `${formatPct(rec.singleModel.passRate)} pass`}
                                </span>
                              </div>
                            ) : null}
                            {rec.hybridRouter &&
                            rec.hybridRouter.savingsVsSinglePct > 0 ? (
                              <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-frontier">
                                <TrendingDown className="size-3.5" />
                                Hybrid routing saves{" "}
                                {rec.hybridRouter.savingsVsSinglePct}%
                              </div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* TAB: NEXT RUNS */}
                  {step4Tab === "next" ? (
                    <ReportFollowUpsCard
                      race={activeRace}
                      tenantId={tenantId}
                      projectId={projectId}
                      taskId={activeTask?.id ?? null}
                      mcpUrl={mcpUrl}
                      runningFinals={promoteFinalists.isPending}
                      onRunFinals={() =>
                        promoteFinalists.mutate({
                          runId: activeRace.id,
                          trials: 2,
                          budgetUsd: activeRace.budgetUsd,
                        })
                      }
                      onOpenRacers={() => onEnterStudio("race", activeRace.id)}
                    />
                  ) : null}

                  {/* Clean Bottom Action Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
                    <a
                      href={`/api/races/${encodeURIComponent(activeRace.id)}/export/html`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <ExternalLink className="size-3.5" />
                      HTML report
                    </a>

                    <Button
                      size="lg"
                      onClick={() => onEnterStudio("brief", activeRace.id)}
                    >
                      Open Full Dashboard
                      <ArrowRight data-icon="inline-end" />
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-4 rounded-3xl border border-dashed border-border py-16 text-center">
                  <p className="font-display text-base font-medium text-foreground">
                    No evaluation results yet
                  </p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    Review your plan and launch a quick qualifying race to see a
                    clear model recommendation here.
                  </p>
                  <Button size="lg" onClick={() => setStep(2)}>
                    Go to Review
                  </Button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </main>

      <AnswerDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        race={activeRace}
        datasetItems={datasetItems}
        initialScenarioFilter={drawerScenario}
        initialVariantFilter={drawerVariant}
        initialItemId={drawerItemId}
      />
    </div>
  )
}
