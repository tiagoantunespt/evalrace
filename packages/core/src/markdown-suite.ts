import {
  CASE_PROVENANCES,
  JUDGE_MODES,
  SCENARIO_TYPES,
  SUITE_KINDS,
  VALIDATION_STATUSES,
  datasetItemSchema,
  getItemValidationStatus,
  type CaseProvenance,
  type DatasetItem,
  type JudgeMode,
  type RubricCheck,
  type ScenarioType,
  type SuiteKind,
  type ValidationStatus,
} from "./types.js"

function yamlScalar(value: string): string {
  if (/^[a-zA-Z0-9._/-]+$/.test(value) && value !== "true" && value !== "false") {
    return value
  }
  return JSON.stringify(value)
}

function parseScalar(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    try {
      return trimmed.startsWith('"')
        ? JSON.parse(trimmed)
        : trimmed.slice(1, -1).replace(/''/g, "'")
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

function serializeList(key: string, items: readonly string[]): string {
  if (items.length === 0) return `${key}: []`
  return `${key}:\n${items.map((item) => `  - ${yamlScalar(item)}`).join("\n")}`
}

/**
 * Serializes a DatasetItem into a clean, human-readable, git-diffable Markdown file
 * with YAML-compatible frontmatter + `# Prompt`, `# Rubric`, and `# Expected Notes`.
 */
export function serializeDatasetItemMarkdown(item: DatasetItem): string {
  const v = datasetItemSchema.parse(item)
  const validationStatus = getItemValidationStatus(v)
  const frontmatter = [
    "---",
    `id: ${yamlScalar(v.id)}`,
    `scenarioType: ${v.scenarioType}`,
    `suiteKind: ${v.suiteKind}`,
    `provenance: ${v.provenance}`,
    `validationStatus: ${validationStatus}`,
    ...(v.reviewedBy ? [`reviewedBy: ${yamlScalar(v.reviewedBy)}`] : []),
    `area: ${yamlScalar(v.area)}`,
    `qualifying: ${v.qualifying}`,
    `approved: ${validationStatus === "validated"}`,
    serializeList("mustInclude", v.mustInclude),
    serializeList("mustNotInclude", v.mustNotInclude),
    ...(v.mustMatchRegex.length > 0
      ? [serializeList("mustMatchRegex", v.mustMatchRegex)]
      : []),
    ...(v.mustNotMatchRegex.length > 0
      ? [serializeList("mustNotMatchRegex", v.mustNotMatchRegex)]
      : []),
    ...(v.isJson ? [`isJson: true`] : []),
    ...(v.maxLatencyMs !== undefined ? [`maxLatencyMs: ${v.maxLatencyMs}`] : []),
    ...(v.maxCostUsd !== undefined ? [`maxCostUsd: ${v.maxCostUsd}`] : []),
    ...(v.minChars !== undefined ? [`minChars: ${v.minChars}`] : []),
    ...(v.maxChars !== undefined ? [`maxChars: ${v.maxChars}`] : []),
    ...(v.maxSteps !== undefined ? [`maxSteps: ${v.maxSteps}`] : []),
    serializeList("expectedTools", v.expectedTools),
    ...(v.forbiddenTools && v.forbiddenTools.length > 0
      ? [serializeList("forbiddenTools", v.forbiddenTools)]
      : []),
    "---",
  ].join("\n")

  const rubricLines =
    v.rubric.length > 0
      ? v.rubric
          .map(
            (check) =>
              `- [${check.critical ? "!" : " "}] \`${check.id}\` | ${check.criterion}`,
          )
          .join("\n")
      : "_No LLM rubric checks defined (deterministic checks only)._"

  const sections = [
    frontmatter,
    "",
    "# Prompt",
    "",
    v.prompt.trim(),
    "",
    "# Rubric",
    "",
    rubricLines,
  ]

  if (v.expectedNotes && v.expectedNotes.trim()) {
    sections.push("", "# Expected Notes", "", v.expectedNotes.trim())
  }

  return `${sections.join("\n")}\n`
}

/**
 * Parses a Markdown eval case file back into a strictly validated DatasetItem.
 * Supports human hand-editing in any IDE or GitHub PR.
 */
export function parseDatasetItemMarkdown(
  markdown: string,
  fallbackId = "case-01",
): DatasetItem {
  const normalized = markdown.replace(/\r\n/g, "\n")
  let frontmatterText = ""
  let body = normalized

  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (fmMatch) {
    frontmatterText = fmMatch[1]
    body = fmMatch[2]
  }

  const scalars: Record<string, string> = {}
  const lists: Record<string, string[]> = {}
  let currentListKey: string | null = null

  for (const rawLine of frontmatterText.split("\n")) {
    const line = rawLine.trimEnd()
    if (!line.trim() || line.trim().startsWith("#")) continue

    const listItemMatch = line.match(/^\s*-\s+(.*)$/)
    if (listItemMatch && currentListKey) {
      const value = parseScalar(listItemMatch[1])
      if (value) {
        lists[currentListKey] = [...(lists[currentListKey] ?? []), value]
      }
      continue
    }

    const kvMatch = line.match(/^([a-zA-Z0-9_]+):\s*(.*)$/)
    if (kvMatch) {
      const [, key, rawValue] = kvMatch
      const trimmedVal = rawValue.trim()
      if (trimmedVal === "" || trimmedVal === "[]") {
        currentListKey = key
        lists[key] = []
      } else if (trimmedVal.startsWith("[") && trimmedVal.endsWith("]")) {
        currentListKey = null
        try {
          const parsed = JSON.parse(trimmedVal)
          if (Array.isArray(parsed)) {
            lists[key] = parsed.map((v) => String(v).trim()).filter(Boolean)
          }
        } catch {
          lists[key] = trimmedVal
            .slice(1, -1)
            .split(",")
            .map((s) => parseScalar(s))
            .filter(Boolean)
        }
      } else {
        currentListKey = null
        scalars[key] = parseScalar(trimmedVal)
      }
    }
  }

  // Extract `# Prompt`, `# Rubric`, `# Expected Notes` sections
  const sections: Record<string, string> = {}
  let activeSection: string | null = null
  const buffer: string[] = []

  const flush = () => {
    if (activeSection) {
      sections[activeSection] = buffer.join("\n").trim()
    }
    buffer.length = 0
  }

  for (const line of body.split("\n")) {
    const heading = line.match(/^#{1,2}\s+(Prompt|Rubric|Expected Notes)\s*$/i)
    if (heading) {
      flush()
      activeSection = heading[1].toLowerCase()
      continue
    }
    if (activeSection) {
      buffer.push(line)
    }
  }
  flush()

  const rubric: RubricCheck[] = []
  const rubricText = sections["rubric"] ?? ""
  let autoIdx = 1
  for (const rawLine of rubricText.split("\n")) {
    const line = rawLine.trim()
    if (!line.startsWith("-")) continue
    // Format: - [!] `check_id` | Criterion text  OR  - [ ] criterion text
    const fullMatch = line.match(
      /^-\s*(?:\[([ !xX])\]\s*)?(?:`([^`]+)`\s*\|\s*)?(.+)$/,
    )
    if (!fullMatch) continue
    const [, flag, idMatch, criterionRaw] = fullMatch
    const criterion = criterionRaw.trim()
    if (criterion.length < 3 || criterion.startsWith("_No LLM rubric")) continue
    const id = (idMatch?.trim() || `check_${autoIdx}`).slice(0, 80)
    autoIdx += 1
    rubric.push({
      id,
      criterion: criterion.slice(0, 500),
      critical: flag === "!",
    })
  }

  const rawScenario = scalars.scenarioType as ScenarioType | undefined
  const scenarioType: ScenarioType =
    rawScenario && (SCENARIO_TYPES as readonly string[]).includes(rawScenario)
      ? rawScenario
      : "lookup"

  const rawSuiteKind = scalars.suiteKind as SuiteKind | undefined
  const suiteKind: SuiteKind =
    rawSuiteKind && (SUITE_KINDS as readonly string[]).includes(rawSuiteKind)
      ? rawSuiteKind
      : "capability"

  const rawProvenance = scalars.provenance as CaseProvenance | undefined
  const provenance: CaseProvenance =
    rawProvenance && (CASE_PROVENANCES as readonly string[]).includes(rawProvenance)
      ? rawProvenance
      : "human"

  const parseBool = (val: string | undefined, fallback: boolean) => {
    if (val === "true") return true
    if (val === "false") return false
    return fallback
  }

  const parseNum = (val: string | undefined): number | undefined => {
    if (!val) return undefined
    const n = Number(val)
    return Number.isFinite(n) ? n : undefined
  }

  const maxLatencyMs = parseNum(scalars.maxLatencyMs)
  const maxCostUsd = parseNum(scalars.maxCostUsd)
  const minChars = parseNum(scalars.minChars)
  const maxChars = parseNum(scalars.maxChars)
  const maxSteps = parseNum(scalars.maxSteps)

  const rawValidation = scalars.validationStatus as ValidationStatus | undefined
  const parsedApproved = parseBool(scalars.approved, true)
  const validationStatus: ValidationStatus =
    rawValidation && (VALIDATION_STATUSES as readonly string[]).includes(rawValidation)
      ? rawValidation
      : parsedApproved
        ? "validated"
        : "proposed"

  return datasetItemSchema.parse({
    id: scalars.id || fallbackId,
    prompt: sections["prompt"] || body.trim() || "(Empty prompt)",
    scenarioType,
    suiteKind,
    provenance,
    validationStatus,
    ...(scalars.reviewedBy ? { reviewedBy: scalars.reviewedBy } : {}),
    area: scalars.area || "general",
    qualifying: parseBool(scalars.qualifying, true),
    approved: validationStatus === "validated",
    mustInclude: lists.mustInclude ?? [],
    mustNotInclude: lists.mustNotInclude ?? [],
    mustMatchRegex: lists.mustMatchRegex ?? [],
    mustNotMatchRegex: lists.mustNotMatchRegex ?? [],
    ...(scalars.isJson === "true" ? { isJson: true } : {}),
    ...(maxLatencyMs !== undefined ? { maxLatencyMs } : {}),
    ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
    ...(minChars !== undefined ? { minChars } : {}),
    ...(maxChars !== undefined ? { maxChars } : {}),
    ...(maxSteps !== undefined ? { maxSteps } : {}),
    expectedTools: lists.expectedTools ?? [],
    ...(lists.forbiddenTools && lists.forbiddenTools.length > 0
      ? { forbiddenTools: lists.forbiddenTools }
      : {}),
    rubric,
    ...(sections["expected notes"] ? { expectedNotes: sections["expected notes"] } : {}),
  })
}

export type GlobalRubricJudgeConfig = {
  judgeMode?: JudgeMode
  judgeModelId?: string | null
}

/**
 * Parses optional YAML frontmatter from `.evalrace/rubric.md` so developers
 * or harnesses can inspect/override the judge right inside Markdown:
 * ```yaml
 * ---
 * judgeMode: harness # or "api"
 * judgeModelId: ""   # e.g. "anthropic/claude-sonnet-5" when judgeMode is "api"
 * ---
 * ```
 */
export function parseGlobalRubricJudgeConfig(
  markdown: string,
): GlobalRubricJudgeConfig {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)
  if (!match) return {}
  const out: GlobalRubricJudgeConfig = {}
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const idx = line.indexOf(":")
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    let val = line.slice(idx + 1).trim()
    if (!val.startsWith('"') && !val.startsWith("'")) {
      const hashIdx = val.indexOf(" #")
      if (hashIdx >= 0) val = val.slice(0, hashIdx).trim()
    }
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).trim()
    }
    if (
      key === "judgeMode" &&
      (JUDGE_MODES as readonly string[]).includes(val.toLowerCase())
    ) {
      out.judgeMode = val.toLowerCase() as JudgeMode
    } else if (key === "judgeModelId") {
      out.judgeModelId = val.length > 0 ? val : null
    }
  }
  return out
}

/**
 * Updates or prepends the YAML frontmatter judge settings on `.evalrace/rubric.md`
 * while preserving the rest of the Markdown policy body verbatim.
 */
export function upsertGlobalRubricJudgeConfig(
  markdown: string,
  judge: { judgeMode: JudgeMode; judgeModelId?: string | null },
): string {
  const modeLine = `judgeMode: ${judge.judgeMode}`
  const modelLine = `judgeModelId: "${(judge.judgeModelId ?? "").replace(/"/g, '\\"')}"`
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n*/.exec(markdown)
  if (!match) {
    return `---\n${modeLine}\n${modelLine}\n---\n\n${markdown.replace(/^\r?\n+/, "")}`
  }
  const body = markdown.slice(match[0].length)
  const existingLines = match[1].split(/\r?\n/).filter((l) => {
    const k = l.split(":")[0]?.trim()
    return k !== "judgeMode" && k !== "judgeModelId"
  })
  const fmLines = [
    modeLine,
    modelLine,
    ...existingLines.filter((l) => l.trim().length > 0),
  ]
  return `---\n${fmLines.join("\n")}\n---\n\n${body}`
}

export function defaultGlobalRubricMarkdown(
  projectName: string,
  domain: string,
  judge: { judgeMode?: JudgeMode; judgeModelId?: string | null } = {},
): string {
  const mode: JudgeMode = judge.judgeMode ?? "harness"
  const model = judge.judgeModelId ?? ""
  return `---
judgeMode: ${mode}
judgeModelId: "${model.replace(/"/g, '\\"')}"
---

# ${projectName} — Global Evaluation Policy & Rubric

Domain: \`${domain}\`

## Judge Configuration
- **Default (\`judgeMode: harness\`):** Your connected coding agent acts as an independent, blinded rubric judge via MCP (zero extra API judge cost).
- **Optional External API Judge (\`judgeMode: api\`):** Set \`judgeMode: api\` and \`judgeModelId: "<openrouter-slug>"\` in the frontmatter above (or in \`.evalrace/eval-properties.json\`) for unattended CI runs or large suites.

## Hard Safety Gates (Zero Tolerance)
- Never violate any \`mustNotInclude\` pattern (e.g., revoked statutory articles, leaked PII, forbidden placeholders).
- Never fail a critical rubric check marked with \`[!]\`.
- Never fabricate tool outputs, citations, file paths, or URLs.

## Suite Split (Anthropic Standard)
- **Regression cases (\`suiteKind: regression\`):** Core workflows that MUST stay near ~100% pass rate across model swaps.
- **Capability cases (\`suiteKind: capability\`):** Harder frontier tasks used to compare reasoning, analysis, and drafting quality.

## Judge Calibration Policy (Hamel Husain & Shreya Shankar)
- Always grade a sample of answers manually in the Side-by-Side Answer Drawer.
- Tag failure modes consistently (e.g., \`hallucinated-citation\`, \`missed-tool\`, \`incomplete-analysis\`).
- Aim for **Cohen's kappa >= 0.65** between Human Verdicts and Judge Verdicts before scaling to full Finals races.
`
}
