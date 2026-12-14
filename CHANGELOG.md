# Changelog

All notable changes to EvalRace will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] - 2026-12-14

### Changed

- **MCP SDK v2 & MCP Apps v2:** Migrated `@evalrace/server` from `@modelcontextprotocol/sdk` v1 to `@modelcontextprotocol/server@^2.5.0` and `@modelcontextprotocol/ext-apps@^2.0.4`, reducing total transitive dependencies from 542 to 304 (0 vulnerabilities).
- **Latest Dependencies Across Monorepo:** Upgraded `hono` (`5.0.1`), `@hono/node-server` (`2.1.12`), `@xyflow/react` (`13.1.0`), `lucide-react` (`1.90.0`), `typescript` (`7.0.2`), `vite` (`8.4.2` / Rolldown — ~9× faster web builds), `@vitejs/plugin-react` (`6.3.1`), `esbuild` (`0.28.2`), `@types/node` (`26.6.12`), `@types/react` (`19.3.4`), `concurrently` (`10.1.0`), and GitHub Actions (`checkout@v7`, `setup-node@v7`, `configure-pages@v6`, `upload-pages-artifact@v5`, `deploy-pages@v5`).

### Fixed

- **React Flow v13 Light Mode:** Pinned `.react-flow { color-scheme: light; }` in `packages/web/src/index.css` so the Live Arena canvas stays crisp light mode even when macOS/OS Dark Mode is enabled.
- **Release & Pages Workflows:** GitHub Releases now automatically publish the matching `CHANGELOG.md` section as release notes; GitHub Pages now runs separate `build` → `deploy` jobs to prevent the artifact-indexing race; normalized `bin` and `repository.url` manifests across all publishable packages.

## [0.2.0] - 2026-12-14

### Added

- **First-Class Multi-Agent Support (`@evalrace/core`, `@evalrace/server`, `@evalrace/web`):**
  - Added `AgentTarget` (`agents[]`, `activeAgentId`) across `.evalrace/config.json`, `.evalrace/eval-properties.json`, HITL proposals (`evalrace_propose_plan`), and `evalrace_start_race` with automatic zero-config synthesis when `.evalrace/inventory.json` discovers 2+ AI features.
  - Per-agent overrides for `adapterCommand`, `adapterCwd`, `executionMode`, `datasetName`, `defaultProviderId`, and `racerIds`, plus `agentId`-isolated response caching and `request.agentId` / `request.datasetName` forwarding to adapters.
  - Adaptive Studio UI: stays completely uncluttered for single-agent repos and automatically activates the sidebar **Agent Switcher**, breadcrumb agent context badge, Overview **Agents in this repository** fleet strip, Experiments agent filter & badges, Wizard Step 1 **Target agent** picker, and **Settings → Agents** editor for multi-agent repos.
- **Run-Linked Questions View & Model Quality Heatmap:**
  - Redesigned the **Questions** tab with a **Pass & Quality by Question** heatmap matrix (run scope selector for latest run, individual runs, or all runs averaged; click any cell to open the side-by-side Answer Inspector).
  - Replaced nested bordered cards and badge clutter with clean hairline question rows, per-question horizontal model quality bars (sorted best-passing-first with latency & cost), and collapsible hairline assessment criteria.
- **Live Running Experiment Visibility:**
  - Added a persistent **Experiment running / Awaiting harness judge** progress card at the top of the right-hand **Live Telemetry** panel, plus live clickable status indicators in the top-right header bar and sidebar.

### Fixed

- **Provider-Aware Wizard Credentials:** Wizard Step 2 now inspects active/proposed providers, `providerKeyStatus`, and `inspection.detectedProviders` — eliminating false `"Add your OpenRouter API key"` prompts on repos using Microsoft Foundry, OpenAI, Anthropic, Google Gemini, local Ollama, or custom gateways.
- **Opt-In Pricing Tiers:** `loadPlanTiers()` now returns `[]` when `.evalrace/plans.json` is absent (no longer fabricating `Free / Pro / Enterprise` tiers); Pricing defaults to **Simulator & Pareto** for pure model cost math with an explicit opt-in starter template.
- **ElevenLabs Dashboard Filter Bars:** Unified **Experiments** and **Questions** filter toolbars with a full-width search bar, single-surface filter chips, right-aligned Sort, and persistent filter visibility even when filtering to a 0-run agent.

