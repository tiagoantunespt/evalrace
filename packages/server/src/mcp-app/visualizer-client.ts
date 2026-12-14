import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps"

type VisualizerPayload = {
  view?: "results" | "evolution" | "proposal" | "overview"
  tenantId?: string
  projectId?: string
  projectName?: string
  executionMode?: string
  dashboardUrl?: string
  uiLinks?: Record<string, string>
  race?: {
    id: string
    stage: string
    status: string
    datasetName: string
    spentUsd: number
    trials: number
    gitCommit?: string | null
    gitDirty?: boolean
    headline?: string
    summary?: string
    confidence?: string
    isInconclusive?: boolean
    summaries: Array<{
      variantId: string
      variantName: string
      modelId: string
      passRate: number
      qualityScore: number
      avgCostUsd: number | null
      p50LatencyMs: number
      gatePassed: boolean
      paretoOptimal: boolean
      itemsCompleted: number
    }>
    scenarioWinners?: Array<{
      scenarioType: string
      itemCount: number
      winnerVariantName: string | null
      winnerQuality: number
      winnerAvgCostUsd: number | null
    }>
    planRecommendations?: Array<{
      tierName: string
      monthlyPrice: number
      currency: string
      variantName: string | null
      modelId: string | null
      marginPct: number | null
      savingsPct: number | null
    }>
  } | null
  evolution?: {
    points: Array<{
      runId: string
      shortLabel: string
      gitCommit: string | null
      gitCommitMessage: string | null
      gitDirty: boolean
      datasetChangedFromPrev: boolean
      passRate: number
      qualityScore: number
      avgCostUsd: number | null
      p50LatencyMs: number
      gatePassed: boolean
    }>
    latestDiff?: {
      verdict: string
      headline: string
      summary: string
      baseCommit: string | null
      headCommit: string | null
      passRateDelta: number
      qualityDelta: number
      fixedCount: number
      regressedCount: number
      sharedItemCount: number
      p50LatencyDeltaMs: number
      costDeltaPct: number | null
      changedFiles?: Array<{
        path: string
        status: string
        insertions: number | null
        deletions: number | null
      }>
    } | null
  } | null
  proposals?: Array<{
    id: string
    kind: string
    title: string
    summary: string
    status: string
    source: string
    targetFiles: string[]
  }>
  message?: string
}

const root = document.getElementById("root")!

let state: VisualizerPayload = {}
let activeTab: "results" | "evolution" | "proposals" = "results"
let statusBanner: string | null = null
let busy = false

const app = new App({ name: "EvalRace Visualizer", version: "0.1.0" }, {})

