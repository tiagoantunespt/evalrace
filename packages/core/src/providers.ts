import {
  estimateModelCostUsd,
  fetchOpenRouterCatalog,
  runDirectOpenRouter,
} from "./openrouter.js"
import type {
  AdapterEvent,
  AdapterTokenUsage,
  EvalRaceConfig,
  ModelProviderConfig,
  ModelProviderKind,
  OpenRouterModel,
  ProviderAuthStyle,
  RacerVariant,
} from "./types.js"

export const DEFAULT_OPENROUTER_PROVIDER: ModelProviderConfig = {
  id: "openrouter",
  name: "OpenRouter",
  kind: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  apiKeyEnv: "OPENROUTER_API_KEY",
  authStyle: "bearer",
}

export const PROVIDER_PRESETS: Record<
  ModelProviderKind,
  {
    label: string
    defaultId: string
    defaultBaseUrl: string
    defaultApiKeyEnv: string
    fallbackKeyEnvs: string[]
    defaultAuthStyle: ProviderAuthStyle
    defaultApiVersion?: string
    placeholderBaseUrl: string
    helpText: string
  }
> = {
  openrouter: {
    label: "OpenRouter",
    defaultId: "openrouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultApiKeyEnv: "OPENROUTER_API_KEY",
    fallbackKeyEnvs: ["OPENROUTER_API_KEY", "INFERENCE_API_KEY"],
    defaultAuthStyle: "bearer",
    placeholderBaseUrl: "https://openrouter.ai/api/v1",
    helpText: "300+ models with unified pricing, reasoning controls, and ZDR routing.",
  },
  "microsoft-foundry": {
    label: "Microsoft Foundry (Azure AI)",
    defaultId: "microsoft-foundry",
    defaultBaseUrl: "https://<your-resource>.services.ai.azure.com/models",
    defaultApiKeyEnv: "AZURE_AI_FOUNDRY_API_KEY",
    fallbackKeyEnvs: [
      "AZURE_AI_FOUNDRY_API_KEY",
      "AZURE_AI_API_KEY",
      "AZURE_INFERENCE_CREDENTIAL",
      "AZURE_OPENAI_API_KEY",
    ],
    defaultAuthStyle: "api-key",
    defaultApiVersion: "2024-05-01-preview",
    placeholderBaseUrl: "https://<resource>.services.ai.azure.com/models or https://<resource>.openai.azure.com/openai/v1",
    helpText:
      "Supports Microsoft Foundry Model Inference (/models), Foundry v1 (/openai/v1), and classic Azure OpenAI deployments.",
  },
  openai: {
    label: "OpenAI",
    defaultId: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultApiKeyEnv: "OPENAI_API_KEY",
    fallbackKeyEnvs: ["OPENAI_API_KEY"],
    defaultAuthStyle: "bearer",
    placeholderBaseUrl: "https://api.openai.com/v1",
    helpText: "Direct OpenAI API (GPT, o-series, reasoning_effort).",
  },
  anthropic: {
    label: "Anthropic",
    defaultId: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultApiKeyEnv: "ANTHROPIC_API_KEY",
    fallbackKeyEnvs: ["ANTHROPIC_API_KEY"],
    defaultAuthStyle: "x-api-key",
    defaultApiVersion: "2023-06-01",
    placeholderBaseUrl: "https://api.anthropic.com/v1",
    helpText: "Direct Anthropic Messages API (Claude models).",
  },
  google: {
    label: "Google Gemini",
    defaultId: "google",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultApiKeyEnv: "GEMINI_API_KEY",
    fallbackKeyEnvs: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
    defaultAuthStyle: "bearer",
    placeholderBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    helpText: "Google Gemini API via its OpenAI-compatible endpoint.",
  },
  ollama: {
    label: "Local (Ollama / LM Studio / vLLM)",
    defaultId: "ollama-local",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    defaultApiKeyEnv: "",
    fallbackKeyEnvs: ["OLLAMA_API_KEY"],
    defaultAuthStyle: "none",
    placeholderBaseUrl: "http://127.0.0.1:11434/v1",
    helpText: "Zero-cost local open-weight models on your workstation or GPU server.",
  },
  "openai-compatible": {
    label: "Custom OpenAI-Compatible",
    defaultId: "custom-api",
    defaultBaseUrl: "https://api.example.com/v1",
    defaultApiKeyEnv: "INFERENCE_API_KEY",
    fallbackKeyEnvs: [
      "INFERENCE_API_KEY",
      "LITELLM_API_KEY",
      "GROQ_API_KEY",
      "TOGETHER_API_KEY",
      "FIREWORKS_API_KEY",
      "OPENAI_API_KEY",
    ],
    defaultAuthStyle: "bearer",
    placeholderBaseUrl: "https://gateway.example.com/v1 (LiteLLM, Cloudflare AI Gateway, Groq, Together, vLLM…)",
    helpText: "Any OpenAI-compatible gateway, self-hosted vLLM, LiteLLM, or inference proxy.",
  },
}

