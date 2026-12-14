import * as React from "react"
import * as SelectPrimitive from "@radix-ui/react-select"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group"
import { Check, ChevronDown, Search, X } from "lucide-react"

import { cn } from "@/lib/utils"

export const Tabs = TabsPrimitive.Root

export function TabsList({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        "inline-flex h-8 items-center gap-0.5 rounded-lg border border-border bg-sidebar p-0.5 text-muted-foreground",
        className,
      )}
      {...props}
    />
  )
}

export function TabsTrigger({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "inline-flex h-[26px] items-center justify-center rounded-[6px] px-2.5 text-xs font-medium whitespace-nowrap transition-all cursor-pointer data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_2px_rgba(15,15,20,0.06)]",
        className,
      )}
      {...props}
    />
  )
}

export const TabsContent = TabsPrimitive.Content

export const Select = SelectPrimitive.Root
export const SelectGroup = SelectPrimitive.Group
export const SelectValue = SelectPrimitive.Value

export function SelectTrigger({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        "flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground whitespace-nowrap shadow-[0_1px_1px_rgba(15,15,20,0.02)] outline-none transition-colors hover:border-foreground/25 hover:bg-accent/40 focus:border-ring focus:ring-2 focus:ring-ring/10 cursor-pointer disabled:opacity-50 [&>span]:truncate [&>span]:text-left",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

export function SelectContent({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        position="popper"
        sideOffset={5}
        className={cn(
          "z-50 min-w-[8rem] overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-[0_8px_28px_rgba(15,15,20,0.08)]",
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport>{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

export function SelectItem({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center rounded-lg py-1.5 pr-8 pl-2.5 text-xs outline-none transition-colors focus:bg-accent",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <span className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="size-3.5" />
        </SelectPrimitive.ItemIndicator>
      </span>
    </SelectPrimitive.Item>
  )
}

export function ToggleGroup({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Root>) {
  return (
    <ToggleGroupPrimitive.Root
      className={cn(
        "inline-flex h-8 items-center gap-0.5 rounded-lg border border-border bg-sidebar p-0.5",
        className,
      )}
      {...props}
    />
  )
}

export function ToggleGroupItem({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      className={cn(
        "inline-flex h-[26px] items-center justify-center rounded-[6px] px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-all cursor-pointer hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-[0_1px_2px_rgba(15,15,20,0.06)]",
        className,
      )}
      {...props}
    />
  )
}

/* --------------------- ElevenLabs Dashboard Filter Primitives --------------------- */

/** Horizontal toolbar container with uniform vertical rhythm. */
export function FilterBar({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2.5",
        className,
      )}
      {...props}
    />
  )
}

/** Crisp 1px vertical separator between logical filter groups. */
export function FilterDivider({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("mx-0.5 hidden h-4 w-px shrink-0 bg-border sm:inline-block", className)}
    />
  )
}

/**
 * ElevenLabs-style key-value filter chip (`h-8 rounded-lg`):
 * displays a quiet label prefix separated by a subtle hairline from its control/value.
 */
/**
 * ElevenLabs-style unified filter chip (`h-8 rounded-lg`):
 * single clean surface with a muted label and crisp medium value — no heavy split box.
 */
export function FilterChip({
  label,
  icon,
  active = false,
  children,
  className,
}: {
  label: string
  icon?: React.ReactNode
  active?: boolean
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg border bg-card pl-2.5 pr-1 text-xs shadow-[0_1px_1px_rgba(15,15,20,0.02)] transition-colors",
        active
          ? "border-foreground/30 text-foreground"
          : "border-border hover:border-foreground/20",
        className,
      )}
    >
      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-normal whitespace-nowrap text-muted-foreground">
        {icon}
        <span>{label}</span>
      </span>
      <div className="inline-flex h-full items-center">{children}</div>
    </div>
  )
}

/** ElevenLabs-style search bar (`md` h-8 inline or `lg` h-10 full-width dashboard search). */
export function FilterSearch({
  value,
  onChange,
  placeholder = "Search…",
  size = "md",
  rightMeta,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  size?: "md" | "lg"
  rightMeta?: React.ReactNode
  className?: string
}) {
  const isLg = size === "lg"
  return (
    <div
      className={cn(
        "relative w-full min-w-0",
        !isLg && "sm:w-auto sm:min-w-[200px]",
        className,
      )}
    >
      <Search
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground/80",
          isLg ? "left-3.5 size-4" : "left-2.5 size-3.5",
        )}
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(
          "w-full border border-border bg-card text-foreground placeholder:text-muted-foreground/70 shadow-[0_1px_2px_rgba(15,15,20,0.02)] outline-none transition-colors hover:border-foreground/25 focus:border-ring focus:ring-2 focus:ring-ring/10",
          isLg
            ? "h-10 rounded-xl pl-10 text-[13px]"
            : "h-8 rounded-lg pl-8 text-xs",
          value && rightMeta
            ? "pr-24"
            : rightMeta
              ? "pr-20"
              : value
                ? "pr-8"
                : "pr-3",
        )}
      />
      {value || rightMeta ? (
        <div
          className={cn(
            "absolute top-1/2 flex -translate-y-1/2 items-center gap-2",
            isLg ? "right-3" : "right-2",
          )}
        >
          {value ? (
            <button
              type="button"
              onClick={() => onChange("")}
              aria-label="Clear search"
              className="text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
          {rightMeta ? (
            <span className="pointer-events-none font-mono text-[11px] text-muted-foreground/80 tabular-nums">
              {rightMeta}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export type FilterPillOption<T extends string> = {
  id: T
  label: string
  count?: number | string
  dotClassName?: string
}

/** Crisp `h-8 rounded-lg` segmented filter control matching ElevenLabs dashboards. */
export function FilterSegmented<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: ReadonlyArray<FilterPillOption<T>>
  value: T
  onChange: (next: T) => void
  className?: string
}) {
  return (
    <div
      className={cn(
        "no-scrollbar inline-flex h-8 max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-sidebar p-0.5",
        className,
      )}
    >
      {options.map((opt) => {
        const active = value === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={cn(
              "inline-flex h-[26px] items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium whitespace-nowrap transition-all cursor-pointer",
              active
                ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,15,20,0.06)]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opt.dotClassName ? (
              <span className={cn("size-1.5 rounded-full", opt.dotClassName)} />
            ) : null}
            <span>{opt.label}</span>
            {opt.count !== undefined ? (
              <span
                className={cn(
                  "font-mono text-[10.5px] tabular-nums",
                  active ? "text-foreground/65" : "text-muted-foreground/70",
                )}
              >
                {opt.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

/* --------------------- Pixel-Aligned Underline Tabs --------------------- */

export type UnderlineTabItem<T extends string> = {
  id: T
  label: string
  count?: number | string
}

/**
 * Vercel / ElevenLabs-style underline tab bar.
 * Both the 1px hairline and 2px active indicator share the exact `bottom-0` baseline.
 */
export function UnderlineTabs<T extends string>({
  items,
  value,
  onChange,
  rightSlot,
  className,
}: {
  items: ReadonlyArray<UnderlineTabItem<T>>
  value: T
  onChange: (next: T) => void
  rightSlot?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "relative flex flex-col gap-2.5 xl:flex-row xl:items-end xl:justify-between xl:gap-x-6",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border",
          rightSlot && "hidden xl:block",
        )}
      />
      <div className="relative flex min-w-0 items-end">
        {rightSlot ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border xl:hidden"
          />
        ) : null}
        <div
          role="tablist"
          className="no-scrollbar relative z-10 flex max-w-full items-end gap-5 overflow-x-auto sm:gap-7"
        >
          {items.map((item) => {
            const active = value === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChange(item.id)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 whitespace-nowrap pb-3 text-[13px] font-medium transition-colors cursor-pointer",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{item.label}</span>
                {item.count !== undefined ? (
                  <span
                    className={cn(
                      "font-mono text-[11px] tabular-nums",
                      active
                        ? "text-foreground/70"
                        : "text-muted-foreground/70",
                    )}
                  >
                    {item.count}
                  </span>
                ) : null}
                {active ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-foreground"
                  />
                ) : null}
              </button>
            )
          })}
        </div>
      </div>
      {rightSlot ? (
        <div className="relative z-10 flex flex-wrap items-center gap-2 border-b border-border pb-2.5 xl:border-b-0">
          {rightSlot}
        </div>
      ) : null}
    </div>
  )
}
