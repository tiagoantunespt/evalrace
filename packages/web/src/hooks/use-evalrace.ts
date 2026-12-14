import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import type {
  AppInventory,
  ConfigProposal,
  DatasetItem,
  EvalRaceConfig,
  HumanReview,
  JudgeCalibration,
  ModelProviderConfig,
  PlanTier,
  RacerVariant,
  RaceRun,
} from "@evalrace/core"

import { evalRaceApi, type WorkspaceStatusResponse } from "@/lib/api"

export const queryKeys = {
  status: ["status"] as const,
  dataset: (name: string) => ["dataset", name] as const,
  itemMarkdown: (name: string, id: string) => ["item-markdown", name, id] as const,
  rubric: ["rubric"] as const,
  proposals: ["proposals"] as const,
  plans: ["plans"] as const,
  planRecommendations: (runId: string) => ["plan-recommendations", runId] as const,
  reviews: (runId: string) => ["reviews", runId] as const,
  models: (params: Record<string, unknown>) => ["models", params] as const,
  races: ["races"] as const,
  race: (id: string) => ["race", id] as const,
  evolution: (params: { dataset?: string; variant?: string }) =>
    ["evolution", params] as const,
  evolutionDiff: (params: {
    baseRunId?: string | null
    headRunId?: string | null
    variant?: string
  }) => ["evolution-diff", params] as const,
  estimate: (params: Record<string, unknown>) => ["estimate", params] as const,
  harnessSessions: ["harness-sessions"] as const,
  library: ["library"] as const,
  libraryFile: (relPath: string) => ["library-file", relPath] as const,
}

export function useWorkspaceStatus() {
  return useQuery({
    queryKey: queryKeys.status,
    queryFn: evalRaceApi.getStatus,
    staleTime: 10_000,
  })
}

export function useDatasetItems(name: string | undefined) {
  return useQuery({
    queryKey: queryKeys.dataset(name ?? "starter"),
    queryFn: () => evalRaceApi.getDataset(name ?? "starter"),
    enabled: Boolean(name),
    staleTime: 10_000,
  })
}

export function useOpenRouterModels(params: {
  providerId?: string
  domain?: string
  q?: string
  tier?: string
  toolsOnly?: boolean
  reasoningOnly?: boolean
  maxPrice?: number | null
}) {
  return useQuery({
    queryKey: queryKeys.models(params),
    queryFn: () => evalRaceApi.getModels(params),
    staleTime: 60_000,
  })
}

export function useSaveProviders() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      providers: ModelProviderConfig[]
      defaultProviderId?: string
    }) => evalRaceApi.putProviders(input),
    onSuccess: ({ config }) => {
      qc.setQueryData<WorkspaceStatusResponse>(queryKeys.status, (prev) =>
        prev ? { ...prev, config } : prev,
      )
      toast.success("Saved model providers to .evalrace/eval-properties.json")
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: queryKeys.library })
      void qc.invalidateQueries({ queryKey: ["models"] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to save providers")
    },
  })
}

export function useRaces() {
  return useQuery({
    queryKey: queryKeys.races,
    queryFn: evalRaceApi.listRaces,
    staleTime: 5_000,
    placeholderData: keepPreviousData,
  })
}

export function useRaceRun(id: string | null) {
  return useQuery({
    queryKey: queryKeys.race(id ?? "none"),
    queryFn: () => evalRaceApi.getRace(id!),
    enabled: Boolean(id),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.race.status === "running" ? 1_200 : false,
  })
}

export function usePreflightEstimate(params: {
  datasetName?: string
  stage?: "qualifying" | "full"
  trials?: number
}) {
  return useQuery({
    queryKey: queryKeys.estimate(params),
    queryFn: () => evalRaceApi.estimateRace(params),
    enabled: Boolean(params.datasetName),
    staleTime: 15_000,
  })
}

export function useEvolutionTimeline(
  params: { dataset?: string; variant?: string } = {},
) {
  return useQuery({
    queryKey: queryKeys.evolution(params),
    queryFn: () => evalRaceApi.getEvolution(params),
    staleTime: 5_000,
  })
}

