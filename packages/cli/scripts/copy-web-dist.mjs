import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const cliRoot = path.resolve(scriptDir, "..")
const webDistDir = path.resolve(cliRoot, "../web/dist")
const targetDir = path.join(cliRoot, "web-dist")

if (!fs.existsSync(webDistDir)) {
  console.warn(
    `[evalrace] Skipping web UI bundle copy: ${webDistDir} not found. Run @evalrace/web build first.`,
  )
  process.exit(0)
}

fs.rmSync(targetDir, { recursive: true, force: true })
fs.cpSync(webDistDir, targetDir, { recursive: true })
console.log(`Bundled @evalrace/web static UI into ${path.relative(cliRoot, targetDir)}`)
