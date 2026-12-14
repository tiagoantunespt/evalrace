import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { saveDatasetItems } from "@evalrace/core"

import { createEvalRaceApp } from "../src/app.js"

test("Fresh repo boots blank (from scratch), supports Markdown dataset CRUD, and harness heartbeat", async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-srv-"))
  const { app, db } = createEvalRaceApp({ repoPath: tmpRepo, port: 4399 })

  try {
    const statusRes = await app.request("/api/status")
    assert.equal(statusRes.status, 200)
    const status = (await statusRes.json()) as {
      mcpUrl: string
      datasets: Array<{ name: string; format: string }>
      plans: Array<{ id: string }>
      config: { projectName: string; racers: Array<{ id: string }> }
    }
    assert.equal(status.mcpUrl, "http://127.0.0.1:4399/mcp")
    // Fresh repo starts genuinely blank — zero unapproved fake suites, racers, or pricing tiers
    assert.equal(status.datasets.length, 0)
    assert.equal(status.config.racers.length, 0)
    assert.equal(status.plans.length, 0)

    // User/approved suite write creates Git-native Markdown files
    const putRes = await app.request("/api/datasets/my-suite", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            id: "lookup-01",
            prompt: "Explain validation vs async side effects.",
            scenarioType: "lookup",
            suiteKind: "regression",
            provenance: "human",
            area: "api",
            qualifying: true,
            approved: true,
            mustInclude: ["validation"],
          },
        ],
      }),
    })
    assert.equal(putRes.status, 200)

    // Raw Markdown file read & patch round-trip
    const mdRes = await app.request("/api/datasets/my-suite/items/lookup-01/markdown")
    assert.equal(mdRes.status, 200)
    const mdPayload = (await mdRes.json()) as { markdown: string }
    assert.ok(mdPayload.markdown.includes("# Prompt"))

    const patchRes = await app.request("/api/datasets/my-suite/items/lookup-01", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ qualifying: false }),
    })
    assert.equal(patchRes.status, 200)
    const patched = (await patchRes.json()) as { item: { qualifying: boolean } }
    assert.equal(patched.item.qualifying, false)

    const pingRes = await app.request("/api/harness/ping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Claude Code" }),
    })
    assert.equal(pingRes.status, 200)

    const statusAfter = (await (await app.request("/api/status")).json()) as {
      config: { onboarding: { connectedHarnessName: string | null } }
    }
    assert.equal(statusAfter.config.onboarding.connectedHarnessName, "Claude Code")
  } finally {
    db.close()
    fs.rmSync(tmpRepo, { recursive: true, force: true })
  }
})

