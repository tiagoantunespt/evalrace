import { useCallback, useEffect, useMemo, useState } from "react"

export type StudioTab =
  | "brief"
  | "experiments"
  | "library"
  | "race"
  | "evolution"
  | "plans"
  | "approvals"
  | "onboarding"
  | "datasets"
  | "racers"
  | "settings"

export type WizardStep = 1 | 2 | 3 | 4

export type WizardStepSlug = "setup" | "review" | "race" | "decision"

export type AppRoute =
  | { kind: "root" }
  | { kind: "wizard"; step: WizardStep | null; fresh?: boolean }
  | {
      kind: "studio"
      tab: StudioTab
      runId: string | null
      compareMode?: boolean
      filePath?: string | null
    }

const TAB_TO_PATH: Record<StudioTab, string> = {
  brief: "/overview",
  experiments: "/experiments",
  library: "/files",
  plans: "/pricing",
  approvals: "/approvals",
  race: "/arena",
  evolution: "/evolution",
  datasets: "/questions",
  racers: "/models",
  onboarding: "/setup",
  settings: "/settings",
}

const PATH_TO_TAB: Record<string, StudioTab> = {
  "/overview": "brief",
  "/brief": "brief",
  "/experiments": "experiments",
  "/files": "library",
  "/library": "library",
  "/pricing": "plans",
  "/plans": "plans",
  "/approvals": "approvals",
  "/arena": "race",
  "/race": "race",
  "/evolution": "evolution",
  "/questions": "datasets",
  "/datasets": "datasets",
  "/models": "racers",
  "/racers": "racers",
  "/setup": "onboarding",
  "/onboarding": "onboarding",
  "/settings": "settings",
}

const STEP_TO_SLUG: Record<WizardStep, WizardStepSlug> = {
  1: "setup",
  2: "review",
  3: "race",
  4: "decision",
}

const SLUG_TO_STEP: Record<string, WizardStep> = {
  setup: 1,
  "1": 1,
  review: 2,
  "2": 2,
  race: 3,
  "3": 3,
  decision: 4,
  "4": 4,
}

export function buildStudioUrl(
  tab: StudioTab,
  opts?: {
    runId?: string | null
    compareMode?: boolean
    filePath?: string | null
  },
): string {
  if (tab === "experiments") {
    if (opts?.compareMode) return "/experiments/compare"
    if (opts?.runId) return `/experiments/${encodeURIComponent(opts.runId)}`
    return "/experiments"
  }
  const base = TAB_TO_PATH[tab]
  const params = new URLSearchParams()
  if (opts?.runId && (tab === "brief" || tab === "race" || tab === "plans")) {
    params.set("runId", opts.runId)
  }
  if (opts?.filePath && tab === "library") {
    params.set("path", opts.filePath)
  }
  const qs = params.toString()
  return qs ? `${base}?${qs}` : base
}

export function buildWizardUrl(
  step: WizardStep | null = 1,
  opts?: { fresh?: boolean },
): string {
  const base = step ? `/wizard/${STEP_TO_SLUG[step]}` : "/wizard"
  return opts?.fresh ? `${base}?new=1` : base
}

function parseLegacyTab(param: string | null): StudioTab | null {
  if (
    param === "brief" ||
    param === "experiments" ||
    param === "library" ||
    param === "race" ||
    param === "evolution" ||
    param === "plans" ||
    param === "approvals" ||
    param === "onboarding" ||
    param === "datasets" ||
    param === "racers" ||
    param === "settings"
  ) {
    return param
  }
  return null
}

export function parseLocation(
  pathname: string,
  search: string,
): { route: AppRoute; canonicalUrl: string | null } {
  const cleanPath =
    pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname
  const params = new URLSearchParams(search)
  const runId = params.get("runId")
  const filePath = params.get("path")

  // Backwards-compatible query params used by MCP uiLinks (`/?tab=...&runId=...`, `/?mode=wizard`)
  const legacyMode = params.get("mode")
  const legacyTab = parseLegacyTab(params.get("tab"))

  if (cleanPath === "/" && (legacyMode || legacyTab)) {
    if (legacyMode === "wizard") {
      return {
        route: { kind: "wizard", step: null },
        canonicalUrl: "/wizard",
      }
    }
    const targetTab: StudioTab = legacyTab ?? "brief"
    return {
      route: { kind: "studio", tab: targetTab, runId, filePath },
      canonicalUrl: buildStudioUrl(targetTab, { runId, filePath }),
    }
  }

  if (cleanPath === "/" || cleanPath === "") {
    return { route: { kind: "root" }, canonicalUrl: null }
  }

  // Wizard routes: /wizard, /wizard/setup, /wizard/review, /wizard/race, /wizard/decision
  if (cleanPath === "/wizard") {
    return {
      route: { kind: "wizard", step: null, fresh: params.get("new") === "1" },
      canonicalUrl: null,
    }
  }
  if (cleanPath.startsWith("/wizard/")) {
    const slug = cleanPath.slice("/wizard/".length).split("/")[0] ?? ""
    const step = SLUG_TO_STEP[slug] ?? 1
    return {
      route: { kind: "wizard", step, fresh: params.get("new") === "1" },
      canonicalUrl: null,
    }
  }

  // Experiments detail & compare routes: /experiments/compare, /experiments/:runId
  if (cleanPath === "/experiments/compare") {
    return {
      route: {
        kind: "studio",
        tab: "experiments",
        runId: null,
        compareMode: true,
      },
      canonicalUrl: null,
    }
  }
  if (cleanPath.startsWith("/experiments/")) {
    const seg = decodeURIComponent(cleanPath.slice("/experiments/".length))
    return {
      route: {
        kind: "studio",
        tab: "experiments",
        runId: seg || null,
        compareMode: false,
      },
      canonicalUrl: null,
    }
  }

  // Standard studio page routes
  const matchedTab = PATH_TO_TAB[cleanPath]
  if (matchedTab) {
    return {
      route: { kind: "studio", tab: matchedTab, runId, filePath },
      canonicalUrl: null,
    }
  }

  // Fallback unknown routes cleanly to Overview
  return {
    route: { kind: "studio", tab: "brief", runId: null },
    canonicalUrl: "/overview",
  }
}

export function useAppRouter() {
  const [location, setLocation] = useState(() => ({
    pathname: window.location.pathname,
    search: window.location.search,
  }))

  useEffect(() => {
    const onPopState = () => {
      setLocation({
        pathname: window.location.pathname,
        search: window.location.search,
      })
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  const parsed = useMemo(
    () => parseLocation(location.pathname, location.search),
    [location.pathname, location.search],
  )

  // Silently normalize legacy query URLs (/?tab=plans -> /pricing) into clean paths
  useEffect(() => {
    if (parsed.canonicalUrl) {
      window.history.replaceState(null, "", parsed.canonicalUrl)
      const url = new URL(parsed.canonicalUrl, window.location.origin)
      setLocation({ pathname: url.pathname, search: url.search })
    }
  }, [parsed.canonicalUrl])

  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    const url = new URL(to, window.location.origin)
    const next = `${url.pathname}${url.search}`
    const current = `${window.location.pathname}${window.location.search}`
    if (next === current) return
    if (opts?.replace) {
      window.history.replaceState(null, "", next)
    } else {
      window.history.pushState(null, "", next)
    }
    setLocation({ pathname: url.pathname, search: url.search })
  }, [])

  return {
    route: parsed.route,
    pathname: location.pathname,
    search: location.search,
    navigate,
  }
}