export function useEvolutionDiff(params: {
  baseRunId?: string | null
  headRunId?: string | null
  variant?: string
}) {
  return useQuery({
    queryKey: queryKeys.evolutionDiff(params),
    queryFn: () =>
      evalRaceApi.getEvolutionDiff({
        baseRunId: params.baseRunId!,
        headRunId: params.headRunId!,
        variant: params.variant,
      }),
    enabled: Boolean(
      params.baseRunId &&
        params.headRunId &&
        params.baseRunId !== params.headRunId,
    ),
    staleTime: 10_000,
  })
}

export function useHarnessSessions() {
  return useQuery({
    queryKey: queryKeys.harnessSessions,
    queryFn: evalRaceApi.getHarnessSessions,
    refetchInterval: (query) =>
      query.state.data?.sessions.some((s) => s.status === "running") ? 1_500 : false,
  })
}

/** Optimistic workspace config mutation with instant UI update + rollback. */
export function useOptimisticPatchConfig() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: Partial<EvalRaceConfig>) => evalRaceApi.patchConfig(patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: queryKeys.status })
      const previous = qc.getQueryData<WorkspaceStatusResponse>(queryKeys.status)
      if (previous) {
        qc.setQueryData<WorkspaceStatusResponse>(queryKeys.status, {
          ...previous,
          config: {
            ...previous.config,
            ...patch,
            safetyGates: {
              ...previous.config.safetyGates,
              ...(patch.safetyGates ?? {}),
            },
            onboarding: {
              ...previous.config.onboarding,
              ...(patch.onboarding ?? {}),
            },
          },
        })
      }
      return { previous }
    },
    onError: (err, _patch, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.status, ctx.previous)
      toast.error(err instanceof Error ? err.message : "Failed to save settings")
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    },
  })
}

/** Optimistic racer variant list mutation (toggle, add, remove, tweak properties). */
export function useOptimisticPutRacers() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (racers: RacerVariant[]) => evalRaceApi.putRacers(racers),
    onMutate: async (racers) => {
      await qc.cancelQueries({ queryKey: queryKeys.status })
      const previous = qc.getQueryData<WorkspaceStatusResponse>(queryKeys.status)
      if (previous) {
        qc.setQueryData<WorkspaceStatusResponse>(queryKeys.status, {
          ...previous,
          config: {
            ...previous.config,
            racers,
            onboarding: {
              ...previous.config.onboarding,
              racersSelected: racers.some((r) => r.enabled),
            },
          },
        })
      }
      return { previous }
    },
    onError: (err, _racers, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.status, ctx.previous)
      toast.error(err instanceof Error ? err.message : "Failed to update racers")
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: ["estimate"] })
    },
  })
}

/** Optimistic single dataset item toggle/edit (Approve / Qualifying / Prompt / Rubric). */
export function useOptimisticPatchDatasetItem(datasetName: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      itemId,
      patch,
    }: {
      itemId: string
      patch: Partial<DatasetItem>
    }) => evalRaceApi.patchDatasetItem(datasetName, itemId, patch),
    onMutate: async ({ itemId, patch }) => {
      const key = queryKeys.dataset(datasetName)
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<{ name: string; items: DatasetItem[] }>(key)
      if (previous) {
        qc.setQueryData(key, {
          ...previous,
          items: previous.items.map((item) =>
            item.id === itemId ? { ...item, ...patch } : item,
          ),
        })
      }
      return { previous }
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) {
        qc.setQueryData(queryKeys.dataset(datasetName), ctx.previous)
      }
      toast.error(err instanceof Error ? err.message : "Failed to update item")
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.dataset(datasetName) })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: ["estimate"] })
    },
  })
}

/** Optimistic full dataset replacement (add/delete/reorder prompts). */
export function useOptimisticPutDataset(datasetName: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (items: DatasetItem[]) => evalRaceApi.putDataset(datasetName, items),
    onMutate: async (items) => {
      const key = queryKeys.dataset(datasetName)
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<{ name: string; items: DatasetItem[] }>(key)
      qc.setQueryData(key, { name: datasetName, items })
      return { previous }
    },
    onError: (err, _items, ctx) => {
      if (ctx?.previous) {
        qc.setQueryData(queryKeys.dataset(datasetName), ctx.previous)
      }
      toast.error(err instanceof Error ? err.message : "Failed to save dataset")
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.dataset(datasetName) })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: ["estimate"] })
    },
  })
}

export function useStartRace(onStarted?: (race: RaceRun) => void) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: evalRaceApi.startRace,
    onSuccess: ({ race }) => {
      qc.setQueryData(queryKeys.race(race.id), { race })
      void qc.invalidateQueries({ queryKey: queryKeys.races })
      toast.success(`Race started (${race.stage})`)
      onStarted?.(race)
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not start race")
    },
  })
}

