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
  - Markdown, self-contained HTML, CSV (with formula-injection neutralization), and DPO preference JSONL exports.
- **Local Server & MCP (`@evalrace/server`):**
  - Hono REST API, built-in `node:sqlite` persistence & provider-aware SHA-256 response cache, SSE live event bus, and `.evalrace/` file watcher.
  - Stateless Streamable HTTP MCP server (`/mcp`) with 19 model-facing tools, 2 app-only UI tools, Human-in-the-Loop proposal staging, `EVALRACE_MCP_READ_ONLY` support, and interactive MCP App visualizer (`ui://evalrace/visualizer.html`).
  - Secret isolation in gitignored `.evalrace/.secrets.json` (mode `0600`) with automatic `.evalrace/.gitignore` creation.
- **Studio Web UI (`@evalrace/web`):**
  - Guided Setup Wizard, Winner Map & Decision Brief, Live React Flow Race Arena, Comparison Matrix, Interactive Gated Pareto Chart, Commit Evolution Explorer, Plan-Tier Cost Simulator, Project Files (`.md`) Library, and HITL Approvals inbox.
- **CLI & Agent Skill (`evalrace`, `skills/evalrace/SKILL.md`):**
  - Unified local server launcher with bundled static UI and scriptable CI commands (`init`, `doctor`, `inspect`, `run`, `report`, `diff`, `export-policy`).
  - Distributable `SKILL.md` playbook and zero-dependency Vercel AI SDK adapter example (`examples/ai-sdk-adapter.ts`).
