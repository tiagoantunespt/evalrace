import { serve } from "@hono/node-server"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { createEvalRaceApp } from "./app.js"

export { createEvalRaceApp } from "./app.js"
export { EvalRaceDatabase } from "./db.js"
export { EvalRaceEventBus } from "./event-bus.js"
export { detectInstalledHarnesses, HarnessManager } from "./harness.js"
export { RaceEngine } from "./race-runner.js"

export function startEvalRaceServer(options?: {
  repoPath?: string
  port?: number
  staticWebDir?: string | null
}) {
  const repoPath = path.resolve(
    options?.repoPath ?? process.env.EVALRACE_REPO ?? process.cwd(),
  )
  const port = Number(options?.port ?? process.env.EVALRACE_PORT ?? 4310)
  const { app, db } = createEvalRaceApp({
    repoPath,
    port,
    staticWebDir: options?.staticWebDir ?? null,
  })

  const server = serve({
    fetch: app.fetch,
    hostname: "127.0.0.1",
    port,
  })

  console.log(`EvalRace server running at http://127.0.0.1:${port}`)
  console.log(`  Repo: ${repoPath}`)
  console.log(`  MCP:  http://127.0.0.1:${port}/mcp`)

  return {
    server,
    port,
    close: () => {
      db.close()
      server.close()
    },
  }
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url))

if (isDirectEntry) {
  startEvalRaceServer()
}