export function useStopRace() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (runId: string) => evalRaceApi.stopRace(runId),
    onSuccess: (_data, runId) => {
      toast("Stopping race…")
      void qc.invalidateQueries({ queryKey: queryKeys.race(runId) })
      void qc.invalidateQueries({ queryKey: queryKeys.races })
    },
  })
}

export function usePromoteFinalists(onStarted?: (race: RaceRun) => void) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      runId,
      trials,
      budgetUsd,
    }: {
      runId: string
      trials?: number
      budgetUsd?: number
    }) => evalRaceApi.promoteFinalists(runId, { trials, budgetUsd }),
    onSuccess: ({ race }) => {
      qc.setQueryData(queryKeys.race(race.id), { race })
      void qc.invalidateQueries({ queryKey: queryKeys.races })
      toast.success(`Promoted ${race.variants.length} finalists to Stage 2`)
      onStarted?.(race)
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not promote finalists")
    },
  })
}

export function useProposals() {
  return useQuery({
    queryKey: queryKeys.proposals,
    queryFn: evalRaceApi.listProposals,
    staleTime: 5_000,
  })
}

export type ApproveProposalVariables =
  | string
  | {
      id: string
      acceptedItemIds?: string[]
      validatedItemIds?: string[]
      editedItems?: Record<string, Partial<DatasetItem>>
      editedInventory?: AppInventory
    }

export function useApproveProposal() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (vars: ApproveProposalVariables) =>
      typeof vars === "string"
        ? evalRaceApi.approveProposal(vars)
        : evalRaceApi.approveProposal(vars.id, {
            acceptedItemIds: vars.acceptedItemIds,
            validatedItemIds: vars.validatedItemIds,
            editedItems: vars.editedItems,
            editedInventory: vars.editedInventory,
          }),
    onMutate: async (vars) => {
      const id = typeof vars === "string" ? vars : vars.id
      await qc.cancelQueries({ queryKey: queryKeys.proposals })
      const previous = qc.getQueryData<{
        proposals: ConfigProposal[]
        pendingCount: number
      }>(queryKeys.proposals)
      if (previous) {
        const next = previous.proposals.map((p) =>
          p.id === id ? { ...p, status: "approved" as const } : p,
        )
        qc.setQueryData(queryKeys.proposals, {
          proposals: next,
          pendingCount: next.filter((p) => p.status === "pending").length,
        })
      }
      return { previous }
    },
    onSuccess: (data) => {
      toast.success(data.appliedSummary || "Approved and wrote files")
    },
    onError: (err, _id, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.proposals, ctx.previous)
      toast.error(err instanceof Error ? err.message : "Approval failed")
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.proposals })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: queryKeys.plans })
      void qc.invalidateQueries({ queryKey: queryKeys.rubric })
      void qc.invalidateQueries({ queryKey: ["dataset"] })
      void qc.invalidateQueries({ queryKey: ["estimate"] })
    },
  })
}

export function useRejectProposal() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      evalRaceApi.rejectProposal(id, reason),
    onMutate: async ({ id, reason }) => {
      await qc.cancelQueries({ queryKey: queryKeys.proposals })
      const previous = qc.getQueryData<{
        proposals: ConfigProposal[]
        pendingCount: number
      }>(queryKeys.proposals)
      if (previous) {
        const next = previous.proposals.map((p) =>
          p.id === id
            ? { ...p, status: "rejected" as const, rejectionReason: reason }
            : p,
        )
        qc.setQueryData(queryKeys.proposals, {
          proposals: next,
          pendingCount: next.filter((p) => p.status === "pending").length,
        })
      }
      return { previous }
    },
    onSuccess: () => {
      toast("Proposal rejected — feedback saved for harness")
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.proposals, ctx.previous)
      toast.error(err instanceof Error ? err.message : "Reject failed")
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.proposals })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    },
  })
}

export function useItemMarkdown(datasetName: string | undefined, itemId: string | null) {
  return useQuery({
    queryKey: queryKeys.itemMarkdown(datasetName ?? "starter", itemId ?? ""),
    queryFn: () => evalRaceApi.getItemMarkdown(datasetName!, itemId!),
    enabled: Boolean(datasetName && itemId),
  })
}

