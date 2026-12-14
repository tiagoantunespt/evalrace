import { spawn } from "node:child_process"
import readline from "node:readline"

import type { AdapterEvent, AdapterRequest } from "./types.js"

/** Writes a single NDJSON adapter event to stdout (used by adapter processes). */
export function emitAdapterEvent(event: AdapterEvent): void {
  process.stdout.write(`${JSON.stringify(event)}\n`)
}

/** Parses one line of NDJSON stdout from an adapter process. */
export function parseAdapterLine(line: string): AdapterEvent | null {
  const trimmed = line.trim()
  if (!trimmed || !trimmed.startsWith("{")) return null
  try {
    const parsed = JSON.parse(trimmed) as Partial<AdapterEvent>
    if (!parsed || typeof parsed.type !== "string") return null
    return parsed as AdapterEvent
  } catch {
    return null
  }
}

export type SpawnAdapterOptions = {
  command: string
  cwd: string
  request: AdapterRequest
  env?: Record<string, string | undefined>
  signal?: AbortSignal
  onEvent: (event: AdapterEvent) => void
}

/**
 * Executes a language-agnostic repo adapter command over stdio NDJSON.
 * Writes one JSON `AdapterRequest` to stdin and streams parsed `AdapterEvent`s
 * from stdout until completion, timeout, or abort.
 */
export async function runStdioAdapter(
  options: SpawnAdapterOptions,
): Promise<{ exitCode: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(options.command, {
      cwd: options.cwd,
      shell: true,
      env: { ...process.env, ...options.env },
      stdio: ["pipe", "pipe", "pipe"],
    })

    let stderr = ""
    let settled = false

    const finish = (err?: Error, code: number | null = null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", onAbort)
      if (err) reject(err)
      else resolve({ exitCode: code, stderr })
    }

    const onAbort = () => {
      child.kill("SIGTERM")
      setTimeout(() => child.kill("SIGKILL"), 2_000).unref()
      const abortErr = new Error("Adapter run aborted")
      abortErr.name = "AbortError"
      finish(abortErr)
    }

    if (options.signal?.aborted) {
      onAbort()
      return
    }
    options.signal?.addEventListener("abort", onAbort, { once: true })

    const timer = setTimeout(() => {
      child.kill("SIGTERM")
      setTimeout(() => child.kill("SIGKILL"), 2_000).unref()
      const timeoutErr = new Error(
        `Adapter timed out after ${Math.round(options.request.timeoutMs / 1000)}s`,
      )
      timeoutErr.name = "TimeoutError"
      finish(timeoutErr)
    }, options.request.timeoutMs)

    const rl = readline.createInterface({ input: child.stdout })
    rl.on("line", (line) => {
      const event = parseAdapterLine(line)
      if (event) options.onEvent(event)
    })

    child.stderr.setEncoding("utf8")
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < 16_000) stderr += chunk
    })

    child.on("error", (error) => finish(error))
    child.on("close", (code) => {
      rl.close()
      finish(undefined, code)
    })

    child.stdin.on("error", () => {
      // Ignore EPIPE if adapter exits before consuming stdin
    })
    child.stdin.write(`${JSON.stringify(options.request)}\n`)
    child.stdin.end()
  })
}
