import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined
          if (
            id.includes("/react/") ||
            id.includes("/react-dom/") ||
            id.includes("/@tanstack/react-query/")
          ) {
            return "react"
          }
          if (id.includes("/@xyflow/react/")) return "xyflow"
          if (id.includes("/recharts/")) return "recharts"
          if (id.includes("/react-markdown/") || id.includes("/remark-gfm/")) {
            return "markdown"
          }
          if (id.includes("/@radix-ui/")) return "radix"
          return undefined
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4310",
        changeOrigin: true,
      },
      "/mcp": {
        target: "http://127.0.0.1:4310",
        changeOrigin: true,
      },
    },
  },
})
