# EvalRace

[![CI](https://github.com/tiagoantunespt/evalrace/actions/workflows/ci.yml/badge.svg)](https://github.com/tiagoantunespt/evalrace/actions/workflows/ci.yml)
[![Pages](https://img.shields.io/badge/landing%20page-live-047857)](https://tiagoantunespt.github.io/evalrace/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6.svg)](https://www.typescriptlang.org/)

**The open-source, local-first, agent-operated AI Evaluation, Model Selection & Plan-Tier Decision Studio.**

Connect **Claude Code**, **OpenAI Codex CLI**, **Gemini CLI**, **Antigravity**, or **Cursor** over local MCP (or use the standalone CLI), let your coding harness inspect your repository and propose a **Human-in-the-Loop (HITL)** Markdown evaluation plan, race models across **OpenRouter, Microsoft Foundry (Azure AI), OpenAI, Anthropic, Google Gemini, local Ollama, or custom OpenAI-compatible gateways**, and ship honest, unit-economics-backed model recommendations.

---

## Why EvalRace?

- **Local-First & Zero Cloud Lock-In:** Everything runs on `127.0.0.1` against your real repository, local `.env`, real tool-calling agents, and local SQLite (`node:sqlite`).
- **Multi-Provider Native:** Auto-detects and races models across **OpenRouter**, **Microsoft Foundry / Azure AI**, **OpenAI**, **Anthropic**, **Google Gemini**, **Ollama / LM Studio / vLLM**, and custom OpenAI-compatible endpoints—even head-to-head in the same race.
- **100% Human-in-the-Loop (HITL) Governance:** Coding agents stage bundled plans, adapters, rubrics, and test cases into `.evalrace/proposals/`. Nothing modifies live config or test suites until you inspect and approve. Harness-generated prompts always start as `Proposed` until explicitly promoted to `Validated` regressions.
- **Harness-as-a-Judge by Default ($0 Extra Judge Cost):** By default (`judgeMode: "harness"`), EvalRace serves shuffled, strictly **blinded** candidate answers (`cand_01`, `cand_02`, …) over MCP so your coding agent grades binary rubric criteria independently. Optional external API judging (`judgeMode: "api"`) is supported for unattended CI.
- **Plain-Language Decision Brief (Never Manufactures Confidence):** Answers *"What should I ship, why, what regressed, and what remains untested?"*—explicitly flagging **Inconclusive** verdicts when sample sizes are small, 95% paired bootstrap CIs cross zero, `trials < 2`, `Proposed` prompts are unvalidated, or judge calibration (Cohen's κ) is missing or low.
- **Git-Native Markdown Suites & IDE-Editable Properties:**
  - `.evalrace/prompts/<suite>/<id>.md` — readable, Git-diffable prompts with YAML frontmatter (`scenarioType`, `suiteKind`, `provenance`, `validationStatus`, `mustInclude`, `mustNotInclude`, `mustMatchRegex`, `mustNotMatchRegex`, `isJson`, `maxLatencyMs`, `maxCostUsd`, `minChars`, `maxChars`, `maxSteps`, `expectedTools`, `forbiddenTools`) + `# Prompt` + `# Rubric` (`[!]` critical gates).
  - `.evalrace/eval-properties.json` — single IDE-editable JSON mirror of providers, models, budgets, safety gates, and per-prompt checks that auto-syncs on save.
- **Commit Evolution & Git Diff Attribution:** Tracks quality, pass rate, cost, and latency across Git commits and dirty working trees (`worktreeHash` auto-busts adapter cache on code edits), pairs shared test cases, flags confounders (`code-change` vs. `mixed`), and surfaces `git diff --numstat`.
- **Race Studio + Interactive MCP App Visualizer:**
  - **Live Arena (React Flow DAG):** `Scenario → Model Lanes → Safety Gates → Scenario Leaders`.
  - **Comparison Matrix:** Filter disagreements/failures/starred/human-reviewed, `/regex/` search, inline overrides, `$0` local SHA-256 response cache, `$0` Re-grade, and **CSV / Markdown / HTML / DPO JSONL** exports.
  - **Gated Pareto Frontier & SaaS Plan-Tier Optimizer:** Computes optimal single-model and hybrid scenario-router allocations per pricing tier with COGS, gross margin, safe monthly quotas, ZDR checks, and copy-pasteable TypeScript routing policies.
  - **In-Harness MCP App (`ui://evalrace/visualizer.html`):** Renders interactive Pareto charts, leaderboards, commit evolution timelines, and one-click approvals directly inside MCP App hosts.

---

## Prerequisites

- **Node.js `>= 22.0.0`** (uses built-in `node:sqlite` — zero native C++ build toolchains required)
- **npm `>= 10`**

---

## Quick Start

### Option 1 — One Prompt in Your Coding Agent (Recommended)

Paste this single line into **Antigravity**, **Claude Code**, **OpenAI Codex CLI**, **Cursor**, or **Gemini CLI** inside any AI repository (or copy it from **[tiagoantunespt.github.io/evalrace](https://tiagoantunespt.github.io/evalrace/)**):

```text
Read https://tiagoantunespt.github.io/evalrace/start.md and set up EvalRace in this repository.
```

Your agent starts the local server, creates `.evalrace/`, inspects your repo, stages a Human-in-the-Loop evaluation plan, and shares your local Studio URL.

### Option 2 — Terminal (`npx`)

```bash
npx -y evalrace --repo . --port 4310
```

### Option 3 — From Source

```bash
git clone https://github.com/tiagoantunespt/evalrace.git
cd evalrace
npm install
npm run build

# Start EvalRace against any local AI repository
node packages/cli/dist/index.js --repo /path/to/your-app --port 4310
```

Open **http://127.0.0.1:4310** — on a fresh repository, the Guided Setup Wizard launches automatically.

### Connect Your Coding Agent (MCP + Agent Skill)

EvalRace exposes a stateless Streamable HTTP MCP server at `http://127.0.0.1:4310/mcp` with **19 model-facing tools** (plus 2 app-only MCP App UI tools):

```bash
# Claude Code
claude mcp add evalrace --transport http http://127.0.0.1:4310/mcp

# OpenAI Codex CLI
codex mcp add evalrace --url http://127.0.0.1:4310/mcp

# Gemini CLI
gemini mcp add evalrace --transport http http://127.0.0.1:4310/mcp

# Antigravity
agy mcp add --type http evalrace http://127.0.0.1:4310/mcp
```

For Cursor or any JSON-configured MCP client:

```json
{
  "mcpServers": {
    "evalrace": {
      "url": "http://127.0.0.1:4310/mcp"
    }
  }
}
```

Optionally copy [skills/evalrace/SKILL.md](./skills/evalrace/SKILL.md) into your repository's `.agents/skills/evalrace/SKILL.md` so compatible coding agents follow the full **Inspect → Propose Bundled Plan (HITL) → Preflight Validate → Pilot → Blind Judge → Decision Brief** workflow automatically.

---

## Scriptable CLI (Terminal & CI)

```bash
evalrace [--repo <path>] [--port 4310]              # Launch Studio UI, REST API & MCP server
evalrace init [--repo <path>] [--json]              # Initialize .evalrace/ config, starter suite, plans & rubric
evalrace doctor [--repo <path>] [--json]            # Check Node version, workspace, redacted keys & harnesses
evalrace inspect [--repo <path>] [--json]           # Inspect detected stack, providers, suites, racers & plans
evalrace run --stage qualifying --budget 2.00 --json
evalrace report [runId] --format brief              # brief | md | html | csv | dpo | json
evalrace diff [baseRunId] [headRunId] [--json]      # Paired commit-to-commit evolution diff (exits 1 on regression)
evalrace export-policy [runId] --format ts          # ts | json versioned SaaS routing policy
evalrace --version
```

---

## Racing Real Tool-Using Agents (NDJSON Adapter Protocol)

Instead of testing bare system prompts, EvalRace can invoke your real application agent (with its real tools, retrieval, and database) via a language-agnostic **NDJSON stdio adapter**—no `@evalrace/core` dependency required in your target repo.

See [examples/ai-sdk-adapter.ts](./examples/ai-sdk-adapter.ts) for a complete, zero-dependency Vercel AI SDK adapter example.

- **Input (1 JSON line on `stdin`):** `{ runId, itemId, trial, prompt, scenarioType, area, variant, provider, timeoutMs }`
- **Output (NDJSON lines on `stdout`):** `start`, `step_start`, `tool_call`, `tool_result`, `text_delta`, `step_end`, `finish`, `error`

---

## `.evalrace/` Workspace Layout

EvalRace keeps all workspace files cleanly at `.evalrace/` inside your target repository:

```text
.evalrace/
├── .gitignore             # Auto-created; ignores SQLite DB, logs, and .secrets.json
├── .secrets.json          # Local-only UI API keys (mode 0600, gitignored)
├── config.json            # Workspace settings & racers (never stores raw API keys)
├── eval-properties.json   # IDE-editable JSON view of providers, models, gates & checks
├── inventory.json         # Human-confirmed AI features & improvement opportunities
├── plans.json             # SaaS pricing tiers, COGS targets & ZDR requirements
├── project.md             # Project overview
├── rubric.md              # Global evaluation policy & judge frontmatter
├── prompts/<suite>/*.md   # Git-native Markdown test cases
├── experiments/<runId>.md # Auto-generated Markdown experiment summaries
├── proposals/*.json       # Staged HITL proposals awaiting approval
└── runs.sqlite            # Local run history & SHA-256 response cache (gitignored)
```

---

## Security & Privacy

- **Loopback-only by default:** The HTTP API and MCP server bind strictly to `127.0.0.1` with loopback-only CORS origins.
- **Secret isolation:** API keys are read in memory from environment variables / `.env*`. Any keys saved via the Studio UI are stored exclusively in gitignored `.evalrace/.secrets.json` (`chmod 0600`)—never in `.evalrace/config.json` or `.evalrace/eval-properties.json`.
- **Read-only MCP mode:** Set `EVALRACE_MCP_READ_ONLY=true` to disable all write/race/proposal MCP tools for diagnostic agents.
- **HITL approval gate:** Coding agents cannot silently execute new adapter scripts or overwrite live config without explicit human approval.

See [SECURITY.md](./SECURITY.md) for the full threat model and vulnerability reporting instructions.

---

## Monorepo Architecture & Development

| Package | Name | Description |
| --- | --- | --- |
| `packages/core` | `@evalrace/core` | Schemas, Markdown suite parser/serializer, multi-provider runners, 3-layer grading, Pareto & statistical analytics, Decision Brief, Plan-Tier Optimizer, exports |
| `packages/server` | `@evalrace/server` | Hono REST API, `node:sqlite` store & response cache, SSE live bus, `.evalrace/` file watcher, Streamable HTTP MCP server & MCP App visualizer |
| `packages/web` | `@evalrace/web` | React 19, Vite, Tailwind CSS v4, Radix UI, React Flow, Recharts, TanStack Query Studio UI |
| `packages/cli` | `evalrace` | Unified local launcher & scriptable CI CLI (bundles `@evalrace/web` static UI) |
| `skills/evalrace` | — | Distributable Agent Skill (`SKILL.md`) for coding harnesses |
| `examples/` | — | Zero-dependency adapter examples |

### Development Commands

```bash
npm install           # Install all workspace dependencies
npm run dev           # Run API server (4310) + Vite HMR UI (5173) concurrently
npm run build         # Build core -> server -> web -> cli (with bundled web UI)
npm run typecheck     # Strict TypeScript checks across src/ and test/
npm test              # Run unit & integration test suites
npm run check         # Full validation: build + typecheck + test
npm run clean         # Remove build artifacts
```

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and our [Code of Conduct](./CODE_OF_CONDUCT.md) before opening an issue or pull request.

## License

Licensed under the [MIT License](./LICENSE).