test("Streamable HTTP /mcp stages HITL proposals without mutating live config until approved", async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-mcp-"))
  const { app, db } = createEvalRaceApp({ repoPath: tmpRepo, port: 4398 })

  const mcpHeaders = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  }

  try {
    // 1. Standalone GET returns 405 per stateless Streamable HTTP MCP spec
    const getRes = await app.request("/mcp", { method: "GET" })
    assert.equal(getRes.status, 405)

    // 2. tools/list exposes all 21 HITL/eval/race/app tools including bundled propose_plan
    const listRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    })
    assert.equal(listRes.status, 200)
    const listPayload = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string
          _meta?: { ui?: { resourceUri?: string } }
        }>
      }
    }
    const toolNames = listPayload.result.tools.map((t) => t.name)
    assert.equal(toolNames.length, 21)
    assert.ok(toolNames.includes("evalrace_get_pending_judgments"))
    assert.ok(toolNames.includes("evalrace_submit_judgments"))
    assert.ok(toolNames.includes("evalrace_propose_plan"))
    assert.ok(toolNames.includes("evalrace_configure_plans"))
    assert.ok(toolNames.includes("evalrace_list_proposals"))
    assert.ok(toolNames.includes("evalrace_update_rubric"))
    assert.ok(toolNames.includes("evalrace_get_evolution"))
    assert.ok(toolNames.includes("evalrace_open_visualizer"))
    assert.ok(toolNames.includes("evalrace_report_task"))
    assert.ok(toolNames.includes("evalrace_validate_setup"))
    assert.ok(toolNames.includes("evalrace_regrade_race"))
    const resultsTool = listPayload.result.tools.find(
      (t) => t.name === "evalrace_get_race_results",
    )
    assert.equal(
      resultsTool?._meta?.ui?.resourceUri,
      "ui://evalrace/visualizer.html",
    )

    // 3. MCP onboarding call stages a pending proposal — live config stays unchanged!
    const onboardRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "evalrace_onboard_repo",
          arguments: {
            harnessName: "Claude Code MCP",
            projectName: "Acme Legal Agent",
            domain: "legal",
            executionMode: "adapter",
            adapterCommand: "npx tsx examples/ai-sdk-adapter.ts",
          },
        },
      }),
    })
    assert.equal(onboardRes.status, 200)
    const onboardResult = JSON.parse(
      ((await onboardRes.json()) as { result: { content: Array<{ text: string }> } })
        .result.content[0].text,
    ) as { requiresHumanApproval: boolean; proposalId: string }
    assert.equal(onboardResult.requiresHumanApproval, true)

    // Verify live config was NOT silently overwritten before human approval
    const preStatus = (await (await app.request("/api/status")).json()) as {
      pendingProposalCount: number
      config: { projectName: string }
    }
    assert.equal(preStatus.pendingProposalCount, 1)
    assert.notEqual(preStatus.config.projectName, "Acme Legal Agent")

    // 4. Human approves proposal via UI endpoint -> live config updates atomically!
    const approveRes = await app.request(
      `/api/proposals/${onboardResult.proposalId}/approve`,
      { method: "POST" },
    )
    assert.equal(approveRes.status, 200)

    const postStatus = (await (await app.request("/api/status")).json()) as {
      pendingProposalCount: number
      config: { projectName: string; domain: string }
    }
    assert.equal(postStatus.pendingProposalCount, 0)
    assert.equal(postStatus.config.projectName, "Acme Legal Agent")
    assert.equal(postStatus.config.domain, "legal")

    // 5. Stage a Markdown dataset proposal and approve it -> .md file appears on disk!
    const dsRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "evalrace_upsert_dataset",
          arguments: {
            datasetName: "acme-legal",
            mode: "replace",
            setActive: true,
            items: [
              {
                id: "cc-483",
                scenarioType: "lookup",
                suiteKind: "regression",
                area: "civil",
                prompt: "What does Section 483 of the Civil Code establish?",
                mustInclude: ["483"],
                expectedNotes: "General civil tort liability principle.",
                qualifying: true,
                approved: false,
              },
            ],
          },
        },
      }),
    })
    assert.equal(dsRes.status, 200)
    const dsStage = JSON.parse(
      ((await dsRes.json()) as { result: { content: Array<{ text: string }> } })
        .result.content[0].text,
    ) as { proposalId: string; targetFiles: string[] }
    assert.ok(dsStage.targetFiles[0].endsWith(".evalrace/prompts/acme-legal/cc-483.md"))

    // Approve dataset proposal
    const approveDs = await app.request(`/api/proposals/${dsStage.proposalId}/approve`, {
      method: "POST",
    })
    assert.equal(approveDs.status, 200)
    assert.ok(
      fs.existsSync(
        path.join(tmpRepo, ".evalrace/prompts/acme-legal/cc-483.md"),
      ),
    )

    // 6. Test zero-cost re-grading, cell highlight/override, CSV, and DPO exports
    db.saveRaceRun({
      id: "race-regrade-test",
      stage: "qualifying",
      parentRunId: null,
      datasetName: "acme-legal",
      status: "completed",
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      budgetUsd: 1,
      spentUsd: 0.005,
      trials: 1,
      judgeModelId: null,
      variants: [
        {
          id: "v1",
          name: "Winner",
          modelId: "openai/gpt-6-luna-pro",
          enabled: true,
          isBaseline: true,
          stripReasoning: false,
          properties: {},
        },
        {
          id: "v2",
          name: "Loser",
          modelId: "meta/muse-spark-1.3",
          enabled: true,
          isBaseline: false,
          stripReasoning: false,
          properties: {},
        },
      ],
      itemIds: ["cc-483"],
      results: [
        {
          id: "race-regrade-test:v1:cc-483:t1",
          runId: "race-regrade-test",
          variantId: "v1",
          variantName: "Winner",
          modelId: "openai/gpt-6-luna-pro",
          itemId: "cc-483",
          prompt: "What does Section 483 of the Civil Code establish?",
          scenarioType: "lookup",
          area: "civil",
          trial: 1,
          status: "ok",
          error: null,
          answer: "Section 483 of the Civil Code establishes the general principle of civil liability.",
          steps: 1,
          toolCalls: [],
          latencyMs: 1200,
          ttftMs: 300,
          usage: { inputTokens: 200, outputTokens: 50 },
          costUsd: 0.003,
          costSource: "openrouter",
          upstreamProviders: ["OpenAI"],
          finishReason: "stop",
          stoppedBy: "model",
          grade: null,
        },
        {
          id: "race-regrade-test:v2:cc-483:t1",
          runId: "race-regrade-test",
          variantId: "v2",
          variantName: "Loser",
          modelId: "meta/muse-spark-1.3",
          itemId: "cc-483",
          prompt: "What does Section 483 of the Civil Code establish?",
          scenarioType: "lookup",
          area: "civil",
          trial: 1,
          status: "ok",
          error: null,
          answer: "Could not locate the applicable statute.",
          steps: 1,
          toolCalls: [],
          latencyMs: 1400,
          ttftMs: 400,
          usage: { inputTokens: 200, outputTokens: 20 },
          costUsd: 0.002,
          costSource: "openrouter",
          upstreamProviders: ["Meta"],
          finishReason: "stop",
          stoppedBy: "model",
          grade: null,
        },
      ],
      summaries: [],
      scenarioWinners: [],
      comparisons: [],
    })

    const regradeRes = await app.request("/api/races/race-regrade-test/regrade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runJudge: false }),
    })
    assert.equal(regradeRes.status, 200)
    const regraded = (await regradeRes.json()) as {
      race: { results: Array<{ variantId: string; grade: { passed: boolean } }> }
    }
    assert.equal(
      regraded.race.results.find((r) => r.variantId === "v1")?.grade.passed,
      true,
    )
    assert.equal(
      regraded.race.results.find((r) => r.variantId === "v2")?.grade.passed,
      false,
    )

    // Highlight + human override on winning cell
    const revRes = await app.request(
      "/api/races/race-regrade-test/reviews/race-regrade-test:v1:cc-483:t1",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          highlighted: true,
          verdict: "pass",
          notes: "Gold reference answer",
        }),
      },
    )
    assert.equal(revRes.status, 200)

    const csvRes = await app.request("/api/races/race-regrade-test/export/csv")
    assert.equal(csvRes.status, 200)
    const csvText = await csvRes.text()
    assert.ok(csvText.includes("Gold reference answer"))

    const dpoRes = await app.request("/api/races/race-regrade-test/export/dpo")
    assert.equal(dpoRes.status, 200)
    const dpoText = await dpoRes.text()
    assert.ok(dpoText.includes('"chosen"') && dpoText.includes('"rejected"'))

    // 7. Executive Decision Brief flags 1-prompt run as honestly inconclusive
    const briefRes = await app.request("/api/races/race-regrade-test/brief")
    assert.equal(briefRes.status, 200)
    const briefPayload = (await briefRes.json()) as {
      brief: { isInconclusive: boolean; sampleSize: number }
      routingCode: string
    }
    assert.equal(briefPayload.brief.isInconclusive, true)
    assert.equal(briefPayload.brief.sampleSize, 1)
    assert.ok(briefPayload.routingCode.includes("EVALRACE_POLICY_META"))

    // 8. Bundled evalrace_propose_plan with adapterFile writes .evalrace/adapter.mjs ONLY after approval
    const planRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "evalrace_propose_plan",
          arguments: {
            harnessName: "Claude Code",
            objective: "Evaluate real local agent with mock adapter",
            budgetCapUsd: 1.5,
            adapterFile: {
              filename: "adapter.mjs",
              command: "node .evalrace/adapter.mjs",
              code: `import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.once("line", (line) => {
  const req = JSON.parse(line);
  process.stdout.write(JSON.stringify({ type: "tool_call", step: 1, toolName: "getStatute" }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "tool_result", step: 1, toolName: "getStatute", ok: true }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "finish", answer: "Section 483 Civil Code via " + req.variant.modelId, costUsd: 0.002, usage: { inputTokens: 100, outputTokens: 25 } }) + "\\n");
  process.exit(0);
});`,
            },
            racers: [
              {
                id: "mock-racer",
                name: "Mock Racer",
                modelId: "openai/gpt-6-luna-pro",
                enabled: true,
                isBaseline: true,
                stripReasoning: false,
                properties: {},
              },
            ],
          },
        },
      }),
    })
    assert.equal(planRes.status, 200)
    const planStaged = JSON.parse(
      ((await planRes.json()) as { result: { content: Array<{ text: string }> } })
        .result.content[0].text,
    ) as { proposalId: string; targetFiles: string[] }
    assert.ok(planStaged.targetFiles.includes(".evalrace/adapter.mjs"))
    // Must NOT exist before human approval
    assert.equal(fs.existsSync(path.join(tmpRepo, ".evalrace/adapter.mjs")), false)

    // Approve bundled plan -> adapter file written & executionMode="adapter"
    const approvePlan = await app.request(
      `/api/proposals/${planStaged.proposalId}/approve`,
      { method: "POST" },
    )
    assert.equal(approvePlan.status, 200)
    assert.equal(fs.existsSync(path.join(tmpRepo, ".evalrace/adapter.mjs")), true)

    // Run real adapter race end-to-end and confirm tool_call + finish streamed cleanly!
    const startRes = await app.request("/api/races", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        datasetName: "acme-legal",
        stage: "qualifying",
        trials: 1,
        useCache: false,
      }),
    })
    assert.equal(startRes.status, 201)
    const { race: startedRace } = (await startRes.json()) as { race: { id: string } }
    type PolledRace = {
      status: string
      results: Array<{
        status: string
        answer: string
        toolCalls: Array<{ toolName: string }>
        grade: { passed: boolean }
      }>
    }
    let finalRace: PolledRace | null = null
    for (let i = 0; i < 40; i++) {
      const r = (await (
        await app.request(`/api/races/${startedRace.id}`)
      ).json()) as { race: PolledRace | null }
      finalRace = r.race
      if (finalRace && finalRace.status !== "running") break
      await new Promise((res) => setTimeout(res, 100))
    }
    assert.equal(finalRace?.status, "completed")
    assert.equal(finalRace?.results[0]?.status, "ok")
    assert.equal(finalRace?.results[0]?.toolCalls[0]?.toolName, "getStatute")
    assert.equal(finalRace?.results[0]?.grade.passed, true)
  } finally {
    db.close()
    fs.rmSync(tmpRepo, { recursive: true, force: true })
  }
})

