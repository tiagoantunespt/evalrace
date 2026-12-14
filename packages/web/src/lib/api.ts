import type {
  AgentTarget,
  AppInventory,
  AppliedPolicy,
  ConfigProposal,
  DatasetItem,
  DatasetSummary,
  DetectedHarness,
  EvalRaceConfig,
  EvalTask,
  EvolutionPoint,
  EvolutionRunDiff,
  EvolutionVariantTrack,
  HarnessSession,
  HumanReview,
  JudgeCalibration,
  LibraryFileContent,
  McpActivityEntry,
  ModelProviderConfig,
  OpenRouterModel,
  PlanTier,
  PlanTierRecommendation,
  ProjectLibraryIndex,
  RaceRun,
  RacerVariant,
  RepoInspection,
} from "@evalrace/core"

export type EvolutionTimelineResponse = {
  points: EvolutionPoint[]
  variantTracks: EvolutionVariantTrack[]
  datasets: string[]
  latestDiff: EvolutionRunDiff | null
}

export type EvolutionDiffResponse = {
  diff: EvolutionRunDiff
}

export type ClientEvalRaceConfig = EvalRaceConfig & {
  providerKeyStatus?: Record<string, boolean>
  hasAnyProviderKey?: boolean
  hasOpenRouterKey: boolean
  hasArtificialAnalysisKey: boolean
}

export type WorkspaceStatusResponse = {
  serverBaseUrl: string
  mcpUrl: string
  inspection: RepoInspection
  inventory: AppInventory | null
  agents: AgentTarget[]
  config: ClientEvalRaceConfig
  harnesses: DetectedHarness[]
  datasets: DatasetSummary[]
  plans: PlanTier[]
  pendingProposalCount: number
  responseCacheCount: number
  activeRaceCount: number
  activeTask: EvalTask
  tasks: EvalTask[]
  mcpActivity: McpActivityEntry[]
}

export type ModelsQueryResponse = {
  provider?: ModelProviderConfig
  providers?: ModelProviderConfig[]
  catalogSource?: "live-provider" | "openrouter-reference"
  catalogWarning?: string | null
  domain: string
  total: number
  models: OpenRouterModel[]
}

export type PreflightEstimateResponse = {
  estimate: {
    estimatedUsd: number
    highUsd: number
    totalRuns: number
    perVariant: Array<{ variantId: string; variantName: string; estimatedUsd: number }>
  }
  itemCount: number
  variantCount: number
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(
      typeof (payload as { error?: unknown }).error === "string"
        ? (payload as { error: string }).error
        : `Request failed (${response.status})`,
    )
  }
  return payload as T
}