function esc(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function fmtPct(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—"
  return `${Math.round(v * 100)}%`
}

function fmtUsd(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—"
  if (v === 0) return "$0"
  if (v < 0.01) return `$${v.toFixed(4)}`
  return `$${v.toFixed(3)}`
}

function fmtMs(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—"
  if (v < 1000) return `${Math.round(v)}ms`
  return `${(v / 1000).toFixed(1)}s`
}

function renderParetoSvg(
  summaries: NonNullable<VisualizerPayload["race"]>["summaries"],
): string {
  const pts = summaries.filter((s) => s.itemsCompleted > 0)
  if (pts.length === 0) return ""
  const W = 540
  const H = 200
  const pad = { top: 20, right: 24, bottom: 34, left: 46 }
  const pw = W - pad.left - pad.right
  const ph = H - pad.top - pad.bottom

  const maxCost = Math.max(...pts.map((p) => p.avgCostUsd ?? 0), 0.002) * 1.18
  const minY = Math.max(0, Math.min(...pts.map((p) => p.qualityScore * 100), 40) - 10)
  const maxY = 100
  const toX = (c: number) => pad.left + (maxCost > 0 ? (c / maxCost) * pw : pw / 2)
  const toY = (q: number) => pad.top + ph - ((q - minY) / Math.max(1, maxY - minY)) * ph

  const frontier = pts
    .filter((p) => p.gatePassed)
    .sort((a, b) => (a.avgCostUsd ?? 0) - (b.avgCostUsd ?? 0) || b.qualityScore - a.qualityScore)
  const linePts: typeof frontier = []
  let bestQ = -1
  for (const p of frontier) {
    if (p.qualityScore > bestQ) {
      linePts.push(p)
      bestQ = p.qualityScore
    }
  }

  const grid = [0, 0.5, 1]
    .map((t) => {
      const yVal = minY + (maxY - minY) * t
      const y = toY(yVal)
      return `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--er-border)" stroke-dasharray="${t === 0 ? "" : "3 3"}" />
      <text x="${pad.left - 8}" y="${y + 3}" text-anchor="end" fill="var(--er-muted)" font-size="9" font-family="ui-monospace, monospace">${Math.round(yVal)}%</text>`
    })
    .join("")

  const poly =
    linePts.length > 1
      ? `<polyline fill="none" stroke="var(--er-emerald)" stroke-width="2" stroke-dasharray="4 3" points="${linePts.map((p) => `${toX(p.avgCostUsd ?? 0)},${toY(p.qualityScore * 100)}`).join(" ")}" />`
      : ""

  const dots = pts
    .map((p) => {
      const x = toX(p.avgCostUsd ?? 0)
      const y = toY(p.qualityScore * 100)
      const color = !p.gatePassed
        ? "var(--er-danger)"
        : p.paretoOptimal
          ? "var(--er-emerald)"
          : "var(--er-muted)"
      const label = p.variantName.length > 18 ? `${p.variantName.slice(0, 17)}…` : p.variantName
      const anchor = x > W - 120 ? "end" : "start"
      const dx = anchor === "end" ? -8 : 8
      return `<g>
        <circle cx="${x}" cy="${y}" r="${p.paretoOptimal ? 6 : 4.5}" fill="${color}" stroke="var(--er-card)" stroke-width="1.5">
          <title>${esc(p.variantName)}: Quality ${fmtPct(p.qualityScore)}, Pass ${fmtPct(p.passRate)}, Cost ${fmtUsd(p.avgCostUsd)}, p50 ${fmtMs(p.p50LatencyMs)}</title>
        </circle>
        <text x="${x + dx}" y="${y + 3}" text-anchor="${anchor}" fill="var(--er-fg)" font-size="9.5" font-weight="${p.paretoOptimal ? "600" : "400"}">${esc(label)}</text>
      </g>`
    })
    .join("")

  return `<div class="card">
    <div class="card-head">
      <span class="card-title">Gated Pareto Frontier (Quality vs. Cost)</span>
      <span class="mono muted">Lower cost left · Higher quality up</span>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Pareto Frontier">
      ${grid}
      ${poly}
      ${dots}
      <text x="${pad.left}" y="${H - 8}" fill="var(--er-muted)" font-size="9" font-family="ui-monospace, monospace">$0</text>
      <text x="${W - pad.right}" y="${H - 8}" text-anchor="end" fill="var(--er-muted)" font-size="9" font-family="ui-monospace, monospace">${fmtUsd(maxCost)}/req</text>
    </svg>
  </div>`
}

function renderEvolutionSvg(
  points: NonNullable<VisualizerPayload["evolution"]>["points"],
): string {
  if (points.length === 0) return ""
  const W = 540
  const H = 190
  const pad = { top: 24, right: 24, bottom: 32, left: 44 }
  const pw = W - pad.left - pad.right
  const ph = H - pad.top - pad.bottom

  const minY = Math.max(
    0,
    Math.min(...points.map((p) => Math.min(p.qualityScore, p.passRate) * 100), 40) - 10,
  )
  const toX = (i: number) =>
    points.length <= 1 ? pad.left + pw / 2 : pad.left + (i / (points.length - 1)) * pw
  const toY = (v: number) => pad.top + ph - ((v - minY) / Math.max(1, 100 - minY)) * ph

  const grid = [0, 0.5, 1]
    .map((t) => {
      const yv = minY + (100 - minY) * t
      const y = toY(yv)
      return `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--er-border)" stroke-dasharray="${t === 0 ? "" : "3 3"}" />
      <text x="${pad.left - 8}" y="${y + 3}" text-anchor="end" fill="var(--er-muted)" font-size="9" font-family="ui-monospace, monospace">${Math.round(yv)}%</text>`
    })
    .join("")

  const drift = points
    .map((p, i) =>
      p.datasetChangedFromPrev
        ? `<line x1="${toX(i)}" y1="${pad.top - 6}" x2="${toX(i)}" y2="${pad.top + ph}" stroke="var(--er-warn)" stroke-dasharray="3 3" />
           <text x="${toX(i)}" y="${pad.top - 9}" text-anchor="middle" fill="var(--er-warn)" font-size="8.5" font-family="ui-monospace, monospace">Suite Δ</text>`
        : "",
    )
    .join("")

  const qLine =
    points.length > 1
      ? `<polyline fill="none" stroke="var(--er-emerald)" stroke-width="2.25" points="${points.map((p, i) => `${toX(i)},${toY(p.qualityScore * 100)}`).join(" ")}" />`
      : ""
  const pLine =
    points.length > 1
      ? `<polyline fill="none" stroke="var(--er-fg)" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="4 3" points="${points.map((p, i) => `${toX(i)},${toY(p.passRate * 100)}`).join(" ")}" />`
      : ""

  const dots = points
    .map((p, i) => {
      const x = toX(i)
      const y = toY(p.qualityScore * 100)
      const fill = !p.gatePassed
        ? "var(--er-danger)"
        : p.gitDirty
          ? "var(--er-warn)"
          : "var(--er-emerald)"
      return `<g>
        ${p.gitDirty ? `<circle cx="${x}" cy="${y}" r="8" fill="none" stroke="var(--er-warn)" stroke-dasharray="2 2" stroke-width="1.25" />` : ""}
        <circle cx="${x}" cy="${y}" r="4.5" fill="${fill}" stroke="var(--er-card)" stroke-width="1.5">
          <title>${esc(p.shortLabel)} ${esc(p.gitCommitMessage ?? "")}: Quality ${fmtPct(p.qualityScore)}, Pass ${fmtPct(p.passRate)}</title>
        </circle>
        <text x="${x}" y="${pad.top + ph + 16}" text-anchor="middle" fill="var(--er-muted)" font-size="9" font-family="ui-monospace, monospace">${esc(p.shortLabel)}</text>
      </g>`
    })
    .join("")

  return `<div class="card">
    <div class="card-head">
      <span class="card-title">Commit Evolution Timeline</span>
      <span class="mono muted">Solid: Quality · Dashed: Pass Rate</span>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Commit Evolution">
      ${grid}
      ${drift}
      ${pLine}
      ${qLine}
      ${dots}
    </svg>
  </div>`
}

function render(): void {
  const pendingProposals = (state.proposals ?? []).filter((p) => p.status === "pending")
  const race = state.race
  const evo = state.evolution
  const openUrl =
    activeTab === "evolution"
      ? state.uiLinks?.evolution ?? state.dashboardUrl
      : activeTab === "proposals"
        ? state.uiLinks?.approvals ?? state.dashboardUrl
        : state.uiLinks?.race ?? state.uiLinks?.brief ?? state.dashboardUrl

  let bodyHtml = ""

  if (activeTab === "results") {
    if (!race || race.summaries.length === 0) {
      bodyHtml = `<div class="empty">No completed race results yet. Approve a plan and start a race to see the live Pareto Frontier and Leaderboard here.</div>`
    } else {
      const verdictClass = race.isInconclusive ? "badge warn" : "badge emerald"
      const rows = [...race.summaries]
        .sort((a, b) => Number(b.gatePassed) - Number(a.gatePassed) || b.qualityScore - a.qualityScore)
        .map(
          (s) => `<tr>
            <td>
              <div class="cell-main">${esc(s.variantName)} ${s.paretoOptimal ? '<span class="pill emerald">Pareto</span>' : ""}</div>
              <div class="cell-sub mono">${esc(s.modelId)}</div>
            </td>
            <td class="mono num">${fmtPct(s.passRate)}</td>
            <td class="mono num strong">${fmtPct(s.qualityScore)}</td>
            <td class="mono num">${fmtUsd(s.avgCostUsd)}</td>
            <td class="mono num">${fmtMs(s.p50LatencyMs)}</td>
            <td><span class="pill ${s.gatePassed ? "emerald" : "danger"}">${s.gatePassed ? "Pass" : "Fail"}</span></td>
          </tr>`,
        )
        .join("")

      const scenarios =
        race.scenarioWinners && race.scenarioWinners.length > 0
          ? `<div class="grid-chips">${race.scenarioWinners
              .map(
                (w) => `<div class="mini-card">
                  <div class="mini-k">${esc(w.scenarioType)} (${w.itemCount}q)</div>
                  <div class="mini-v">${esc(w.winnerVariantName ?? "—")}</div>
                  <div class="mini-m mono">${fmtPct(w.winnerQuality)} · ${fmtUsd(w.winnerAvgCostUsd)}</div>
                </div>`,
              )
              .join("")}</div>`
          : ""

      const plans =
        race.planRecommendations && race.planRecommendations.length > 0
          ? `<div class="card">
              <div class="card-head"><span class="card-title">Suggested Models per Paid Tier</span></div>
              <div class="grid-chips">${race.planRecommendations
                .map(
                  (p) => `<div class="mini-card">
                    <div class="mini-k">${esc(p.tierName)} · ${p.monthlyPrice === 0 ? "Free" : `${p.currency === "EUR" ? "€" : "$"}${p.monthlyPrice}/mo`}</div>
                    <div class="mini-v">${esc(p.variantName ?? "No safe pick")}</div>
                    <div class="mini-m mono">${p.marginPct !== null ? `${p.marginPct}% margin` : ""}${p.savingsPct && p.savingsPct > 0 ? ` · Hybrid -${p.savingsPct}%` : ""}</div>
                  </div>`,
                )
                .join("")}</div>
            </div>`
          : ""

      bodyHtml = `
        <div class="card hero">
          <div class="row-between">
            <span class="${verdictClass}">${esc(race.confidence ?? race.status)}</span>
            <span class="mono muted">${esc(race.datasetName)} · ${race.trials}× · ${fmtUsd(race.spentUsd)} spent${race.gitCommit ? ` · ${esc(race.gitCommit)}${race.gitDirty ? "*" : ""}` : ""}</span>
          </div>
          <div class="hero-title">${esc(race.headline ?? `Race ${race.id}`)}</div>
          ${race.summary ? `<div class="hero-sub">${esc(race.summary)}</div>` : ""}
        </div>
        ${renderParetoSvg(race.summaries)}
        <div class="card">
          <div class="card-head"><span class="card-title">Model Standings</span></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Variant</th><th class="num">Pass</th><th class="num">Quality</th><th class="num">Avg Cost</th><th class="num">p50</th><th>Gate</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
        ${scenarios}
        ${plans}
      `
    }
  } else if (activeTab === "evolution") {
    if (!evo || evo.points.length === 0) {
      bodyHtml = `<div class="empty">No commit evolution snapshots yet. Run two evaluations across code edits or git commits to see deltas here.</div>`
    } else {
      const diff = evo.latestDiff
      const diffCard = diff
        ? `<div class="card">
            <div class="row-between">
              <span class="pill ${diff.verdict === "improved" ? "emerald" : diff.verdict === "regressed" ? "danger" : "warn"}">${esc(diff.verdict.toUpperCase())}</span>
              <span class="mono muted">${esc(diff.baseCommit ?? "prev")} → ${esc(diff.headCommit ?? "head")} (${diff.sharedItemCount} shared)</span>
            </div>
            <div class="hero-title" style="margin-top:6px;font-size:13px">${esc(diff.headline)}</div>
            <div class="hero-sub">${esc(diff.summary)}</div>
            <div class="kpi-row">
              <div class="kpi"><span class="mini-k">Pass Δ</span><strong class="mono">${diff.passRateDelta >= 0 ? "+" : ""}${Math.round(diff.passRateDelta * 100)}pp</strong></div>
              <div class="kpi"><span class="mini-k">Fixed / Regr.</span><strong class="mono">+${diff.fixedCount} / -${diff.regressedCount}</strong></div>
              <div class="kpi"><span class="mini-k">Latency Δ</span><strong class="mono">${diff.p50LatencyDeltaMs >= 0 ? "+" : ""}${(diff.p50LatencyDeltaMs / 1000).toFixed(2)}s</strong></div>
              <div class="kpi"><span class="mini-k">Cost Δ</span><strong class="mono">${diff.costDeltaPct !== null ? `${diff.costDeltaPct >= 0 ? "+" : ""}${diff.costDeltaPct}%` : "—"}</strong></div>
            </div>
            ${
              diff.changedFiles && diff.changedFiles.length > 0
                ? `<div class="files">${diff.changedFiles
                    .slice(0, 8)
                    .map(
                      (f) => `<div class="file-row mono"><span>[${esc(f.status)}] ${esc(f.path)}</span><span>${f.insertions !== null ? `+${f.insertions}` : ""} ${f.deletions !== null ? `-${f.deletions}` : ""}</span></div>`,
                    )
                    .join("")}</div>`
                : ""
            }
          </div>`
        : `<div class="card"><div class="hero-sub">1 baseline snapshot recorded (${esc(evo.points[0].shortLabel)}). Edit your agent and run another eval to see commit-to-commit deltas!</div></div>`

      bodyHtml = `${renderEvolutionSvg(evo.points)}${diffCard}`
    }
  } else {
    const propCards =
      pendingProposals.length === 0
        ? `<div class="empty">No pending HITL proposals. Ask your coding agent to propose an evaluation plan, new .md test cases, or model candidates.</div>`
        : pendingProposals
            .map(
              (p) => `<div class="card">
                <div class="row-between">
                  <span class="pill warn">${esc(p.kind.toUpperCase())} · PENDING APPROVAL</span>
                  <span class="mono muted">${esc(p.source)}</span>
                </div>
                <div class="hero-title" style="margin-top:6px;font-size:13px">${esc(p.title)}</div>
                ${p.summary ? `<div class="hero-sub">${esc(p.summary)}</div>` : ""}
                <div class="mono muted" style="font-size:10px;margin-top:6px">Files: ${esc(p.targetFiles.join(", ") || ".evalrace/config.json")}</div>
                <div class="actions">
                  <button class="btn primary" data-approve="${esc(p.id)}" ${busy ? "disabled" : ""}>Approve &amp; Apply</button>
                </div>
              </div>`,
            )
            .join("")

    bodyHtml = propCards
  }

  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <span class="logo">ER</span>
          <div>
            <div class="brand-title">EvalRace · ${esc(state.projectName ?? state.projectId ?? "Workspace")}</div>
            <div class="brand-sub mono">${esc(state.tenantId ?? "local")}/${esc(state.projectId ?? "default")}${state.executionMode ? ` · ${state.executionMode === "adapter" ? "REAL AGENT" : "DIRECT"}` : ""}</div>
          </div>
        </div>
        <div class="top-actions">
          <button class="btn" id="btn-refresh" ${busy ? "disabled" : ""}>Refresh</button>
          ${openUrl ? `<button class="btn primary" id="btn-open" data-url="${esc(openUrl)}">Full Dashboard ↗</button>` : ""}
        </div>
      </header>

      <nav class="tabs">
        <button class="tab ${activeTab === "results" ? "active" : ""}" data-tab="results">Leaderboard &amp; Pareto</button>
        <button class="tab ${activeTab === "evolution" ? "active" : ""}" data-tab="evolution">Commit Evolution${evo?.points.length ? ` (${evo.points.length})` : ""}</button>
        <button class="tab ${activeTab === "proposals" ? "active" : ""}" data-tab="proposals">Approvals${pendingProposals.length ? ` (${pendingProposals.length})` : ""}</button>
      </nav>

      ${statusBanner ? `<div class="banner">${esc(statusBanner)}</div>` : ""}

      <main class="content">${bodyHtml}</main>
    </div>
  `

  root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
    btn.onclick = () => {
      activeTab = btn.dataset.tab as typeof activeTab
      render()
    }
  })

  const refreshBtn = document.getElementById("btn-refresh")
  if (refreshBtn) {
    refreshBtn.onclick = async () => {
      busy = true
      statusBanner = null
      render()
      try {
        const res = await app.callServerTool({
          name: "evalrace_app_refresh",
          arguments: {},
        })
        if (res.structuredContent) {
          applyPayload(res.structuredContent as VisualizerPayload, false)
        }
      } catch (err) {
        statusBanner = `Refresh failed: ${err instanceof Error ? err.message : String(err)}`
      } finally {
        busy = false
        render()
      }
    }
  }

  const openBtn = document.getElementById("btn-open")
  if (openBtn) {
    openBtn.onclick = async () => {
      const url = openBtn.dataset.url
      if (!url) return
      try {
        await app.openLink({ url })
      } catch {
        statusBanner = `Open in browser: ${url}`
        render()
      }
    }
  }

  root.querySelectorAll<HTMLButtonElement>("[data-approve]").forEach((btn) => {
    btn.onclick = async () => {
      const proposalId = btn.dataset.approve
      if (!proposalId) return
      busy = true
      statusBanner = null
      render()
      try {
        const res = await app.callServerTool({
          name: "evalrace_app_approve_proposal",
          arguments: { proposalId },
        })
        if (res.structuredContent) {
          applyPayload(res.structuredContent as VisualizerPayload, false)
        }
        statusBanner = "Approved & applied to .evalrace/!"
      } catch (err) {
        statusBanner = `Approval failed: ${err instanceof Error ? err.message : String(err)}`
      } finally {
        busy = false
        render()
      }
    }
  })
}

function applyPayload(payload: VisualizerPayload | undefined, autoSwitch = true): void {
  if (!payload || typeof payload !== "object") return
  state = { ...state, ...payload }
  if (autoSwitch) {
    if (payload.view === "evolution") activeTab = "evolution"
    else if (payload.view === "proposal") activeTab = "proposals"
    else if (payload.view === "results") activeTab = "results"
    else if (payload.race) activeTab = "results"
    else if ((payload.proposals ?? []).some((p) => p.status === "pending")) activeTab = "proposals"
  }
  render()
}

app.ontoolinput = () => {
  statusBanner = "Loading EvalRace telemetry…"
  render()
}

app.ontoolresult = (result) => {
  statusBanner = null
  const structured = (result as { structuredContent?: VisualizerPayload }).structuredContent
  if (structured) {
    applyPayload(structured, true)
    return
  }
  const textBlock = (result.content ?? []).find((c) => c.type === "text") as
    | { text?: string }
    | undefined
  if (textBlock?.text) {
    try {
      applyPayload(JSON.parse(textBlock.text) as VisualizerPayload, true)
    } catch {
      statusBanner = textBlock.text.slice(0, 200)
      render()
    }
  }
}

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme)
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
}

async function boot(): Promise<void> {
  render()
  await app.connect()
  const ctx = app.getHostContext()
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
}

void boot()