## [0.1.0] - 2026-12-13

### Added

- **Core Evaluation Engine (`@evalrace/core`):**
  - Git-native Markdown eval suites (`.evalrace/prompts/<suite>/*.md`) and IDE-editable `.evalrace/eval-properties.json` auto-sync.
  - Multi-provider inference support: OpenRouter, Microsoft Foundry (Azure AI), OpenAI, Anthropic, Google Gemini, local Ollama / LM Studio / vLLM, and custom OpenAI-compatible gateways.
  - 3-layer grading pipeline: zero-cost deterministic assertions & agent trajectory checks (`expectedTools`, `forbiddenTools`, `maxSteps`), optional custom domain verifier hooks, and blinded binary rubric judging (Harness-as-a-Judge default + optional external API judge).
  - Gated Pareto Frontier, Cost Per Successful Task (CPST), `pass^k`, exact two-sided McNemar test, paired 95% bootstrap confidence intervals, and Cohen's κ judge calibration.
  - Plain-language Decision Brief with explicit uncertainty and `Inconclusive` verdict guardrails.
  - SaaS Plan-Tier & Hybrid Scenario Router Optimizer with versioned TypeScript/JSON routing policy export.
  - Commit Evolution analytics with paired run-to-run diffs, confounder detection, and `git diff --numstat` tracking.
  - Markdown, magazine-grade standalone HTML report (with 3-step Race Podium, category awards, inline Pareto/Radar/Latency SVG charts, sortable standings, Evidence Spotlight, and interactive prompt filtering), CSV (with formula-injection neutralization), and DPO preference JSONL exports.
- **Local Server & MCP (`@evalrace/server`):**
  - Hono REST API, built-in `node:sqlite` persistence & provider-aware SHA-256 response cache, SSE live event bus, and `.evalrace/` file watcher.
  - Stateless Streamable HTTP MCP server (`/mcp`) with 19 model-facing tools, 2 app-only UI tools, Human-in-the-Loop proposal staging, `EVALRACE_MCP_READ_ONLY` support, and interactive MCP App visualizer (`ui://evalrace/visualizer.html`).
  - Secret isolation in gitignored `.evalrace/.secrets.json` (mode `0600`) with automatic `.evalrace/.gitignore` creation.
- **Studio Web UI (`@evalrace/web`):**
  - Clean client-side router, collapsible desktop sidebar rail (`⌘B`), mobile & tablet responsive layouts with bottom nav and slide-over drawer.
  - Guided Setup Wizard with fullscreen 4-stage React Flow Live Race Control track, animated live telemetry edges, per-prompt checkpoint pips, and collapsible Live Telemetry feed.
  - Overview & Decision Brief, filterable Experiments table & side-by-side Run Compare, Comparison Matrix, Interactive Gated Pareto Chart, Commit Evolution Explorer, Plan-Tier Cost Simulator, Project Files (`.md`) Library, and HITL Approvals inbox.
- **CLI, Agent Skills & Landing Page (`evalrace`, `skills/evalrace/`, `docs/`):**
  - Unified local server launcher with bundled static UI and scriptable CI commands (`init`, `doctor`, `inspect`, `run`, `report`, `diff`, `export-policy`).
  - Two-file agent skill architecture: one-time bootstrapper (`START.md` / `/start.md`) and lean ongoing operator skill (`SKILL.md` / `/skills.md`) with codebase-driven eval selection and optional user interview.
  - Static GitHub Pages landing page (`docs/`) and automated GitHub Actions Pages + npm Provenance Release workflows.
