import type { OpenRouterModel } from "./types.js"

export type BenchmarkDomain =
  | "general"
  | "legal"
  | "health"
  | "finance"
  | "coding"
  | "science"
  | "agentic"
  | "reasoning"

export const ARTIFICIAL_ANALYSIS_INDEX_HINTS: Record<
  BenchmarkDomain,
  { label: string; url: string; focus: string }
> = {
  general: {
    label: "Artificial Analysis Intelligence Index",
    url: "https://artificialanalysis.ai/leaderboards/models",
    focus: "Overall knowledge work, reasoning, coding, and science composite",
  },
  legal: {
    label: "Artificial Analysis Legal Index",
    url: "https://artificialanalysis.ai/indexes/legal",
    focus: "Legal knowledge, non-hallucination (AA-Omniscience Law), document & compliance work",
  },
  health: {
    label: "Artificial Analysis Healthcare & Medical",
    url: "https://artificialanalysis.ai/evaluations",
    focus: "Clinical reasoning, medical knowledge, biomedical accuracy & safety",
  },
  finance: {
    label: "Artificial Analysis Finance & Accounting",
    url: "https://artificialanalysis.ai/evaluations",
    focus: "Quantitative precision, financial filings/PDFs, tax & accounting workflows",
  },
  coding: {
    label: "Artificial Analysis Coding Agent Index",
    url: "https://artificialanalysis.ai/evaluations",
    focus: "End-to-end software engineering, terminal/tool use, and technical Q&A",
  },
  science: {
    label: "Artificial Analysis Science & Research",
    url: "https://artificialanalysis.ai/evaluations",
    focus: "Multi-step scientific reasoning and quantitative analysis",
  },
  agentic: {
    label: "Artificial Analysis Agentic & Tool Use",
    url: "https://artificialanalysis.ai/evaluations",
    focus: "Multi-step autonomous tool calling, long-horizon workflows, and artifacts",
  },
  reasoning: {
    label: "Artificial Analysis Reasoning & Math",
    url: "https://artificialanalysis.ai/leaderboards/models",
    focus: "Deep multi-step reasoning and mathematical precision",
  },
}

export type BenchmarkEntry = {
  modelPattern: string
  score: number
  source: "family-prior"
}

/** Date when CURATED_DOMAIN_HINTS were last verified against the live OpenRouter catalog. */
export const CURATED_PRIORS_UPDATED_AT = "2026-12-13"

export function resolveBenchmarkDomain(domain?: string | null): BenchmarkDomain {
  const normalized = (domain ?? "general").trim().toLowerCase()
  const mapped =
    normalized === "healthcare" || normalized === "medical"
      ? "health"
      : normalized === "accounting" || normalized === "fintech"
        ? "finance"
        : normalized
  return (
    mapped in ARTIFICIAL_ANALYSIS_INDEX_HINTS ? mapped : "general"
  ) as BenchmarkDomain
}

/**
 * Offline family priors for domain-seeded recommendations when no
 * Artificial Analysis API key is configured. Verified against live OpenRouter
 * catalog slugs (frontier, mid, budget, and small locally-runnable open-weight
 * families) and always merged against live OpenRouter pricing/availability.
 * Marked honestly as `benchmarkSource: "family-prior"` — never presented as
 * live Artificial Analysis API scores.
 */
