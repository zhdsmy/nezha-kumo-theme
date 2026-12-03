import { HISTORY_CACHE_MS, nezha } from "@/adapters/nezha"
import { pollVisible } from "@/core/http"
import type { HistoryPoint, NodeInfo } from "@/core/model"
import { useEffect, useState } from "react"

import { useStore } from "./store"

/** Recompute date-bound data at local midnight, including after a suspended tab resumes. */
export function useLocalMidnight() {
    const [midnight, setMidnight] = useState(() => new Date().setHours(0, 0, 0, 0))
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>
        const tick = () => {
            clearTimeout(timer)
            setMidnight(new Date().setHours(0, 0, 0, 0))
            timer = setTimeout(tick, new Date().setHours(24, 0, 0, 0) - Date.now())
        }
        tick()
        document.addEventListener("visibilitychange", tick)
        return () => {
            clearTimeout(timer)
            document.removeEventListener("visibilitychange", tick)
        }
    }, [])
    return midnight
}

export function useDailyCounters(nodes: readonly NodeInfo[]) {
    const midnight = useLocalMidnight()
    const hours = useStore((s) => s.site?.recordHours ?? 0)
    const key = nodes.map((n) => n.id).join(",")
    const scopeKey = `${key}@${midnight}`
    const [result, setResult] = useState<{ key: string; points: Record<string, HistoryPoint[]> }>({
        key: scopeKey,
        points: {},
    })
    useEffect(() => {
        if (!hours || !key) return
        const ctrl = new AbortController()
        const ids = key.split(",").filter(Boolean)
        const stop = pollVisible(async () => {
            await Promise.all(
                ids.map(async (id) => {
                    const pts = await nezha
                        .loadHistory(id, 24, "counters", ctrl.signal)
                        .catch(() => (ctrl.signal.aborted ? null : []))
                    if (!pts || ctrl.signal.aborted) return
                    setResult((prev) => ({
                        key: scopeKey,
                        points:
                            prev.key === scopeKey ? { ...prev.points, [id]: pts } : { [id]: pts },
                    }))
                }),
            )
        }, HISTORY_CACHE_MS)
        return () => {
            ctrl.abort()
            stop()
        }
    }, [key, hours, midnight, scopeKey])
    if (!hours) return null
    if (!key) return {}
    return result.key === scopeKey ? result.points : null
}