export function useSaveItemMarkdown(datasetName: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ itemId, markdown }: { itemId: string; markdown: string }) =>
      evalRaceApi.putItemMarkdown(datasetName, itemId, markdown),
    onSuccess: (_data, { itemId }) => {
      toast.success(`Saved .evalrace/prompts/${datasetName}/${itemId}.md`)
      void qc.invalidateQueries({ queryKey: queryKeys.dataset(datasetName) })
      void qc.invalidateQueries({
        queryKey: queryKeys.itemMarkdown(datasetName, itemId),
      })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to save Markdown file")
    },
  })
}

export function useGlobalRubric() {
  return useQuery({
    queryKey: queryKeys.rubric,
    queryFn: evalRaceApi.getGlobalRubric,
    staleTime: 10_000,
  })
}

export function useSaveGlobalRubric() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (markdown: string) => evalRaceApi.putGlobalRubric(markdown),
    onSuccess: () => {
      toast.success("Saved .evalrace/rubric.md")
      void qc.invalidateQueries({ queryKey: queryKeys.rubric })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to save rubric.md")
    },
  })
}

export function usePlanTiers() {
  return useQuery({
    queryKey: queryKeys.plans,
    queryFn: evalRaceApi.getPlans,
    staleTime: 10_000,
  })
}

export function useOptimisticSavePlans() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (tiers: PlanTier[]) => evalRaceApi.putPlans(tiers),
    onMutate: async (tiers) => {
      await qc.cancelQueries({ queryKey: queryKeys.plans })
      const previous = qc.getQueryData<{ tiers: PlanTier[] }>(queryKeys.plans)
      qc.setQueryData(queryKeys.plans, { tiers })
      return { previous }
    },
    onSuccess: () => {
      toast.success("Saved SaaS plan tiers to .evalrace/plans.json")
    },
    onError: (err, _tiers, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.plans, ctx.previous)
      toast.error(err instanceof Error ? err.message : "Failed to save plans.json")
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.plans })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: ["plan-recommendations"] })
    },
  })
}

export function useRaceReviews(runId: string | null) {
  return useQuery({
    queryKey: queryKeys.reviews(runId ?? "none"),
    queryFn: () => evalRaceApi.getRaceReviews(runId!),
    enabled: Boolean(runId),
    staleTime: 5_000,
  })
}

export function useOptimisticUpsertReview(runId: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      resultId,
      verdict,
      highlighted,
      failureTags,
      notes,
    }: {
      resultId: string
      verdict?: "pass" | "fail" | null
      highlighted?: boolean
      failureTags?: string[]
      notes?: string
    }) =>
      evalRaceApi.putHumanReview(runId!, resultId, {
        verdict,
        highlighted,
        failureTags,
        notes,
      }),
    onMutate: async (vars) => {
      if (!runId) return {}
      const key = queryKeys.reviews(runId)
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<{
        reviews: HumanReview[]
        calibration: JudgeCalibration
      }>(key)
      if (previous) {
        const existing = previous.reviews.find((r) => r.resultId === vars.resultId)
        const nextVerdict =
          vars.verdict === null
            ? undefined
            : vars.verdict !== undefined
              ? vars.verdict
              : existing?.verdict
        const nextReview: HumanReview = {
          resultId: vars.resultId,
          runId,
          itemId: existing?.itemId ?? "",
          variantId: existing?.variantId ?? "",
          ...(nextVerdict ? { verdict: nextVerdict } : {}),
          highlighted:
            vars.highlighted !== undefined
              ? vars.highlighted
              : (existing?.highlighted ?? false),
          failureTags: vars.failureTags ?? existing?.failureTags ?? [],
          notes: vars.notes ?? existing?.notes ?? "",
          updatedAt: new Date().toISOString(),
        }
        qc.setQueryData(key, {
          ...previous,
          reviews: existing
            ? previous.reviews.map((r) =>
                r.resultId === vars.resultId ? nextReview : r,
              )
            : [nextReview, ...previous.reviews],
        })
      }
      return { previous }
    },
    onSuccess: (data, vars) => {
      if (runId) {
        qc.setQueryData(queryKeys.reviews(runId), {
          reviews: data.reviews,
          calibration: data.calibration,
        })
      }
      if (vars.verdict !== undefined) {
        toast.success("Human verdict saved — judge calibration updated")
      } else if (vars.highlighted !== undefined) {
        toast(vars.highlighted ? "Highlighted cell" : "Removed highlight")
      } else {
        toast.success("Review saved")
      }
    },
    onError: (err, _vars, ctx) => {
      if (runId && ctx?.previous) {
        qc.setQueryData(queryKeys.reviews(runId), ctx.previous)
      }
      toast.error(err instanceof Error ? err.message : "Failed to save human review")
    },
  })
}

