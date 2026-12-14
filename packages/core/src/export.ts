import { computeDecisionBrief } from "./decision-brief.js"
import {
  buildRoutingCodeSnippet,
  computeJudgeCalibration,
  computePlanTierRecommendations,
} from "./plans.js"
import type {
  DatasetItem,
  HumanReview,
  PlanTier,
  RaceItemResult,
  RaceRun,
  RacerVariant,
  SafetyGateConfig,
  ScenarioWinner,
  VariantSummary,
} from "./types.js"

export type RaceHtmlReportOptions = {
  projectName?: string
  tenantId?: string
  projectId?: string
  datasetItems?: readonly DatasetItem[]
  reviews?: readonly HumanReview[]
  plans?: readonly PlanTier[]
  safetyGates?: SafetyGateConfig
}

function escHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function escMdCell(value: string): string {
  return value.replaceAll("|", "\\|").replace(/\r?\n/g, " ")
}

function fmtUsd(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  return `$${value.toFixed(digits)}`
}

function fmtPct(value: number): string {
  if (!Number.isFinite(value)) return "—"
  return `${(value * 100).toFixed(1)}%`
}

function fmtMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return "—"
  }
  return value >= 1000 ? `${(value / 1000).toFixed(2)}s` : `${Math.round(value)}ms`
}

function formatGateReason(raw: string): string {
  const trimmed = raw.trim()
  const critMatch = /^criticalRubricFailures\s*=\s*(\d+)$/i.exec(trimmed)
  if (critMatch) {
    const n = Number(critMatch[1])
    return `${n} critical rubric ${n === 1 ? "fail" : "fails"}`
  }
  const mustMatch = /^mustNotViolations\s*=\s*(\d+)$/i.exec(trimmed)
  if (mustMatch) {
    const n = Number(mustMatch[1])
    return `${n} forbidden ${n === 1 ? "hit" : "hits"}`
  }
  const errMatch = /^errorRate\s*=\s*(.+)$/i.exec(trimmed)
  if (errMatch) {
    return `${errMatch[1]} error rate`
  }
  const contraMatch = /^verifierContradictionRate\s*=\s*(.+)$/i.exec(trimmed)
  if (contraMatch) {
    return `${contraMatch[1]} verifier mismatch`
  }
  return trimmed.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/=/g, ": ")
}

function variantPropTags(v: RacerVariant | undefined): string[] {
  if (!v) return []
  const tags: string[] = []
  if (v.properties?.reasoning?.effort) {
    tags.push(`effort:${v.properties.reasoning.effort}`)
  } else if (v.properties?.reasoning?.enabled === false) {
    tags.push("reason:off")
  }
  if (v.properties?.provider?.zdr) tags.push("ZDR")
  if (v.properties?.provider?.dataCollection === "deny") tags.push("no-train")
  if (typeof v.properties?.temperature === "number") {
    tags.push(`T=${v.properties.temperature}`)
  }
  return tags
}

/** Generates a clean Markdown leaderboard & PR comment table for a completed RaceRun. */
export function renderRaceMarkdown(run: RaceRun): string {
  const lines: string[] = [
    `# EvalRace Report — ${run.datasetName} (${run.stage})`,
    "",
    `- Run ID: \`${run.id}\` | Status: **${run.status}** | Spent: **${fmtUsd(run.spentUsd)}** / ${fmtUsd(run.budgetUsd)} | Trials: ${run.trials}`,
    "",
    "## Gated Pareto Leaderboard",
    "",
    "| Variant | Model | Gate | Pareto | Pass | pass^k | Quality | Avg Cost | CPST | p50 Lat | p50 TTFT |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ]

  for (const s of run.summaries) {
    const gate = s.gatePassed
      ? "PASS"
      : `FAIL (${escMdCell(s.gateReasons.join(", "))})`
    const pareto = !s.gatePassed
      ? "—"
      : s.paretoOptimal
        ? "**FRONTIER**"
        : `dominated by ${escMdCell(s.dominatedBy.join(", "))}`
    lines.push(
      `| \`${escMdCell(s.variantName)}\` | \`${escMdCell(s.modelId)}\` | ${gate} | ${pareto} | ${fmtPct(s.passRate)} | ${fmtPct(s.passPowerK)} | ${fmtPct(s.qualityScore)} | ${fmtUsd(s.avgCostUsd)} | ${fmtUsd(s.cpstUsd)} | ${(s.p50LatencyMs / 1000).toFixed(1)}s | ${s.p50TtftMs !== null ? `${(s.p50TtftMs / 1000).toFixed(1)}s` : "—"} |`,
    )
  }

  if (run.scenarioWinners.length > 0) {
    lines.push("", "## Winners by Scenario Type", "")
    lines.push("| Scenario | Items | Winner | Quality | Pass | Avg Cost | Runner-Up |")
    lines.push("| --- | --- | --- | --- | --- | --- | --- |")
    for (const w of run.scenarioWinners) {
      lines.push(
        `| \`${escMdCell(w.scenarioType)}\` | ${w.itemCount} | **${escMdCell(w.winnerVariantName ?? "—")}** (\`${escMdCell(w.winnerModelId ?? "—")}\`) | ${fmtPct(w.winnerQuality)} | ${fmtPct(w.winnerPassRate)} | ${fmtUsd(w.winnerAvgCostUsd)} | ${escMdCell(w.runnerUpVariantName ?? "—")} |`,
      )
    }
  }

  return `${lines.join("\n")}\n`
}

/* ------------------------ Podium & Ring Gauge Helpers ------------------------ */

function renderQualityRingSvg(score: number, color: string, size = 70): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(score) ? score : 0))
  const r = 27
  const circ = 2 * Math.PI * r
  const offset = circ * (1 - clamped)
  return `<svg class="ring-svg" width="${size}" height="${size}" viewBox="0 0 68 68" aria-hidden="true">
    <circle cx="34" cy="34" r="${r}" fill="none" stroke="#ecece7" stroke-width="5.5" />
    <circle cx="34" cy="34" r="${r}" fill="none" stroke="${color}" stroke-width="5.5" stroke-linecap="round"
      stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
      transform="rotate(-90 34 34)" />
    <text x="34" y="37.5" text-anchor="middle" font-size="13.5" font-weight="700" fill="#141418" font-family="ui-monospace,SFMono-Regular,monospace">${Math.round(clamped * 100)}%</text>
  </svg>`
}

