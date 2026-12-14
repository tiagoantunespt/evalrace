# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `0.1.x` | Yes       |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, report them privately via **GitHub Security Advisories** (*Security* → *Advisories* → *Report a vulnerability* on this repository).

Please include:

- A clear description of the vulnerability and its potential impact
- Reproduction steps or a minimal proof of concept
- Affected package(s) and version(s)

We aim to acknowledge reports within **48 hours** and provide a remediation plan or patch as quickly as possible.

---

## Security Architecture & Trust Boundaries

EvalRace is designed as a **local-first developer tool** running on your workstation:

1. **Loopback Network Binding:** The HTTP API, Studio UI, and Streamable HTTP MCP server bind exclusively to `127.0.0.1` and restrict browser CORS origins to local loopback hosts. Do not expose EvalRace directly to untrusted networks without an authenticating reverse proxy.
2. **Secret Isolation:**
   - Inference provider credentials are read in memory from environment variables / `.env*` files.
   - Any API keys entered via the Studio UI are persisted exclusively in `.evalrace/.secrets.json` (with `0600` POSIX permissions) and are stripped from `.evalrace/config.json` and `.evalrace/eval-properties.json`.
   - EvalRace automatically creates `.evalrace/.gitignore` to exclude `.secrets.json`, `runs.sqlite*`, and local logs from Git commits.
3. **Human-in-the-Loop (HITL) Code Execution Boundary:**
   - Custom repo adapters (`adapterCommand`) and custom verifiers (`verifierCommand`) execute local shell commands inside your repository.
   - When an AI coding agent proposes an adapter or verifier via MCP, EvalRace stages it in `.evalrace/proposals/` and **never writes or executes it** until a human reviews the code and clicks **Approve**.
   - Always review proposed adapter/verifier code and commands before approving.
4. **Read-Only MCP Mode:** Set `EVALRACE_MCP_READ_ONLY=true` to block all write, proposal, approval, and race execution MCP tools while still allowing read-only inspection.
5. **Prompt Injection Defenses:** LLM judge prompts isolate candidate answers and untrusted repository inputs inside XML delimiters with explicit untrusted-data instructions, and CSV exports neutralize leading spreadsheet formula characters.
