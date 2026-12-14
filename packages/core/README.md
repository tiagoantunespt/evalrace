# @evalrace/core

Core evaluation engine, Git-native Markdown suite parser, 3-layer grading pipeline, Gated Pareto & McNemar statistical analytics, Decision Brief generator, SaaS Plan-Tier optimizer, Commit Evolution engine, and standalone HTML/Markdown/CSV/DPO report exporters for [EvalRace](https://tiagoantunespt.github.io/evalrace/).

Most users should install or run the CLI package directly:

```bash
npx -y evalrace --repo . --port 4310
```

## Programmatic Usage

```ts
import {
  computeRaceAnalytics,
  computeDecisionBrief,
  renderRaceHtmlSnapshot,
} from "@evalrace/core"
```

Subpath exports: `@evalrace/core`, `@evalrace/core/types`, `@evalrace/core/plans`, `@evalrace/core/markdown`, `@evalrace/core/brief`, `@evalrace/core/evolution`.

Requires Node.js `>= 22.0.0`.

## License

MIT — see [LICENSE](./LICENSE).