export function defaultAuthStyleForKind(
  kind: ModelProviderKind,
): ProviderAuthStyle {
  return PROVIDER_PRESETS[kind]?.defaultAuthStyle ?? "bearer"
}

export function resolveConfiguredProviders(
  config: Pick<EvalRaceConfig, "providers" | "defaultProviderId">,
): ModelProviderConfig[] {
  if (config.providers && config.providers.length > 0) {
    return config.providers
  }
  return [DEFAULT_OPENROUTER_PROVIDER]
}

export function resolveProviderForVariant(
  config: Pick<EvalRaceConfig, "providers" | "defaultProviderId">,
  variant?: Pick<RacerVariant, "providerId"> | null,
): ModelProviderConfig {
  const list = resolveConfiguredProviders(config)
  if (variant?.providerId) {
    const exact = list.find((p) => p.id === variant.providerId)
    if (exact) return exact
  }
  if (config.defaultProviderId) {
    const def = list.find((p) => p.id === config.defaultProviderId)
    if (def) return def
  }
  return list[0] ?? DEFAULT_OPENROUTER_PROVIDER
}

function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, "")
}

/**
 * Builds the exact chat completion URL for any supported provider kind,
 * including all three Microsoft Foundry / Azure AI URL conventions:
 * 1. Foundry unified v1: `https://<res>.openai.azure.com/openai/v1` -> `/chat/completions`
 * 2. Foundry Model Inference: `https://<res>.services.ai.azure.com/models` -> `/chat/completions?api-version=...`
 * 3. Classic Azure deployment: `https://<res>.openai.azure.com` + `deploymentName` -> `/openai/deployments/<dep>/chat/completions?api-version=...`
 */