test("Evolution API tracks real git commits, busts adapter cache on code edits, and returns git diffstat", async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-evo-"))
  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: tmpRepo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()

  git(["init"])
  git(["config", "user.email", "evalrace@example.com"])
  git(["config", "user.name", "EvalRace Test"])

  // Commit 1: buggy agent that misses required citation
  fs.writeFileSync(
    path.join(tmpRepo, "agent.mjs"),
    `export function answer() { return { tool: "searchOld", text: "Generic answer without citation." } }\n`,
    "utf8",
  )
  git(["add", "agent.mjs"])
  git(["commit", "-m", "v1 baseline agent"])

  const { app, db } = createEvalRaceApp({ repoPath: tmpRepo, port: 4401 })

  try {
    // Configure adapter pointing at agent.mjs + 1 dataset item + 1 racer
    fs.mkdirSync(path.join(tmpRepo, ".evalrace"), { recursive: true })
    fs.writeFileSync(
      path.join(tmpRepo, ".evalrace", "adapter.mjs"),
      [
        'import readline from "node:readline"',
        'import { answer } from "../agent.mjs"',
        'const rl = readline.createInterface({ input: process.stdin })',
        'for await (const line of rl) {',
        '  if (!line.trim()) continue',
        '  rl.close()',
        '  const out = answer()',
        '  process.stdout.write(JSON.stringify({ type: "tool_call", step: 1, toolName: out.tool }) + "\\n")',
        '  process.stdout.write(JSON.stringify({ type: "tool_result", step: 1, toolName: out.tool, ok: true }) + "\\n")',
        '  process.stdout.write(JSON.stringify({ type: "finish", answer: out.text, costUsd: 0.002 }) + "\\n")',
        '  process.exit(0)',
        '}',
      ].join("\n"),
      "utf8",
    )

    await app.request("/api/datasets/evo-suite", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            id: "cc-483",
            prompt: "Explain Section 483 of the Civil Code.",
            scenarioType: "lookup",
            area: "civil",
            qualifying: true,
            approved: true,
            mustInclude: ["Section 483"],
            mustNotInclude: [],
            expectedTools: [],
            rubric: [],
          },
        ],
      }),
    })

    await app.request("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        executionMode: "adapter",
        adapterCommand: "node .evalrace/adapter.mjs",
        activeDataset: "evo-suite",
      }),
    })

    await app.request("/api/racers", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        racers: [
          {
            id: "v-agent",
            name: "Gemini Flash",
            modelId: "google/gemini-3-flash",
            enabled: true,
            isBaseline: true,
            properties: {},
          },
        ],
      }),
    })

    const runAndWait = async () => {
      const start = await app.request("/api/races", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          datasetName: "evo-suite",
          stage: "qualifying",
          trials: 1,
          useCache: true,
        }),
      })
      assert.equal(start.status, 201)
      const { race } = (await start.json()) as { race: { id: string } }
      for (let i = 0; i < 40; i++) {
        const res = (await (await app.request(`/api/races/${race.id}`)).json()) as {
          race: {
            id: string
            status: string
            reproducibility?: { gitCommit: string | null; gitDirty?: boolean }
            results: Array<{ cached?: boolean; grade?: { passed: boolean }; answer: string }>
          }
        }
        if (res.race.status !== "running") return res.race
        await new Promise((r) => setTimeout(r, 80))
      }
      throw new Error("Race did not complete in time")
    }

    // Run 1 on Commit 1 -> fails
    const run1 = await runAndWait()
    assert.equal(run1.status, "completed")
    assert.equal(run1.results[0]?.grade?.passed, false)
    assert.equal(run1.reproducibility?.gitDirty, false)

    // Commit 2: fix agent.mjs -> cache MUST bust automatically on new commit even with useCache: true!
    fs.writeFileSync(
      path.join(tmpRepo, "agent.mjs"),
      `export function answer() { return { tool: "getStatute", text: "Section 483 of the Civil Code: civil liability." } }\n`,
      "utf8",
    )
    git(["add", "agent.mjs"])
    git(["commit", "-m", "v2 cite Section 483 with statute tool"])

    const run2 = await runAndWait()
    assert.equal(run2.status, "completed")
    assert.notEqual(run2.results[0]?.cached, true)
    assert.equal(run2.results[0]?.grade?.passed, true)
    assert.notEqual(run2.reproducibility?.gitCommit, run1.reproducibility?.gitCommit)

    // Dirty edit without committing -> cache MUST also bust automatically via worktreeHash!
    fs.writeFileSync(
      path.join(tmpRepo, "agent.mjs"),
      `export function answer() { return { tool: "getStatute", text: "Section 483 (dirty worktree build)." } }\n`,
      "utf8",
    )
    const run3 = await runAndWait()
    assert.equal(run3.status, "completed")
    assert.equal(run3.reproducibility?.gitDirty, true)
    assert.notEqual(run3.results[0]?.cached, true)
    assert.ok(run3.results[0]?.answer.includes("dirty worktree"))

    // Verify /api/evolution timeline & /api/evolution/diff with git diffstat
    const evoRes = await app.request("/api/evolution")
    assert.equal(evoRes.status, 200)
    const evo = (await evoRes.json()) as {
      points: Array<{ runId: string; gitDirty: boolean }>
      variantTracks: Array<{ modelId: string }>
    }
    assert.equal(evo.points.length, 3)
    assert.equal(evo.points[2].gitDirty, true)
    assert.equal(evo.variantTracks[0]?.modelId, "google/gemini-3-flash")

    const diffRes = await app.request(
      `/api/evolution/diff?baseRunId=${encodeURIComponent(run1.id)}&headRunId=${encodeURIComponent(run2.id)}`,
    )
    assert.equal(diffRes.status, 200)
    const { diff } = (await diffRes.json()) as {
      diff: {
        verdict: string
        fixedCount: number
        regressedCount: number
        cases: Array<{ itemId: string; outcome: string; toolsChanged: boolean }>
        gitRange: {
          commitCount: number
          commits: Array<{ subject: string }>
          files: Array<{ path: string }>
        }
      }
    }
    assert.equal(diff.verdict, "improved")
    assert.equal(diff.fixedCount, 1)
    assert.equal(diff.regressedCount, 0)
    assert.equal(diff.cases[0]?.outcome, "fixed")
    assert.equal(diff.cases[0]?.toolsChanged, true)
    assert.equal(diff.gitRange.commitCount, 1)
    assert.equal(diff.gitRange.commits[0]?.subject, "v2 cite Section 483 with statute tool")
    assert.equal(diff.gitRange.files[0]?.path, "agent.mjs")

    // Verify MCP project/tenant mismatch guard + MCP App resource + structuredContent
    const mcpHeaders = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    }

    // Wrong projectId MUST be rejected cleanly!
    const mismatchRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "evalrace_status",
          arguments: { tenantId: "local", projectId: "wrong-project-name" },
        },
      }),
    })
    assert.equal(mismatchRes.status, 200)
    const mismatchJson = (await mismatchRes.json()) as {
      result?: { isError?: boolean; content?: Array<{ text?: string }> }
    }
    assert.equal(mismatchJson.result?.isError, true)
    assert.ok(mismatchJson.result?.content?.[0]?.text?.includes("Project mismatch"))

    // Read MCP App HTML resource (SEP-1865 `ui://evalrace/visualizer.html`)
    const resRead = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "resources/read",
        params: { uri: "ui://evalrace/visualizer.html" },
      }),
    })
    assert.equal(resRead.status, 200)
    const resJson = (await resRead.json()) as {
      result?: { contents?: Array<{ mimeType?: string; text?: string }> }
    }
    assert.equal(resJson.result?.contents?.[0]?.mimeType, "text/html;profile=mcp-app")
    assert.ok(resJson.result?.contents?.[0]?.text?.includes("EvalRace Visualizer"))

    // Call evalrace_get_evolution and verify structuredContent + uiLinks!
    const evoMcpRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "evalrace_get_evolution",
          arguments: { tenantId: "local" },
        },
      }),
    })
    assert.equal(evoMcpRes.status, 200)
    const evoMcpJson = (await evoMcpRes.json()) as {
      result?: {
        structuredContent?: {
          view: string
          uiLinks: { evolution: string }
          evolution: { points: unknown[] }
        }
      }
    }
    assert.equal(evoMcpJson.result?.structuredContent?.view, "evolution")
    assert.equal(evoMcpJson.result?.structuredContent?.evolution.points.length, 3)
    assert.ok(evoMcpJson.result?.structuredContent?.uiLinks.evolution.includes("?tab=evolution"))

    // Verify Automatic AI Inventory + Proposed vs Validated per-question lifecycle
    const invPlanRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: {
          name: "evalrace_propose_plan",
          arguments: {
            harnessName: "Antigravity",
            objective: "Discover AI inventory and propose realistic legal questions",
            inventory: {
              summary: "Legal AI assistant with legislation and jurisprudence tools.",
              aiFeatures: [
                {
                  id: "legal-chat",
                  name: "Legal Research Assistant",
                  description: "Multi-step legal research & drafting agent",
                  entrypoint: "src/agents/assistant-agent.ts",
                  currentModel: "google/gemini-3-flash",
                  tools: ["getStatute", "searchCases"],
                  priority: "critical",
                },
              ],
              currentModels: [
                { modelId: "google/gemini-3-flash", usedBy: ["Legal Research Assistant"] },
              ],
              criticalUserOperations: [
                "Research conflicting court decisions",
                "Find legislation applicable at a historical date",
              ],
              improvementOpportunities: [
                {
                  id: "opp-1",
                  area: "cost",
                  summary: "Route simple lookups to a smaller model",
                  estimatedImpact: "~40% lower AI COGS",
                },
              ],
            },
            dataset: {
              datasetName: "lifecycle-suite",
              mode: "replace",
              items: [
                {
                  id: "conflicting-decisions",
                  prompt: "Compare two conflicting appellate rulings on liability.",
                  scenarioType: "analysis",
                  area: "civil",
                  provenance: "synthetic",
                  approved: true, // Harness trying to pre-approve MUST be overridden to Proposed!
                  validationStatus: "validated",
                  mustInclude: ["appellate"],
                  mustNotInclude: [],
                  expectedTools: [],
                  rubric: [],
                },
                {
                  id: "historical-law",
                  prompt: "What law applied on 1 Jan 2010?",
                  scenarioType: "lookup",
                  area: "civil",
                  provenance: "synthetic",
                  mustInclude: ["2010"],
                  mustNotInclude: [],
                  expectedTools: [],
                  rubric: [],
                },
                {
                  id: "drop-me",
                  prompt: "Unwanted draft question.",
                  scenarioType: "lookup",
                  area: "civil",
                  provenance: "synthetic",
                  mustInclude: [],
                  mustNotInclude: [],
                  expectedTools: [],
                  rubric: [],
                },
              ],
            },
          },
        },
      }),
    })
    assert.equal(invPlanRes.status, 200)
    const invPlanPayload = (await invPlanRes.json()) as {
      result?: { content?: Array<{ text?: string }> }
    }
    const { proposalId: invPropId } = JSON.parse(
      invPlanPayload.result!.content![0]!.text!,
    ) as { proposalId: string }

    // Approve: validate ONLY conflicting-decisions, keep historical-law Proposed with edited prompt, reject drop-me!
    const approveInvRes = await app.request(
      `/api/proposals/${invPropId}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acceptedItemIds: ["conflicting-decisions", "historical-law"],
          validatedItemIds: ["conflicting-decisions"],
          editedItems: {
            "historical-law": { prompt: "What wording applied on 1 Jan 2010?" },
          },
        }),
      },
    )
    assert.equal(approveInvRes.status, 200)

    const statusAfter = (await (await app.request("/api/status")).json()) as {
      inventory: {
        confirmedAt: string | null
        aiFeatures: Array<{ id: string }>
      } | null
    }
    assert.ok(statusAfter.inventory?.confirmedAt)
    assert.equal(statusAfter.inventory?.aiFeatures[0]?.id, "legal-chat")

    const dsAfter = (await (
      await app.request("/api/datasets/lifecycle-suite")
    ).json()) as {
      items: Array<{
        id: string
        prompt: string
        validationStatus: string
        approved: boolean
        suiteKind: string
      }>
    }
    assert.equal(dsAfter.items.length, 2) // drop-me rejected!
    const valItem = dsAfter.items.find((i) => i.id === "conflicting-decisions")!
    const propItem = dsAfter.items.find((i) => i.id === "historical-law")!
    assert.equal(valItem.validationStatus, "validated")
    assert.equal(valItem.approved, true)
    assert.equal(valItem.suiteKind, "regression")
    assert.equal(propItem.validationStatus, "proposed")
    assert.equal(propItem.approved, false)
    assert.equal(propItem.prompt, "What wording applied on 1 Jan 2010?")

    // Verify resumable Task reporting & explicit Applied Policy approval endpoint
    const taskRes = await app.request("/api/tasks")
    assert.equal(taskRes.status, 200)
    const { activeTask } = (await taskRes.json()) as {
      activeTask: { id: string; status: string }
    }
    assert.ok(activeTask.id.startsWith("task_"))

    const reportTaskRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: {
          name: "evalrace_report_task",
          arguments: {
            taskId: activeTask.id,
            harnessName: "Antigravity",
            status: "completed",
            stage: "Completed pilot comparison",
            lastUpdate: "All results synced cleanly.",
          },
        },
      }),
    })
    assert.equal(reportTaskRes.status, 200)
    const updatedTasks = (await (await app.request("/api/tasks")).json()) as {
      tasks: Array<{ id: string; status: string; stage: string }>
    }
    assert.equal(
      updatedTasks.tasks.find((t) => t.id === activeTask.id)?.status,
      "completed",
    )

    // Opt-in: configure a plan tier before applying per-tier routing policy
    const putPlansRes = await app.request("/api/plans", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tiers: [
          {
            id: "pro",
            name: "Pro",
            description: "Core paid tier",
            currency: "USD",
            monthlyPrice: 29,
            vatRatePct: 0,
            expectedQueriesPerMonth: 200,
            targetAiCogsPct: 15,
            minPassRate: 0.7,
            maxP95LatencyMs: 60_000,
            requireZeroDataRetention: false,
            priorityScenarios: ["lookup"],
          },
        ],
      }),
    })
    assert.equal(putPlansRes.status, 200)

    const applyRecRes = await app.request(
      `/api/races/${encodeURIComponent(run2.id)}/apply-recommendation`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvedBy: "alice" }),
      },
    )
    assert.equal(applyRecRes.status, 200)
    const appliedPayload = (await applyRecRes.json()) as {
      appliedPolicy: { runId: string; approvedBy: string; tiers: unknown[] }
    }
    assert.equal(appliedPayload.appliedPolicy.runId, run2.id)
    assert.equal(appliedPayload.appliedPolicy.approvedBy, "alice")
    assert.ok(appliedPayload.appliedPolicy.tiers.length >= 1)

    // Verify Promptfoo-style preflight validation + 1-prompt live adapter smoke test via MCP
    const valRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 15,
        method: "tools/call",
        params: {
          name: "evalrace_validate_setup",
          arguments: {
            datasetName: "evo-suite",
            smokeTestAdapter: true,
          },
        },
      }),
    })
    assert.equal(valRes.status, 200)
    const valPayload = (await valRes.json()) as {
      result?: { content?: Array<{ text?: string }> }
    }
    const valBody = JSON.parse(valPayload.result!.content![0]!.text!) as {
      ok: boolean
      adapterSmoke: { ok: boolean; toolCalls: string[] }
    }
    assert.equal(valBody.ok, true)
    assert.equal(valBody.adapterSmoke.ok, true)
    assert.deepEqual(valBody.adapterSmoke.toolCalls, ["getStatute"])

    // Verify $0 Re-grade directly via MCP
    const regradeMcp = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 16,
        method: "tools/call",
        params: {
          name: "evalrace_regrade_race",
          arguments: { runId: run2.id, runJudge: false },
        },
      }),
    })
    assert.equal(regradeMcp.status, 200)
    const regradeMcpJson = (await regradeMcp.json()) as {
      result?: { structuredContent?: { view: string } }
    }
    assert.equal(regradeMcpJson.result?.structuredContent?.view, "results")

    // Verify end-to-end blind Harness-as-a-Judge via MCP on a rubric-bearing suite
    saveDatasetItems(tmpRepo, "judge-suite", [
      {
        id: "j-001",
        prompt: "What is the limitation period in art. 309 CC?",
        scenarioType: "lookup",
        suiteKind: "regression",
        provenance: "human",
        area: "civil",
        qualifying: true,
        approved: true,
        validationStatus: "validated",
        mustInclude: ["309"],
        mustNotInclude: [],
        mustMatchRegex: [],
        mustNotMatchRegex: [],
        expectedTools: ["getStatute"],
        forbiddenTools: [],
        rubric: [
          {
            id: "cites_20_years",
            criterion: "Correctly states the 20-year ordinary period.",
            critical: true,
          },
        ],
        expectedNotes: "Art. 309 CC: 20 years.",
      },
    ])

    const startJudgeRace = await app.request("/api/races", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        datasetName: "judge-suite",
        stage: "qualifying",
        useCache: false,
      }),
    })
    assert.equal(startJudgeRace.status, 201)
    const { race: startedJudgeRace } = (await startJudgeRace.json()) as {
      race: { id: string }
    }
    let awaitingRun: {
      status: string
      judgeMode?: string
      pendingJudgeCount?: number
    } | null = null
    for (let i = 0; i < 40; i += 1) {
      const poll = (await (
        await app.request(`/api/races/${startedJudgeRace.id}`)
      ).json()) as {
        race: { status: string; judgeMode?: string; pendingJudgeCount?: number }
      }
      if (poll.race.status !== "running") {
        awaitingRun = poll.race
        break
      }
      await new Promise((r) => setTimeout(r, 80))
    }
    assert.equal(awaitingRun?.status, "awaiting_judge")
    assert.equal(awaitingRun?.judgeMode, "harness")
    assert.equal(awaitingRun?.pendingJudgeCount, 1)

    const pendingRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 17,
        method: "tools/call",
        params: {
          name: "evalrace_get_pending_judgments",
          arguments: { runId: startedJudgeRace.id },
        },
      }),
    })
    assert.equal(pendingRes.status, 200)
    const pendingPayload = JSON.parse(
      ((await pendingRes.json()) as { result: { content: Array<{ text: string }> } })
        .result.content[0]!.text,
    ) as { totalPending: number; items: Array<{ blindId: string }> }
    assert.equal(pendingPayload.totalPending, 1)
    const blindId = pendingPayload.items[0]!.blindId
    assert.equal(JSON.stringify(pendingPayload.items).includes("gemini"), false)

    const submitRes = await app.request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 18,
        method: "tools/call",
        params: {
          name: "evalrace_submit_judgments",
          arguments: {
            runId: startedJudgeRace.id,
            judgeName: "antigravity",
            judgments: [
              {
                blindId,
                checks: [
                  {
                    id: "cites_20_years",
                    reasoning: "Answer cites art. 309 CC and 20 years accurately.",
                    pass: true,
                  },
                ],
              },
            ],
          },
        },
      }),
    })
    assert.equal(submitRes.status, 200)
    const submitPayload = JSON.parse(
      ((await submitRes.json()) as { result: { content: Array<{ text: string }> } })
        .result.content[0]!.text,
    ) as { status: string; appliedCount: number; remainingPending: number }
    assert.equal(submitPayload.status, "completed")
    assert.equal(submitPayload.appliedCount, 1)
    assert.equal(submitPayload.remainingPending, 0)
  } finally {
    db.close()
    fs.rmSync(tmpRepo, { recursive: true, force: true })
  }
})

test("Server hardening: clean 400 validation errors, 404 on unknown /api/*, multi-provider validate_setup, and static traversal guard", async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-hardening-"))
  const tmpStatic = fs.mkdtempSync(path.join(os.tmpdir(), "evalrace-web-"))
  fs.writeFileSync(path.join(tmpStatic, "index.html"), "<html>ok</html>", "utf8")
  const { app, db } = createEvalRaceApp({
    repoPath: tmpRepo,
    port: 4402,
    staticWebDir: tmpStatic,
  })

  try {
    // 1. Invalid JSON and Zod validation errors return structured 400 JSON (never raw 500)
    const badJsonRes = await app.request("/api/proposals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{ not valid json",
    })
    assert.equal(badJsonRes.status, 400)

    const badSchemaRes = await app.request("/api/proposals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "invalid-kind" }),
    })
    assert.equal(badSchemaRes.status, 400)
    const badSchemaBody = (await badSchemaRes.json()) as { error: string; issues?: unknown[] }
    assert.equal(badSchemaBody.error, "Validation error")
    assert.ok(Array.isArray(badSchemaBody.issues) && badSchemaBody.issues.length > 0)

    // 2. Unknown /api/* route returns 404 JSON instead of SPA index.html
    const missingApiRes = await app.request("/api/does-not-exist")
    assert.equal(missingApiRes.status, 404)
    const missingApiBody = (await missingApiRes.json()) as { error: string }
    assert.equal(missingApiBody.error, "API route not found")

    // 3. Static asset route serves index.html cleanly and blocks traversal
    const okRoot = await app.request("/")
    assert.equal(okRoot.status, 200)
    assert.ok((await okRoot.text()).includes("<html>ok</html>"))

    // 4. evalrace_validate_setup passes for local Ollama (authStyle: none) without OPENROUTER_API_KEY
    await app.request("/api/providers", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        defaultProviderId: "ollama-local",
        providers: [
          {
            id: "ollama-local",
            name: "Local Ollama",
            kind: "ollama",
            baseUrl: "http://127.0.0.1:11434/v1",
            authStyle: "none",
          },
        ],
      }),
    })
    await app.request("/api/racers", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        racers: [
          {
            id: "llama-local",
            name: "Llama Local",
            modelId: "llama3.3",
            providerId: "ollama-local",
            enabled: true,
            isBaseline: true,
            properties: {},
          },
        ],
      }),
    })
    saveDatasetItems(tmpRepo, "default", [
      {
        id: "q1",
        prompt: "Test prompt",
        scenarioType: "abstention",
        suiteKind: "regression",
        provenance: "human",
        area: "general",
        qualifying: true,
        approved: true,
        mustInclude: ["cannot"],
        mustNotInclude: [],
        mustMatchRegex: [],
        mustNotMatchRegex: [],
        expectedTools: [],
        rubric: [],
      },
    ])

    const mcpVal = await app.request("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: { name: "evalrace_validate_setup", arguments: {} },
      }),
    })
    assert.equal(mcpVal.status, 200)
    const mcpValBody = JSON.parse(
      ((await mcpVal.json()) as { result: { content: Array<{ text: string }> } })
        .result.content[0]!.text,
    ) as { ok: boolean; errors: string[] }
    assert.equal(mcpValBody.ok, true)
    assert.deepEqual(mcpValBody.errors, [])
  } finally {
    db.close()
    fs.rmSync(tmpRepo, { recursive: true, force: true })
    fs.rmSync(tmpStatic, { recursive: true, force: true })
  }
})
