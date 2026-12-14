import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const cliRoot = path.resolve(scriptDir, "..")
const webDistDir = path.resolve(cliRoot, "../web/dist")
const targetDir = path.join(cliRoot, "web-dist")
const binEntry = path.join(cliRoot, "dist/index.js")

if (fs.existsSync(binEntry)) {
  try {
    fs.chmodSync(binEntry, 0o755)
  } catch {
    // Best-effort executable bit on POSIX
  }
}

if (!fs.existsSync(webDistDir)) {
  if (process.env.CI || process.env.REQUIRE_WEB_DIST === "1") {
    console.error(
      `[evalrace] Missing ${webDistDir}. Run @evalrace/web build before building evalrace.`,
    )
    process.exit(1)
  }
  console.warn(
    `[evalrace] Skipping web UI bundle copy: ${webDistDir} not found. Run @evalrace/web build first.`,
  )
  process.exit(0)
}

fs.rmSync(targetDir, { recursive: true, force: true })
fs.cpSync(webDistDir, targetDir, { recursive: true })
console.log(`Bundled @evalrace/web static UI into ${path.relative(cliRoot, targetDir)}`)
