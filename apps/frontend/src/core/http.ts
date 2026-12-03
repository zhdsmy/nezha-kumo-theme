// Adapted from zool-theme/src/core/http.ts (MIT, luoleiorg).
class HttpError extends Error {
    constructor(
        public status: number,
        public body: unknown,
    ) {
        super(`HTTP ${status}`)
    }
}

// Multiplex 4 counter pairs (8 series) per wave over HTTP/2 while bounding parse bursts and keeping queued fetches cancelable on navigation.
export const MAX_REQUESTS = 8
// Keep brief tab switches instant while stopping 13 KB / 2 s snapshot streams in background tabs.
export const HIDDEN_CLOSE_MS = 30_000
let running = 0
const queue: (() => void)[] = []
export const isDocumentHidden = () =>
    typeof document !== "undefined" &&
    (document.hidden === true || document.visibilityState === "hidden")
const visible = () => !isDocumentHidden()
function pump() {
    while (running < MAX_REQUESTS && queue.length && visible()) queue.shift()!()
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", pump)

let unloading = false
if (typeof window !== "undefined") {
    for (const ev of ["beforeunload", "pagehide"])
        window.addEventListener?.(ev, () => {
            unloading = true
        })
    window.addEventListener?.("pageshow", () => {
        unloading = false
    })
}

export const abortError = (signal?: AbortSignal) =>
    signal?.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError")

export function isCanceledError(error: unknown, signal?: AbortSignal, sameOrigin = false) {
    if (signal?.aborted || unloading) return true
    if (!(error instanceof Error)) return false
    if (error.name === "AbortError") return true
    return sameOrigin && error.name === "TypeError" && /access control checks/i.test(error.message)
}

export function request<T>(url: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<T> {
    const ext = init.signal ?? undefined
    if (ext?.aborted) return Promise.reject(abortError(ext))
    return new Promise((resolve, reject) => {
        const start = () => {
            ext?.removeEventListener("abort", onQueueAbort)
            if (ext?.aborted) {
                reject(abortError(ext))
                return
            }
            running++
            let released = false
            const release = (deferPump = false) => {
                if (released) return
                released = true
                ext?.removeEventListener("abort", onInFlightAbort)
                running--
                if (deferPump) queueMicrotask(pump)
                else pump()
            }
            const onInFlightAbort = () => {
                // Defer pumping so sibling abort listeners on a shared parent signal prune queued entries first.
                release(true)
                reject(abortError(ext))
            }
            ext?.addEventListener("abort", onInFlightAbort, { once: true })
            void fetchRequest<T>(url, init, timeoutMs)
                .then(resolve, reject)
                .finally(() => release())
        }
        const onQueueAbort = () => {
            const idx = queue.indexOf(start)
            if (idx >= 0) queue.splice(idx, 1)
            reject(abortError(ext))
        }
        ext?.addEventListener("abort", onQueueAbort, { once: true })
        queue.push(start)
        pump()
    })
}

/** Poll only while visible, without overlapping slow requests or accumulating hidden work. */
export function pollVisible(load: () => Promise<unknown>, interval: number) {
    let stopped = false,
        busy = false,
        due = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
        clearTimeout(timer)
        if (stopped || busy || !visible()) return
        if (Date.now() < due) {
            timer = setTimeout(() => void tick(), due - Date.now())
            return
        }
        busy = true
        try {
            await load()
        } catch (err) {
            if (!isCanceledError(err)) console.error("[nezha-kumo] poll failed", err)
        } finally {
            busy = false
            due = Date.now() + interval
            if (!stopped && visible()) timer = setTimeout(() => void tick(), interval)
        }
    }
    document.addEventListener("visibilitychange", tick)
    void tick()
    return () => {
        stopped = true
        clearTimeout(timer)
        document.removeEventListener("visibilitychange", tick)
    }
}

async function fetchRequest<T>(
    url: string,
    init: RequestInit = {},
    timeoutMs = 15_000,
): Promise<T> {
    const ctrl = new AbortController()
    let timedOut = false
    const ext = init.signal ?? undefined
    const onAbort = () => ctrl.abort(ext?.reason)
    ext?.addEventListener("abort", onAbort, { once: true })
    const timer = setTimeout(() => {
        timedOut = true
        ctrl.abort()
    }, timeoutMs)
    try {
        const res = await fetch(url, {
            credentials: "same-origin",
            ...init,
            headers: {
                accept: "application/json",
                ...(init.body ? { "content-type": "application/json" } : {}),
                ...init.headers,
            },
            signal: ctrl.signal,
        })
        const text = await res.text()
        let body: unknown = text
        try {
            body = text ? JSON.parse(text) : null
        } catch {
            /* keep text */
        }
        if (!res.ok) throw new HttpError(res.status, body)
        return body as T
    } catch (err) {
        if (timedOut) throw new Error("Request timeout")
        if (isCanceledError(err, ext, url.startsWith("/"))) throw abortError(ext)
        throw err
    } finally {
        clearTimeout(timer)
        ext?.removeEventListener("abort", onAbort)
    }
}

// Keep URL construction in sync with the early WebSocket inline script in apps/frontend/index.html.
export const wsUrl = (path: string) => {
    const { protocol, host } = window.location
    return `${protocol === "https:" ? "wss" : "ws"}://${host}${path}`
}

export function discardEarlySocket() {
    if (typeof window === "undefined" || !window.__nktEarlyWs) return
    const early = window.__nktEarlyWs
    delete window.__nktEarlyWs
    early.ws.onopen = early.ws.onmessage = early.ws.onerror = early.ws.onclose = null
    if (!early.closed) {
        try {
            early.ws.close()
        } catch {
            /* ignore */
        }
    }
}

function takeEarlySocket() {
    if (typeof window === "undefined" || !window.__nktEarlyWs) return null
    const early = window.__nktEarlyWs
    delete window.__nktEarlyWs
    early.ws.onopen = early.ws.onmessage = early.ws.onerror = early.ws.onclose = null
    const state = early.ws.readyState
    if (early.closed || early.error || state === 2 || state === 3) {
        try {
            early.ws.close()
        } catch {
            /* ignore */
        }
        return null
    }
    return early
}

/** A WebSocket that reconnects with capped backoff and suspends after prolonged tab hiding. */
export function resilientSocket(opts: {
    url: () => string
    adoptEarly?: boolean
    onOpen?: (ws: WebSocket) => void
    onMessage: (data: string) => boolean | void
    onStatus?: (status: "connecting" | "open" | "closed") => void
    onGiveUp?: () => void
    maxFailures?: number
}) {
    let ws: WebSocket | null = null
    let stopped = false
    let suspended = false
    let resuming = false
    let isOpen = false
    let failures = 0
    let idleTimer: ReturnType<typeof setTimeout> | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let hiddenTimer: ReturnType<typeof setTimeout> | undefined
    let rearmIdle: (() => void) | null = null

    const connect = (early?: ReturnType<typeof takeEarlySocket>) => {
        if (stopped || suspended) return
        if (!resuming) opts.onStatus?.("connecting")
        let socket: WebSocket
        if (early) {
            socket = early.ws
        } else {
            try {
                socket = new WebSocket(opts.url())
            } catch {
                // e.g. blocked by CSP or mixed content; keep the retry chain alive.
                if (resuming) {
                    resuming = false
                    isOpen = false
                    opts.onStatus?.("closed")
                }
                failures++
                timer = setTimeout(
                    () => connect(),
                    Math.min(15_000, 1000 * 2 ** Math.min(failures, 4)),
                )
                return
            }
        }
        ws = socket
        let opened = false
        const handleOpen = () => {
            if (ws !== socket || stopped) return
            opened = true
            opts.onOpen?.(socket)
            armIdleTimeout()
        }
        const handleMessage = (data: string) => {
            if (ws !== socket || stopped) return
            if (opts.onMessage(data) === false) return
            failures = 0
            isOpen = true
            resuming = false
            opts.onStatus?.("open")
            armIdleTimeout()
        }
        socket.onopen = handleOpen
        socket.onmessage = (e) => {
            if (typeof e.data === "string") handleMessage(e.data)
        }
        const onClose = () => {
            if (ws !== socket) return
            clearTimeout(idleTimer)
            rearmIdle = null
            ws = null
            isOpen = false
            resuming = false
            opts.onStatus?.("closed")
            if (stopped || suspended) return
            // Count drops after a successful open too, so a flapping server backs off.
            failures++
            if (!opened && opts.maxFailures && failures >= opts.maxFailures) {
                opts.onGiveUp?.()
                return
            }
            const delay = Math.min(15_000, 1000 * 2 ** Math.min(failures, 4))
            timer = setTimeout(() => connect(), delay)
        }
        const armIdleTimeout = () => {
            clearTimeout(idleTimer)
            if (isDocumentHidden()) return
            // Nezha pushes every 2 s; 30 s tolerates 15 missed frames before reconnecting.
            idleTimer = setTimeout(() => {
                socket.close()
                onClose()
            }, 30_000)
        }
        socket.onclose = onClose
        rearmIdle = armIdleTimeout
        if (early && (early.opened || socket.readyState === 1 || early.frames.length > 0)) {
            handleOpen()
            for (const frame of early.frames.splice(0)) handleMessage(frame)
        }
    }

    const armHiddenClose = () => {
        clearTimeout(hiddenTimer)
        hiddenTimer = setTimeout(() => {
            hiddenTimer = undefined
            if (stopped || !isDocumentHidden()) return
            suspended = true
            clearTimeout(timer)
            timer = undefined
            clearTimeout(idleTimer)
            idleTimer = undefined
            if (ws) {
                const active = ws
                ws = null
                rearmIdle = null
                active.onopen = active.onmessage = active.onerror = active.onclose = null
                active.close()
            }
        }, HIDDEN_CLOSE_MS)
    }

    const onVisibilityChange = () => {
        if (stopped) return
        if (isDocumentHidden()) {
            clearTimeout(idleTimer)
            idleTimer = undefined
            if (!suspended) armHiddenClose()
            return
        }
        clearTimeout(hiddenTimer)
        hiddenTimer = undefined
        if (suspended) {
            suspended = false
            failures = 0
            resuming = isOpen
            connect()
        } else if (!ws && timer) {
            clearTimeout(timer)
            timer = undefined
            failures = 0
            connect()
        } else if (ws) {
            rearmIdle?.()
        }
    }

    if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibilityChange)
    }

    const early = opts.adoptEarly ? takeEarlySocket() : null
    if (early) {
        connect(early)
        if (isDocumentHidden()) armHiddenClose()
    } else if (isDocumentHidden()) {
        suspended = true
    } else {
        connect()
    }

    return {
        get socket() {
            return ws
        },
        close() {
            stopped = true
            clearTimeout(timer)
            clearTimeout(idleTimer)
            clearTimeout(hiddenTimer)
            if (typeof document !== "undefined") {
                document.removeEventListener("visibilitychange", onVisibilityChange)
            }
            ws?.close()
            ws = null
        },
    }
}
