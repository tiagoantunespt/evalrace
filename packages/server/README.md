# @evalrace/server

Local-first Hono REST API, built-in `node:sqlite` run & SHA-256 cache store, live SSE event bus, `.evalrace/` file watcher, and Streamable HTTP MCP server (including the interactive MCP App visualizer) for [EvalRace](https://tiagoantunespt.github.io/evalrace/).

Most users should install or run the CLI package directly:

```bash
npx -y evalrace --repo . --port 4310
```

## Programmatic Usage

```ts
import { createEvalRaceApp, startEvalRaceServer } from "@evalrace/server"

const handle = startEvalRaceServer({
  repoPath: process.cwd(),
  port: 4310,
})
```

Requires Node.js `>= 22.0.0`.

## License

MIT — see [LICENSE](./LICENSE).
