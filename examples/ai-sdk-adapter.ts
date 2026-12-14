/**
 * Zero-dependency Example Real-Agent Adapter for EvalRace (Vercel AI SDK).
 *
 * No `@evalrace/core` import is needed inside the target repository!
 * Copy into `<your-repo>/.evalrace/adapter.ts` (or let your coding agent propose
 * it automatically via `evalrace_propose_plan`) and configure:
 *   adapterCwd:     apps/web (optional — wherever your app dependencies live)
 *   adapterCommand: node --env-file-if-exists=.env --env-file-if-exists=.env.local --import tsx .evalrace/adapter.ts
 *
 * Streams live tool calls, tool results, text deltas, token usage, and USD costs
 * over NDJSON stdio straight into EvalRace's live Race Arena.
 */
import readline from "node:readline"

// Keep stdout strictly pure NDJSON — redirect application console.log noise to stderr.
console.log = (...args: unknown[]) => console.error(...args)

type AdapterRequest = {
  runId: string
  itemId: string
  trial: number
  prompt: string
  scenarioType: string
  area: string
  timeoutMs: number
  variant: {
    id: string
    name: string
    modelId: string
    providerId?: string
    deploymentName?: string
    stripReasoning?: boolean
    properties?: Record<string, unknown>
  }
  provider?: {
    id: string
    name: string
    kind: string
    baseUrl: string
    apiKeyEnv?: string
    authStyle?: string
    apiVersion?: string
  }
}

function emit(event: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(event)}\n`)
}

async function readRequest(): Promise<AdapterRequest> {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of rl) {
    const trimmed = line.trim()
    if (!trimmed) continue
    rl.close()
    return JSON.parse(trimmed) as AdapterRequest
  }
  throw new Error("No AdapterRequest JSON received on stdin")
}

async function main(): Promise<void> {
  const request = await readRequest()
  emit({
    type: "start",
    runId: request.runId,
    itemId: request.itemId,
    variant: request.variant.id,
  })

  // Point AGENT_MODULE at your application's agent factory entrypoint.
  const agentModulePath =
    process.env.AGENT_MODULE ?? "../src/agents/assistant-agent"
  const { createAssistantAgent } = (await import(agentModulePath)) as {
    createAssistantAgent: (options: Record<string, unknown>) => {
      stream: (input: Record<string, unknown>) => Promise<{
        stream: AsyncIterable<Record<string, unknown>>
        text: Promise<string>
        steps: Promise<Array<Record<string, unknown>>>
        finishReason: Promise<string | null>
        stoppedBy?: Promise<string | null>
        usage: Promise<Record<string, unknown> | null>
      }>
    }
  }

  const agent = createAssistantAgent({
    inference: {
      modelId: request.variant.deploymentName ?? request.variant.modelId,
      modelName: request.variant.name,
      provider: request.provider,
      properties: request.variant.properties ?? {},
      sessionId: `evalrace-${request.runId}-${request.variant.id}-${request.itemId}-t${request.trial}`,
      stripReasoning: request.variant.stripReasoning ?? true,
    },
  })

  const streamed = await agent.stream({
    prompt: request.prompt,
    timeout: {
      totalMs: request.timeoutMs,
      stepMs: Math.min(request.timeoutMs, 90_000),
      firstChunkMs: Math.min(request.timeoutMs, 60_000),
      chunkMs: 30_000,
      toolMs: 30_000,
    },
  })

  let step = 1
  let answer = ""
  const toolStartTimes = new Map<string, number>()

  for await (const part of streamed.stream) {
    const type = String(part.type ?? "")
    if (type === "start-step") {
      emit({ type: "step_start", step })
    } else if (type === "tool-call") {
      const toolName = String(part.toolName ?? "tool")
      const callId = String(part.toolCallId ?? `${step}:${toolName}`)
      toolStartTimes.set(callId, Date.now())
      emit({ type: "tool_call", step, toolName, input: part.input })
    } else if (type === "tool-result") {
      const toolName = String(part.toolName ?? "tool")
      const callId = String(part.toolCallId ?? `${step}:${toolName}`)
      const started = toolStartTimes.get(callId)
      emit({
        type: "tool_result",
        step,
        toolName,
        ok: true,
        durationMs: started ? Date.now() - started : undefined,
        outputPreview:
          typeof part.output === "string"
            ? part.output.slice(0, 280)
            : JSON.stringify(part.output ?? "").slice(0, 280),
      })
    } else if (type === "tool-error") {
      const toolName = String(part.toolName ?? "tool")
      emit({
        type: "tool_result",
        step,
        toolName,
        ok: false,
        error: String(part.error ?? "Tool execution error"),
      })
    } else if (type === "text-delta") {
      const text = String(part.text ?? part.textDelta ?? "")
      if (text) {
        answer += text
        emit({ type: "text_delta", text })
      }
    } else if (type === "finish-step") {
      emit({ type: "step_end", step })
      step += 1
    }
  }

  const [finalText, steps, finishReason, usage] = await Promise.all([
    streamed.text.catch(() => answer),
    streamed.steps.catch(() => []),
    streamed.finishReason.catch(() => null),
    streamed.usage.catch(() => null),
  ])

  let costUsd: number | null = null
  let upstreamProvider: string | null = request.provider?.name ?? null
  for (const s of steps) {
    const meta = (s.providerMetadata ?? {}) as Record<string, Record<string, unknown>>
    const or = meta.openrouter as Record<string, unknown> | undefined
    const usageMeta = or?.usage as Record<string, unknown> | undefined
    if (typeof usageMeta?.cost === "number") {
      costUsd = (costUsd ?? 0) + usageMeta.cost
    }
    if (typeof or?.provider === "string") {
      upstreamProvider = or.provider
    }
  }

  const u = (usage ?? {}) as Record<string, unknown>
  const inputDetails = (u.inputTokenDetails ?? {}) as Record<string, unknown>
  const outputDetails = (u.outputTokenDetails ?? {}) as Record<string, unknown>

  emit({
    type: "finish",
    answer: finalText || answer,
    finishReason: typeof finishReason === "string" ? finishReason : null,
    usage: {
      inputTokens: typeof u.inputTokens === "number" ? u.inputTokens : null,
      cacheReadTokens:
        typeof inputDetails.cacheReadTokens === "number"
          ? inputDetails.cacheReadTokens
          : null,
      outputTokens: typeof u.outputTokens === "number" ? u.outputTokens : null,
      reasoningTokens:
        typeof outputDetails.reasoningTokens === "number"
          ? outputDetails.reasoningTokens
          : null,
      totalTokens: typeof u.totalTokens === "number" ? u.totalTokens : null,
    },
    costUsd,
    upstreamProvider,
  })
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    emit({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    })
    process.exit(1)
  })
