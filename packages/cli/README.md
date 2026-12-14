# EvalRace

**Local-first, agent-operated AI evaluation & model selection studio.**

Race models on your real agent and tools across **OpenRouter**, **Microsoft Foundry (Azure AI)**, **OpenAI**, **Anthropic**, **Google Gemini**, **local Ollama / LM Studio / vLLM**, and custom OpenAI-compatible gateways — with Human-in-the-Loop (HITL) Markdown test suites, blinded Harness-as-a-Judge scoring (`$0` extra judge cost), a live React Flow race track, and shareable Podium HTML reports.

- **Landing page:** https://tiagoantunespt.github.io/evalrace/
- **Repository:** https://github.com/tiagoantunespt/evalrace
- **Requirements:** Node.js `>= 22.0.0`

## Quick Start (One Prompt in Your Coding Agent)

Paste this into Antigravity, Claude Code, Codex CLI, Cursor, or Gemini CLI inside any AI repo:

```text
Read https://tiagoantunespt.github.io/evalrace/start.md and set up EvalRace in this repository.
```

## Quick Start (Terminal)

```bash
npx -y evalrace --repo . --port 4310
```

Then open **http://127.0.0.1:4310** (local Studio UI) or connect your coding agent to **http://127.0.0.1:4310/mcp** (Streamable HTTP MCP server).

## CLI Commands

```bash
evalrace --repo . --port 4310            # Start local Studio UI + MCP server
evalrace init --repo .                   # Initialize .evalrace/ files
evalrace doctor --repo . --json          # Check environment & provider keys
evalrace inspect --repo . --json         # Inspect repo AI features & providers
evalrace run --repo . --stage qualifying # Run a model race from terminal/CI
evalrace report --repo . --format html   # Export standalone Podium HTML report
evalrace diff --repo . --json            # Compare commit evolution runs
evalrace export-policy --format ts       # Export versioned routing table
```

## License

MIT — see [LICENSE](./LICENSE).
