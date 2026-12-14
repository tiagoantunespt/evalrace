import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import * as esbuild from "esbuild"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const serverRoot = path.resolve(scriptDir, "..")
const entryFile = path.join(serverRoot, "src/mcp-app/visualizer-client.ts")
const outTsFile = path.join(serverRoot, "src/mcp-app/generated-html.ts")

const result = await esbuild.build({
  entryPoints: [entryFile],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
})

const bundledJs = result.outputFiles[0]?.text ?? ""
if (!bundledJs) {
  throw new Error("esbuild produced empty output for visualizer-client.ts")
}

const css = `
:root {
  --er-bg: var(--color-background-primary, #ffffff);
  --er-card: var(--color-background-secondary, #fafafa);
  --er-fg: var(--color-text-primary, #111111);
  --er-muted: var(--color-text-secondary, #6b7280);
  --er-border: var(--color-border-primary, #e5e7eb);
  --er-emerald: #10b981;
  --er-warn: #d97706;
  --er-danger: #ef4444;
  --er-font: var(--font-sans, -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif);
}
* { box-sizing: border-box; }
body { margin: 0; padding: 0; background: var(--er-bg); color: var(--er-fg); font-family: var(--er-font); font-size: 12px; line-height: 1.45; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-variant-numeric: tabular-nums; }
.muted { color: var(--er-muted); }
.shell { display: flex; flex-direction: column; gap: 10px; padding: 12px; }
.topbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.brand { display: flex; align-items: center; gap: 8px; }
.logo { width: 24px; height: 24px; border-radius: 7px; background: var(--er-fg); color: var(--er-bg); display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 10px; }
.brand-title { font-weight: 600; font-size: 13px; letter-spacing: -0.01em; }
.brand-sub { font-size: 10px; color: var(--er-muted); }
.top-actions { display: flex; align-items: center; gap: 6px; }
.tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--er-border); padding-bottom: 6px; flex-wrap: wrap; }
.tab { background: transparent; border: 1px solid transparent; border-radius: 7px; padding: 4px 10px; font-size: 11px; font-weight: 500; color: var(--er-muted); cursor: pointer; }
.tab.active { background: var(--er-card); border-color: var(--er-border); color: var(--er-fg); }
.btn { background: var(--er-card); color: var(--er-fg); border: 1px solid var(--er-border); border-radius: 7px; padding: 5px 10px; font-size: 11px; font-weight: 500; cursor: pointer; }
.btn.primary { background: var(--er-fg); color: var(--er-bg); border-color: var(--er-fg); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.content { display: flex; flex-direction: column; gap: 10px; }
.card { background: var(--er-card); border: 1px solid var(--er-border); border-radius: 12px; padding: 12px; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; font-size: 11px; }
.card-title { font-weight: 600; font-size: 12px; }
.row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.hero-title { font-size: 14px; font-weight: 600; letter-spacing: -0.01em; margin-top: 4px; }
.hero-sub { font-size: 11.5px; color: var(--er-muted); margin-top: 3px; }
.badge, .pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 2px 8px; font-size: 10px; font-weight: 600; }
.emerald { background: rgba(16, 185, 129, 0.14); color: var(--er-emerald); }
.warn { background: rgba(217, 119, 6, 0.14); color: var(--er-warn); }
.danger { background: rgba(239, 68, 68, 0.14); color: var(--er-danger); }
.chart-svg { width: 100%; height: auto; display: block; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 11px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--er-border); }
th { font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--er-muted); font-weight: 600; }
.num { text-align: right; }
.strong { font-weight: 600; }
.cell-main { font-weight: 600; display: flex; align-items: center; gap: 5px; }
.cell-sub { font-size: 10px; color: var(--er-muted); }
.grid-chips { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 8px; }
.mini-card { background: var(--er-bg); border: 1px solid var(--er-border); border-radius: 9px; padding: 8px 10px; }
.mini-k { font-size: 10px; color: var(--er-muted); text-transform: uppercase; letter-spacing: 0.03em; }
.mini-v { font-size: 12px; font-weight: 600; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mini-m { font-size: 10.5px; color: var(--er-emerald); margin-top: 2px; }
.kpi-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }
.kpi { background: var(--er-bg); border: 1px solid var(--er-border); border-radius: 8px; padding: 7px 9px; display: flex; flex-direction: column; gap: 2px; }
.files { margin-top: 10px; display: flex; flex-direction: column; gap: 4px; }
.file-row { display: flex; justify-content: space-between; gap: 8px; font-size: 10.5px; background: var(--er-bg); border: 1px solid var(--er-border); border-radius: 6px; padding: 4px 8px; }
.actions { display: flex; gap: 8px; margin-top: 10px; }
.banner { background: rgba(16, 185, 129, 0.12); color: var(--er-fg); border: 1px solid rgba(16, 185, 129, 0.35); border-radius: 8px; padding: 7px 10px; font-size: 11px; }
.empty { text-align: center; padding: 24px 12px; color: var(--er-muted); background: var(--er-card); border: 1px dashed var(--er-border); border-radius: 12px; }
`

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>EvalRace Visualizer</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script>${bundledJs.replace(/<\/script>/gi, "<\\/script>")}</script>
</body>
</html>`

const tsOut = `// Auto-generated by scripts/build-mcp-app.mjs — do not edit manually.
export const EVALRACE_MCP_APP_HTML: string = ${JSON.stringify(html)}
`

fs.writeFileSync(outTsFile, tsOut, "utf8")
console.log(
  `Built EvalRace MCP App HTML (${Math.round(Buffer.byteLength(html, "utf8") / 1024)} KiB)`,
)
