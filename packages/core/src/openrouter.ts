import type {
  AdapterEvent,
  AdapterTokenUsage,
  OpenRouterModel,
  RacerProperties,
  RacerVariant,
} from "./types.js"

const OPENROUTER_API_BASE = "https://openrouter.ai/api/v1"
const CATALOG_TTL_MS = 10 * 60 * 1_000

let cachedCatalog: { fetchedAt: number; models: OpenRouterModel[] } | null = null

function parsePerMillion(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n * 1_000_000 * 10_000) / 10_000
}

function classifyTier(promptPerMillion: number, completionPerMillion: number): "budget" | "mid" | "frontier" {
  const blended = promptPerMillion * 0.7 + completionPerMillion * 0.3
  if (blended <= 0.45) return "budget"
  if (blended <= 2.5) return "mid"
  return "frontier"
}

/** Fetches and caches OpenRouter's live public models catalog. */
export async function fetchOpenRouterCatalog(options?: {
  forceRefresh?: boolean
}): Promise<OpenRouterModel[]> {
  if (
    !options?.forceRefresh &&
    cachedCatalog &&
    Date.now() - cachedCatalog.fetchedAt < CATALOG_TTL_MS
  ) {
    return cachedCatalog.models
  }

  const response = await fetch(`${OPENROUTER_API_BASE}/models`, {
    headers: {
      "HTTP-Referer": "https://github.com/tiagoantunespt/evalrace",
      "X-OpenRouter-Title": "EvalRace",
    },
    signal: AbortSignal.timeout(15_000),
  })

  if (!response.ok) {
    throw new Error(`OpenRouter catalog request failed (${response.status})`)
  }

  const json = (await response.json()) as {
    data?: Array<Record<string, unknown>>
  }
  const rows = json.data ?? []

  const models: OpenRouterModel[] = []
  for (const row of rows) {
    const id = typeof row.id === "string" ? row.id.trim() : ""
    if (!id || id.includes(":free") || id.includes(":batch") || id.startsWith("~")) {
      continue
    }
    const pricing = (row.pricing as Record<string, unknown> | undefined) ?? {}
    const promptPerMillion = parsePerMillion(pricing.prompt)
    const completionPerMillion = parsePerMillion(pricing.completion)
    if (promptPerMillion <= 0 && completionPerMillion <= 0) continue

    const cacheReadRaw = pricing.input_cache_read
    const cacheReadPerMillion =
      cacheReadRaw !== undefined && cacheReadRaw !== null
        ? parsePerMillion(cacheReadRaw)
        : null

    const supported = Array.isArray(row.supported_parameters)
      ? (row.supported_parameters as string[])
      : []
    const topProvider = (row.top_provider as Record<string, unknown> | undefined) ?? {}

    models.push({
      id,
      name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : id,
      providerSlug: id.includes("/") ? id.split("/")[0] : "unknown",
      description:
        typeof row.description === "string" ? row.description.slice(0, 260) : "",
      contextLength:
        typeof row.context_length === "number" ? row.context_length : 0,
      maxCompletionTokens:
        typeof topProvider.max_completion_tokens === "number"
          ? topProvider.max_completion_tokens
          : null,
      promptPerMillion,
      completionPerMillion,
      cacheReadPerMillion,
      supportsTools: supported.includes("tools"),
      supportsReasoning:
        supported.includes("reasoning") || supported.includes("include_reasoning"),
      tier: classifyTier(promptPerMillion, completionPerMillion),
      created: typeof row.created === "number" ? row.created : 0,
    })
  }

  models.sort((a, b) => b.created - a.created)
  cachedCatalog = { fetchedAt: Date.now(), models }
  return models
}

/** Estimates USD cost from OpenRouter catalog rates when exact cost is absent. */
export function estimateModelCostUsd(
  usage: AdapterTokenUsage,
  model: Pick<OpenRouterModel, "promptPerMillion" | "completionPerMillion" | "cacheReadPerMillion"> | null,
): number | null {
  if (!model || usage.inputTokens == null || usage.outputTokens == null) {
    return null
  }
  const cacheRead = Math.min(usage.cacheReadTokens ?? 0, usage.inputTokens)
  const uncached = Math.max(0, usage.inputTokens - cacheRead)
  const inputCost =
    uncached * model.promptPerMillion +
    cacheRead * (model.cacheReadPerMillion ?? model.promptPerMillion)
  const outputCost = usage.outputTokens * model.completionPerMillion
  return Math.round(((inputCost + outputCost) / 1_000_000) * 1_000_000) / 1_000_000
}

export function buildOpenRouterRequestBody(input: {
  modelId: string
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>
  properties?: RacerProperties
  sessionId?: string
  stream?: boolean
}): Record<string, unknown> {
  const props = input.properties ?? {}
  const body: Record<string, unknown> = {
    model: input.modelId,
    messages: input.messages,
    stream: Boolean(input.stream),
    usage: { include: true },
  }

  if (input.stream) {
    body.stream_options = { include_usage: true }
  }
  if (input.sessionId) {
    body.session_id = input.sessionId.slice(0, 256)
  }
  if (props.temperature !== undefined) body.temperature = props.temperature
  if (props.topP !== undefined) body.top_p = props.topP
  if (props.maxTokens !== undefined) body.max_tokens = props.maxTokens
  if (props.parallelToolCalls !== undefined) {
    body.parallel_tool_calls = props.parallelToolCalls
  }

  if (props.reasoning) {
    const reasoning: Record<string, unknown> = {}
    if (props.reasoning.enabled !== undefined) reasoning.enabled = props.reasoning.enabled
    if (props.reasoning.effort !== undefined) reasoning.effort = props.reasoning.effort
    else if (props.reasoning.maxTokens !== undefined) {
      reasoning.max_tokens = props.reasoning.maxTokens
    }
    if (props.reasoning.exclude !== undefined) reasoning.exclude = props.reasoning.exclude
    if (Object.keys(reasoning).length > 0) body.reasoning = reasoning
  }

  if (props.provider) {
    const provider: Record<string, unknown> = {}
    if (props.provider.sort) provider.sort = props.provider.sort
    if (props.provider.zdr !== undefined) provider.zdr = props.provider.zdr
    if (props.provider.dataCollection) provider.data_collection = props.provider.dataCollection
    if (props.provider.allowFallbacks !== undefined) {
      provider.allow_fallbacks = props.provider.allowFallbacks
    }
    if (props.provider.order?.length) provider.order = props.provider.order
    if (props.provider.only?.length) provider.only = props.provider.only
    if (props.provider.ignore?.length) provider.ignore = props.provider.ignore
    if (props.provider.quantizations?.length) {
      provider.quantizations = props.provider.quantizations
    }
    if (Object.keys(provider).length > 0) body.provider = provider
  }

  return body
}