const CURATED_DOMAIN_HINTS: Record<BenchmarkDomain, BenchmarkEntry[]> = {
  general: [
    { modelPattern: "google/gemini-4-carbon", score: 95, source: "family-prior" },
    { modelPattern: "anthropic/claude-fable-5.2", score: 94, source: "family-prior" },
    { modelPattern: "anthropic/claude-mythos-5.2", score: 94, source: "family-prior" },
    { modelPattern: "openai/gpt-6.3-astra", score: 94, source: "family-prior" },
    { modelPattern: "google/gemini-4-neon", score: 92, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra-pro", score: 92, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra", score: 91, source: "family-prior" },
    { modelPattern: "anthropic/claude-fable", score: 91, source: "family-prior" },
    { modelPattern: "qwen/qwen4-max", score: 89, source: "family-prior" },
    { modelPattern: "google/gemini-4-hydrogen", score: 87, source: "family-prior" },
    { modelPattern: "mistralai/mistral-large-4-0", score: 86, source: "family-prior" },
    { modelPattern: "openai/gpt-6-luna-pro", score: 85, source: "family-prior" },
    { modelPattern: "anthropic/claude-haiku-5.5", score: 84, source: "family-prior" },
    { modelPattern: "deepseek/deepseek-v4.1-flash", score: 84, source: "family-prior" },
    { modelPattern: "qwen/qwen3.8-max-prime", score: 84, source: "family-prior" },
    { modelPattern: "mistralai/mistral-medium-3-5", score: 82, source: "family-prior" },
    { modelPattern: "meta/muse-spark-1.3", score: 81, source: "family-prior" },
    { modelPattern: "google/gemma-4-31b-it", score: 80, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-maverick", score: 79, source: "family-prior" },
    { modelPattern: "qwen/qwen4-35b-a3b", score: 79, source: "family-prior" },
    { modelPattern: "qwen/qwen3.8-omni-flash", score: 78, source: "family-prior" },
    { modelPattern: "google/gemma-4-26b-a4b-it", score: 77, source: "family-prior" },
    { modelPattern: "mistralai/mistral-small-2603", score: 76, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-scout", score: 75, source: "family-prior" },
    { modelPattern: "mistralai/ministral-14b-2512", score: 73, source: "family-prior" },
  ],
  legal: [
    { modelPattern: "anthropic/claude-fable-5.2", score: 95, source: "family-prior" },
    { modelPattern: "google/gemini-4-carbon", score: 95, source: "family-prior" },
    { modelPattern: "openai/gpt-6.3-astra", score: 94, source: "family-prior" },
    { modelPattern: "anthropic/claude-mythos-5.2", score: 94, source: "family-prior" },
    { modelPattern: "google/gemini-4-neon", score: 93, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra-pro", score: 92, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra", score: 91, source: "family-prior" },
    { modelPattern: "anthropic/claude-fable", score: 91, source: "family-prior" },
    { modelPattern: "qwen/qwen4-max", score: 88, source: "family-prior" },
    { modelPattern: "google/gemini-4-hydrogen", score: 86, source: "family-prior" },
    { modelPattern: "mistralai/mistral-large-4-0", score: 86, source: "family-prior" },
    { modelPattern: "openai/gpt-6-luna-pro", score: 85, source: "family-prior" },
    { modelPattern: "anthropic/claude-haiku-5.5", score: 84, source: "family-prior" },
    { modelPattern: "deepseek/deepseek-v4.1-flash", score: 82, source: "family-prior" },
    { modelPattern: "meta/muse-spark-1.3", score: 80, source: "family-prior" },
    { modelPattern: "google/gemma-4-31b-it", score: 79, source: "family-prior" },
    { modelPattern: "qwen/qwen4-35b-a3b", score: 78, source: "family-prior" },
    { modelPattern: "mistralai/mistral-small-2603", score: 77, source: "family-prior" },
    { modelPattern: "google/gemma-4-26b-a4b-it", score: 76, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-maverick", score: 76, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-scout", score: 74, source: "family-prior" },
    { modelPattern: "mistralai/ministral-14b-2512", score: 72, source: "family-prior" },
  ],
  health: [
    { modelPattern: "google/gemini-4-carbon", score: 95, source: "family-prior" },
    { modelPattern: "openai/gpt-6.3-astra", score: 94, source: "family-prior" },
    { modelPattern: "anthropic/claude-fable-5.2", score: 94, source: "family-prior" },
    { modelPattern: "anthropic/claude-mythos-5.2", score: 93, source: "family-prior" },
    { modelPattern: "google/gemini-4-neon", score: 92, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra-pro", score: 92, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra", score: 91, source: "family-prior" },
    { modelPattern: "qwen/qwen4-max", score: 88, source: "family-prior" },
    { modelPattern: "google/gemini-4-hydrogen", score: 86, source: "family-prior" },
    { modelPattern: "openai/gpt-6-luna-pro", score: 85, source: "family-prior" },
    { modelPattern: "anthropic/claude-haiku-5.5", score: 84, source: "family-prior" },
    { modelPattern: "mistralai/mistral-large-4-0", score: 84, source: "family-prior" },
    { modelPattern: "deepseek/deepseek-v4.1-flash", score: 82, source: "family-prior" },
    { modelPattern: "google/gemma-4-31b-it", score: 80, source: "family-prior" },
    { modelPattern: "qwen/qwen4-35b-a3b", score: 78, source: "family-prior" },
    { modelPattern: "google/gemma-4-26b-a4b-it", score: 77, source: "family-prior" },
    { modelPattern: "mistralai/mistral-small-2603", score: 75, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-scout", score: 74, source: "family-prior" },
    { modelPattern: "mistralai/ministral-14b-2512", score: 72, source: "family-prior" },
  ],
  finance: [
    { modelPattern: "anthropic/claude-fable-5.2", score: 95, source: "family-prior" },
    { modelPattern: "openai/gpt-6.3-astra", score: 95, source: "family-prior" },
    { modelPattern: "google/gemini-4-carbon", score: 94, source: "family-prior" },
    { modelPattern: "anthropic/claude-mythos-5.2", score: 94, source: "family-prior" },
    { modelPattern: "google/gemini-4-neon", score: 92, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra-pro", score: 92, source: "family-prior" },
    { modelPattern: "qwen/qwen4-max", score: 89, source: "family-prior" },
    { modelPattern: "openai/gpt-6-luna-pro", score: 86, source: "family-prior" },
    { modelPattern: "google/gemini-4-hydrogen", score: 86, source: "family-prior" },
    { modelPattern: "deepseek/deepseek-v4.1-flash", score: 85, source: "family-prior" },
    { modelPattern: "mistralai/mistral-large-4-0", score: 85, source: "family-prior" },
    { modelPattern: "anthropic/claude-haiku-5.5", score: 83, source: "family-prior" },
    { modelPattern: "qwen/qwen4-35b-a3b", score: 80, source: "family-prior" },
    { modelPattern: "google/gemma-4-31b-it", score: 79, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-maverick", score: 78, source: "family-prior" },
    { modelPattern: "google/gemma-4-26b-a4b-it", score: 76, source: "family-prior" },
    { modelPattern: "mistralai/mistral-small-2603", score: 76, source: "family-prior" },
    { modelPattern: "mistralai/ministral-14b-2512", score: 72, source: "family-prior" },
  ],
  science: [
    { modelPattern: "google/gemini-4-carbon", score: 96, source: "family-prior" },
    { modelPattern: "openai/gpt-6.3-astra", score: 95, source: "family-prior" },
    { modelPattern: "anthropic/claude-mythos-5.2", score: 94, source: "family-prior" },
    { modelPattern: "anthropic/claude-fable-5.2", score: 93, source: "family-prior" },
    { modelPattern: "google/gemini-4-neon", score: 93, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra-pro", score: 92, source: "family-prior" },
    { modelPattern: "qwen/qwen4-max", score: 89, source: "family-prior" },
    { modelPattern: "deepseek/deepseek-v4.1-flash", score: 86, source: "family-prior" },
    { modelPattern: "google/gemini-4-hydrogen", score: 86, source: "family-prior" },
    { modelPattern: "openai/gpt-6-luna-pro", score: 85, source: "family-prior" },
    { modelPattern: "qwen/qwen4-35b-a3b", score: 81, source: "family-prior" },
    { modelPattern: "google/gemma-4-31b-it", score: 80, source: "family-prior" },
    { modelPattern: "google/gemma-4-26b-a4b-it", score: 77, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-maverick", score: 77, source: "family-prior" },
    { modelPattern: "mistralai/mistral-small-2603", score: 75, source: "family-prior" },
    { modelPattern: "mistralai/ministral-14b-2512", score: 72, source: "family-prior" },
  ],
  coding: [
    { modelPattern: "anthropic/claude-fable-5.2", score: 96, source: "family-prior" },
    { modelPattern: "anthropic/claude-mythos-5.2", score: 95, source: "family-prior" },
    { modelPattern: "openai/gpt-6.3-astra", score: 95, source: "family-prior" },
    { modelPattern: "google/gemini-4-carbon", score: 94, source: "family-prior" },
    { modelPattern: "google/gemini-4-neon", score: 92, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra-pro", score: 92, source: "family-prior" },
    { modelPattern: "qwen/qwen4-max", score: 90, source: "family-prior" },
    { modelPattern: "deepseek/deepseek-v4.1-flash", score: 87, source: "family-prior" },
    { modelPattern: "google/gemini-4-hydrogen", score: 86, source: "family-prior" },
    { modelPattern: "openai/gpt-6-luna-pro", score: 86, source: "family-prior" },
    { modelPattern: "mistralai/mistral-large-4-0", score: 86, source: "family-prior" },
    { modelPattern: "anthropic/claude-haiku-5.5", score: 85, source: "family-prior" },
    { modelPattern: "qwen/qwen4-35b-a3b", score: 83, source: "family-prior" },
    { modelPattern: "qwen/qwen3.8-max-prime", score: 83, source: "family-prior" },
    { modelPattern: "google/gemma-4-31b-it", score: 80, source: "family-prior" },
    { modelPattern: "google/gemma-4-26b-a4b-it", score: 78, source: "family-prior" },
    { modelPattern: "mistralai/mistral-small-2603", score: 77, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-maverick", score: 77, source: "family-prior" },
    { modelPattern: "mistralai/ministral-14b-2512", score: 74, source: "family-prior" },
  ],
  agentic: [
    { modelPattern: "anthropic/claude-fable-5.2", score: 95, source: "family-prior" },
    { modelPattern: "google/gemini-4-carbon", score: 95, source: "family-prior" },
    { modelPattern: "openai/gpt-6.3-astra", score: 94, source: "family-prior" },
    { modelPattern: "anthropic/claude-mythos-5.2", score: 94, source: "family-prior" },
    { modelPattern: "google/gemini-4-neon", score: 93, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra-pro", score: 92, source: "family-prior" },
    { modelPattern: "qwen/qwen4-max", score: 89, source: "family-prior" },
    { modelPattern: "openai/gpt-6-luna-pro", score: 88, source: "family-prior" },
    { modelPattern: "google/gemini-4-hydrogen", score: 87, source: "family-prior" },
    { modelPattern: "anthropic/claude-haiku-5.5", score: 86, source: "family-prior" },
    { modelPattern: "mistralai/mistral-large-4-0", score: 86, source: "family-prior" },
    { modelPattern: "deepseek/deepseek-v4.1-flash", score: 85, source: "family-prior" },
    { modelPattern: "qwen/qwen4-35b-a3b", score: 81, source: "family-prior" },
    { modelPattern: "google/gemma-4-31b-it", score: 80, source: "family-prior" },
    { modelPattern: "meta/muse-spark-1.3", score: 79, source: "family-prior" },
    { modelPattern: "google/gemma-4-26b-a4b-it", score: 78, source: "family-prior" },
    { modelPattern: "mistralai/mistral-small-2603", score: 77, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-scout", score: 75, source: "family-prior" },
    { modelPattern: "mistralai/ministral-14b-2512", score: 74, source: "family-prior" },
  ],
  reasoning: [
    { modelPattern: "google/gemini-4-carbon", score: 96, source: "family-prior" },
    { modelPattern: "openai/gpt-6.3-astra", score: 95, source: "family-prior" },
    { modelPattern: "anthropic/claude-mythos-5.2", score: 95, source: "family-prior" },
    { modelPattern: "anthropic/claude-fable-5.2", score: 94, source: "family-prior" },
    { modelPattern: "google/gemini-4-neon", score: 93, source: "family-prior" },
    { modelPattern: "openai/gpt-6.2-astra-pro", score: 93, source: "family-prior" },
    { modelPattern: "qwen/qwen4-max", score: 90, source: "family-prior" },
    { modelPattern: "deepseek/deepseek-v4.1-flash", score: 87, source: "family-prior" },
    { modelPattern: "openai/gpt-6-luna-pro", score: 86, source: "family-prior" },
    { modelPattern: "google/gemini-4-hydrogen", score: 86, source: "family-prior" },
    { modelPattern: "qwen/qwen4-35b-a3b", score: 82, source: "family-prior" },
    { modelPattern: "google/gemma-4-31b-it", score: 80, source: "family-prior" },
    { modelPattern: "google/gemma-4-26b-a4b-it", score: 78, source: "family-prior" },
    { modelPattern: "meta-llama/llama-4-maverick", score: 77, source: "family-prior" },
    { modelPattern: "mistralai/mistral-small-2603", score: 75, source: "family-prior" },
    { modelPattern: "mistralai/ministral-14b-2512", score: 73, source: "family-prior" },
  ],
}

type AaCacheEntry = { fetchedAt: number; scores: Map<string, number> }
const aaCacheByDomain = new Map<BenchmarkDomain, AaCacheEntry>()

async function fetchArtificialAnalysisScores(
  apiKey: string,
  domain: BenchmarkDomain,
): Promise<Map<string, number>> {
  const cached = aaCacheByDomain.get(domain)
  if (cached && Date.now() - cached.fetchedAt < 30 * 60 * 1_000) {
    return cached.scores
  }

  const response = await fetch("https://artificialanalysis.ai/api/v2/data/llms/models", {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) return new Map()

  const payload = (await response.json()) as {
    data?: Array<{
      slug?: string
      name?: string
      evaluations?: Record<string, number | null>
    }>
  }
  const scores = new Map<string, number>()
  const preferredKey =
    domain === "coding"
      ? "artificial_analysis_coding_index"
      : domain === "reasoning" || domain === "science" || domain === "finance"
        ? "artificial_analysis_math_index"
        : "artificial_analysis_intelligence_index"

  for (const row of payload.data ?? []) {
    const evals = row.evaluations ?? {}
    const score =
      evals[preferredKey] ??
      evals.artificial_analysis_intelligence_index ??
      null
    if (typeof score === "number" && Number.isFinite(score) && row.slug) {
      scores.set(row.slug.toLowerCase(), Math.round(score * 10) / 10)
    }
  }
  aaCacheByDomain.set(domain, { fetchedAt: Date.now(), scores })
  return scores
}

/**
 * Enriches OpenRouter catalog models with benchmark scores from either the
 * official Artificial Analysis API (when BYO API key is set) or EvalRace's
 * offline family priors (honestly labelled `benchmarkSource: "family-prior"`).
 */
export async function enrichModelsWithBenchmarks(
  models: readonly OpenRouterModel[],
  options: {
    domain?: string
    artificialAnalysisApiKey?: string | null
  } = {},
): Promise<OpenRouterModel[]> {
  const domain = resolveBenchmarkDomain(options.domain)

  let aaScores = new Map<string, number>()
  if (options.artificialAnalysisApiKey?.trim()) {
    try {
      aaScores = await fetchArtificialAnalysisScores(
        options.artificialAnalysisApiKey.trim(),
        domain,
      )
    } catch {
      aaScores = new Map()
    }
  }

  const curated = CURATED_DOMAIN_HINTS[domain]

  return models.map((model) => {
    const idLower = model.id.toLowerCase()
    const slugTail = idLower.includes("/") ? idLower.split("/")[1] : idLower

    if (aaScores.size > 0) {
      for (const [slug, score] of aaScores.entries()) {
        if (slugTail === slug || slugTail.includes(slug) || slug.includes(slugTail)) {
          return {
            ...model,
            benchmarkScore: score,
            benchmarkDomain: domain,
            benchmarkSource: "artificial-analysis",
          }
        }
      }
    }

    const match = curated.find((entry) => idLower.includes(entry.modelPattern))
    if (match) {
      return {
        ...model,
        benchmarkScore: match.score,
        benchmarkDomain: domain,
        benchmarkSource: match.source,
      }
    }

    return model
  })
}
