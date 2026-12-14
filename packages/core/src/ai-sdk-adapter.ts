import readline from "node:readline"

import { emitAdapterEvent } from "./ndjson.js"
import type { AdapterRequest, AdapterTokenUsage } from "./types.js"

export type AiSdkStreamResultLike = {
  stream?: AsyncIterable<{
    type: string
    text?: string
    toolName?: string
    input?: unknown
    output?: unknown
    error?: unknown
  }>
  textStream?: AsyncIterable<string>
  text?: Promise<string>
  steps?: Promise<ReadonlyArray<Record<string, unknown>>>
  usage?: Promise<Record<string, unknown>>
  finishReason?: Promise<string>
  stoppedBy?: Promise<string | null | undefined>
}

export type EvalAdapterHandler = (
  request: AdapterRequest,
  helpers: {
    emit: typeof emitAdapterEvent
  },
) => Promise<{
  answer: string
  finishReason?: string | null
  stoppedBy?: string | null
  usage?: AdapterTokenUsage
  costUsd?: number | null
  upstreamProvider?: string | null
  artifacts?: Record<string, unknown>
}>

/**
 * First-class Node/TypeScript adapter wrapper for EvalRace.
 * Reads one `AdapterRequest` JSON line from stdin, invokes your real agent
 * (such as a Vercel AI SDK 7 `ToolLoopAgent`), and streams NDJSON events back
 * to the EvalRace runner.
 */
export async function runEvalAdapter(handler: EvalAdapterHandler): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin })
  let line = ""
  for await (const raw of rl) {
    if (raw.trim()) {
      line = raw.trim()
      break
    }
  }
  rl.close()

  if (!line) {
    emitAdapterEvent({ type: "error", message: "No AdapterRequest received on stdin." })
    process.exitCode = 1
    return
  }

  let request: AdapterRequest
  try {
    request = JSON.parse(line) as AdapterRequest
  } catch (error) {
    emitAdapterEvent({
      type: "error",
      message: `Invalid AdapterRequest JSON: ${error instanceof Error ? error.message : String(error)}`,
    })
    process.exitCode = 1
    return
  }

  emitAdapterEvent({
    type: "start",
    runId: request.runId,
    itemId: request.itemId,
    variant: request.variant.id,
  })

  try {
    const result = await handler(request, { emit: emitAdapterEvent })
    emitAdapterEvent({
      type: "finish",
      answer: result.answer,
      finishReason: result.finishReason ?? "stop",
      stoppedBy: result.stoppedBy ?? null,
      usage: result.usage,
      costUsd: result.costUsd ?? null,
      upstreamProvider: result.upstreamProvider ?? null,
      artifacts: result.artifacts,
    })
  } catch (error) {
    emitAdapterEvent({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
      code: error instanceof Error ? error.name : "UnknownError",
    })
    process.exitCode = 1
  }
}

/**
 * Helper to forward Vercel AI SDK 7 `agent.stream()` parts into EvalRace
 * NDJSON events so tool calls, streaming deltas, steps, and costs animate
 * live on the React Flow canvas.
 */
export async function forwardAiSdkStream(
  streamed: AiSdkStreamResultLike,
): Promise<{
  answer: string
  finishReason: string | null
  stoppedBy: string | null
  usage: AdapterTokenUsage
  costUsd: number | null
  upstreamProvider: string | null
}> {
  let step = 0
  let answer = ""

  if (streamed.stream) {
    for await (const part of streamed.stream) {
      if (part.type === "start-step") {
        step += 1
        emitAdapterEvent({ type: "step_start", step })
      } else if (part.type === "tool-call" && part.toolName) {
        emitAdapterEvent({
          type: "tool_call",
          step: Math.max(step, 1),
          toolName: part.toolName,
          input: part.input,
        })
      } else if (part.type === "tool-result" && part.toolName) {
        const preview =
          typeof part.output === "string"
            ? part.output.slice(0, 280)
            : JSON.stringify(part.output ?? "").slice(0, 280)
        emitAdapterEvent({
          type: "tool_result",
          step: Math.max(step, 1),
          toolName: part.toolName,
          ok: true,
          outputPreview: preview,
        })
      } else if (part.type === "tool-error" && part.toolName) {
        emitAdapterEvent({
          type: "tool_result",
          step: Math.max(step, 1),
          toolName: part.toolName,
          ok: false,
          error:
            part.error instanceof Error
              ? part.error.message
              : String(part.error ?? "Tool error"),
        })
      } else if (part.type === "text-delta" && typeof part.text === "string") {
        answer += part.text
        emitAdapterEvent({ type: "text_delta", text: part.text })
      }
    }
  } else if (streamed.textStream) {
    emitAdapterEvent({ type: "step_start", step: 1 })
    for await (const chunk of streamed.textStream) {
      answer += chunk
      emitAdapterEvent({ type: "text_delta", text: chunk })
    }
  }

  const [steps, rawUsage, finishReason, stoppedBy] = await Promise.all([
    streamed.steps ?? Promise.resolve([]),
    streamed.usage ?? Promise.resolve({}),
    streamed.finishReason ?? Promise.resolve("stop"),
    streamed.stoppedBy ?? Promise.resolve(null),
  ])

  let costSum = 0
  let hasExactCost = false
  let lastProvider: string | null = null

  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i] as Record<string, unknown>
    const meta = (s.providerMetadata as Record<string, unknown> | undefined)
      ?.openrouter as Record<string, unknown> | undefined
    const usageObj = (meta?.usage as Record<string, unknown> | undefined) ?? undefined
    const stepCost =
      typeof meta?.costUsd === "number"
        ? meta.costUsd
        : typeof usageObj?.cost === "number"
          ? usageObj.cost
          : null
    const provider =
      typeof meta?.upstreamProvider === "string"
        ? meta.upstreamProvider
        : typeof meta?.provider === "string"
          ? meta.provider
          : null
    if (provider) lastProvider = provider
    if (stepCost !== null) {
      costSum += stepCost
      hasExactCost = true
    }
    emitAdapterEvent({
      type: "step_end",
      step: i + 1,
      costUsd: stepCost,
      upstreamProvider: provider,
    })
  }

  const u = rawUsage as Record<string, unknown>
  const inputDetails = (u.inputTokenDetails as Record<string, unknown> | undefined) ?? {}
  const outputDetails = (u.outputTokenDetails as Record<string, unknown> | undefined) ?? {}
  const usage: AdapterTokenUsage = {
    inputTokens: typeof u.inputTokens === "number" ? u.inputTokens : null,
    cacheReadTokens:
      typeof inputDetails.cacheReadTokens === "number"
        ? inputDetails.cacheReadTokens
        : null,
    cacheWriteTokens:
      typeof inputDetails.cacheWriteTokens === "number"
        ? inputDetails.cacheWriteTokens
        : null,
    outputTokens: typeof u.outputTokens === "number" ? u.outputTokens : null,
    reasoningTokens:
      typeof outputDetails.reasoningTokens === "number"
        ? outputDetails.reasoningTokens
        : null,
    totalTokens: typeof u.totalTokens === "number" ? u.totalTokens : null,
  }

  return {
    answer: answer.trim() || (streamed.text ? await streamed.text : ""),
    finishReason: typeof finishReason === "string" ? finishReason : null,
    stoppedBy: typeof stoppedBy === "string" ? stoppedBy : null,
    usage,
    costUsd: hasExactCost ? Number(costSum.toFixed(6)) : null,
    upstreamProvider: lastProvider,
  }
}