/**
 * Direct OpenRouter streaming execution mode (zero-adapter fallback so users
 * can race models immediately before writing a custom repo adapter).
 */
export async function runDirectOpenRouter(options: {
  apiKey: string
  variant: RacerVariant
  prompt: string
  systemPrompt?: string
  sessionId?: string
  timeoutMs: number
  signal?: AbortSignal
  onEvent: (event: AdapterEvent) => void
}): Promise<{
  answer: string
  usage: AdapterTokenUsage
  costUsd: number | null
  upstreamProvider: string | null
  finishReason: string | null
  ttftMs: number | null
}> {
  const startedAt = performance.now()
  const messages: Array<{ role: "system" | "user"; content: string }> = []
  if (options.systemPrompt?.trim()) {
    messages.push({ role: "system", content: options.systemPrompt.trim() })
  }
  messages.push({ role: "user", content: options.prompt })

  options.onEvent({ type: "step_start", step: 1 })

  const timeoutSignal = AbortSignal.timeout(options.timeoutMs)
  const combinedSignal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal

  const response = await fetch(`${OPENROUTER_API_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://github.com/tiagoantunespt/evalrace",
      "X-OpenRouter-Title": "EvalRace",
    },
    body: JSON.stringify(
      buildOpenRouterRequestBody({
        modelId: options.variant.modelId,
        messages,
        properties: options.variant.properties,
        sessionId: options.sessionId,
        stream: true,
      }),
    ),
    signal: combinedSignal,
  })

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => "")
    throw new Error(
      `OpenRouter error (${response.status}): ${errText.slice(0, 240) || response.statusText}`,
    )
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let answer = ""
  let ttftMs: number | null = null
  let finishReason: string | null = null
  let upstreamProvider: string | null = null
  let costUsd: number | null = null
  const usage: AdapterTokenUsage = {}

  const processSseLine = (rawLine: string) => {
    const line = rawLine.trim()
    if (!line.startsWith("data:")) return
    const payload = line.slice(5).trim()
    if (!payload || payload === "[DONE]") return
    let chunk: Record<string, unknown>
    try {
      chunk = JSON.parse(payload) as Record<string, unknown>
    } catch {
      return
    }

    if (typeof chunk.provider === "string" && chunk.provider) {
      upstreamProvider = chunk.provider
    }

    const choices = chunk.choices as Array<Record<string, unknown>> | undefined
    const choice = choices?.[0]
    if (choice) {
      const delta = choice.delta as Record<string, unknown> | undefined
      if (typeof delta?.content === "string" && delta.content.length > 0) {
        if (ttftMs === null) ttftMs = Math.round(performance.now() - startedAt)
        answer += delta.content
        options.onEvent({ type: "text_delta", text: delta.content })
      }
      if (typeof choice.finish_reason === "string" && choice.finish_reason) {
        finishReason = choice.finish_reason
      }
    }

    const rawUsage = chunk.usage as Record<string, unknown> | undefined
    if (rawUsage) {
      if (typeof rawUsage.prompt_tokens === "number") {
        usage.inputTokens = rawUsage.prompt_tokens
      }
      if (typeof rawUsage.completion_tokens === "number") {
        usage.outputTokens = rawUsage.completion_tokens
      }
      if (typeof rawUsage.total_tokens === "number") {
        usage.totalTokens = rawUsage.total_tokens
      }
      if (typeof rawUsage.cost === "number") {
        costUsd = rawUsage.cost
      }
      const pDetails = rawUsage.prompt_tokens_details as Record<string, unknown> | undefined
      if (typeof pDetails?.cached_tokens === "number") {
        usage.cacheReadTokens = pDetails.cached_tokens
      }
      if (typeof pDetails?.cache_write_tokens === "number") {
        usage.cacheWriteTokens = pDetails.cache_write_tokens
      }
      const cDetails = rawUsage.completion_tokens_details as Record<string, unknown> | undefined
      if (typeof cDetails?.reasoning_tokens === "number") {
        usage.reasoningTokens = cDetails.reasoning_tokens
      }
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    for (const rawLine of lines) processSseLine(rawLine)
  }
  buffer += decoder.decode()
  if (buffer.trim()) {
    for (const rawLine of buffer.split("\n")) processSseLine(rawLine)
  }

  options.onEvent({
    type: "step_end",
    step: 1,
    usage,
    costUsd,
    upstreamProvider,
    latencyMs: Math.round(performance.now() - startedAt),
  })

  return {
    answer: answer.trim(),
    usage,
    costUsd,
    upstreamProvider,
    finishReason,
    ttftMs,
  }
}
