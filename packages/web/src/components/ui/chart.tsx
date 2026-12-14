import * as React from "react"
import * as RechartsPrimitive from "recharts"

import { cn } from "@/lib/utils"

export type ChartConfig = Record<
  string,
  {
    label?: React.ReactNode
    color?: string
  }
>

const ChartContext = React.createContext<{ config: ChartConfig } | null>(null)

export function useChart() {
  const ctx = React.useContext(ChartContext)
  if (!ctx) {
    throw new Error("useChart must be used within a <ChartContainer />")
  }
  return ctx
}

export function ChartContainer({
  id,
  className,
  children,
  config,
  ...props
}: React.ComponentProps<"div"> & {
  config: ChartConfig
  children: React.ComponentProps<
    typeof RechartsPrimitive.ResponsiveContainer
  >["children"]
}) {
  const uniqueId = React.useId().replace(/:/g, "")
  const chartId = `chart-${id || uniqueId}`

  const cssVars = React.useMemo(() => {
    const vars: Record<string, string> = {}
    for (const [key, item] of Object.entries(config)) {
      if (item.color) {
        vars[`--color-${key}`] = item.color
      }
    }
    return vars as React.CSSProperties
  }, [config])

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-chart={chartId}
        style={cssVars}
        className={cn(
          "flex w-full justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line]:stroke-border/70 [&_.recharts-polar-grid_line]:stroke-border/80 [&_.recharts-polar-angle-axis-tick_text]:fill-muted-foreground [&_.recharts-surface]:outline-none",
          className,
        )}
        {...props}
      >
        <RechartsPrimitive.ResponsiveContainer width="100%" height="100%">
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  )
}

export const ChartTooltip = RechartsPrimitive.Tooltip

type TooltipPayloadItem = {
  name?: string | number
  dataKey?: string | number
  value?: number | string
  color?: string
  payload?: Record<string, unknown>
}

export function ChartTooltipContent({
  active,
  payload,
  label,
  className,
  valueFormatter,
  labelFormatter,
}: {
  active?: boolean
  payload?: TooltipPayloadItem[]
  label?: string | number
  className?: string
  valueFormatter?: (value: number | string, key: string) => string
  labelFormatter?: (label: string | number) => React.ReactNode
}) {
  const { config } = useChart()
  if (!active || !payload?.length) return null

  return (
    <div
      className={cn(
        "min-w-[160px] rounded-xl border border-border bg-card/98 px-3 py-2.5 text-xs shadow-lg backdrop-blur",
        className,
      )}
    >
      {label !== undefined && label !== "" ? (
        <div className="mb-1.5 border-b border-border/70 pb-1 font-medium text-foreground">
          {labelFormatter ? labelFormatter(label) : String(label)}
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        {payload.map((entry, idx) => {
          const key = String(entry.dataKey ?? entry.name ?? idx)
          const cfg = config[key]
          const displayLabel = cfg?.label ?? entry.name ?? key
          const color = entry.color ?? cfg?.color ?? "var(--chart-1)"
          const rawVal = entry.value ?? ""
          const formatted = valueFormatter
            ? valueFormatter(rawVal, key)
            : typeof rawVal === "number"
              ? String(rawVal)
              : rawVal
          return (
            <div
              key={`${key}-${idx}`}
              className="flex items-center justify-between gap-4"
            >
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <span className="truncate max-w-[150px]">{displayLabel}</span>
              </span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {formatted}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
