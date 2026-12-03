import react from "@vitejs/plugin-react"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { type Plugin, defineConfig } from "vite"

const backend = process.env.NEZHA_DEV_BACKEND || "http://127.0.0.1:8008"
const base = "/dashboard/"
const require = createRequire(import.meta.url)
const simpleIconsDir = path.join(path.dirname(require.resolve("simple-icons")), "icons")

function simpleIconsAssets(): Plugin {
    const routePrefix = `${base}simple-icons/`

    const middleware = (
        req: { method?: string; url?: string },
        res: {
            statusCode: number
            setHeader: (name: string, value: string) => void
            end: (chunk?: Buffer | string) => void
        },
        next: () => void,
    ) => {
        const rawUrl = req.url?.split("?", 1)[0] ?? ""
        if (!rawUrl.startsWith(routePrefix)) {
            next()
            return
        }
        if (req.method !== "GET" && req.method !== "HEAD") {
            res.statusCode = 405
            res.end()
            return
        }
        const fileName = rawUrl.slice(routePrefix.length)
        if (!/^[a-z0-9_]+\.svg$/.test(fileName)) {
            res.statusCode = 404
            res.setHeader("Content-Type", "text/plain; charset=utf-8")
            res.end("Not Found")
            return
        }
        const filePath = path.join(simpleIconsDir, fileName)
        if (!fs.existsSync(filePath)) {
            res.statusCode = 404
            res.setHeader("Content-Type", "text/plain; charset=utf-8")
            res.end("Not Found")
            return
        }
        res.statusCode = 200
        res.setHeader("Content-Type", "image/svg+xml; charset=utf-8")
        res.setHeader("Cache-Control", "public, max-age=3600")
        res.end(req.method === "HEAD" ? undefined : fs.readFileSync(filePath))
    }

    return {
        name: "simple-icons-assets",
        configureServer(server) {
            server.middlewares.use(middleware)
        },
        configurePreviewServer(server) {
            server.middlewares.use(middleware)
        },
        writeBundle(options) {
            const outDir = options.dir
                ? path.resolve(options.dir)
                : path.resolve(import.meta.dirname, "dist")
            const targetDir = path.join(outDir, "simple-icons")
            fs.mkdirSync(targetDir, { recursive: true })
            for (const entry of fs.readdirSync(simpleIconsDir)) {
                if (!entry.endsWith(".svg")) continue
                fs.copyFileSync(path.join(simpleIconsDir, entry), path.join(targetDir, entry))
            }
        },
    }
}

export default defineConfig({
    base,
    plugins: [react(), simpleIconsAssets()],
    server: {
        // Bind the dev server to loopback so an in-browser CSRF or LAN
        // scan cannot reach a developer's dashboard token. Override with
        // `bun run dev -- --host 0.0.0.0` for Docker / remote dev only.
        host: "127.0.0.1",
        proxy: {
            "^/api/v1/ws/.*": {
                target: backend.replace(/^http/, "ws"),
                // Preserve the browser host for login and WebSocket same-origin checks.
                changeOrigin: false,
                ws: true,
            },
            "/api": {
                target: backend,
                // Preserve the browser host for login and WebSocket same-origin checks.
                changeOrigin: false,
            },
            "/mcp": {
                target: backend,
                // Preserve the browser host for login and WebSocket same-origin checks.
                changeOrigin: false,
            },
        },
    },
    resolve: {
        alias: {
            "@": path.resolve(import.meta.dirname, "./src"),
        },
    },
    build: {
        cssCodeSplit: true,
        sourcemap: false,
        chunkSizeWarningLimit: 1500,
        rollupOptions: {
            output: {
                manualChunks(id: string) {
                    const normalized = id.replaceAll("\\", "/")
                    const marker = "/node_modules/"
                    const lastIdx = normalized.lastIndexOf(marker)
                    if (lastIdx === -1) return

                    const rest = normalized.slice(lastIdx + marker.length)
                    const pkg = rest.startsWith("@")
                        ? rest.split("/", 2).join("/")
                        : rest.split("/", 1)[0]
                    if (!pkg) return

                    // Core React and router runtime shared by every route, kept as one single-instance cacheable chunk.
                    if (
                        pkg === "react" ||
                        pkg === "react-dom" ||
                        pkg === "scheduler" ||
                        pkg === "react-router" ||
                        pkg === "react-router-dom"
                    ) {
                        return "react"
                    }

                    // Form state and Zod validation shared across login, i18n error formatting, and admin CRUD dialogs.
                    if (
                        pkg === "react-hook-form" ||
                        pkg.startsWith("@hookform/") ||
                        pkg === "zod"
                    ) {
                        return "form"
                    }

                    // Internationalization runtime initialized at startup and used on every page.
                    if (pkg === "i18next" || pkg === "react-i18next") {
                        return "i18n"
                    }

                    // Client state and SWR fetching runtime shared across auth, settings, and resource pages.
                    if (pkg === "swr" || pkg === "zustand") {
                        return "data"
                    }
                },
            },
        },
    },
})
