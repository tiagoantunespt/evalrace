import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"

import {
  evalRaceDir,
  type AdapterTokenUsage,
  type EvalTask,
  type HarnessSession,
  type HumanReview,
  type RaceRun,
  type ToolTraceEntry,
} from "@evalrace/core"

export type CachedModelResponse = {
  answer: string
  steps: number
  toolCalls: ToolTraceEntry[]
  latencyMs: number
  ttftMs: number | null
  usage: AdapterTokenUsage
  costUsd: number | null
  costSource: "openrouter" | "catalog" | "unknown"
  upstreamProviders: string[]
  finishReason: string | null
  stoppedBy: string | null
  cachedAt: string
}

export class EvalRaceDatabase {
  private readonly db: DatabaseSync

  constructor(repoPath: string) {
    const dir = evalRaceDir(repoPath)
    fs.mkdirSync(dir, { recursive: true })
    const dbPath = path.join(dir, "runs.sqlite")
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS race_runs (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL,
        stage TEXT NOT NULL,
        dataset_name TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_race_runs_created ON race_runs(created_at DESC);

      CREATE TABLE IF NOT EXISTS harness_sessions (
        id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_harness_sessions_started ON harness_sessions(started_at DESC);

      CREATE TABLE IF NOT EXISTS response_cache (
        cache_key TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS human_reviews (
        result_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        variant_id TEXT NOT NULL,
        verdict TEXT,
        highlighted INTEGER NOT NULL DEFAULT 0,
        failure_tags TEXT NOT NULL,
        notes TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_human_reviews_run ON human_reviews(run_id);

      CREATE TABLE IF NOT EXISTS eval_tasks (
        id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_eval_tasks_updated ON eval_tasks(updated_at DESC);
    `)
    try {
      this.db.exec(
        "ALTER TABLE human_reviews ADD COLUMN highlighted INTEGER NOT NULL DEFAULT 0;",
      )
    } catch {
      // Column already exists on fresh DBs
    }
  }

  saveRaceRun(run: RaceRun): void {
    const stmt = this.db.prepare(`
      INSERT INTO race_runs (id, created_at, status, stage, dataset_name, payload)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        stage = excluded.stage,
        dataset_name = excluded.dataset_name,
        payload = excluded.payload
    `)
    stmt.run(
      run.id,
      run.createdAt,
      run.status,
      run.stage,
      run.datasetName,
      JSON.stringify(run),
    )
  }

  getRaceRun(id: string): RaceRun | null {
    const row = this.db
      .prepare("SELECT payload FROM race_runs WHERE id = ?")
      .get(id) as { payload?: string } | undefined
    if (!row?.payload) return null
    return JSON.parse(row.payload) as RaceRun
  }

  listRaceRuns(limit = 30): RaceRun[] {
    const rows = this.db
      .prepare("SELECT payload FROM race_runs ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<{ payload: string }>
    return rows.map((r) => JSON.parse(r.payload) as RaceRun)
  }

  deleteRaceRun(id: string): void {
    this.db.prepare("DELETE FROM race_runs WHERE id = ?").run(id)
  }

  saveHarnessSession(session: HarnessSession): void {
    this.db
      .prepare(`
        INSERT INTO harness_sessions (id, started_at, status, payload)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          payload = excluded.payload
      `)
      .run(session.id, session.startedAt, session.status, JSON.stringify(session))
  }

  listHarnessSessions(limit = 20): HarnessSession[] {
    const rows = this.db
      .prepare("SELECT payload FROM harness_sessions ORDER BY started_at DESC LIMIT ?")
      .all(limit) as Array<{ payload: string }>
    return rows.map((r) => JSON.parse(r.payload) as HarnessSession)
  }

  getCachedResponse(cacheKey: string): CachedModelResponse | null {
    const row = this.db
      .prepare("SELECT payload FROM response_cache WHERE cache_key = ?")
      .get(cacheKey) as { payload?: string } | undefined
    if (!row?.payload) return null
    try {
      return JSON.parse(row.payload) as CachedModelResponse
    } catch {
      return null
    }
  }

  setCachedResponse(cacheKey: string, value: CachedModelResponse): void {
    this.db
      .prepare(`
        INSERT INTO response_cache (cache_key, created_at, payload)
        VALUES (?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          created_at = excluded.created_at,
          payload = excluded.payload
      `)
      .run(cacheKey, value.cachedAt, JSON.stringify(value))
  }

  getResponseCacheCount(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) as cnt FROM response_cache")
      .get() as { cnt?: number } | undefined
    return Number(row?.cnt ?? 0)
  }

  clearResponseCache(): number {
    const count = this.getResponseCacheCount()
    this.db.prepare("DELETE FROM response_cache").run()
    return count
  }

  upsertHumanReview(review: HumanReview): HumanReview {
    this.db
      .prepare(`
        INSERT INTO human_reviews (result_id, run_id, item_id, variant_id, verdict, highlighted, failure_tags, notes, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(result_id) DO UPDATE SET
          verdict = excluded.verdict,
          highlighted = excluded.highlighted,
          failure_tags = excluded.failure_tags,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `)
      .run(
        review.resultId,
        review.runId,
        review.itemId,
        review.variantId,
        review.verdict ?? null,
        review.highlighted ? 1 : 0,
        JSON.stringify(review.failureTags),
        review.notes,
        review.updatedAt,
      )
    return review
  }

  listHumanReviewsForRun(runId: string): HumanReview[] {
    const rows = this.db
      .prepare("SELECT * FROM human_reviews WHERE run_id = ? ORDER BY updated_at DESC")
      .all(runId) as Array<{
      result_id: string
      run_id: string
      item_id: string
      variant_id: string
      verdict: "pass" | "fail" | null
      highlighted?: number
      failure_tags: string
      notes: string
      updated_at: string
    }>
    return rows.map((r) => ({
      resultId: r.result_id,
      runId: r.run_id,
      itemId: r.item_id,
      variantId: r.variant_id,
      ...(r.verdict ? { verdict: r.verdict } : {}),
      highlighted: Boolean(r.highlighted),
      failureTags: JSON.parse(r.failure_tags) as string[],
      notes: r.notes,
      updatedAt: r.updated_at,
    }))
  }

  saveTask(task: EvalTask): EvalTask {
    this.db
      .prepare(`
        INSERT INTO eval_tasks (id, updated_at, status, payload)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          updated_at = excluded.updated_at,
          status = excluded.status,
          payload = excluded.payload
      `)
      .run(task.id, task.updatedAt, task.status, JSON.stringify(task))
    return task
  }

  getTask(id: string): EvalTask | null {
    const row = this.db
      .prepare("SELECT payload FROM eval_tasks WHERE id = ?")
      .get(id) as { payload?: string } | undefined
    if (!row?.payload) return null
    try {
      return JSON.parse(row.payload) as EvalTask
    } catch {
      return null
    }
  }

  listTasks(limit = 20): EvalTask[] {
    const rows = this.db
      .prepare("SELECT payload FROM eval_tasks ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as Array<{ payload: string }>
    return rows.map((r) => JSON.parse(r.payload) as EvalTask)
  }

  ensureActiveTask(input: {
    tenantId: string
    projectId: string
    kind?: EvalTask["kind"]
    objective?: string
  }): EvalTask {
    const existing = this.listTasks(10).find(
      (t) =>
        t.tenantId === input.tenantId &&
        t.projectId === input.projectId &&
        t.status !== "completed" &&
        t.status !== "failed",
    )
    if (existing) return existing
    const now = new Date().toISOString()
    const created: EvalTask = {
      id: `task_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
      tenantId: input.tenantId,
      projectId: input.projectId,
      kind: input.kind ?? "onboard",
      objective: input.objective ?? "Discover AI features, propose tests, and compare models",
      status: "waiting",
      stage: "Waiting for coding agent",
      lastUpdate: "Task created — copy the prompt into your coding agent chat to begin.",
      proposalId: null,
      runId: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    }
    return this.saveTask(created)
  }

  close(): void {
    this.db.close()
  }
}