export const evalRaceApi = {
  getStatus: () => requestJson<WorkspaceStatusResponse>("/api/status"),

  putInventory: (inventory: AppInventory) =>
    requestJson<{ ok: boolean; inventory: AppInventory }>("/api/inventory", {
      method: "PUT",
      body: JSON.stringify({ inventory }),
    }),

  patchConfig: (patch: Partial<EvalRaceConfig>) =>
    requestJson<{ config: ClientEvalRaceConfig }>("/api/config", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  getDataset: (name: string) =>
    requestJson<{ name: string; items: DatasetItem[] }>(
      `/api/datasets/${encodeURIComponent(name)}`,
    ),

  putDataset: (name: string, items: DatasetItem[]) =>
    requestJson<{ name: string; items: DatasetItem[] }>(
      `/api/datasets/${encodeURIComponent(name)}`,
      {
        method: "PUT",
        body: JSON.stringify({ items }),
      },
    ),

  patchDatasetItem: (
    name: string,
    itemId: string,
    patch: Partial<DatasetItem>,
  ) =>
    requestJson<{ item: DatasetItem }>(
      `/api/datasets/${encodeURIComponent(name)}/items/${encodeURIComponent(itemId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    ),

  getModels: (params: {
    providerId?: string
    domain?: string
    q?: string
    tier?: string
    toolsOnly?: boolean
    reasoningOnly?: boolean
    maxPrice?: number | null
  }) => {
    const qs = new URLSearchParams()
    if (params.providerId) qs.set("providerId", params.providerId)
    if (params.domain) qs.set("domain", params.domain)
    if (params.q) qs.set("q", params.q)
    if (params.tier && params.tier !== "all") qs.set("tier", params.tier)
    if (params.toolsOnly !== undefined) qs.set("toolsOnly", String(params.toolsOnly))
    if (params.reasoningOnly) qs.set("reasoningOnly", "true")
    if (params.maxPrice !== null && params.maxPrice !== undefined) {
      qs.set("maxPrice", String(params.maxPrice))
    }
    return requestJson<ModelsQueryResponse>(`/api/models?${qs.toString()}`)
  },

  putProviders: (input: {
    providers: ModelProviderConfig[]
    defaultProviderId?: string
  }) =>
    requestJson<{ config: ClientEvalRaceConfig }>("/api/providers", {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  putRacers: (racers: RacerVariant[]) =>
    requestJson<{ racers: RacerVariant[] }>("/api/racers", {
      method: "PUT",
      body: JSON.stringify({ racers }),
    }),

  estimateRace: (input: {
    datasetName?: string
    stage?: "qualifying" | "full"
    trials?: number
    variantIds?: string[]
  }) =>
    requestJson<PreflightEstimateResponse>("/api/races/estimate", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  listRaces: () => requestJson<{ races: RaceRun[] }>("/api/races"),

  getRace: (id: string) =>
    requestJson<{ race: RaceRun }>(`/api/races/${encodeURIComponent(id)}`),

  startRace: (input: {
    agentId?: string
    datasetName?: string
    stage?: "qualifying" | "full"
    trials?: number
    budgetUsd?: number
    judgeModelId?: string | null
    useCache?: boolean
  }) =>
    requestJson<{ race: RaceRun }>("/api/races", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  clearCache: () =>
    requestJson<{ ok: boolean; cleared: number }>("/api/cache", {
      method: "DELETE",
    }),

  listProposals: () =>
    requestJson<{ proposals: ConfigProposal[]; pendingCount: number }>("/api/proposals"),

  approveProposal: (
    id: string,
    options?: {
      acceptedItemIds?: string[]
      validatedItemIds?: string[]
      editedItems?: Record<string, Partial<DatasetItem>>
      editedInventory?: AppInventory
    },
  ) =>
    requestJson<{ ok: boolean; proposal: ConfigProposal; appliedSummary: string }>(
      `/api/proposals/${encodeURIComponent(id)}/approve`,
      {
        method: "POST",
        body: options ? JSON.stringify(options) : undefined,
      },
    ),

  rejectProposal: (id: string, reason?: string) =>
    requestJson<{ ok: boolean; proposal: ConfigProposal }>(
      `/api/proposals/${encodeURIComponent(id)}/reject`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    ),

  getItemMarkdown: (datasetName: string, itemId: string) =>
    requestJson<{ filePath: string; markdown: string }>(
      `/api/datasets/${encodeURIComponent(datasetName)}/items/${encodeURIComponent(itemId)}/markdown`,
    ),

  putItemMarkdown: (datasetName: string, itemId: string, markdown: string) =>
    requestJson<{ ok: boolean; item: DatasetItem }>(
      `/api/datasets/${encodeURIComponent(datasetName)}/items/${encodeURIComponent(itemId)}/markdown`,
      {
        method: "PUT",
        body: JSON.stringify({ markdown }),
      },
    ),

  getGlobalRubric: () =>
    requestJson<{ filePath: string; markdown: string }>("/api/rubric"),

  putGlobalRubric: (markdown: string) =>
    requestJson<{ ok: boolean; markdown: string }>("/api/rubric", {
      method: "PUT",
      body: JSON.stringify({ markdown }),
    }),

  getPlans: () => requestJson<{ tiers: PlanTier[] }>("/api/plans"),

  putPlans: (tiers: PlanTier[]) =>
    requestJson<{ ok: boolean; tiers: PlanTier[] }>("/api/plans", {
      method: "PUT",
      body: JSON.stringify({ tiers }),
    }),

  getPlanRecommendations: (runId: string) =>
    requestJson<{
      runId: string
      recommendations: PlanTierRecommendation[]
      routingCode: string
    }>(`/api/races/${encodeURIComponent(runId)}/plan-recommendations`),

  applyRecommendation: (
    runId: string,
    body: { approvedBy?: string; summary?: string; mode?: "single" | "hybrid" } = {},
  ) =>
    requestJson<{
      ok: boolean
      appliedPolicy: AppliedPolicy
      config: ClientEvalRaceConfig
    }>(`/api/races/${encodeURIComponent(runId)}/apply-recommendation`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  getRaceReviews: (runId: string) =>
    requestJson<{ reviews: HumanReview[]; calibration: JudgeCalibration }>(
      `/api/races/${encodeURIComponent(runId)}/reviews`,
    ),

  putHumanReview: (
    runId: string,
    resultId: string,
    body: {
      verdict?: "pass" | "fail" | null
      highlighted?: boolean
      failureTags?: string[]
      notes?: string
    },
  ) =>
    requestJson<{
      ok: boolean
      review: HumanReview
      reviews: HumanReview[]
      calibration: JudgeCalibration
    }>(
      `/api/races/${encodeURIComponent(runId)}/reviews/${encodeURIComponent(resultId)}`,
      {
        method: "PUT",
        body: JSON.stringify(body),
      },
    ),

  regradeRace: (runId: string, options: { runJudge?: boolean } = {}) =>
    requestJson<{ ok: boolean; race: RaceRun }>(
      `/api/races/${encodeURIComponent(runId)}/regrade`,
      {
        method: "POST",
        body: JSON.stringify(options),
      },
    ),

  stopRace: (id: string) =>
    requestJson<{ stopped: boolean }>(`/api/races/${encodeURIComponent(id)}/stop`, {
      method: "POST",
    }),

  promoteFinalists: (id: string, input: { trials?: number; budgetUsd?: number }) =>
    requestJson<{ race: RaceRun }>(`/api/races/${encodeURIComponent(id)}/promote`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  getEvolution: (params: { dataset?: string; variant?: string } = {}) => {
    const qs = new URLSearchParams()
    if (params.dataset) qs.set("dataset", params.dataset)
    if (params.variant) qs.set("variant", params.variant)
    const query = qs.toString()
    return requestJson<EvolutionTimelineResponse>(
      `/api/evolution${query ? `?${query}` : ""}`,
    )
  },

  getEvolutionDiff: (params: {
    baseRunId: string
    headRunId: string
    variant?: string
  }) => {
    const qs = new URLSearchParams({
      baseRunId: params.baseRunId,
      headRunId: params.headRunId,
    })
    if (params.variant) qs.set("variant", params.variant)
    return requestJson<EvolutionDiffResponse>(
      `/api/evolution/diff?${qs.toString()}`,
    )
  },

  getHarnessSessions: () =>
    requestJson<{ harnesses: DetectedHarness[]; sessions: HarnessSession[] }>(
      "/api/harness/sessions",
    ),

  pingHarness: (name: string) =>
    requestJson<{ ok: boolean }>("/api/harness/ping", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  getLibrary: () => requestJson<ProjectLibraryIndex>("/api/library"),

  getLibraryFile: (relPath: string) =>
    requestJson<{ file: LibraryFileContent }>(
      `/api/library/file?path=${encodeURIComponent(relPath)}`,
    ),

  setLibraryPromptValidation: (
    relPath: string,
    validationStatus: "proposed" | "validated",
  ) =>
    requestJson<{ file: LibraryFileContent }>("/api/library/prompts/validate", {
      method: "POST",
      body: JSON.stringify({ path: relPath, validationStatus }),
    }),

  switchLibraryProject: (input: {
    tenantId?: string
    projectId: string
    projectName?: string
  }) =>
    requestJson<{
      config: ClientEvalRaceConfig
      library: ProjectLibraryIndex
    }>("/api/library/project", {
      method: "POST",
      body: JSON.stringify(input),
    }),
}
