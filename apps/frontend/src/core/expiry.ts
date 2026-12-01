import { cycleDays } from "../../../../packages/shared/public-note"
import type { Cycle, NodeInfo } from "./model"

export const EXPIRY_DANGER_DAYS = 7
export const EXPIRY_WARN_DAYS = 30
export const LONG_TERM_DAYS = 3650

export type ExpiryState =
    | { kind: "longTerm"; at: number | null; level?: undefined }
    | { kind: "autoRenew"; at: null; level?: undefined }
    | { kind: "renews"; at: number; days: number; level?: undefined }
    | { kind: "expired"; at: number; level: "danger" }
    | { kind: "expiring"; at: number; days: number; level?: "warn" | "danger" }

const DAY_MS = 86_400_000
const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0)

export const calendarDays = (at: number, now = Date.now()) =>
    Math.max(0, Math.round((startOfDay(at) - startOfDay(now)) / DAY_MS))

/** Advance `base` by `steps` cycles from the original date without cumulative month-end drift. */
export function addCycles(
    base: number,
    { count, unit }: Cycle,
    steps: number,
    offsetMin = -new Date(base).getTimezoneOffset(),
): number {
    if (steps <= 0) return base
    const n = steps * count
    if (unit === "Day" || unit === "Week") return base + n * (unit === "Week" ? 7 : 1) * DAY_MS
    const shift = offsetMin * 60_000,
        d = new Date(base + shift),
        day = d.getUTCDate()
    d.setUTCMonth(d.getUTCMonth() + n * (unit === "Year" ? 12 : 1) + 1, 0)
    return d.setUTCDate(Math.min(day, d.getUTCDate())) - shift
}

/**
 * When a billing date stops counting as current. A bare midnight (local, or in the note's own
 * zone) carries only a day: vendors often list just a due date and keep the service through
 * it, so the date stays current until the next midnight. Other times are exact.
 */
function billingDateEnds(at: number, tz?: number): number {
    const local = new Date(at)
    if (local.setHours(0, 0, 0, 0) === at) return local.setDate(local.getDate() + 1)
    return tz !== undefined && (at + tz * 60_000) % DAY_MS === 0 ? at + DAY_MS : at
}

export function resolveExpiry(node: NodeInfo, now = Date.now()): ExpiryState | null {
    const base = node.expiredAt
    if (base === 0) return { kind: "longTerm", at: null }
    if (!base || base < 0 || (node.autoRenewal && !node.cycle))
        return node.autoRenewal ? { kind: "autoRenew", at: null } : null
    const ended = (at: number) => billingDateEnds(at, node.tz) <= now
    if (!node.autoRenewal && ended(base)) return { kind: "expired", at: base, level: "danger" }
    let at = base
    if (node.autoRenewal && ended(at)) {
        // Start just below the true step count (1.05 d per nominal day, less the date-only
        // day), then walk forward.
        let k = Math.max(
            0,
            Math.floor((now - DAY_MS - base) / (cycleDays(node.cycle!) * 1.05 * DAY_MS)),
        )
        do at = addCycles(base, node.cycle!, ++k, node.tz)
        while (ended(at))
    }
    const days = calendarDays(at, now)
    return days > LONG_TERM_DAYS
        ? { kind: "longTerm", at }
        : node.autoRenewal
          ? { kind: "renews", at, days }
          : {
                kind: "expiring",
                at,
                days,
                level:
                    days <= EXPIRY_DANGER_DAYS
                        ? "danger"
                        : days <= EXPIRY_WARN_DAYS
                          ? "warn"
                          : undefined,
            }
}
