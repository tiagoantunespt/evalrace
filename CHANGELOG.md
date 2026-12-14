# Changelog

All notable changes to EvalRace will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