export function buildProviderChatUrl(
  provider: Pick<ModelProviderConfig, "kind" | "baseUrl" | "apiVersion">,
  deploymentOrModel?: string,
): string {
  const base = stripTrailingSlash(provider.baseUrl)
  if (provider.kind === "anthropic") {
    return base.endsWith("/messages") ? base : `${base}/messages`
  }

  if (provider.kind === "microsoft-foundry") {
    let url: string
    if (base.includes("/chat/completions")) {
      url = base
    } else if (base.includes("/deployments/")) {
      url = `${base}/chat/completions`
    } else if (/\/openai\/v1$/i.test(base)) {
      url = `${base}/chat/completions`
    } else if (/\/models$/i.test(base)) {
      url = `${base}/chat/completions`
    } else if (
      /\.openai\.azure\.com$/i.test(base) &&
      deploymentOrModel?.trim()
    ) {
      url = `${base}/openai/deployments/${encodeURIComponent(deploymentOrModel.trim())}/chat/completions`
    } else {
      url = `${base}/chat/completions`
    }

    const needsDefaultApiVersion =
      !url.includes("api-version=") &&
      (/\/models\/chat\/completions$/i.test(url) ||
        url.includes("/deployments/"))
    const apiVersion =
      provider.apiVersion?.trim() ||
      (needsDefaultApiVersion
        ? url.includes("/deployments/")
          ? "2024-10-21"
          : "2024-05-01-preview"
        : "")
    if (apiVersion && !url.includes("api-version=")) {
      const sep = url.includes("?") ? "&" : "?"
      return `${url}${sep}api-version=${encodeURIComponent(apiVersion)}`
    }
    return url
  }

  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`
}

export function buildProviderModelsUrl(
  provider: Pick<ModelProviderConfig, "kind" | "baseUrl" | "apiVersion">,
): string {
  const base = stripTrailingSlash(provider.baseUrl)
  if (provider.kind === "microsoft-foundry") {
    if (/\/models$/i.test(base)) {
      return provider.apiVersion
        ? `${base}?api-version=${encodeURIComponent(provider.apiVersion)}`
        : base
    }
    const url = `${base}/models`
    if (provider.apiVersion && !/\/openai\/v1$/i.test(base)) {
      return `${url}?api-version=${encodeURIComponent(provider.apiVersion)}`
    }
    return url
  }
  return base.endsWith("/models") ? base : `${base}/models`
}

export function buildProviderAuthHeaders(
  provider: Pick<
    ModelProviderConfig,
    "kind" | "authStyle" | "apiVersion" | "defaultHeaders"
  >,
  apiKey: string | null | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(provider.defaultHeaders ?? {}),
  }

  const style = provider.authStyle ?? defaultAuthStyleForKind(provider.kind)
  const trimmedKey = apiKey?.trim() ?? ""

  if (style === "api-key" && trimmedKey) {
    headers["api-key"] = trimmedKey
  } else if (style === "x-api-key" && trimmedKey) {
    headers["x-api-key"] = trimmedKey
    headers["anthropic-version"] = provider.apiVersion?.trim() || "2023-06-01"
  } else if (style === "bearer" && trimmedKey) {
    headers.Authorization = `Bearer ${trimmedKey}`
  }

  if (provider.kind === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/tiagoantunespt/evalrace"
    headers["X-OpenRouter-Title"] = "EvalRace"
  }

  return headers
}

function normalizeModelSlugForPricing(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/^[^/]+\//, "")
    .replace(/:latest$/i, "")
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/**
 * Fetches live models from ANY configured provider (OpenRouter, Microsoft Foundry,
 * OpenAI, Anthropic, Google Gemini, local Ollama, or custom OpenAI-compatible gateway)
 * and enriches missing pricing from OpenRouter's public pricing reference when available.
 */
export async function fetchProviderModelsCatalog(
  provider: ModelProviderConfig,
  apiKey?: string | null,
  options?: { forceRefresh?: boolean },
): Promise<{
  models: OpenRouterModel[]
  source: "live-provider" | "openrouter-reference"
  warning?: string
}> {
  if (provider.kind === "openrouter") {
    const models = await fetchOpenRouterCatalog(options)
    return { models, source: "live-provider" }
  }

  // Optional pricing reference from OpenRouter (best-effort, never fails provider discovery)
  const pricingRef = await fetchOpenRouterCatalog().catch(() => [])
  const pricingBySlug = new Map<string, OpenRouterModel>()
  for (const m of pricingRef) {
    pricingBySlug.set(m.id.toLowerCase(), m)
    const norm = normalizeModelSlugForPricing(m.id)
    if (!pricingBySlug.has(norm)) pricingBySlug.set(norm, m)
  }

  const matchPricing = (rawId: string): OpenRouterModel | null => {
    const lower = rawId.toLowerCase()
    if (pricingBySlug.has(lower)) return pricingBySlug.get(lower)!
    const norm = normalizeModelSlugForPricing(rawId)
    if (pricingBySlug.has(norm)) return pricingBySlug.get(norm)!
    for (const [key, ref] of pricingBySlug.entries()) {
      if (norm.length >= 4 && (key.includes(norm) || norm.includes(key))) {
        return ref
      }
    }
    return null
  }

  const modelsUrl = buildProviderModelsUrl(provider)
  const headers = buildProviderAuthHeaders(provider, apiKey)
  delete headers["Content-Type"]

  const parseModelRows = (rows: Array<Record<string, unknown>>): OpenRouterModel[] => {
    const out: OpenRouterModel[] = []
    for (const row of rows) {
      const id = String(row.id ?? row.name ?? row.model ?? "").trim()
      if (!id) continue
      const isLocal = provider.kind === "ollama"
      const ref = isLocal ? null : matchPricing(id)
      const promptPerMillion = isLocal ? 0 : (ref?.promptPerMillion ?? 0)
      const completionPerMillion = isLocal ? 0 : (ref?.completionPerMillion ?? 0)
      const blended = promptPerMillion * 0.7 + completionPerMillion * 0.3
      const tier: "budget" | "mid" | "frontier" = isLocal
        ? "budget"
        : ref?.tier ?? (blended <= 0.45 ? "budget" : blended <= 2.5 ? "mid" : "frontier")

      out.push({
        id,
        name:
          typeof row.display_name === "string" && row.display_name.trim()
            ? row.display_name.trim()
            : typeof row.name === "string" && row.name.trim() && row.name !== id
              ? row.name.trim()
              : id,
        providerSlug: provider.kind === "microsoft-foundry"
          ? String(row.owned_by ?? row.publisher ?? "azure-foundry")
          : provider.kind,
        description:
          typeof row.description === "string"
            ? row.description.slice(0, 220)
            : `${provider.name} (${provider.kind})`,
        contextLength:
          typeof row.context_length === "number"
            ? row.context_length
            : (ref?.contextLength ?? 128_000),
        maxCompletionTokens: ref?.maxCompletionTokens ?? null,
        promptPerMillion,
        completionPerMillion,
        cacheReadPerMillion: isLocal ? 0 : (ref?.cacheReadPerMillion ?? null),
        supportsTools: ref?.supportsTools ?? true,
        supportsReasoning:
          ref?.supportsReasoning ??
          /(^|[-/])(o1|o3|o4|r1|reasoning|thinking|gpt-5|gpt-6|claude-.*(sonnet|opus|fable)|gemini-2\.5|gemini-3|gemini-4|qwen3|qwen4)/i.test(
            id,
          ),
        tier,
        created: typeof row.created === "number" ? row.created : 0,
      })
    }
    return out
  }

  try {
    const res = await fetch(modelsUrl, {
      headers,
      signal: AbortSignal.timeout(10_000),
    })
    if (res.ok) {
      const json = (await res.json()) as
        | { data?: Array<Record<string, unknown>>; models?: Array<Record<string, unknown>> }
        | Array<Record<string, unknown>>
      const rows = Array.isArray(json)
        ? json
        : Array.isArray(json.data)
          ? json.data
          : Array.isArray(json.models)
            ? json.models
            : []
      const models = parseModelRows(rows)
      if (models.length > 0) {
        return { models, source: "live-provider" }
      }
    }
  } catch {
    // Try Ollama /api/tags fallback below if applicable
  }

  if (provider.kind === "ollama") {
    try {
      const tagsUrl = stripTrailingSlash(provider.baseUrl).replace(/\/v1$/i, "") + "/api/tags"
      const res = await fetch(tagsUrl, { signal: AbortSignal.timeout(5_000) })
      if (res.ok) {
        const json = (await res.json()) as {
          models?: Array<Record<string, unknown>>
        }
        const models = parseModelRows(json.models ?? [])
        if (models.length > 0) {
          return { models, source: "live-provider" }
        }
      }
    } catch {
      // Ollama not running locally
    }
    return {
      models: [],
      source: "live-provider",
      warning: `Could not reach ${provider.baseUrl}. Start Ollama / LM Studio or enter a model ID manually.`,
    }
  }

  // Fallback for endpoints that don't expose GET /models (e.g. scoped Azure deployment URLs)
  return {
    models: pricingRef.slice(0, 60),
    source: "openrouter-reference",
    warning: `Could not list models from ${provider.name} (${modelsUrl}) — showing reference catalog. You can also type your exact deployment/model ID directly.`,
  }
}

/**
 * Unified Direct API runner supporting OpenRouter, Microsoft Foundry (Azure AI),
 * OpenAI, Anthropic Messages API, Google Gemini, local Ollama / vLLM, and any
 * custom OpenAI-compatible inference gateway.
 */
export async function runProviderDirectChat(options: {
  provider: ModelProviderConfig
  apiKey?: string | null
  variant: RacerVariant
  prompt: string
  systemPrompt?: string
  sessionId?: string
  timeoutMs: number
  signal?: AbortSignal
  catalogModel?: Pick<
    OpenRouterModel,
    "promptPerMillion" | "completionPerMillion" | "cacheReadPerMillion"
  > | null
  onEvent: (event: AdapterEvent) => void
}): Promise<{
  answer: string
  usage: AdapterTokenUsage
  costUsd: number | null
  upstreamProvider: string | null
  finishReason: string | null
  ttftMs: number | null
}> {
  if (options.provider.kind === "openrouter") {
    if (!options.apiKey?.trim()) {
      throw new Error(
        `Missing API key for provider "${options.provider.name}" (expected env ${options.provider.apiKeyEnv || "OPENROUTER_API_KEY"}).`,
      )
    }
    return runDirectOpenRouter({
      apiKey: options.apiKey.trim(),
      variant: options.variant,
      prompt: options.prompt,
      systemPrompt: options.systemPrompt,
      sessionId: options.sessionId,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      onEvent: options.onEvent,
    })
  }

  const startedAt = performance.now()
  const authStyle =
    options.provider.authStyle ?? defaultAuthStyleForKind(options.provider.kind)
  if (authStyle !== "none" && !options.apiKey?.trim()) {
    throw new Error(
      `Missing API key for provider "${options.provider.name}" (set env ${options.provider.apiKeyEnv || "API key"}).`,
    )
  }

  options.onEvent({ type: "step_start", step: 1 })
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs)
  const combinedSignal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal

  const modelOrDeployment =
    options.variant.deploymentName?.trim() || options.variant.modelId
  const url = buildProviderChatUrl(options.provider, modelOrDeployment)
  const headers = buildProviderAuthHeaders(options.provider, options.apiKey)

  // Native Anthropic Messages API path
  if (options.provider.kind === "anthropic") {
    const body: Record<string, unknown> = {
      model: modelOrDeployment,
      max_tokens: options.variant.properties.maxTokens ?? 4096,
      messages: [{ role: "user", content: options.prompt }],
    }
    if (options.systemPrompt?.trim()) {
      body.system = options.systemPrompt.trim()
    }
    if (options.variant.properties.temperature !== undefined) {
      body.temperature = options.variant.properties.temperature
    }
    if (options.variant.properties.topP !== undefined) {
      body.top_p = options.variant.properties.topP
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: combinedSignal,
    })
    if (!res.ok) {
      const errText = await res.text().catch(() => "")
      throw new Error(
        `${options.provider.name} error (${res.status}): ${errText.slice(0, 240) || res.statusText}`,
      )
    }
    const json = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>
      stop_reason?: string | null
      usage?: {
        input_tokens?: number
        output_tokens?: number
        cache_read_input_tokens?: number
        cache_creation_input_tokens?: number
      }
    }
    const answer = (json.content ?? [])
      .filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text!)
      .join("")
      .trim()
    const ttftMs = Math.round(performance.now() - startedAt)
    if (answer) options.onEvent({ type: "text_delta", text: answer })

    const usage: AdapterTokenUsage = {
      inputTokens: json.usage?.input_tokens ?? null,
      outputTokens: json.usage?.output_tokens ?? null,
      cacheReadTokens: json.usage?.cache_read_input_tokens ?? null,
      cacheWriteTokens: json.usage?.cache_creation_input_tokens ?? null,
      totalTokens:
        typeof json.usage?.input_tokens === "number" &&
        typeof json.usage?.output_tokens === "number"
          ? json.usage.input_tokens + json.usage.output_tokens
          : null,
    }
    const costUsd = estimateModelCostUsd(usage, options.catalogModel ?? null)
    options.onEvent({
      type: "step_end",
      step: 1,
      usage,
      costUsd,
      upstreamProvider: options.provider.name,
      latencyMs: ttftMs,
    })
    return {
      answer,
      usage,
      costUsd,
      upstreamProvider: options.provider.name,
      finishReason: json.stop_reason ?? null,
      ttftMs,
    }
  }

  // Standard OpenAI-compatible path: Microsoft Foundry, OpenAI, Google Gemini, Ollama, LiteLLM, custom gateways
  const messages: Array<{ role: "system" | "user"; content: string }> = []
  if (options.systemPrompt?.trim()) {
    messages.push({ role: "system", content: options.systemPrompt.trim() })
  }
  messages.push({ role: "user", content: options.prompt })

  const props = options.variant.properties ?? {}
  const body: Record<string, unknown> = {
    model: modelOrDeployment,
    messages,
    stream: true,
  }
  // OpenAI, Foundry v1, Gemini, and modern gateways support usage in stream chunks
  if (options.provider.kind !== "ollama") {
    body.stream_options = { include_usage: true }
  }
  if (props.temperature !== undefined) body.temperature = props.temperature
  if (props.topP !== undefined) body.top_p = props.topP
  if (props.maxTokens !== undefined) body.max_tokens = props.maxTokens
  if (props.reasoning?.effort) {
    body.reasoning_effort = props.reasoning.effort
  }

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: combinedSignal,
  })

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => "")
    throw new Error(
      `${options.provider.name} error (${response.status}): ${errText.slice(0, 260) || response.statusText}`,
    )
  }

  const contentType = response.headers.get("content-type") ?? ""
  let answer = ""
  let ttftMs: number | null = null
  let finishReason: string | null = null
  let costUsd: number | null = options.provider.kind === "ollama" ? 0 : null
  const usage: AdapterTokenUsage = {}

  const applyUsage = (rawUsage: Record<string, unknown> | undefined) => {
    if (!rawUsage) return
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
    const pDetails = rawUsage.prompt_tokens_details as
      | Record<string, unknown>
      | undefined
    if (typeof pDetails?.cached_tokens === "number") {
      usage.cacheReadTokens = pDetails.cached_tokens
    }
    const cDetails = rawUsage.completion_tokens_details as
      | Record<string, unknown>
      | undefined
    if (typeof cDetails?.reasoning_tokens === "number") {
      usage.reasoningTokens = cDetails.reasoning_tokens
    }
  }

  if (contentType.includes("application/json")) {
    // Non-streaming JSON fallback (some proxies ignore stream: true)
    const json = (await response.json()) as {
      choices?: Array<{
        message?: { content?: string }
        finish_reason?: string | null
      }>
      usage?: Record<string, unknown>
    }
    answer = json.choices?.[0]?.message?.content?.trim() ?? ""
    finishReason = json.choices?.[0]?.finish_reason ?? null
    ttftMs = Math.round(performance.now() - startedAt)
    if (answer) options.onEvent({ type: "text_delta", text: answer })
    applyUsage(json.usage)
  } else {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""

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

      applyUsage(chunk.usage as Record<string, unknown> | undefined)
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
  }

  if (costUsd === null && options.catalogModel) {
    costUsd = estimateModelCostUsd(usage, options.catalogModel)
  }

  options.onEvent({
    type: "step_end",
    step: 1,
    usage,
    costUsd,
    upstreamProvider: options.provider.name,
    latencyMs: Math.round(performance.now() - startedAt),
  })

  return {
    answer: answer.trim(),
    usage,
    costUsd,
    upstreamProvider: options.provider.name,
    finishReason,
    ttftMs,
  }
}
