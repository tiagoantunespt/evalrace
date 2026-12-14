import { Component, StrictMode, type ErrorInfo, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { Toaster } from "sonner"

import { App } from "@/App"
import "@/index.css"

class RootErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[EvalRace UI error]", error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-6">
          <div className="max-w-lg rounded-2xl border border-destructive-border bg-card p-6 shadow-xs">
            <h1 className="text-base font-semibold text-foreground">
              Something went wrong in the EvalRace UI
            </h1>
            <p className="mt-2 font-mono text-xs text-destructive break-words">
              {this.state.error.message || "Unexpected render error"}
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground cursor-pointer"
              >
                Reload page
              </button>
              <button
                type="button"
                onClick={() => {
                  window.location.href = "/?tab=race"
                }}
                className="rounded-lg border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground cursor-pointer"
              >
                Open Full Dashboard
              </button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RootErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
        <Toaster position="bottom-right" richColors closeButton />
      </QueryClientProvider>
    </RootErrorBoundary>
  </StrictMode>,
)
