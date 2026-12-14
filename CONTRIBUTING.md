# Contributing to EvalRace

Thank you for your interest in contributing to **EvalRace**! We welcome bug reports, feature suggestions, documentation improvements, provider integrations, and pull requests.

Please note that this project follows a [Code of Conduct](./CODE_OF_CONDUCT.md). By participating, you agree to uphold it.

---

## Development Setup

### Prerequisites

- **Node.js `>= 22.0.0`** (EvalRace uses Node's built-in `node:sqlite`)
- **npm `>= 10`**

### Clone & Verify Locally

```bash
git clone https://github.com/tiagoantunespt/evalrace.git
cd evalrace
npm install
npm run check
```

`npm run check` builds all workspaces in dependency order (`@evalrace/core` → `@evalrace/server` → `@evalrace/web` → `evalrace`), runs strict TypeScript typechecking across both `src/` and `test/`, and executes all test suites.

### Running Locally in Dev Mode

```bash
# Runs the local API + MCP server on http://127.0.0.1:4310
# and the Vite React dev server on http://127.0.0.1:5173
npm run dev
```

To point the dev server at another repository on your machine:

```bash
EVALRACE_REPO=/path/to/target-repo npm run dev
```

---

## Monorepo Layout

- `packages/core` (`@evalrace/core`) — Pure TypeScript core engine, Zod schemas, Markdown suite parser/serializer, multi-provider runners, grading layers, statistics, Decision Brief, Plan-Tier Optimizer, and workspace persistence.
- `packages/server` (`@evalrace/server`) — Hono HTTP API, SQLite persistence (`node:sqlite`), SSE event bus, Streamable HTTP MCP server (`src/mcp.ts`), and MCP App visualizer (`src/mcp-app/visualizer-client.ts`).
- `packages/web` (`@evalrace/web`) — React 19 + Tailwind CSS v4 + React Flow + Recharts Studio UI.
- `packages/cli` (`evalrace`) — Unified CLI entrypoint & static UI bundler.
- `skills/evalrace/SKILL.md` — Agent Skill playbook for coding harnesses.
- `examples/` — Language/framework adapter examples.

---

## Coding Standards & Guidelines

1. **Strict TypeScript:** Keep `strict: true` clean across all packages and tests. Avoid `any`, `@ts-ignore`, and `@ts-expect-error`.
2. **Security & Secret Hygiene:**
   - Never persist raw API keys into Git-tracked files (`.evalrace/config.json`, `.evalrace/eval-properties.json`, or logs). Secrets belong exclusively in env vars or gitignored `.evalrace/.secrets.json` (mode `0600`).
   - Always sanitize user-supplied slugs/paths and enforce directory containment (`assertWithinDir` / `path.resolve` boundary checks).
   - Never weaken Human-in-the-Loop (HITL) boundaries: harness-originated config/dataset/adapter changes must stage as proposals first, and harness-generated prompts must start as `validationStatus: "proposed"`.
3. **Honest Statistics & Transparency:** Never manufacture confidence on small sample sizes, overlapping confidence intervals, or uncalibrated judges.
4. **Domain-Agnostic Code & Tests:** Keep core code, UI placeholders, and test fixtures free of proprietary project names, personal data, or hardcoded single-company assumptions.
5. **Tests Required for Behavior Changes:** Add or update tests in `packages/core/test/` and/or `packages/server/test/` for any bug fix, security fix, or new feature.

---

## Submitting a Pull Request

1. Fork the repository and create a feature branch from `main`:
   ```bash
   git checkout -b feat/my-improvement
   ```
2. Make focused, atomic commits with clear descriptions.
3. Run the full validation suite before pushing:
   ```bash
   npm run check
   ```
4. Open a pull request using the PR template, describing the motivation, changes, and how you tested them.

---

## Reporting Bugs or Suggesting Features

- **Bugs & Feature Requests:** Open an issue using the GitHub issue templates.
- **Security Vulnerabilities:** Do **not** open a public issue. Follow [SECURITY.md](./SECURITY.md) for responsible disclosure.
