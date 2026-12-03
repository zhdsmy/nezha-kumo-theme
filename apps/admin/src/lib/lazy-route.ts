import { type ComponentType, lazy } from "react"

const CHUNK_RELOAD_KEY = "nkt:chunk-reload"
let reloadScheduled = false

const CHUNK_ERROR_PATTERNS = [
    /failed to fetch dynamically imported module/i,
    /error loading dynamically imported module/i,
    /importing a module script failed/i,
    /unable to preload css/i,
    /loading chunk [\w-]+ failed/i,
    /loading css chunk [\w-]+ failed/i,
]

export function isChunkLoadError(error: unknown): boolean {
    if (!error || typeof error !== "object") return false
    const name = "name" in error && typeof error.name === "string" ? error.name : ""
    if (name === "ChunkLoadError") return true
    const message = "message" in error && typeof error.message === "string" ? error.message : ""
    return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(message))
}

function currentRouteKey(loc: Pick<Location, "pathname" | "search"> = window.location): string {
    return `${loc.pathname}${loc.search}`
}

export function clearChunkReloadMark(
    loc: Pick<Location, "pathname" | "search"> = window.location,
): void {
    if (reloadScheduled) return
    try {
        if (sessionStorage.getItem(CHUNK_RELOAD_KEY) === currentRouteKey(loc)) {
            sessionStorage.removeItem(CHUNK_RELOAD_KEY)
        }
    } catch {
        // Storage may be unavailable in restricted contexts.
    }
}

export function resetChunkReloadMark(): void {
    reloadScheduled = false
    try {
        sessionStorage.removeItem(CHUNK_RELOAD_KEY)
    } catch {
        // Storage may be unavailable in restricted contexts.
    }
}

export function tryRecoverChunkError(
    error: unknown,
    reload: () => void = () => window.location.reload(),
    loc: Pick<Location, "pathname" | "search"> = window.location,
): boolean {
    if (!isChunkLoadError(error)) return false
    if (reloadScheduled) return true
    const key = currentRouteKey(loc)
    try {
        if (sessionStorage.getItem(CHUNK_RELOAD_KEY) === key) {
            return false
        }
        sessionStorage.setItem(CHUNK_RELOAD_KEY, key)
    } catch {
        return false
    }
    reloadScheduled = true
    reload()
    return true
}

export function installChunkPreloadErrorHandler(
    target: Window = window,
    reload: () => void = () => window.location.reload(),
): () => void {
    const handler = (event: Event) => {
        const payload = (event as Event & { payload?: unknown }).payload
        const error = payload ?? new Error("Unable to preload CSS")
        if (tryRecoverChunkError(error, reload, target.location)) {
            event.preventDefault()
        }
    }
    target.addEventListener("vite:preloadError", handler)
    return () => target.removeEventListener("vite:preloadError", handler)
}

export function lazyRoute<T extends ComponentType<any>>(
    importer: () => Promise<{ default: T }>,
    reload: () => void = () => window.location.reload(),
) {
    return lazy(async () => {
        try {
            const mod = await importer()
            if (reloadScheduled) {
                return new Promise<never>(() => {})
            }
            if (!mod?.default) {
                throw new Error("Failed to fetch dynamically imported module")
            }
            clearChunkReloadMark()
            return mod
        } catch (error) {
            if (tryRecoverChunkError(error, reload)) {
                return new Promise<never>(() => {})
            }
            throw error
        }
    })
}
