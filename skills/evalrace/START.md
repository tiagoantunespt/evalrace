# EvalRace — One-Time Repo Bootstrap (`/start.md`)

Use this guide **once** to bootstrap EvalRace in a repository that does not have `.evalrace/` set up yet. After setup, future runs use the installed `evalrace` skill directly.

## 1. Start the Local EvalRace Server (Creates `.evalrace/`)

1. Check whether `http://127.0.0.1:4310/api/status` is already running and whether `config.repoPath` matches the current repository root (`pwd`).
2. If not running yet, start EvalRace in the background from the repo root:
   ```bash
   npx -y evalrace --repo . --port 4310
   ```
   *(If port `4310` is already serving a different repo, pick the next free port — `4311`, `4312`, etc. — and use that `<port>` below.)*
3. Wait until `GET http://127.0.0.1:<port>/api/status` returns `200 OK`. This initializes `.evalrace/` automatically.

## 2. Connect & Share the Local Studio URL

1. Send a lightweight heartbeat so the live UI marks your agent as connected:
   ```bash
   curl -s -X POST http://127.0.0.1:<port>/api/harness/ping \
     -H "Content-Type: application/json" \
     -d '{"harnessName":"<your-agent-name>"}'
   ```
2. Share `http://127.0.0.1:<port>` with the user right away so they can watch onboarding live.

## 3. Install the Permanent Ongoing Skill

Save the ongoing `evalrace` skill (`SKILL.md` / `/skills.md`) into `.agents/skills/evalrace/SKILL.md` (or your harness's skills directory) so future sessions automatically know the evaluation workflow without re-running this bootstrap.

*(Optional for richer in-chat visuals on future sessions — never block onboarding on an IDE restart:)*
- **Antigravity:** `agy mcp add --type http evalrace http://127.0.0.1:<port>/mcp`
- **Claude Code:** `claude mcp add evalrace --transport http http://127.0.0.1:<port>/mcp`
- **Codex CLI:** `codex mcp add evalrace --url http://127.0.0.1:<port>/mcp`
- **Gemini CLI:** `gemini mcp add evalrace --transport http http://127.0.0.1:<port>/mcp`

## 4. Run the First Onboarding Immediately (No Restart Required)

Now follow the ongoing **`evalrace` skill** (`SKILL.md`) to inspect the repository, detect its AI features and inference provider(s), and stage the first Human-in-the-Loop evaluation plan.

- If EvalRace MCP tools (`evalrace_status`, `evalrace_propose_plan`, etc.) are already loaded in your session, use them directly.
- If MCP is **not** loaded yet in this first session, complete onboarding immediately via the local HTTP API (`http://127.0.0.1:<port>`):
  - `GET /api/status` — repo inspection & detected providers
  - `GET /api/models?providerId=<id>&domain=<domain>&toolsOnly=true` — shortlist candidate models
  - `POST /api/proposals` — stage the bundled HITL plan (`kind: "plan"`)
  - `POST /api/races` — launch the race after user approval
  - `GET /api/races/<runId>/pending-judgments` & `POST /api/races/<runId>/judgments` — blinded Harness-as-a-Judge scoring
  - `GET /api/races/<runId>/brief` & `GET /api/races/<runId>/export/html` — Decision Brief & shareable Podium HTML report

Always share the clickable Studio URL at each milestone:
- Plan review & 1-click approval: `http://127.0.0.1:<port>/wizard/review`
- Live fullscreen race track: `http://127.0.0.1:<port>/wizard/race`
- Decision overview: `http://127.0.0.1:<port>/overview`
- Shareable HTML report: `http://127.0.0.1:<port>/api/races/<runId>/export/html`
