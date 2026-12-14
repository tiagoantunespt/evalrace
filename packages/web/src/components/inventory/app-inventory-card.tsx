import { useState } from "react"
import {
  Check,
  CheckCircle2,
  Cpu,
  Edit3,
  Lightbulb,
  Plus,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from "lucide-react"

import type { AppAiFeature, AppInventory } from "@evalrace/core"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

type Props = {
  inventory: AppInventory
  onChange: (next: AppInventory) => void
  mode?: "review" | "workspace"
  saving?: boolean
}

export function AppInventoryCard({
  inventory,
  onChange,
  mode = "workspace",
  saving = false,
}: Props) {
  const [editingFeatureId, setEditingFeatureId] = useState<string | null>(null)
  const [addingFeature, setAddingFeature] = useState(false)
  const [draftName, setDraftName] = useState("")
  const [draftDesc, setDraftDesc] = useState("")
  const [draftModel, setDraftModel] = useState("")
  const [draftEntrypoint, setDraftEntrypoint] = useState("")

  const toggleConfirmFeature = (id: string) => {
    onChange({
      ...inventory,
      aiFeatures: inventory.aiFeatures.map((f) =>
        f.id === id ? { ...f, confirmed: !f.confirmed } : f,
      ),
    })
  }

  const removeFeature = (id: string) => {
    onChange({
      ...inventory,
      aiFeatures: inventory.aiFeatures.filter((f) => f.id !== id),
    })
  }

  const startEdit = (f: AppAiFeature) => {
    setEditingFeatureId(f.id)
    setDraftName(f.name)
    setDraftDesc(f.description)
    setDraftModel(f.currentModel ?? "")
    setDraftEntrypoint(f.entrypoint ?? "")
  }

  const saveEdit = (id: string) => {
    if (!draftName.trim()) return
    onChange({
      ...inventory,
      aiFeatures: inventory.aiFeatures.map((f) =>
        f.id === id
          ? {
              ...f,
              name: draftName.trim(),
              description: draftDesc.trim(),
              currentModel: draftModel.trim() || undefined,
              entrypoint: draftEntrypoint.trim() || undefined,
              confirmed: true,
            }
          : f,
      ),
    })
    setEditingFeatureId(null)
  }

  const handleAddFeature = () => {
    if (!draftName.trim()) return
    const slug = draftName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
    const next: AppAiFeature = {
      id: slug || `feature-${inventory.aiFeatures.length + 1}`,
      name: draftName.trim(),
      description: draftDesc.trim(),
      ...(draftModel.trim() ? { currentModel: draftModel.trim() } : {}),
      ...(draftEntrypoint.trim() ? { entrypoint: draftEntrypoint.trim() } : {}),
      tools: [],
      priority: "high",
      confirmed: true,
    }
    onChange({
      ...inventory,
      aiFeatures: [...inventory.aiFeatures, next],
    })
    setAddingFeature(false)
    setDraftName("")
    setDraftDesc("")
    setDraftModel("")
    setDraftEntrypoint("")
  }

  const confirmAll = () => {
    onChange({
      ...inventory,
      confirmedAt: new Date().toISOString(),
      aiFeatures: inventory.aiFeatures.map((f) => ({ ...f, confirmed: true })),
    })
  }

  const confirmedCount = inventory.aiFeatures.filter((f) => f.confirmed).length

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={inventory.confirmedAt ? "frontier" : "warning"}
              className="text-[10px]"
            >
              <Sparkles className="mr-1 size-3" />
              {inventory.confirmedAt
                ? "Inventory Confirmed"
                : "Auto-Discovered AI Inventory"}
            </Badge>
            <span className="font-mono text-[11px] text-muted-foreground">
              {inventory.aiFeatures.length} AI feature
              {inventory.aiFeatures.length === 1 ? "" : "s"} ·{" "}
              {confirmedCount}/{inventory.aiFeatures.length} confirmed
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {mode === "workspace" && !inventory.confirmedAt ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                disabled={saving}
                onClick={confirmAll}
              >
                <CheckCircle2 className="size-3" />
                Confirm Inventory
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[11px]"
              onClick={() => {
                setAddingFeature((v) => !v)
                setEditingFeatureId(null)
                setDraftName("")
                setDraftDesc("")
                setDraftModel("")
                setDraftEntrypoint("")
              }}
            >
              <Plus className="size-3" />
              Add Feature
            </Button>
          </div>
        </div>

        <CardTitle className="mt-1 text-sm font-semibold tracking-tight">
          What EvalRace Found in Your Application
        </CardTitle>
        {inventory.summary ? (
          <CardDescription className="text-xs leading-relaxed">
            {inventory.summary}
          </CardDescription>
        ) : (
          <CardDescription className="text-xs">
            Confirm or correct the AI features, models, key user workflows, and
            optimization opportunities discovered in your codebase.
          </CardDescription>
        )}
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {/* Inline Add Feature Form */}
        {addingFeature ? (
          <div className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-sidebar/70 p-3">
            <span className="text-[11px] font-semibold text-foreground">
              Add Missing AI Feature
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Feature name (e.g. Legal Research Chat)"
                className="h-8 text-xs"
              />
              <Input
                value={draftModel}
                onChange={(e) => setDraftModel(e.target.value)}
                placeholder="Current model (e.g. google/gemini-3-flash)"
                className="h-8 font-mono text-xs"
              />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                placeholder="What this AI feature does for users"
                className="h-8 text-xs"
              />
              <Input
                value={draftEntrypoint}
                onChange={(e) => setDraftEntrypoint(e.target.value)}
                placeholder="Code path (e.g. apps/web/lib/agents/assistant.ts)"
                className="h-8 font-mono text-xs"
              />
            </div>
            <div className="flex justify-end gap-1.5">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setAddingFeature(false)}
              >
                Cancel
              </Button>
              <Button size="sm" className="h-7 text-xs" onClick={handleAddFeature}>
                Save Feature
              </Button>
            </div>
          </div>
        ) : null}

        {/* Discovered AI Features */}
        {inventory.aiFeatures.length > 0 ? (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              AI Features &amp; Agent Workflows
            </span>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {inventory.aiFeatures.map((f) => {
                const isEditing = editingFeatureId === f.id
                return (
                  <div
                    key={f.id}
                    className={cn(
                      "flex flex-col gap-2 rounded-xl border bg-card p-3 transition-colors",
                      f.confirmed
                        ? "border-frontier-border/80 bg-frontier-soft/10"
                        : "border-border",
                    )}
                  >
                    {isEditing ? (
                      <div className="flex flex-col gap-2">
                        <Input
                          value={draftName}
                          onChange={(e) => setDraftName(e.target.value)}
                          className="h-7 text-xs font-medium"
                        />
                        <Input
                          value={draftDesc}
                          onChange={(e) => setDraftDesc(e.target.value)}
                          className="h-7 text-xs"
                          placeholder="Description"
                        />
                        <div className="grid grid-cols-2 gap-1.5">
                          <Input
                            value={draftModel}
                            onChange={(e) => setDraftModel(e.target.value)}
                            className="h-7 font-mono text-[11px]"
                            placeholder="Current model"
                          />
                          <Input
                            value={draftEntrypoint}
                            onChange={(e) => setDraftEntrypoint(e.target.value)}
                            className="h-7 font-mono text-[11px]"
                            placeholder="Entrypoint path"
                          />
                        </div>
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => setEditingFeatureId(null)}
                          >
                            <X className="size-3" />
                          </Button>
                          <Button
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => saveEdit(f.id)}
                          >
                            <Check className="size-3" />
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-foreground">
                                {f.name}
                              </span>
                              <Badge
                                variant={
                                  f.priority === "critical"
                                    ? "destructive"
                                    : f.priority === "high"
                                      ? "frontier"
                                      : "secondary"
                                }
                                className="text-[9px] capitalize"
                              >
                                {f.priority}
                              </Badge>
                            </div>
                            {f.description ? (
                              <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                                {f.description}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => toggleConfirmFeature(f.id)}
                              className={cn(
                                "rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer",
                                f.confirmed
                                  ? "border-frontier-border bg-frontier-soft text-frontier"
                                  : "border-border bg-sidebar text-muted-foreground hover:text-foreground",
                              )}
                              title="Confirm this feature"
                            >
                              {f.confirmed ? "✓ Confirmed" : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => startEdit(f)}
                              className="rounded p-1 text-muted-foreground hover:bg-sidebar hover:text-foreground cursor-pointer"
                              title="Edit feature"
                            >
                              <Edit3 className="size-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeFeature(f.id)}
                              className="rounded p-1 text-muted-foreground hover:bg-destructive-soft hover:text-destructive cursor-pointer"
                              title="Remove feature"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
                          {f.currentModel ? (
                            <span className="inline-flex items-center gap-1 rounded bg-sidebar px-1.5 py-0.5 text-foreground">
                              <Cpu className="size-2.5" />
                              {f.currentModel}
                            </span>
                          ) : null}
                          {f.entrypoint ? (
                            <span className="truncate">{f.entrypoint}</span>
                          ) : null}
                          {f.tools && f.tools.length > 0 ? (
                            <span className="inline-flex items-center gap-1">
                              <Wrench className="size-2.5" />
                              {f.tools.slice(0, 3).join(", ")}
                              {f.tools.length > 3 ? ` +${f.tools.length - 3}` : ""}
                            </span>
                          ) : null}
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}

        {/* Current Models + Critical User Operations */}
        {(inventory.currentModels.length > 0 ||
          inventory.criticalUserOperations.length > 0) ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {inventory.currentModels.length > 0 ? (
              <div className="rounded-xl border border-border bg-sidebar/50 p-3">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Currently Used Models
                </span>
                <div className="mt-2 flex flex-col gap-1.5">
                  {inventory.currentModels.map((m, idx) => (
                    <div
                      key={`${m.modelId}-${idx}`}
                      className="flex flex-col gap-0.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-mono font-semibold text-foreground">
                        {m.modelId}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        Used by: {m.usedBy.join(", ") || "Primary agent"}
                        {m.notes ? ` · ${m.notes}` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {inventory.criticalUserOperations.length > 0 ? (
              <div className="rounded-xl border border-border bg-sidebar/50 p-3">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Important User Operations
                </span>
                <ul className="mt-2 flex flex-col gap-1.5 text-xs text-foreground/90">
                  {inventory.criticalUserOperations.map((op, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-frontier" />
                      <span>{op}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Improvement Opportunities */}
        {inventory.improvementOpportunities.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Lightbulb className="size-3 text-warning" />
              Where Quality, Latency, or Cost Can Improve
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {inventory.improvementOpportunities.map((opp) => (
                <div
                  key={opp.id}
                  className="flex items-start gap-2 rounded-xl border border-border bg-sidebar/40 px-3 py-2 text-xs"
                >
                  <Badge
                    variant={
                      opp.area === "cost"
                        ? "frontier"
                        : opp.area === "safety"
                          ? "destructive"
                          : "warning"
                    }
                    className="mt-0.5 shrink-0 uppercase text-[9px]"
                  >
                    {opp.area}
                  </Badge>
                  <div className="min-w-0">
                    <div className="text-foreground/90">{opp.summary}</div>
                    {opp.estimatedImpact ? (
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        {opp.estimatedImpact}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