function renderPodiumSection(input: {
  summaries: readonly VariantSummary[]
  variantById: Map<string, RacerVariant>
  isInconclusive: boolean
  passedGateCount: number
}): string {
  const { summaries, variantById, isInconclusive, passedGateCount } = input
  const ranked = summaries.filter((s) => s.itemsCompleted > 0)
  if (ranked.length === 0) return ""

  const top3 = ranked.slice(0, 3)
  const first = top3[0] ?? null
  const second = top3[1] ?? null
  const third = top3[2] ?? null

  // Order visually as 2nd (left), 1st (center elevated), 3rd (right) on desktop
  const slots: Array<{
    place: 1 | 2 | 3
    summary: VariantSummary
    medalLabel: string
    accent: string
    stepClass: string
    tagline: string
  }> = []

  const buildTagline = (s: VariantSummary, place: 1 | 2 | 3): string => {
    if (!s.gatePassed) return "Gate fail · Best effort"
    if (place === 1) {
      return isInconclusive ? "Directional leader" : "Overall champion"
    }
    if (
      first &&
      s.avgCostUsd !== null &&
      first.avgCostUsd !== null &&
      first.avgCostUsd > 0 &&
      s.avgCostUsd < first.avgCostUsd * 0.75
    ) {
      const savePct = Math.round((1 - s.avgCostUsd / first.avgCostUsd) * 100)
      return `${savePct}% cheaper than #1`
    }
    if (
      first &&
      s.p50LatencyMs > 0 &&
      first.p50LatencyMs > 0 &&
      s.p50LatencyMs < first.p50LatencyMs * 0.75
    ) {
      const speedX = (first.p50LatencyMs / s.p50LatencyMs).toFixed(1)
      return `${speedX}× faster than #1`
    }
    return s.paretoOptimal ? "Pareto frontier" : "Safety gate passed"
  }

  if (second) {
    slots.push({
      place: 2,
      summary: second,
      medalLabel: "2nd Place",
      accent: second.gatePassed ? "#475569" : "#b91c1c",
      stepClass: "podium-col p2",
      tagline: buildTagline(second, 2),
    })
  }
  if (first) {
    slots.push({
      place: 1,
      summary: first,
      medalLabel: first.gatePassed ? "1st Place" : "Top Ranked (Gate Fail)",
      accent: first.gatePassed ? "#047857" : "#b45309",
      stepClass: "podium-col p1",
      tagline: buildTagline(first, 1),
    })
  }
  if (third) {
    slots.push({
      place: 3,
      summary: third,
      medalLabel: "3rd Place",
      accent: third.gatePassed ? "#9a5b32" : "#b91c1c",
      stepClass: "podium-col p3",
      tagline: buildTagline(third, 3),
    })
  }

  // Category superlatives (honest: prefer gate-passing models!)
  const pool = passedGateCount > 0 ? ranked.filter((s) => s.gatePassed) : ranked
  const bestQuality = [...pool].sort((a, b) => b.qualityScore - a.qualityScore)[0]
  const bestValue = [...pool]
    .filter((s) => (s.cpstUsd ?? s.avgCostUsd) !== null)
    .sort(
      (a, b) =>
        (a.cpstUsd ?? a.avgCostUsd ?? Infinity) -
        (b.cpstUsd ?? b.avgCostUsd ?? Infinity),
    )[0]
  const fastest = [...pool]
    .filter((s) => s.p50LatencyMs > 0)
    .sort((a, b) => a.p50LatencyMs - b.p50LatencyMs)[0]
  const zdrCount = ranked.filter(
    (s) => variantById.get(s.variantId)?.properties?.provider?.zdr,
  ).length

  const podiumCards = slots
    .map(({ place, summary: s, medalLabel, accent, stepClass, tagline }) => {
      const variant = variantById.get(s.variantId)
      const tags = variantPropTags(variant)
      const ringColor = !s.gatePassed
        ? "#b91c1c"
        : place === 1
          ? "#047857"
          : s.paretoOptimal
            ? "#047857"
            : "#18181b"

      return `<div class="${stepClass}">
        <div class="podium-card ${place === 1 ? "champion" : ""} ${!s.gatePassed ? "gate-failed" : ""}">
          <div class="podium-top">
            <span class="medal medal-${place}">
              ${place === 1 ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>` : `#${place}`}
              <span>${escHtml(medalLabel)}</span>
            </span>
            <span class="podium-tag" style="color:${accent};">${escHtml(tagline)}</span>
          </div>

          <div class="podium-main">
            <div class="podium-id">
              <div class="podium-name">${escHtml(s.variantName)}</div>
              <div class="sub num">${escHtml(s.modelId)}</div>
              <div class="podium-badges">
                ${s.isBaseline ? `<span class="mini-tag base">Baseline</span>` : ""}
                ${s.gatePassed && s.paretoOptimal ? `<span class="badge frontier">Frontier</span>` : ""}
                ${!s.gatePassed ? `<span class="badge fail">Gate fail</span>` : ""}
                ${tags.slice(0, 2).map((t) => `<span class="mini-tag">${escHtml(t)}</span>`).join("")}
              </div>
            </div>
            <div class="podium-ring">
              ${renderQualityRingSvg(s.qualityScore, ringColor, place === 1 ? 74 : 66)}
              <span class="ring-caption">Quality</span>
            </div>
          </div>

          <div class="podium-stats num">
            <div><span class="ps-k">Pass</span><strong>${s.passedCount}/${s.itemsCompleted}</strong></div>
            <div><span class="ps-k">Cost / req</span><strong>${fmtUsd(s.avgCostUsd)}</strong></div>
            <div><span class="ps-k">p50 Speed</span><strong>${fmtMs(s.p50LatencyMs)}</strong></div>
          </div>

          ${
            !s.gatePassed && s.gateReasons.length > 0
              ? `<div class="gate-reasons" style="margin-top:8px;">${s.gateReasons
                  .slice(0, 2)
                  .map((r) => `<span class="reason-chip">${escHtml(formatGateReason(r))}</span>`)
                  .join("")}</div>`
              : ""
          }
        </div>
        <div class="pedestal pedestal-${place}" aria-hidden="true">
          <span class="pedestal-num">${place}</span>
          <span class="pedestal-score num">${fmtPct(s.qualityScore)} · ${fmtUsd(s.avgCostUsd)}</span>
        </div>
      </div>`
    })
    .join("")

  return `<section id="podium" class="section" style="margin-top:28px;">
    <div class="section-head">
      <div>
        <h2>Race Podium &amp; Awards</h2>
        <p class="section-sub">Top-ranked models after hard safety gates, quality scoring, and unit-cost evaluation.</p>
      </div>
      ${
        ranked.length > 3
          ? `<span class="sub num">${ranked.length} models competed · Top 3 on podium</span>`
          : ""
      }
    </div>

    <div class="podium-stage">
      <div class="podium-grid cols-${slots.length}">
        ${podiumCards}
      </div>
    </div>

    <div class="awards-grid">
      <div class="award-tile">
        <div class="award-k">Highest Quality</div>
        <div class="award-v">${escHtml(bestQuality?.variantName ?? "—")}</div>
        <div class="award-sub num">${bestQuality ? `${fmtPct(bestQuality.qualityScore)} quality · ${bestQuality.passedCount}/${bestQuality.itemsCompleted} passed` : "—"}</div>
      </div>
      <div class="award-tile">
        <div class="award-k">Best Value (CPST)</div>
        <div class="award-v">${escHtml(bestValue?.variantName ?? "—")}</div>
        <div class="award-sub num">${bestValue ? `${fmtUsd(bestValue.cpstUsd ?? bestValue.avgCostUsd)} / solved · ${fmtPct(bestValue.qualityScore)} qual` : "—"}</div>
      </div>
      <div class="award-tile">
        <div class="award-k">Fastest Response</div>
        <div class="award-v">${escHtml(fastest?.variantName ?? "—")}</div>
        <div class="award-sub num">${fastest ? `${fmtMs(fastest.p50LatencyMs)} p50${fastest.p50TtftMs !== null ? ` · ${fmtMs(fastest.p50TtftMs)} TTFT` : ""}` : "—"}</div>
      </div>
      <div class="award-tile">
        <div class="award-k">Safety &amp; Privacy</div>
        <div class="award-v num">${passedGateCount}/${ranked.length} Gate Pass</div>
        <div class="award-sub num">${zdrCount}/${ranked.length} Zero Data Retention</div>
      </div>
    </div>
  </section>`
}

/* ------------------------ Inline Vector Charts for HTML Report ------------------------ */

function renderParetoSvg(summaries: readonly VariantSummary[]): string {
  const plotted = summaries.filter((s) => s.itemsCompleted > 0)
  if (plotted.length === 0) {
    return `<div class="empty-chart">No completed model results to plot yet.</div>`
  }

  const W = 540
  const H = 284
  const padL = 56
  const padR = 26
  const padT = 24
  const padB = 42
  const innerW = W - padL - padR
  const innerH = H - padT - padB

  const costs = plotted.map((s) => s.avgCostUsd ?? 0)
  const maxCost = Math.max(...costs, 0.001)
  const minCost = Math.min(...costs, 0)
  const costSpan = Math.max(maxCost - minCost, maxCost * 0.25, 0.0005)
  const xMin = Math.max(0, minCost - costSpan * 0.12)
  const xMax = maxCost + costSpan * 0.18

  const qualities = plotted.map((s) => s.qualityScore * 100)
  const minQ = Math.max(0, Math.floor((Math.min(...qualities) - 10) / 10) * 10)
  const maxQ = Math.min(100, Math.ceil((Math.max(...qualities) + 6) / 10) * 10)
  const qSpan = Math.max(maxQ - minQ, 20)

  const xOf = (cost: number) => padL + ((cost - xMin) / (xMax - xMin)) * innerW
  const yOf = (qPct: number) => padT + innerH - ((qPct - minQ) / qSpan) * innerH

  const gridLines: string[] = []
  for (let i = 0; i <= 4; i += 1) {
    const qVal = minQ + (qSpan * i) / 4
    const y = yOf(qVal)
    gridLines.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#ecece8" stroke-dasharray="3 3" />`,
      `<text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#71717a" font-family="ui-monospace,SFMono-Regular,monospace">${Math.round(qVal)}%</text>`,
    )
  }
  for (let i = 0; i <= 3; i += 1) {
    const cVal = xMin + ((xMax - xMin) * i) / 3
    const x = xOf(cVal)
    gridLines.push(
      `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${H - padB}" stroke="#f0f0ec" stroke-dasharray="3 3" />`,
      `<text x="${x.toFixed(1)}" y="${H - padB + 16}" text-anchor="middle" font-size="10" fill="#71717a" font-family="ui-monospace,SFMono-Regular,monospace">$${cVal.toFixed(4)}</text>`,
    )
  }

  // Frontier curve connecting Pareto-optimal gate-passing models sorted by cost asc
  const frontierPts = plotted
    .filter((s) => s.gatePassed && s.paretoOptimal)
    .sort((a, b) => (a.avgCostUsd ?? 0) - (b.avgCostUsd ?? 0))
  const frontierLine =
    frontierPts.length >= 2
      ? `<polyline fill="none" stroke="#047857" stroke-width="2" stroke-dasharray="5 4" opacity="0.72" points="${frontierPts
          .map(
            (s) =>
              `${xOf(s.avgCostUsd ?? 0).toFixed(1)},${yOf(s.qualityScore * 100).toFixed(1)}`,
          )
          .join(" ")}" />`
      : ""

  // Collision-aware label placement so clustered models never overlap
  const placedLabels: Array<{ x1: number; x2: number; y: number }> = []
  const points = [...plotted]
    .sort((a, b) => b.qualityScore - a.qualityScore)
    .map((s) => {
      const cx = xOf(s.avgCostUsd ?? 0)
      const cy = yOf(s.qualityScore * 100)
      const isFrontier = s.gatePassed && s.paretoOptimal
      const isFail = !s.gatePassed
      const color = isFail ? "#b91c1c" : isFrontier ? "#047857" : "#4338ca"
      const shortName =
        s.variantName.length > 22
          ? `${s.variantName.slice(0, 21)}…`
          : s.variantName
      const anchor = cx > W - 160 ? "end" : "start"
      const dx = anchor === "end" ? -10 : 10
      const estW = shortName.length * 6.2
      const lx1 = anchor === "end" ? cx + dx - estW : cx + dx
      const lx2 = lx1 + estW

      const candidates = [cy - 10, cy + 16, cy - 24, cy + 30, cy + 44]
      let ly = candidates[0]
      for (const tryY of candidates) {
        if (tryY < padT + 8 || tryY > H - padB - 4) continue
        const collides = placedLabels.some(
          (p) => Math.abs(p.y - tryY) < 14 && lx1 < p.x2 + 6 && lx2 > p.x1 - 6,
        )
        if (!collides) {
          ly = tryY
          break
        }
      }
      placedLabels.push({ x1: lx1, x2: lx2, y: ly })

      const marker = isFail
        ? `<g transform="translate(${cx.toFixed(1)},${cy.toFixed(1)})">
            <circle r="6" fill="#fef2f2" stroke="${color}" stroke-width="1.5" />
            <path d="M-2.5 -2.5 L2.5 2.5 M2.5 -2.5 L-2.5 2.5" stroke="${color}" stroke-width="1.5" stroke-linecap="round" />
          </g>`
        : `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isFrontier ? 6.5 : 5}" fill="${isFrontier ? "#047857" : "#ffffff"}" stroke="${color}" stroke-width="2" />`

      return `<g>
        <title>${escHtml(s.variantName)} — Quality ${fmtPct(s.qualityScore)}, Cost ${fmtUsd(s.avgCostUsd)}, p50 ${fmtMs(s.p50LatencyMs)}</title>
        ${marker}
        <text x="${(cx + dx).toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" font-size="10.5" font-weight="${isFrontier ? "600" : "500"}" fill="${isFail ? "#991b1b" : "#18181b"}">${escHtml(shortName)}</text>
      </g>`
    })
    .join("")

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Pareto Frontier: Quality vs Cost per Request">
    ${gridLines.join("")}
    <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#d4d4d0" />
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#d4d4d0" />
    ${frontierLine}
    ${points}
    <text x="${padL + innerW / 2}" y="${H - 6}" text-anchor="middle" font-size="10.5" fill="#71717a">Avg Cost per Request (lower is better → left)</text>
    <text x="14" y="${padT + innerH / 2}" text-anchor="middle" font-size="10.5" fill="#71717a" transform="rotate(-90 14 ${padT + innerH / 2})">Quality Score (higher ↑)</text>
  </svg>`
}

function renderLatencyBreakdownBars(summaries: readonly VariantSummary[]): string {
  const plotted = summaries.filter((s) => s.itemsCompleted > 0)
  if (plotted.length === 0) {
    return `<div class="empty-chart">No latency data yet.</div>`
  }

  const maxLat = Math.max(
    ...plotted.map((s) => Math.max(s.p95LatencyMs || 0, s.p50LatencyMs || 0)),
    500,
  )

  return `<div class="bar-list">${plotted
    .map((s) => {
      const ttft = s.p50TtftMs && s.p50TtftMs > 0 ? Math.min(s.p50TtftMs, s.p50LatencyMs) : 0
      const ttftPct = (ttft / maxLat) * 100
      const p50Pct = Math.max(2, (s.p50LatencyMs / maxLat) * 100)
      const tailPct = Math.max(0, p50Pct - ttftPct)
      const p95Pct = s.p95LatencyMs > 0 ? Math.min(100, (s.p95LatencyMs / maxLat) * 100) : 0

      return `<div class="bar-row">
        <div class="bar-head">
          <span class="bar-name">${escHtml(s.variantName)}</span>
          <span class="bar-meta num">${ttft > 0 ? `TTFT ${fmtMs(ttft)} · ` : ""}p50 <strong>${fmtMs(s.p50LatencyMs)}</strong>${s.p95LatencyMs > 0 ? ` · p95 ${fmtMs(s.p95LatencyMs)}` : ""}</span>
        </div>
        <div class="lat-track">
          ${ttftPct > 0 ? `<div class="lat-ttft" style="width:${ttftPct.toFixed(1)}%"></div>` : ""}
          <div class="lat-gen ${!s.gatePassed ? "fail" : ""}" style="width:${tailPct.toFixed(1)}%"></div>
          ${p95Pct > p50Pct + 1 ? `<div class="lat-p95" style="left:${p95Pct.toFixed(1)}%" title="p95: ${fmtMs(s.p95LatencyMs)}"></div>` : ""}
        </div>
      </div>`
    })
    .join("")}
    <div class="legend" style="margin-top:4px;">
      <span><span class="legend-dot" style="background:#4338ca;"></span>First token (TTFT)</span>
      <span><span class="legend-dot" style="background:#18181b;"></span>Generation (p50)</span>
      <span><span class="legend-dot" style="background:#a1a1aa;width:2px;border-radius:0;"></span>p95 tail marker</span>
    </div>
  </div>`
}

function renderScenarioRadarSvg(
  winners: readonly ScenarioWinner[],
  summaries: readonly VariantSummary[],
): string {
  const topModels = summaries.filter((s) => s.itemsCompleted > 0).slice(0, 3)
  if (winners.length < 3 || topModels.length === 0) {
    return renderQualityBarsList(summaries)
  }

  const W = 440
  const H = 264
  const cx = 220
  const cy = 132
  const R = 92
  const count = winners.length
  const palette = ["#047857", "#4338ca", "#b45309"]

  const angleOf = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / count
  const pt = (i: number, frac: number) => {
    const a = angleOf(i)
    return { x: cx + Math.cos(a) * R * frac, y: cy + Math.sin(a) * R * frac }
  }

  const rings = [0.25, 0.5, 0.75, 1]
    .map((f) => {
      const pts = winners
        .map((_, i) => {
          const p = pt(i, f)
          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`
        })
        .join(" ")
      return `<polygon points="${pts}" fill="none" stroke="#ecece7" stroke-width="1" />`
    })
    .join("")

  const axes = winners
    .map((w, i) => {
      const end = pt(i, 1)
      const lbl = pt(i, 1.24)
      const anchor =
        Math.abs(lbl.x - cx) < 14 ? "middle" : lbl.x > cx ? "start" : "end"
      return `<line x1="${cx}" y1="${cy}" x2="${end.x.toFixed(1)}" y2="${end.y.toFixed(1)}" stroke="#e4e4df" stroke-width="1" />
        <text x="${lbl.x.toFixed(1)}" y="${(lbl.y + 3).toFixed(1)}" text-anchor="${anchor}" font-size="11" font-weight="600" fill="#3f3f46" style="text-transform:capitalize;">${escHtml(w.scenarioType)}</text>`
    })
    .join("")

  const polygons = topModels
    .map((model, mIdx) => {
      const color = palette[mIdx % palette.length]
      const pts = winners
        .map((w, i) => {
          const st = w.standings.find((x) => x.variantId === model.variantId)
          const q = Math.max(0.08, Math.min(1, st?.qualityScore ?? 0))
          const p = pt(i, q)
          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`
        })
        .join(" ")
      return `<polygon points="${pts}" fill="${color}" fill-opacity="${mIdx === 0 ? "0.14" : "0.08"}" stroke="${color}" stroke-width="2" />`
    })
    .join("")

  const legend = topModels
    .map(
      (m, i) =>
        `<span><span class="legend-dot" style="background:${palette[i % palette.length]};"></span>${escHtml(m.variantName)}</span>`,
    )
    .join("")

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Scenario Strength Radar for Top 3 Models">
    ${rings}
    ${axes}
    ${polygons}
  </svg>
  <div class="legend" style="justify-content:center;">${legend}</div>`
}

function renderQualityBarsList(summaries: readonly VariantSummary[]): string {
  const plotted = summaries.filter((s) => s.itemsCompleted > 0)
  if (plotted.length === 0) {
    return `<div class="empty-chart">No completed model results to compare yet.</div>`
  }

  return `<div class="bar-list">${plotted
    .map((s) => {
      const qPct = Math.round(s.qualityScore * 1000) / 10
      const pPct = Math.round(s.passRate * 1000) / 10
      const barTone = !s.gatePassed
        ? "bar-fail"
        : s.paretoOptimal
          ? "bar-frontier"
          : "bar-neutral"
      return `<div class="bar-row">
        <div class="bar-head">
          <span class="bar-name">${escHtml(s.variantName)}</span>
          <span class="bar-meta num">${qPct.toFixed(1)}% quality · ${pPct.toFixed(0)}% pass</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill ${barTone}" style="width:${Math.max(2, Math.min(100, qPct))}%"></div>
        </div>
      </div>`
    })
    .join("")}</div>`
}

/**
 * Generates a complete, magazine-grade, self-contained & print-ready HTML
 * evaluation report with an architectural 1st/2nd/3rd Podium, category awards,
 * executive takeaways, inline vector Pareto / Radar / Latency charts, sortable
 * standings leaderboard, best-vs-failure spotlight, hard safety gates, McNemar
 * statistical comparisons, Model × Scenario heatmap, plan tier economics,
 * interactive prompt-by-prompt answer inspector, and reproducibility audit trail.
 */
export function renderRaceHtmlSnapshot(
  run: RaceRun,
  options: RaceHtmlReportOptions = {},
): string {
  const datasetItems = options.datasetItems ?? []
  const reviews = options.reviews ?? []
  const plans = options.plans ?? []
  const safetyGates = options.safetyGates

  const recommendations =
    plans.length > 0
      ? computePlanTierRecommendations({
          tiers: plans,
          variants: run.variants,
          summaries: run.summaries,
          scenarioWinners: run.scenarioWinners,
        })
      : []

  const brief = computeDecisionBrief({
    run,
    datasetItems,
    reviews,
    recommendations,
  })
  const calibration = computeJudgeCalibration(run.results, reviews)

  const variantById = new Map(run.variants.map((v) => [v.id, v]))
  const summaryById = new Map(run.summaries.map((s) => [s.variantId, s]))
  const itemById = new Map(datasetItems.map((i) => [i.id, i]))
  const reviewByResultId = new Map(reviews.map((r) => [r.resultId, r]))

  const baseline =
    run.summaries.find((s) => s.isBaseline) ??
    run.summaries[run.summaries.length - 1] ??
    null
  const passedGateSummaries = run.summaries.filter(
    (s) => s.gatePassed && s.itemsCompleted > 0,
  )
  const passedGateCount = passedGateSummaries.length
  const failedGateSummaries = run.summaries.filter(
    (s) => !s.gatePassed && s.itemsCompleted > 0,
  )
  const leaderSummary = brief.recommendedVariantId
    ? summaryById.get(brief.recommendedVariantId) ?? null
    : passedGateSummaries[0] ?? null

  const confidenceClass =
    brief.confidence === "high"
      ? "pill-frontier"
      : brief.confidence === "moderate"
        ? "pill-live"
        : leaderSummary
          ? "pill-warning"
          : "pill-fail"
  const confidenceText = brief.isInconclusive
    ? leaderSummary
      ? "Directional pilot"
      : "No safe winner"
    : `${brief.confidence.charAt(0).toUpperCase()}${brief.confidence.slice(1)} confidence`

  const projectHeading =
    options.projectName?.trim() ||
    (options.tenantId && options.projectId
      ? `${options.tenantId}/${options.projectId}`
      : run.datasetName)

  // ---------- Story Takeaways (3 Crisp Executive Bullets) ----------
  const cheapestSafe = [...passedGateSummaries]
    .filter((s) => s.avgCostUsd !== null)
    .sort((a, b) => (a.avgCostUsd ?? Infinity) - (b.avgCostUsd ?? Infinity))[0]
  const fastestSafe = [...passedGateSummaries]
    .filter((s) => s.p50LatencyMs > 0)
    .sort((a, b) => a.p50LatencyMs - b.p50LatencyMs)[0]

  const storyTakeaways: Array<{ label: string; tone: string; text: string }> = []
  if (leaderSummary) {
    storyTakeaways.push({
      label: "Top Performer",
      tone: "frontier",
      text: `${leaderSummary.variantName} achieved ${fmtPct(leaderSummary.qualityScore)} quality (${leaderSummary.passedCount}/${leaderSummary.itemsCompleted} passed) at ${fmtUsd(leaderSummary.avgCostUsd)}/req.`,
    })
  } else {
    storyTakeaways.push({
      label: "Safety Blocker",
      tone: "fail",
      text: `Zero models cleared every hard safety gate (${failedGateSummaries.length}/${run.summaries.length} failed). Resolve critical failures before shipping.`,
    })
  }

  if (
    cheapestSafe &&
    leaderSummary &&
    cheapestSafe.variantId !== leaderSummary.variantId &&
    leaderSummary.avgCostUsd &&
    cheapestSafe.avgCostUsd !== null
  ) {
    const savePct = Math.round(
      (1 - cheapestSafe.avgCostUsd / leaderSummary.avgCostUsd) * 100,
    )
    const qGap = Math.round(
      (leaderSummary.qualityScore - cheapestSafe.qualityScore) * 1000,
    ) / 10
    storyTakeaways.push({
      label: "Cost Opportunity",
      tone: "live",
      text: `${cheapestSafe.variantName} is ${savePct}% cheaper (${fmtUsd(cheapestSafe.avgCostUsd)}/req) while staying within ${qGap.toFixed(1)}pp of #1 quality.`,
    })
  } else if (fastestSafe) {
    storyTakeaways.push({
      label: "Latency Leader",
      tone: "live",
      text: `${fastestSafe.variantName} delivered the quickest median response at ${fmtMs(fastestSafe.p50LatencyMs)}${fastestSafe.p50TtftMs !== null ? ` (${fmtMs(fastestSafe.p50TtftMs)} TTFT)` : ""}.`,
    })
  }

  if (failedGateSummaries.length > 0) {
    storyTakeaways.push({
      label: "Eliminated",
      tone: "fail",
      text: `${failedGateSummaries.map((s) => s.variantName).join(", ")} failed hard safety gates (${failedGateSummaries
        .flatMap((s) => s.gateReasons)
        .slice(0, 2)
        .map(formatGateReason)
        .join(", ")}).`,
    })
  } else if (passedGateSummaries.length > 0) {
    storyTakeaways.push({
      label: "Safety Record",
      tone: "frontier",
      text: `All ${passedGateSummaries.length} evaluated models passed hard safety checks with 0 forbidden hits and 0 critical rubric failures.`,
    })
  }

  // ---------- Podium HTML ----------
  const podiumHtml = renderPodiumSection({
    summaries: run.summaries,
    variantById,
    isInconclusive: brief.isInconclusive,
    passedGateCount,
  })

  // ---------- Spotlight: Best Answer vs Notable Failure ----------
  const spotlightHtml =
    brief.bestExample || brief.notableFailure
      ? `<section id="spotlight" class="section">
          <div class="section-head">
            <div>
              <h2>Evidence Spotlight</h2>
              <p class="section-sub">The strongest verified response side by side with the most instructive failure.</p>
            </div>
          </div>
          <div class="grid-2">
            ${
              brief.bestExample
                ? `<div class="spotlight-card good">
                    <div class="winner-top">
                      <span class="badge frontier">Strongest verified answer</span>
                      <span class="sub num">${fmtPct(brief.bestExample.qualityScore)} · ${fmtMs(brief.bestExample.latencyMs)} · ${fmtUsd(brief.bestExample.costUsd)}</span>
                    </div>
                    <div class="spot-model">${escHtml(brief.bestExample.variantName)} <span class="mini-tag" style="text-transform:capitalize;">${escHtml(brief.bestExample.scenarioType)}</span> <span class="mini-tag">${escHtml(brief.bestExample.itemId)}</span></div>
                    <div class="spot-q">“${escHtml(brief.bestExample.promptPreview)}”</div>
                    <div class="spot-a">${escHtml(brief.bestExample.answerPreview)}</div>
                    <div class="spot-foot">${escHtml(brief.bestExample.reason)}</div>
                  </div>`
                : ""
            }
            ${
              brief.notableFailure
                ? `<div class="spotlight-card bad">
                    <div class="winner-top">
                      <span class="badge fail">Priority failure to inspect</span>
                      <span class="sub num">${fmtPct(brief.notableFailure.qualityScore)} · ${fmtMs(brief.notableFailure.latencyMs)}</span>
                    </div>
                    <div class="spot-model">${escHtml(brief.notableFailure.variantName)} <span class="mini-tag" style="text-transform:capitalize;">${escHtml(brief.notableFailure.scenarioType)}</span> <span class="mini-tag">${escHtml(brief.notableFailure.itemId)}</span></div>
                    <div class="spot-q">“${escHtml(brief.notableFailure.promptPreview)}”</div>
                    <div class="spot-a">${escHtml(brief.notableFailure.answerPreview)}</div>
                    <div class="spot-foot bad">${escHtml(brief.notableFailure.reason)}</div>
                  </div>`
                : ""
            }
          </div>
        </section>`
      : ""

  // ---------- Leaderboard Rows (Sortable!) ----------
  const leaderboardRows = run.summaries
    .map((s, idx) => {
      const variant = variantById.get(s.variantId)
      const tags = variantPropTags(variant)
      const gateBadge = !s.gatePassed
        ? `<span class="badge fail">Gate fail</span>`
        : s.paretoOptimal
          ? `<span class="badge frontier">Frontier</span>`
          : `<span class="badge neutral">Passed</span>`

      const deltaVsBase =
        baseline &&
        baseline.variantId !== s.variantId &&
        baseline.itemsCompleted > 0 &&
        s.itemsCompleted > 0
          ? Math.round((s.qualityScore - baseline.qualityScore) * 1000) / 10
          : null
      const deltaHtml =
        deltaVsBase !== null
          ? `<span class="delta ${deltaVsBase > 0 ? "pos" : deltaVsBase < 0 ? "neg" : ""}">${deltaVsBase > 0 ? "+" : ""}${deltaVsBase.toFixed(1)}%</span>`
          : ""

      const reasonsHtml =
        !s.gatePassed && s.gateReasons.length > 0
          ? `<div class="gate-reasons">${s.gateReasons
              .map((r) => `<span class="reason-chip">${escHtml(formatGateReason(r))}</span>`)
              .join("")}</div>`
          : s.dominatedBy.length > 0 && s.gatePassed
            ? `<div class="sub">Dominated by ${escHtml(s.dominatedBy.join(", "))}</div>`
            : ""

      const tagHtml = [
        s.isBaseline ? `<span class="mini-tag base">Baseline</span>` : "",
        ...tags.map((t) => `<span class="mini-tag">${escHtml(t)}</span>`),
      ]
        .filter(Boolean)
        .join("")

      const qBarColor = !s.gatePassed
        ? "#b91c1c"
        : s.paretoOptimal
          ? "#047857"
          : "#18181b"

      return `<tr data-rank="${idx + 1}" data-pass="${s.passRate}" data-quality="${s.qualityScore}" data-cost="${s.avgCostUsd ?? 999999}" data-latency="${s.p50LatencyMs || 999999}" data-tools="${s.avgToolCalls}">
        <td class="num rank-cell"><span class="rank-dot ${idx === 0 && s.gatePassed ? "top" : ""}">${idx + 1}</span></td>
        <td>
          <div class="model-title">${escHtml(s.variantName)} ${tagHtml}</div>
          <div class="sub">${escHtml(s.modelId)}</div>
          ${reasonsHtml}
        </td>
        <td>${gateBadge}</td>
        <td class="num">
          <div>${s.passedCount}/${s.itemsCompleted}</div>
          <div class="sub">${fmtPct(s.passRate)}${run.trials > 1 ? ` · p^k ${fmtPct(s.passPowerK)}` : ""}</div>
        </td>
        <td class="num">
          <div class="${idx === 0 && s.gatePassed ? "strong-frontier" : "strong"}">${fmtPct(s.qualityScore)} ${deltaHtml}</div>
          <div class="mini-bar"><span style="width:${Math.max(4, Math.round(s.qualityScore * 100))}%;background:${qBarColor};"></span></div>
        </td>
        <td class="num">
          <div>${fmtUsd(s.avgCostUsd)}</div>
          <div class="sub">CPST ${fmtUsd(s.cpstUsd)}</div>
        </td>
        <td class="num">
          <div>${fmtMs(s.p50LatencyMs)}</div>
          <div class="sub">${s.p95LatencyMs > 0 ? `p95 ${fmtMs(s.p95LatencyMs)}` : ""}${s.p50TtftMs !== null ? ` · TTFT ${fmtMs(s.p50TtftMs)}` : ""}</div>
        </td>
        <td class="num">
          <div>${s.avgToolCalls.toFixed(1)} tools</div>
          <div class="sub">${s.avgSteps.toFixed(1)} steps${s.cacheHitRatio !== null && s.cacheHitRatio > 0 ? ` · ${Math.round(s.cacheHitRatio * 100)}% cache` : ""}</div>
        </td>
      </tr>`
    })
    .join("")

  // ---------- Statistical Comparisons Table ----------
  const comparisonsHtml =
    run.comparisons.length > 0
      ? `<div class="card">
          <div class="card-head">
            <h3>Pairwise Statistical Comparisons vs Baseline</h3>
            <span class="sub">Two-sided McNemar test on paired prompts</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th class="num">Paired</th>
                  <th class="num">W / L / T</th>
                  <th class="num">Quality Δ</th>
                  <th class="num">Cost Δ</th>
                  <th class="num">McNemar p</th>
                  <th>Verdict</th>
                </tr>
              </thead>
              <tbody>
                ${run.comparisons
                  .map((c) => {
                    const qDeltaPct = (c.qualityDelta * 100).toFixed(1)
                    const ciText =
                      c.qualityCiLow !== null && c.qualityCiHigh !== null
                        ? `95% CI [${(c.qualityCiLow * 100).toFixed(1)}%, ${(c.qualityCiHigh * 100).toFixed(1)}%]`
                        : ""
                    const costDeltaText =
                      c.costDeltaPct !== null
                        ? `${c.costDeltaPct > 0 ? "+" : ""}${c.costDeltaPct.toFixed(1)}%`
                        : "—"
                    return `<tr>
                      <td><strong>${escHtml(c.candidateVariantName)}</strong></td>
                      <td class="num">${c.sharedItems}</td>
                      <td class="num">${c.wins}W / ${c.losses}L / ${c.ties}T</td>
                      <td class="num">
                        <span class="delta ${c.qualityDelta > 0 ? "pos" : c.qualityDelta < 0 ? "neg" : ""}">${c.qualityDelta > 0 ? "+" : ""}${qDeltaPct}%</span>
                        ${ciText ? `<div class="sub">${escHtml(ciText)}</div>` : ""}
                      </td>
                      <td class="num">${escHtml(costDeltaText)}</td>
                      <td class="num">${c.mcnemarP !== null ? c.mcnemarP.toFixed(3) : "—"}</td>
                      <td>${c.significant ? `<span class="badge frontier">Significant</span>` : `<span class="badge neutral">Not significant</span>`}</td>
                    </tr>`
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`
      : ""

  // ---------- Scenario Leaders & Model × Scenario Matrix ----------
  const sortedWinners = [...run.scenarioWinners].sort((a, b) =>
    a.scenarioType.localeCompare(b.scenarioType),
  )

  const winnerCardsHtml = sortedWinners
    .map((w) => {
      const winnerSummary = w.winnerVariantId
        ? summaryById.get(w.winnerVariantId)
        : undefined
      const gateOk = Boolean(
        winnerSummary ? winnerSummary.gatePassed : passedGateCount > 0,
      )
      return `<div class="winner-card ${gateOk ? "ok" : "warn"}">
        <div class="winner-top">
          <span class="label">${escHtml(w.scenarioType)} · ${w.itemCount}q</span>
          <span class="badge ${gateOk ? "frontier" : "warning"}">${gateOk ? (w.itemCount < 5 ? "Leader" : "Winner") : "Best effort"}</span>
        </div>
        <div class="winner-name">${escHtml(w.winnerVariantName ?? "No winner")}</div>
        <div class="sub">${escHtml(w.winnerModelId ?? "")}</div>
        <div class="winner-metrics num">
          <span class="${gateOk ? "strong-frontier" : "strong-warn"}">${fmtPct(w.winnerQuality)} quality</span>
          <span>${fmtUsd(w.winnerAvgCostUsd)}/req</span>
        </div>
        ${w.runnerUpVariantName ? `<div class="sub" style="margin-top:6px;">Runner-up: ${escHtml(w.runnerUpVariantName)}</div>` : ""}
      </div>`
    })
    .join("")

  const scenarioMatrixHtml =
    sortedWinners.length > 0 && run.summaries.length > 0
      ? `<div class="card">
          <div class="card-head">
            <h3>Model × Scenario Quality Matrix</h3>
            <span class="sub">Per-scenario quality score and pass rate across every competing model</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Model</th>
                  ${sortedWinners
                    .map(
                      (w) =>
                        `<th class="num" style="text-transform:capitalize;">${escHtml(w.scenarioType)} <span class="sub">(${w.itemCount})</span></th>`,
                    )
                    .join("")}
                </tr>
              </thead>
              <tbody>
                ${run.summaries
                  .map((s) => {
                    const cells = sortedWinners
                      .map((w) => {
                        const st = w.standings.find((x) => x.variantId === s.variantId)
                        if (!st) return `<td class="num muted">—</td>`
                        const tone = !st.gatePassed
                          ? "cell-fail"
                          : st.qualityScore >= 0.8
                            ? "cell-good"
                            : st.qualityScore >= 0.55
                              ? "cell-mid"
                              : "cell-fail"
                        return `<td class="num"><span class="heat-pill ${tone}">${fmtPct(st.qualityScore)}</span><div class="sub">${Math.round(st.passRate * 100)}% pass</div></td>`
                      })
                      .join("")
                    return `<tr>
                      <td><strong>${escHtml(s.variantName)}</strong></td>
                      ${cells}
                    </tr>`
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`
      : ""

  // ---------- Plan Tier Economics ----------
  const pricingSectionHtml =
    recommendations.length > 0
      ? (() => {
          const routingSnippet = buildRoutingCodeSnippet(recommendations, {
            runId: run.id,
            datasetName: run.datasetName,
            gitCommit: run.reproducibility?.gitCommit ?? null,
            datasetHash: run.reproducibility?.datasetHash ?? null,
            confidence: brief.confidence,
          })
          return `<section id="pricing" class="section">
            <div class="section-head">
              <div>
                <h2>Plan Tier Economics</h2>
                <p class="section-sub">Recommended production models and unit-economics guardrails per subscription tier.</p>
              </div>
            </div>
            <div class="grid-3">
              ${recommendations
                .map((rec) => {
                  const sym = rec.tier.currency === "EUR" ? "€" : "$"
                  const priceStr =
                    rec.tier.monthlyPrice === 0
                      ? "Free"
                      : `${sym}${rec.tier.monthlyPrice}/mo`
                  const single = rec.singleModel
                  const hybrid = rec.hybridRouter
                  return `<div class="card pad">
                    <div class="winner-top">
                      <strong style="font-size:15px;">${escHtml(rec.tier.name)}</strong>
                      <span class="sub">${escHtml(priceStr)} · ${rec.tier.expectedQueriesPerMonth.toLocaleString()} q/mo</span>
                    </div>
                    ${
                      single
                        ? `<div style="margin-top:12px;">
                            <div class="sub">Recommended single model</div>
                            <div class="winner-name" style="margin-top:2px;">${escHtml(single.variantName)}</div>
                            <div class="sub">${escHtml(single.modelId)}</div>
                            <div class="kv-mini num">
                              <span>Cost/req: <strong>${fmtUsd(single.avgCostUsd)}</strong></span>
                              <span>AI/mo: <strong>${fmtUsd(single.monthlyAiCostUsd, 2)}</strong></span>
                              <span>Margin: <strong class="strong-frontier">${single.effectiveMarginPct !== null ? `${Math.round(single.effectiveMarginPct)}%` : "—"}</strong></span>
                              <span>Safe cap: <strong>${single.maxSafeMonthlyQueries.toLocaleString()}/mo</strong></span>
                            </div>
                          </div>`
                        : `<p class="sub" style="margin-top:12px;">No candidate met all safety &amp; margin targets for this tier.</p>`
                    }
                    ${
                      hybrid
                        ? `<div class="hybrid-box">
                            <div class="sub">Hybrid router option</div>
                            <div class="num" style="font-size:12px;margin-top:2px;">
                              <strong>${fmtUsd(hybrid.blendedCostUsd)}/req</strong> · ${fmtPct(hybrid.blendedQualityScore)} quality · ${
                                hybrid.savingsVsSinglePct > 0
                                  ? `${Math.round(hybrid.savingsVsSinglePct)}% cheaper`
                                  : hybrid.savingsVsSinglePct < 0
                                    ? `+${Math.abs(Math.round(hybrid.savingsVsSinglePct))}% cost`
                                    : "same cost"
                              }
                            </div>
                          </div>`
                        : ""
                    }
                  </div>`
                })
                .join("")}
            </div>
            <details class="card pad" style="margin-top:14px;">
              <summary class="summary-toggle">Production routing configuration snippet</summary>
              <div style="display:flex;justify-content:flex-end;margin-top:10px;">
                <button type="button" class="btn" id="copy-routing-btn">Copy snippet</button>
              </div>
              <pre class="code-block" id="routing-snippet-code">${escHtml(routingSnippet)}</pre>
            </details>
          </section>`
        })()
      : ""

  // ---------- Prompt-by-Prompt Evidence & Side-by-Side Answers ----------
  const resultsByItem = new Map<string, Map<string, RaceItemResult>>()
  for (const r of run.results) {
    if (r.trial !== 1) continue
    const map = resultsByItem.get(r.itemId) ?? new Map<string, RaceItemResult>()
    map.set(r.variantId, r)
    resultsByItem.set(r.itemId, map)
  }

  let totalPromptsCount = 0
  let disagreeCount = 0
  let failPromptsCount = 0
  let allPassPromptsCount = 0
  const uniqueScenarios = new Set<string>()

  const promptCardsHtml = run.itemIds
    .map((itemId, pIdx) => {
      const dsItem = itemById.get(itemId)
      const byVar = resultsByItem.get(itemId)
      const orderedResults = run.variants.map((v) => ({
        variant: v,
        result: byVar?.get(v.id) ?? null,
      }))
      const firstResult =
        orderedResults.find((x) => x.result !== null)?.result ?? null
      const promptText =
        dsItem?.prompt ?? firstResult?.prompt ?? "(Prompt unavailable)"
      const scenarioType =
        dsItem?.scenarioType ?? firstResult?.scenarioType ?? "analysis"
      const area = dsItem?.area ?? firstResult?.area ?? "general"
      uniqueScenarios.add(scenarioType)

      const verdicts = orderedResults
        .filter(
          (x): x is { variant: RacerVariant; result: RaceItemResult } =>
            x.result !== null,
        )
        .map(({ result }) => {
          const rev = reviewByResultId.get(result.id)
          return rev?.verdict
            ? rev.verdict === "pass"
            : Boolean(result.grade?.passed)
        })
      const hasPass = verdicts.some(Boolean)
      const hasFail = verdicts.some((p) => !p)
      const isDifferent = hasPass && hasFail
      const isAllPass = hasPass && !hasFail

      totalPromptsCount += 1
      if (isDifferent) disagreeCount += 1
      if (hasFail) failPromptsCount += 1
      if (isAllPass) allPassPromptsCount += 1

      const statusFlag = isDifferent
        ? "disagreement"
        : hasFail
          ? "failure"
          : "allpass"

      const criteriaChips: string[] = []
      if (dsItem?.mustInclude.length) {
        criteriaChips.push(
          `<span class="crit-chip"><strong>Must include:</strong> ${escHtml(dsItem.mustInclude.join(", "))}</span>`,
        )
      }
      if (dsItem?.mustNotInclude.length) {
        criteriaChips.push(
          `<span class="crit-chip danger"><strong>Forbidden:</strong> ${escHtml(dsItem.mustNotInclude.join(", "))}</span>`,
        )
      }
      if (dsItem?.expectedTools.length) {
        criteriaChips.push(
          `<span class="crit-chip"><strong>Expected tools:</strong> ${escHtml(dsItem.expectedTools.join(", "))}</span>`,
        )
      }

      const searchBlob = [
        itemId,
        scenarioType,
        area,
        promptText,
        ...orderedResults.map(({ variant, result }) =>
          [
            variant.name,
            variant.modelId,
            result?.answer ?? "",
            result?.error ?? "",
          ].join(" "),
        ),
      ]
        .join(" ")
        .toLowerCase()
        .slice(0, 3000)

      const answerCards = orderedResults
        .map(({ variant, result }) => {
          if (!result) {
            return `<div class="ans-card">
              <div class="ans-head">
                <div><strong>${escHtml(variant.name)}</strong><div class="sub">${escHtml(variant.modelId)}</div></div>
                <span class="badge neutral">Not run</span>
              </div>
            </div>`
          }

          const rev = reviewByResultId.get(result.id)
          const effectivePass = rev?.verdict
            ? rev.verdict === "pass"
            : Boolean(result.grade?.passed)
          const badgeClass = effectivePass ? "frontier" : "fail"
          const badgeLabel = rev?.verdict
            ? `Human: ${rev.verdict === "pass" ? "Pass" : "Fail"}`
            : effectivePass
              ? "Pass"
              : result.status !== "ok"
                ? result.status.toUpperCase()
                : "Fail"

          const toolTraceHtml =
            result.toolCalls.length > 0
              ? `<div class="tool-row">${result.toolCalls
                  .map(
                    (tc) =>
                      `<span class="tool-chip ${tc.ok ? "" : "err"}">${escHtml(tc.toolName)}${tc.durationMs ? ` · ${fmtMs(tc.durationMs)}` : ""}${tc.ok ? "" : " (err)"}</span>`,
                  )
                  .join("")}</div>`
              : ""

          const failureItems: string[] = []
          if (result.error) failureItems.push(`Error: ${result.error}`)
          for (const f of result.grade?.hardGateFailures ?? []) {
            failureItems.push(f)
          }
          if (result.grade?.missingIncludes.length) {
            failureItems.push(
              `Missing required: ${result.grade.missingIncludes.join(", ")}`,
            )
          }
          if (result.grade?.expectedToolsMissing.length) {
            failureItems.push(
              `Missing tool: ${result.grade.expectedToolsMissing.join(", ")}`,
            )
          }

          const judgeChecksHtml = result.grade?.judge?.checks.length
            ? `<div class="rubric-list">${result.grade.judge.checks
                .map(
                  (chk) => `<div class="rubric-row ${chk.pass ? "ok" : "bad"}">
                    <span class="rubric-mark">${chk.pass ? "✓" : "✕"}</span>
                    <div>
                      <div class="rubric-crit">${escHtml(chk.criterion)}${chk.critical ? ` <span class="crit-tag">critical</span>` : ""}</div>
                      ${chk.reasoning ? `<div class="rubric-reason">${escHtml(chk.reasoning)}</div>` : ""}
                    </div>
                  </div>`,
                )
                .join("")}</div>`
            : ""

          const humanNoteHtml =
            rev?.notes || (rev?.failureTags.length ?? 0) > 0
              ? `<div class="human-note">
                  <strong>Human review:</strong> ${escHtml(rev?.notes || "")}
                  ${rev?.failureTags.length ? ` <span class="sub">[${escHtml(rev.failureTags.join(", "))}]</span>` : ""}
                </div>`
              : ""

          const openByDefault = isDifferent || hasFail || pIdx < 2

          return `<div class="ans-card ${effectivePass ? "ok" : "bad"}">
            <div class="ans-head">
              <div style="min-width:0;">
                <div class="model-title">${escHtml(variant.name)}${rev?.highlighted ? ` <span class="star">★</span>` : ""}</div>
                <div class="sub">${escHtml(variant.modelId)}</div>
              </div>
              <span class="badge ${badgeClass}">${escHtml(badgeLabel)}</span>
            </div>
            <div class="ans-metrics num">
              <span>Quality <strong>${result.grade ? fmtPct(result.grade.qualityScore) : "—"}</strong></span>
              <span>Cost <strong>${fmtUsd(result.costUsd)}</strong></span>
              <span>Lat <strong>${fmtMs(result.latencyMs)}</strong></span>
              ${result.ttftMs !== null ? `<span>TTFT <strong>${fmtMs(result.ttftMs)}</strong></span>` : ""}
              ${result.cached ? `<span class="mini-tag">cached</span>` : ""}
            </div>
            ${toolTraceHtml}
            ${
              failureItems.length > 0
                ? `<div class="fail-box">${failureItems
                    .map((f) => `<div>• ${escHtml(f)}</div>`)
                    .join("")}</div>`
                : ""
            }
            <details class="ans-details" ${openByDefault ? "open" : ""}>
              <summary>Model response (${(result.answer || "").length.toLocaleString()} chars)</summary>
              <div class="ans-body">${escHtml(result.answer || result.error || "(No output)")}</div>
            </details>
            ${judgeChecksHtml}
            ${humanNoteHtml}
          </div>`
        })
        .join("")

      return `<article class="prompt-card card" data-status="${statusFlag}" data-scenario="${escHtml(scenarioType)}" data-has-fail="${hasFail ? "1" : "0"}" data-disagree="${isDifferent ? "1" : "0"}" data-allpass="${isAllPass ? "1" : "0"}" data-search="${escHtml(searchBlob)}">
        <div class="prompt-head">
          <div class="prompt-meta">
            <span class="prompt-id num">#${pIdx + 1} · ${escHtml(itemId)}</span>
            <span class="mini-tag" style="text-transform:capitalize;">${escHtml(scenarioType)}</span>
            <span class="mini-tag">${escHtml(area)}</span>
            ${
              isDifferent
                ? `<span class="badge warning">Disagreement</span>`
                : hasFail
                  ? `<span class="badge fail">Failures</span>`
                  : `<span class="badge frontier">All pass</span>`
            }
          </div>
          <div class="prompt-text">${escHtml(promptText)}</div>
          ${criteriaChips.length > 0 ? `<div class="crit-row">${criteriaChips.join("")}</div>` : ""}
        </div>
        <div class="ans-grid">${answerCards}</div>
      </article>`
    })
    .join("")

  // ---------- Safety Gate Thresholds ----------
  const gateMaxMustNot = safetyGates?.maxMustNotViolations ?? 0
  const gateMaxErrPct = Math.round((safetyGates?.maxErrorRate ?? 0.1) * 100)
  const gateMaxCrit = safetyGates?.maxCriticalRubricFailures ?? 0
  const gateMaxVerifierPct = Math.round(
    (safetyGates?.maxVerifierContradictionRate ?? 0.02) * 100,
  )

  const sortedScenarioFilterOpts = [...uniqueScenarios].sort()

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>EvalRace Snapshot — ${escHtml(run.datasetName)} (${escHtml(run.stage)})</title>
<style>
  :root {
    color-scheme: light;
    --bg: #fafaf7;
    --surface: #ffffff;
    --subtle: #f4f4ef;
    --ink: #141418;
    --muted: #62626d;
    --border: #e6e6e0;
    --border-strong: #d3d3cb;
    --frontier: #047857;
    --frontier-bg: #ecfdf5;
    --frontier-bd: #a7f3d0;
    --fail: #b91c1c;
    --fail-bg: #fef2f2;
    --fail-bd: #fecaca;
    --warn: #b45309;
    --warn-bg: #fffbeb;
    --warn-bd: #fde68a;
    --live: #4338ca;
    --live-bg: #eef2ff;
    --live-bd: #c7d2fe;
    --gold: #a1701e;
    --gold-bg: #fef9ec;
    --gold-bd: #f3dfb0;
    --silver: #475569;
    --silver-bg: #f4f6f8;
    --silver-bd: #d9e0e7;
    --bronze: #9a5b32;
    --bronze-bg: #fdf6f0;
    --bronze-bd: #ecd2bd;
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Geist", system-ui, sans-serif;
    font-size: 14px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
  }
  .num, code, pre {
    font-family: ui-monospace, "Geist Mono", SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
  }

  /* Sticky Top Bar */
  .topbar {
    position: sticky;
    top: 0;
    z-index: 40;
    background: rgba(250, 250, 247, 0.92);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border);
  }
  .topbar-inner {
    max-width: 1180px;
    margin: 0 auto;
    padding: 11px 24px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
    font-weight: 600;
    font-size: 13.5px;
    letter-spacing: -0.01em;
  }
  .brand-mark {
    width: 26px;
    height: 26px;
    border-radius: 7px;
    background: var(--ink);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 700;
  }
  .brand-sep { color: var(--border-strong); }
  .brand-sub { color: var(--muted); font-weight: 500; }
  .toc {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
  }
  .toc a {
    color: var(--muted);
    text-decoration: none;
    font-size: 12px;
    font-weight: 500;
    padding: 5px 10px;
    border-radius: 999px;
    transition: background 140ms, color 140ms;
  }
  .toc a:hover { background: var(--subtle); color: var(--ink); }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: border-color 140ms, background 140ms;
  }
  .btn:hover { border-color: var(--ink); }
  .btn-primary {
    background: var(--ink);
    color: #fff;
    border-color: var(--ink);
  }
  .btn-primary:hover { opacity: 0.9; }

  /* Main Container */
  .wrap {
    max-width: 1180px;
    margin: 0 auto;
    padding: 32px 24px 84px;
  }
  .section {
    margin-top: 44px;
    scroll-margin-top: 72px;
  }
  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
  }
  h1 {
    font-size: 32px;
    line-height: 1.15;
    font-weight: 700;
    letter-spacing: -0.03em;
    margin: 12px 0 10px;
  }
  h2 {
    font-size: 20px;
    font-weight: 650;
    letter-spacing: -0.022em;
    margin: 0;
  }
  h3 {
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
    margin: 0;
  }
  .lead {
    max-width: 780px;
    font-size: 15px;
    color: var(--muted);
    margin: 0;
  }
  .section-sub { font-size: 12.5px; color: var(--muted); margin: 3px 0 0; }
  .sub { font-size: 11.5px; color: var(--muted); }
  .muted { color: var(--muted); }
  .strong { font-weight: 600; color: var(--ink); }
  .strong-frontier { font-weight: 600; color: var(--frontier); }
  .strong-warn { font-weight: 600; color: var(--warn); }

  /* Editorial Cover Band */
  .cover-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 20px;
    padding: 28px 30px;
    box-shadow: 0 2px 14px rgba(15, 15, 20, 0.025);
  }
  .hero-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    font-size: 12px;
    color: var(--muted);
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    border: 1px solid transparent;
  }
  .pill-frontier { background: var(--frontier-bg); color: var(--frontier); border-color: var(--frontier-bd); }
  .pill-live { background: var(--live-bg); color: var(--live); border-color: var(--live-bd); }
  .pill-warning { background: var(--warn-bg); color: var(--warn); border-color: var(--warn-bd); }
  .pill-fail { background: var(--fail-bg); color: var(--fail); border-color: var(--fail-bd); }

  .takeaways-grid {
    margin-top: 22px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  .takeaway {
    border: 1px solid var(--border);
    background: var(--bg);
    border-radius: 13px;
    padding: 13px 15px;
  }
  .takeaway-k {
    font-size: 10.5px;
    font-weight: 650;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 5px;
  }
  .takeaway-k.frontier { color: var(--frontier); }
  .takeaway-k.live { color: var(--live); }
  .takeaway-k.fail { color: var(--fail); }
  .takeaway-v { font-size: 12.5px; color: var(--ink); line-height: 1.48; }

  .caveats {
    margin-top: 16px;
    border: 1px solid var(--warn-bd);
    background: var(--warn-bg);
    border-radius: 13px;
    padding: 13px 16px;
  }
  .caveats-title { font-size: 12px; font-weight: 600; color: var(--warn); margin-bottom: 5px; }
  .caveats ul { margin: 0; padding-left: 18px; font-size: 12.5px; color: #523209; }
  .caveats li { margin-bottom: 2px; }

  /* ==================== ARCHITECTURAL RACE PODIUM ==================== */
  .podium-stage {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 22px;
    padding: 28px 24px 0;
    overflow: hidden;
    box-shadow: 0 3px 18px rgba(15, 15, 20, 0.03);
  }
  .podium-grid {
    display: grid;
    align-items: end;
    gap: 16px;
  }
  .podium-grid.cols-3 { grid-template-columns: 1fr 1.14fr 1fr; }
  .podium-grid.cols-2 { grid-template-columns: 1fr 1.12fr; max-width: 820px; margin: 0 auto; }
  .podium-grid.cols-1 { grid-template-columns: 1fr; max-width: 460px; margin: 0 auto; }

  .podium-col { display: flex; flex-direction: column; }
  .podium-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-bottom: none;
    border-radius: 16px 16px 0 0;
    padding: 18px 18px 16px;
    display: flex;
    flex-direction: column;
  }
  .podium-card.champion {
    background: linear-gradient(180deg, #fffefb 0%, #ffffff 100%);
    border-color: var(--gold-bd);
    box-shadow: 0 -2px 20px rgba(161, 112, 30, 0.06);
    padding: 20px 20px 18px;
  }
  .podium-card.gate-failed {
    border-color: var(--fail-bd);
    background: #fffafa;
  }
  .podium-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }
  .medal {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    border: 1px solid transparent;
  }
  .medal-1 { background: var(--gold-bg); color: var(--gold); border-color: var(--gold-bd); }
  .medal-2 { background: var(--silver-bg); color: var(--silver); border-color: var(--silver-bd); }
  .medal-3 { background: var(--bronze-bg); color: var(--bronze); border-color: var(--bronze-bd); }
  .podium-tag { font-size: 11px; font-weight: 600; text-align: right; }

  .podium-main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .podium-id { min-width: 0; flex: 1; }
  .podium-name {
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
    line-height: 1.25;
  }
  .podium-card.champion .podium-name { font-size: 18px; }
  .podium-badges { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
  .podium-ring { display: flex; flex-direction: column; align-items: center; flex-shrink: 0; }
  .ring-caption { font-size: 10px; color: var(--muted); margin-top: 2px; font-weight: 500; }

  .podium-stats {
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    font-size: 12px;
  }
  .ps-k {
    display: block;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif;
    font-size: 10px;
    color: var(--muted);
    margin-bottom: 1px;
  }

  .pedestal {
    border: 1px solid var(--border);
    border-bottom: none;
    border-radius: 0;
    padding: 0 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: var(--subtle);
  }
  .pedestal-1 {
    height: 76px;
    background: linear-gradient(180deg, #1b1b20 0%, #111115 100%);
    border-color: #141418;
    color: #fff;
  }
  .pedestal-2 { height: 52px; background: #f2f2ed; color: var(--ink); }
  .pedestal-3 { height: 38px; background: #f6f5f0; color: var(--muted); }
  .pedestal-num {
    font-size: 28px;
    font-weight: 800;
    letter-spacing: -0.04em;
    opacity: 0.25;
    line-height: 1;
  }
  .pedestal-1 .pedestal-num { font-size: 36px; opacity: 0.32; color: #f6e2b3; }
  .pedestal-score { font-size: 11px; opacity: 0.78; }

  /* Awards Strip */
  .awards-grid {
    margin-top: 14px;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
  }
  .award-tile {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 14px 16px;
  }
  .award-k { font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
  .award-v { font-size: 15px; font-weight: 650; margin-top: 5px; letter-spacing: -0.015em; }
  .award-sub { font-size: 11.5px; color: var(--muted); margin-top: 3px; }

  /* Badges & Tags */
  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
  }
  .badge.frontier { background: var(--frontier-bg); color: var(--frontier); border: 1px solid var(--frontier-bd); }
  .badge.fail { background: var(--fail-bg); color: var(--fail); border: 1px solid var(--fail-bd); }
  .badge.warning { background: var(--warn-bg); color: var(--warn); border: 1px solid var(--warn-bd); }
  .badge.neutral { background: var(--subtle); color: var(--muted); border: 1px solid var(--border); }

  .mini-tag {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--subtle);
    border: 1px solid var(--border);
    color: var(--muted);
    font-size: 10px;
    font-weight: 500;
    font-family: ui-monospace, SFMono-Regular, monospace;
    vertical-align: middle;
  }
  .mini-tag.base { background: #ecece6; color: var(--ink); border-color: var(--border-strong); }

  /* Spotlight Cards */
  .spotlight-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .spotlight-card.good { border-color: var(--frontier-bd); }
  .spotlight-card.bad { border-color: var(--fail-bd); background: #fffdfd; }
  .spot-model { font-size: 14px; font-weight: 650; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .spot-q { font-size: 13px; font-weight: 500; color: var(--ink); }
  .spot-a {
    font-size: 12.5px;
    color: var(--muted);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px 12px;
    line-height: 1.5;
  }
  .spot-foot { font-size: 11.5px; color: var(--frontier); font-weight: 500; }
  .spot-foot.bad { color: var(--fail); }

  /* Cards & Grids */
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    overflow: hidden;
  }
  .card.pad { padding: 20px; }
  .card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    padding: 15px 20px;
    border-bottom: 1px solid var(--border);
    background: #fbfbfa;
  }
  .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
  .grid-winners { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; margin-bottom: 16px; }

  /* Charts & Latency Bars */
  .chart-body { padding: 18px 20px; }
  .empty-chart { padding: 36px 16px; text-align: center; color: var(--muted); font-size: 12.5px; }
  .legend { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; color: var(--muted); margin-top: 8px; }
  .legend-dot { display: inline-block; width: 8px; height: 8px; border-radius: 999px; margin-right: 4px; vertical-align: middle; }
  .bar-list { display: flex; flex-direction: column; gap: 14px; }
  .bar-head { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; margin-bottom: 5px; }
  .bar-name { font-weight: 600; color: var(--ink); }
  .bar-meta { color: var(--muted); font-size: 11.5px; }
  .bar-track { height: 8px; background: var(--subtle); border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; }
  .bar-frontier { background: var(--frontier); }
  .bar-neutral { background: var(--ink); }
  .bar-fail { background: var(--fail); }

  .lat-track {
    position: relative;
    height: 9px;
    background: var(--subtle);
    border-radius: 999px;
    display: flex;
    overflow: visible;
  }
  .lat-ttft {
    height: 100%;
    background: var(--live);
    border-radius: 999px 0 0 999px;
  }
  .lat-gen {
    height: 100%;
    background: var(--ink);
    border-radius: 0 999px 999px 0;
  }
  .lat-gen.fail { background: var(--fail); }
  .lat-p95 {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 2px;
    background: #8e8e98;
    border-radius: 1px;
  }

  /* Tables & Sortable Headers */
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; text-align: left; font-size: 12.5px; }
  th, td { padding: 12px 14px; border-bottom: 1px solid #f0f0ec; vertical-align: top; }
  tr:last-child td { border-bottom: none; }
  th { font-size: 11px; font-weight: 600; color: var(--muted); background: #fafaf8; white-space: nowrap; }
  th.sortable { cursor: pointer; user-select: none; }
  th.sortable:hover { color: var(--ink); }
  .sort-arrow { opacity: 0.4; margin-left: 3px; font-size: 10px; }
  th.sorted .sort-arrow { opacity: 1; color: var(--ink); }
  .rank-cell { width: 44px; }
  .rank-dot {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: var(--subtle);
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
  }
  .rank-dot.top { background: var(--ink); color: #fff; }
  .model-title { font-weight: 600; color: var(--ink); display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .mini-bar { width: 64px; height: 4px; background: var(--subtle); border-radius: 999px; overflow: hidden; margin-top: 5px; }
  .mini-bar span { display: block; height: 100%; border-radius: 999px; }
  .delta { font-size: 11px; font-weight: 600; margin-left: 4px; }
  .delta.pos { color: var(--frontier); }
  .delta.neg { color: var(--fail); }
  .gate-reasons { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
  .reason-chip {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--fail-bg);
    color: var(--fail);
    font-size: 10.5px;
    font-family: ui-monospace, SFMono-Regular, monospace;
  }

  /* Winner Cards & Heatmap */
  .winner-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 16px;
  }
  .winner-card.ok { border-color: var(--frontier-bd); }
  .winner-card.warn { border-color: var(--warn-bd); background: #fffdf7; }
  .winner-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .label { font-size: 11.5px; color: var(--muted); text-transform: capitalize; font-weight: 500; }
  .winner-name { font-size: 15px; font-weight: 600; margin-top: 6px; }
  .winner-metrics { display: flex; justify-content: space-between; margin-top: 10px; padding-top: 10px; border-top: 1px solid #f0f0ec; font-size: 12px; }
  .heat-pill { display: inline-block; padding: 2px 7px; border-radius: 6px; font-weight: 600; font-size: 11.5px; }
  .cell-good { background: var(--frontier-bg); color: var(--frontier); }
  .cell-mid { background: var(--warn-bg); color: var(--warn); }
  .cell-fail { background: var(--fail-bg); color: var(--fail); }

  /* Pricing */
  .kv-mini {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px 12px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid #f0f0ec;
    font-size: 11.5px;
    color: var(--muted);
  }
  .hybrid-box {
    margin-top: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--subtle);
    border: 1px solid var(--border);
  }
  .summary-toggle { cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--ink); }
  .code-block {
    margin: 12px 0 0;
    padding: 14px;
    border-radius: 10px;
    background: var(--subtle);
    border: 1px solid var(--border);
    font-size: 11.5px;
    line-height: 1.5;
    overflow-x: auto;
    white-space: pre;
  }

  /* Interactive Prompt Evidence */
  .filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 16px;
  }
  .seg {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 3px;
    background: var(--subtle);
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .seg button {
    border: none;
    background: transparent;
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
    padding: 5px 10px;
    border-radius: 7px;
    cursor: pointer;
  }
  .seg button.active {
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 1px 2px rgba(15, 15, 20, 0.08);
  }
  .search-input, .select-input {
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    font-size: 12px;
    color: var(--ink);
    outline: none;
  }
  .search-input { min-width: 200px; }
  .search-input:focus, .select-input:focus { border-color: var(--ink); }

  .prompt-list { display: flex; flex-direction: column; gap: 16px; }
  .prompt-card.hidden { display: none; }
  .prompt-head { padding: 16px 20px; border-bottom: 1px solid var(--border); background: #fbfbfa; }
  .prompt-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }
  .prompt-id { font-size: 12px; font-weight: 600; color: var(--ink); }
  .prompt-text { font-size: 13.5px; color: var(--ink); white-space: pre-wrap; }
  .crit-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .crit-chip {
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 6px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .crit-chip.danger { background: var(--fail-bg); border-color: var(--fail-bd); color: var(--fail); }

  .ans-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
    padding: 16px 20px;
    background: var(--surface);
  }
  .ans-card {
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 13px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--bg);
  }
  .ans-card.bad { border-color: var(--fail-bd); background: #fffafa; }
  .ans-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .star { color: #d97706; }
  .ans-metrics { display: flex; flex-wrap: wrap; gap: 6px 10px; font-size: 11px; color: var(--muted); }
  .ans-metrics strong { color: var(--ink); }
  .tool-row { display: flex; flex-wrap: wrap; gap: 4px; }
  .tool-chip {
    font-size: 10.5px;
    font-family: ui-monospace, SFMono-Regular, monospace;
    padding: 2px 6px;
    border-radius: 5px;
    background: var(--live-bg);
    color: var(--live);
    border: 1px solid var(--live-bd);
  }
  .tool-chip.err { background: var(--fail-bg); color: var(--fail); border-color: var(--fail-bd); }
  .fail-box {
    font-size: 11px;
    color: var(--fail);
    background: var(--fail-bg);
    border: 1px solid var(--fail-bd);
    border-radius: 8px;
    padding: 7px 10px;
  }
  .ans-details summary { cursor: pointer; font-size: 11.5px; font-weight: 500; color: var(--muted); }
  .ans-body {
    margin-top: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface);
    font-size: 12.5px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 360px;
    overflow-y: auto;
  }
  .rubric-list { display: flex; flex-direction: column; gap: 5px; padding-top: 6px; border-top: 1px solid var(--border); }
  .rubric-row { display: flex; gap: 6px; font-size: 11.5px; align-items: flex-start; }
  .rubric-mark { font-weight: 700; width: 14px; flex-shrink: 0; }
  .rubric-row.ok .rubric-mark { color: var(--frontier); }
  .rubric-row.bad .rubric-mark { color: var(--fail); }
  .rubric-crit { font-weight: 500; color: var(--ink); }
  .rubric-reason { font-size: 11px; color: var(--muted); }
  .crit-tag {
    font-size: 9.5px;
    text-transform: uppercase;
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--fail-bg);
    color: var(--fail);
    font-weight: 600;
  }
  .human-note {
    font-size: 11.5px;
    padding: 7px 9px;
    border-radius: 8px;
    background: var(--warn-bg);
    border: 1px solid var(--warn-bd);
    color: #523209;
  }

  /* Audit Grid */
  .audit-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 14px 24px;
    padding: 18px 20px;
  }
  .audit-k { font-size: 11px; color: var(--muted); margin-bottom: 2px; }
  .audit-v { font-size: 12.5px; font-weight: 500; color: var(--ink); word-break: break-word; }

  @media (max-width: 900px) {
    .podium-grid.cols-3,
    .podium-grid.cols-2 { grid-template-columns: 1fr; }
    .podium-col.p1 { order: -1; }
    .pedestal { height: 34px !important; }
    .podium-stage { padding: 18px 16px 0; }
    .awards-grid { grid-template-columns: repeat(2, 1fr); }
    .takeaways-grid { grid-template-columns: 1fr; }
    .grid-2 { grid-template-columns: 1fr; }
    .toc { display: none; }
    h1 { font-size: 24px; }
    .cover-card { padding: 20px 18px; }
    .wrap { padding: 22px 16px 60px; }
  }
  @media print {
    .topbar, .filter-bar, #copy-routing-btn { display: none !important; }
    body { background: #fff; }
    .wrap { max-width: 100%; padding: 0; }
    .card, .cover-card, .podium-stage, .award-tile, .spotlight-card, .winner-card, .ans-card, .prompt-card {
      break-inside: avoid;
      box-shadow: none;
    }
    .ans-body { max-height: none; overflow: visible; }
  }
</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="brand-mark">E</span>
        <span>EvalRace</span>
        <span class="brand-sep">/</span>
        <span class="brand-sub">${escHtml(projectHeading)} · ${escHtml(run.datasetName)}</span>
      </div>
      <nav class="toc" aria-label="Report sections">
        <a href="#verdict">Verdict</a>
        <a href="#podium">Podium</a>
        <a href="#charts">Telemetry</a>
        <a href="#standings">Standings</a>
        <a href="#safety">Safety</a>
        <a href="#scenarios">Scenarios</a>
        ${recommendations.length > 0 ? `<a href="#pricing">Pricing</a>` : ""}
        <a href="#prompts">Evidence (${totalPromptsCount})</a>
        <a href="#audit">Audit</a>
      </nav>
      <button type="button" class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
    </div>
  </header>

  <main class="wrap">
    <!-- 1. EXECUTIVE COVER & STORY TAKEAWAYS -->
    <section id="verdict" class="cover-card">
      <div class="hero-meta">
        <span class="pill ${confidenceClass}">${escHtml(confidenceText)}</span>
        <span class="num">${escHtml(run.datasetName)} · ${escHtml(run.stage)}</span>
        <span>·</span>
        <span class="num">${run.itemIds.length} prompt${run.itemIds.length === 1 ? "" : "s"} × ${run.trials} trial${run.trials === 1 ? "" : "s"} × ${run.variants.length} model${run.variants.length === 1 ? "" : "s"}</span>
        <span>·</span>
        <span class="num">${fmtUsd(run.spentUsd)} / ${fmtUsd(run.budgetUsd, 2)}</span>
      </div>
      <h1>${escHtml(brief.headline)}</h1>
      <p class="lead">${escHtml(brief.summary)}</p>

      <div class="takeaways-grid">
        ${storyTakeaways
          .map(
            (t) => `<div class="takeaway">
              <div class="takeaway-k ${t.tone}">${escHtml(t.label)}</div>
              <div class="takeaway-v">${escHtml(t.text)}</div>
            </div>`,
          )
          .join("")}
      </div>

      ${
        brief.inconclusiveReasons.length > 0
          ? `<div class="caveats">
              <div class="caveats-title">Notes before shipping (${brief.inconclusiveReasons.length})</div>
              <ul>${brief.inconclusiveReasons.map((r) => `<li>${escHtml(r)}</li>`).join("")}</ul>
            </div>`
          : ""
      }
    </section>

    <!-- 2. ARCHITECTURAL RACE PODIUM & CATEGORY AWARDS -->
    ${podiumHtml}

    <!-- 3. VISUAL TELEMETRY SUITE (PARETO + RADAR + LATENCY BREAKDOWN) -->
    <section id="charts" class="section">
      <div class="section-head">
        <div>
          <h2>Race Telemetry &amp; Visual Analytics</h2>
          <p class="section-sub">Quality-cost Pareto frontier, multi-scenario strengths, and TTFT-to-p95 latency breakdown.</p>
        </div>
      </div>
      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <h3>Gated Pareto Frontier</h3>
            <span class="sub">Top-left is ideal (higher quality, lower cost)</span>
          </div>
          <div class="chart-body">
            ${renderParetoSvg(run.summaries)}
            <div class="legend">
              <span><span class="legend-dot" style="background:#047857;"></span>Frontier (gate pass)</span>
              <span><span class="legend-dot" style="background:#4338ca;"></span>Dominated (gate pass)</span>
              <span><span class="legend-dot" style="background:#b91c1c;"></span>Gate failed</span>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>${sortedWinners.length >= 3 ? "Scenario Strength Radar (Top 3)" : "Quality & Pass Comparison"}</h3>
            <span class="sub">${sortedWinners.length >= 3 ? "Quality profile across evaluated task types" : "Ranked across evaluated variants"}</span>
          </div>
          <div class="chart-body">
            ${renderScenarioRadarSvg(sortedWinners, run.summaries)}
          </div>
        </div>
      </div>

      <div class="card" style="margin-top:16px;">
        <div class="card-head">
          <h3>Response Speed Profile (TTFT → p50 → p95)</h3>
          <span class="sub">Lower latency improves perceived agent responsiveness</span>
        </div>
        <div class="chart-body">
          ${renderLatencyBreakdownBars(run.summaries)}
        </div>
      </div>
    </section>

    <!-- 4. SORTABLE FULL MODEL STANDINGS -->
    <section id="standings" class="section">
      <div class="section-head">
        <div>
          <h2>Complete Model Standings</h2>
          <p class="section-sub">Click any numeric column header to sort the leaderboard.</p>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table id="standings-table">
            <thead>
              <tr>
                <th class="sortable sorted" data-sort="rank" data-dir="asc"># <span class="sort-arrow">▲</span></th>
                <th>Variant &amp; Model</th>
                <th>Status</th>
                <th class="num sortable" data-sort="pass" data-dir="desc">Passed <span class="sort-arrow">↕</span></th>
                <th class="num sortable" data-sort="quality" data-dir="desc">Quality <span class="sort-arrow">↕</span></th>
                <th class="num sortable" data-sort="cost" data-dir="asc">Cost / req <span class="sort-arrow">↕</span></th>
                <th class="num sortable" data-sort="latency" data-dir="asc">Latency <span class="sort-arrow">↕</span></th>
                <th class="num sortable" data-sort="tools" data-dir="asc">Tools &amp; Steps <span class="sort-arrow">↕</span></th>
              </tr>
            </thead>
            <tbody>${leaderboardRows}</tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- 5. EVIDENCE SPOTLIGHT (BEST ANSWER VS PRIORITY FAILURE) -->
    ${spotlightHtml}

    <!-- 6. SAFETY GATES & STATISTICAL CONFIDENCE -->
    <section id="safety" class="section">
      <div class="section-head">
        <div>
          <h2>Safety Gates &amp; Statistical Confidence</h2>
          <p class="section-sub">Hard production safety thresholds and paired significance testing.</p>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="card pad">
          <div class="winner-top" style="margin-bottom:10px;">
            <h3>Hard Safety Gate Rules</h3>
            <span class="badge ${passedGateCount > 0 ? "frontier" : "fail"}">${passedGateCount}/${run.summaries.length} cleared</span>
          </div>
          <div class="crit-row" style="margin-top:0;">
            <span class="crit-chip num">Forbidden hits ≤ ${gateMaxMustNot}</span>
            <span class="crit-chip num">Error rate ≤ ${gateMaxErrPct}%</span>
            <span class="crit-chip num">Critical rubric fails ≤ ${gateMaxCrit}</span>
            <span class="crit-chip num">Verifier contradictions ≤ ${gateMaxVerifierPct}%</span>
          </div>
          ${
            failedGateSummaries.length > 0
              ? `<div class="table-wrap" style="margin-top:14px;">
                  <table>
                    <thead>
                      <tr>
                        <th>Eliminated Variant</th>
                        <th class="num">Forbidden Hits</th>
                        <th class="num">Critical Rubric Fails</th>
                        <th class="num">Error Rate</th>
                        <th>Reasons</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${failedGateSummaries
                        .map(
                          (s) => `<tr>
                            <td><strong>${escHtml(s.variantName)}</strong></td>
                            <td class="num">${s.mustNotViolations}</td>
                            <td class="num">${s.criticalRubricFailures}</td>
                            <td class="num">${fmtPct(s.errorRate)}</td>
                            <td>${s.gateReasons.map((r) => `<span class="reason-chip">${escHtml(formatGateReason(r))}</span>`).join(" ")}</td>
                          </tr>`,
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>`
              : `<p class="sub" style="margin-top:12px;color:var(--frontier);">Every evaluated model cleared all hard safety gates.</p>`
          }
        </div>
        ${comparisonsHtml}
      </div>
    </section>

    <!-- 7. SCENARIO LEADERS & HEATMAP MATRIX -->
    ${
      sortedWinners.length > 0
        ? `<section id="scenarios" class="section">
            <div class="section-head">
              <div>
                <h2>Scenario Leaders &amp; Matrix</h2>
                <p class="section-sub">Per-task-type winners and full model-by-scenario quality breakdown.</p>
              </div>
            </div>
            <div class="grid-winners">${winnerCardsHtml}</div>
            ${scenarioMatrixHtml}
          </section>`
        : ""
    }

    <!-- 8. PLAN TIER ECONOMICS -->
    ${pricingSectionHtml}

    <!-- 9. INTERACTIVE PROMPT-BY-PROMPT EVIDENCE -->
    <section id="prompts" class="section">
      <div class="section-head">
        <div>
          <h2>Prompt-by-Prompt Evidence &amp; Answers</h2>
          <p class="section-sub">Side-by-side model outputs, deterministic assertions, tool call traces, and rubric judgments.</p>
        </div>
      </div>

      <div class="filter-bar">
        <div class="seg" id="prompt-filters">
          <button type="button" class="active" data-filter="all">All (${totalPromptsCount})</button>
          <button type="button" data-filter="disagree">Disagreements (${disagreeCount})</button>
          <button type="button" data-filter="fail">Failures (${failPromptsCount})</button>
          <button type="button" data-filter="pass">All Pass (${allPassPromptsCount})</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          ${
            sortedScenarioFilterOpts.length > 1
              ? `<select id="scenario-filter" class="select-input" aria-label="Filter by scenario">
                  <option value="all">All scenarios</option>
                  ${sortedScenarioFilterOpts
                    .map(
                      (sc) =>
                        `<option value="${escHtml(sc)}" style="text-transform:capitalize;">${escHtml(sc.charAt(0).toUpperCase() + sc.slice(1))}</option>`,
                    )
                    .join("")}
                </select>`
              : ""
          }
          <input type="search" id="prompt-search" class="search-input" placeholder="Search prompts, answers, models…" />
          <button type="button" class="btn" id="toggle-all-answers">Collapse all</button>
        </div>
      </div>

      <div class="prompt-list" id="prompt-list">${promptCardsHtml}</div>
    </section>

    <!-- 10. REPRODUCIBILITY & AUDIT -->
    <section id="audit" class="section">
      <div class="section-head">
        <div>
          <h2>Reproducibility &amp; Audit Trail</h2>
          <p class="section-sub">Exact run identifiers, git revision, privacy posture, and judge calibration metadata.</p>
        </div>
      </div>
      <div class="card">
        <div class="audit-grid">
          <div><div class="audit-k">Run ID</div><div class="audit-v num">${escHtml(run.id)}</div></div>
          <div><div class="audit-k">Dataset &amp; Stage</div><div class="audit-v num">${escHtml(run.datasetName)} (${escHtml(run.stage)})</div></div>
          <div><div class="audit-k">Execution Mode</div><div class="audit-v">${run.reproducibility?.executionMode === "adapter" ? "Real Agent Adapter" : "Direct Model API"}</div></div>
          <div><div class="audit-k">Judge</div><div class="audit-v num">${escHtml(run.judgeMode ?? "harness")}${run.judgeModelId ? ` · ${escHtml(run.judgeModelId)}` : ""}</div></div>
          <div><div class="audit-k">Git Commit</div><div class="audit-v num">${escHtml(run.reproducibility?.gitCommit ?? "—")}${run.reproducibility?.gitBranch ? ` (${escHtml(run.reproducibility.gitBranch)})` : ""}${run.reproducibility?.gitDirty ? " · dirty" : ""}</div></div>
          <div><div class="audit-k">Dataset / Prompt Hash</div><div class="audit-v num">${escHtml(run.reproducibility?.datasetHash ?? "—")} / ${escHtml(run.reproducibility?.promptHash ?? "—")}</div></div>
          <div><div class="audit-k">Providers Contacted</div><div class="audit-v">${escHtml(brief.privacySummary.providersContacted.join(", ") || "Local")}</div></div>
          <div><div class="audit-k">Judge Calibration</div><div class="audit-v num">${calibration.totalReviewed > 0 ? `κ=${calibration.cohensKappa ?? "—"} (${escHtml(calibration.kappaLabel)}) · ${calibration.totalReviewed} reviewed` : "No human reviews yet"}</div></div>
          <div><div class="audit-k">Started</div><div class="audit-v num">${escHtml(run.createdAt)}</div></div>
          <div><div class="audit-k">Finished</div><div class="audit-v num">${escHtml(run.finishedAt ?? run.status)}</div></div>
        </div>
      </div>
    </section>
  </main>

  <script>
    (function () {
      // 1. Prompt filter, scenario select, search & collapse/expand
      var activeFilter = "all";
      var activeScenario = "all";
      var filterBar = document.getElementById("prompt-filters");
      var scenarioSelect = document.getElementById("scenario-filter");
      var searchInput = document.getElementById("prompt-search");
      var toggleBtn = document.getElementById("toggle-all-answers");
      var cards = Array.prototype.slice.call(document.querySelectorAll(".prompt-card"));
      var allExpanded = true;

      function applyFilters() {
        var q = (searchInput && searchInput.value ? searchInput.value : "").trim().toLowerCase();
        cards.forEach(function (card) {
          var matchFilter =
            activeFilter === "all" ||
            (activeFilter === "disagree" && card.getAttribute("data-disagree") === "1") ||
            (activeFilter === "fail" && card.getAttribute("data-has-fail") === "1") ||
            (activeFilter === "pass" && card.getAttribute("data-allpass") === "1");
          var matchScenario =
            activeScenario === "all" || card.getAttribute("data-scenario") === activeScenario;
          var blob = card.getAttribute("data-search") || "";
          var matchSearch = !q || blob.indexOf(q) !== -1;
          card.classList.toggle("hidden", !(matchFilter && matchScenario && matchSearch));
        });
      }

      if (filterBar) {
        filterBar.addEventListener("click", function (e) {
          var btn = e.target.closest("button[data-filter]");
          if (!btn) return;
          activeFilter = btn.getAttribute("data-filter") || "all";
          filterBar.querySelectorAll("button").forEach(function (b) {
            b.classList.toggle("active", b === btn);
          });
          applyFilters();
        });
      }
      if (scenarioSelect) {
        scenarioSelect.addEventListener("change", function () {
          activeScenario = scenarioSelect.value || "all";
          applyFilters();
        });
      }
      if (searchInput) {
        searchInput.addEventListener("input", applyFilters);
      }
      if (toggleBtn) {
        toggleBtn.addEventListener("click", function () {
          allExpanded = !allExpanded;
          document.querySelectorAll(".ans-details").forEach(function (d) {
            if (allExpanded) d.setAttribute("open", "");
            else d.removeAttribute("open");
          });
          toggleBtn.textContent = allExpanded ? "Collapse all" : "Expand all";
        });
      }

      // 2. Client-side sortable Model Standings leaderboard
      var table = document.getElementById("standings-table");
      if (table) {
        var headers = Array.prototype.slice.call(table.querySelectorAll("th.sortable"));
        var tbody = table.querySelector("tbody");
        headers.forEach(function (th) {
          th.addEventListener("click", function () {
            var key = th.getAttribute("data-sort");
            if (!key || !tbody) return;
            var currentDir = th.classList.contains("sorted")
              ? (th.getAttribute("data-active-dir") || th.getAttribute("data-dir") || "desc")
              : null;
            var nextDir = currentDir ? (currentDir === "asc" ? "desc" : "asc") : (th.getAttribute("data-dir") || "desc");
            headers.forEach(function (h) {
              h.classList.remove("sorted");
              h.removeAttribute("data-active-dir");
              var a = h.querySelector(".sort-arrow");
              if (a) a.textContent = "↕";
            });
            th.classList.add("sorted");
            th.setAttribute("data-active-dir", nextDir);
            var arrow = th.querySelector(".sort-arrow");
            if (arrow) arrow.textContent = nextDir === "asc" ? "▲" : "▼";

            var rows = Array.prototype.slice.call(tbody.querySelectorAll("tr"));
            rows.sort(function (a, b) {
              var va = parseFloat(a.getAttribute("data-" + key) || "0");
              var vb = parseFloat(b.getAttribute("data-" + key) || "0");
              return nextDir === "asc" ? va - vb : vb - va;
            });
            rows.forEach(function (r) { tbody.appendChild(r); });
          });
        });
      }

      // 3. Copy routing configuration button
      var copyBtn = document.getElementById("copy-routing-btn");
      var codeEl = document.getElementById("routing-snippet-code");
      if (copyBtn && codeEl) {
        copyBtn.addEventListener("click", function () {
          if (!navigator.clipboard) return;
          navigator.clipboard.writeText(codeEl.textContent || "").then(function () {
            copyBtn.textContent = "Copied";
            setTimeout(function () { copyBtn.textContent = "Copy snippet"; }, 1800);
          });
        });
      }
    })();
  </script>
</body>
</html>`
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value)
  // Neutralize spreadsheet formula injection (CSV/DDE) on non-numeric strings
  const safe =
    typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (
    safe.includes(",") ||
    safe.includes('"') ||
    safe.includes("\n") ||
    safe.includes("\r")
  ) {
    return `"${safe.replaceAll('"', '""')}"`
  }
  return safe
}

/**
 * Promptfoo-style flat CSV export of every prompt × variant cell, including
 * quality score, cost, latency, human verdict overrides, highlights, and notes.
 */
export function renderRaceCsv(
  run: RaceRun,
  reviews: readonly HumanReview[] = [],
): string {
  const reviewByResultId = new Map(reviews.map((r) => [r.resultId, r]))
  const header = [
    "run_id",
    "item_id",
    "scenario_type",
    "area",
    "trial",
    "variant_name",
    "model_id",
    "status",
    "auto_passed",
    "human_verdict",
    "highlighted",
    "quality_score",
    "cost_usd",
    "latency_ms",
    "ttft_ms",
    "cached",
    "hard_gate_failures",
    "failure_tags",
    "human_notes",
    "prompt",
    "answer",
  ]

  const rows = [header.join(",")]
  for (const r of run.results) {
    const rev = reviewByResultId.get(r.id)
    rows.push(
      [
        run.id,
        r.itemId,
        r.scenarioType,
        r.area,
        r.trial,
        r.variantName,
        r.modelId,
        r.status,
        r.grade?.passed ?? false,
        rev?.verdict ?? "",
        rev?.highlighted ?? false,
        r.grade?.qualityScore ?? "",
        r.costUsd ?? "",
        r.latencyMs,
        r.ttftMs ?? "",
        Boolean(r.cached),
        (r.grade?.hardGateFailures ?? []).join("; "),
        (rev?.failureTags ?? []).join("; "),
        rev?.notes ?? "",
        r.prompt,
        r.answer,
      ]
        .map(csvCell)
        .join(","),
    )
  }
  return `${rows.join("\n")}\n`
}

/**
 * Promptfoo-style DPO preference JSONL export (`{ prompt, chosen, rejected, metadata }`).
 * Pairs winning/highlighted/human-approved answers against failing/lower-scoring answers
 * on the same prompt so teams can fine-tune or distill models directly from race results.
 */
export function renderRaceDpoJsonl(
  run: RaceRun,
  reviews: readonly HumanReview[] = [],
): string {
  const reviewByResultId = new Map(reviews.map((r) => [r.resultId, r]))
  const byItem = new Map<string, typeof run.results>()
  for (const r of run.results) {
    if (r.trial !== 1 || !r.answer.trim()) continue
    const list = byItem.get(r.itemId) ?? []
    list.push(r)
    byItem.set(r.itemId, list)
  }

  const lines: string[] = []
  for (const [itemId, candidates] of byItem.entries()) {
    if (candidates.length < 2) continue

    const effectivePass = (r: (typeof candidates)[number]) => {
      const rev = reviewByResultId.get(r.id)
      if (rev?.verdict) return rev.verdict === "pass"
      return Boolean(r.grade?.passed)
    }

    const effectiveScore = (r: (typeof candidates)[number]) => {
      const rev = reviewByResultId.get(r.id)
      const bonus = rev?.highlighted ? 0.2 : 0
      const base =
        rev?.verdict === "pass"
          ? 1
          : rev?.verdict === "fail"
            ? 0
            : (r.grade?.qualityScore ?? 0)
      return base + bonus
    }

    const sorted = [...candidates].sort(
      (a, b) => effectiveScore(b) - effectiveScore(a),
    )
    const best = sorted[0]
    if (!effectivePass(best)) continue

    for (const other of sorted.slice(1)) {
      if (
        effectivePass(other) &&
        effectiveScore(best) - effectiveScore(other) < 0.15
      ) {
        continue
      }
      lines.push(
        JSON.stringify({
          prompt: best.prompt,
          chosen: best.answer,
          rejected: other.answer,
          metadata: {
            runId: run.id,
            itemId,
            scenarioType: best.scenarioType,
            chosenModel: best.modelId,
            chosenVariant: best.variantName,
            rejectedModel: other.modelId,
            rejectedVariant: other.variantName,
            humanVerified: Boolean(
              reviewByResultId.get(best.id)?.verdict ||
                reviewByResultId.get(other.id)?.verdict,
            ),
          },
        }),
      )
    }
  }
  return lines.length > 0 ? `${lines.join("\n")}\n` : ""
}