export function useRegradeRace() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ runId, runJudge }: { runId: string; runJudge?: boolean }) =>
      evalRaceApi.regradeRace(runId, { runJudge }),
    onSuccess: ({ race }) => {
      qc.setQueryData(queryKeys.race(race.id), { race })
      void qc.invalidateQueries({ queryKey: queryKeys.races })
      void qc.invalidateQueries({ queryKey: queryKeys.reviews(race.id) })
      void qc.invalidateQueries({ queryKey: ["evolution"] })
      void qc.invalidateQueries({ queryKey: ["evolution-diff"] })
      toast.success("Re-graded cached outputs against latest .md assertions ($0.00 inference)")
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Re-grade failed")
    },
  })
}

export function useSaveInventory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (inventory: AppInventory) => evalRaceApi.putInventory(inventory),
    onMutate: async (inventory) => {
      await qc.cancelQueries({ queryKey: queryKeys.status })
      const previous = qc.getQueryData<WorkspaceStatusResponse>(queryKeys.status)
      if (previous) {
        qc.setQueryData<WorkspaceStatusResponse>(queryKeys.status, {
          ...previous,
          inventory,
        })
      }
      return { previous }
    },
    onSuccess: () => {
      toast.success("Application AI inventory saved")
    },
    onError: (err, _inv, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.status, ctx.previous)
      toast.error(err instanceof Error ? err.message : "Failed to save AI inventory")
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    },
  })
}

export function useApplyRecommendation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      runId,
      mode,
    }: {
      runId: string
      mode?: "single" | "hybrid"
    }) => evalRaceApi.applyRecommendation(runId, { mode }),
    onSuccess: ({ appliedPolicy }) => {
      toast.success(`Recorded approved policy: ${appliedPolicy.summary}`)
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Could not record applied policy",
      )
    },
  })
}

export function useClearCache() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: evalRaceApi.clearCache,
    onSuccess: ({ cleared }) => {
      toast.success(`Cleared ${cleared} cached model response(s)`)
      void qc.invalidateQueries({ queryKey: queryKeys.status })
    },
  })
}

export function useProjectLibrary() {
  return useQuery({
    queryKey: queryKeys.library,
    queryFn: evalRaceApi.getLibrary,
    staleTime: 5_000,
  })
}

export function useLibraryFile(relPath: string | null) {
  return useQuery({
    queryKey: queryKeys.libraryFile(relPath ?? ""),
    queryFn: () => evalRaceApi.getLibraryFile(relPath!),
    enabled: Boolean(relPath),
    staleTime: 3_000,
  })
}

export function useSetLibraryPromptValidation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      path,
      validationStatus,
    }: {
      path: string
      validationStatus: "proposed" | "validated"
    }) => evalRaceApi.setLibraryPromptValidation(path, validationStatus),
    onSuccess: ({ file }) => {
      qc.setQueryData(queryKeys.libraryFile(file.relPath), { file })
      void qc.invalidateQueries({ queryKey: queryKeys.library })
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      if (file.suiteName) {
        void qc.invalidateQueries({ queryKey: queryKeys.dataset(file.suiteName) })
      }
      const nextStatus =
        file.parsedPrompt?.validationStatus ??
        (file.parsedPrompt?.approved ? "validated" : "proposed")
      toast.success(
        nextStatus === "validated"
          ? `Marked ${file.filename} as Validated`
          : `Moved ${file.filename} back to Proposed`,
      )
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Could not update prompt status",
      )
    },
  })
}

export function useSwitchLibraryProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: evalRaceApi.switchLibraryProject,
    onSuccess: ({ library }) => {
      qc.setQueryData(queryKeys.library, library)
      void qc.invalidateQueries({ queryKey: queryKeys.status })
      void qc.invalidateQueries({ queryKey: queryKeys.races })
      toast.success(
        `Switched project to ${library.activeTenantId}/${library.activeProjectId}`,
      )
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Could not switch project",
      )
    },
  })
}
