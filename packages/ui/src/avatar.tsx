import type { ReactNode } from "react"

const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

// Each fill achieves >= 5.0:1 WCAG contrast against #ffffff in both light and dark modes.
const AVATAR_PALETTE = [
    "#1d4ed8",
    "#0f766e",
    "#15803d",
    "#b45309",
    "#be123c",
    "#6d28d9",
    "#0369a1",
    "#c2410c",
] as const

export function getAvatarInitials(username?: string | null): string {
    const trimmed = (username ?? "").trim()
    if (!trimmed) return ""
    const chars = Array.from(trimmed)
    if (CJK_CHAR_RE.test(chars[0])) {
        return chars[0]
    }
    const parts = trimmed.split(/[\s._-]+/).filter(Boolean)
    if (parts.length >= 2) {
        const first = Array.from(parts[0])[0] ?? ""
        const second = Array.from(parts[1])[0] ?? ""
        if (CJK_CHAR_RE.test(first)) return first
        if (CJK_CHAR_RE.test(second)) return first.toUpperCase()
        return (first + second).toUpperCase()
    }
    if (chars.length >= 2 && CJK_CHAR_RE.test(chars[1])) {
        return chars[0].toUpperCase()
    }
    return chars.slice(0, 2).join("").toUpperCase()
}

export function getAvatarColor(username?: string | null): {
    backgroundColor: string
    color: string
} {
    const trimmed = (username ?? "").trim()
    if (!trimmed) {
        return { backgroundColor: "#475569", color: "#ffffff" }
    }
    let hash = 2166136261
    for (const ch of trimmed) {
        hash ^= ch.codePointAt(0)!
        hash = Math.imul(hash, 16777619)
    }
    const backgroundColor = AVATAR_PALETTE[(hash >>> 0) % AVATAR_PALETTE.length]
    return { backgroundColor, color: "#ffffff" }
}

export interface AccountBadgeProps {
    username?: string | null
    /** Shown in the circle when the name gives no initials. */
    fallback: ReactNode
}

/**
 * The content of the top-bar account button in the theme and the admin: the
 * initials on a colored circle, then the name. Below 768 px the name is hidden
 * like the other top-bar labels, and the account menu shows it instead
 * (`.nk-account-heading`).
 */
export function AccountBadge({ username, fallback }: AccountBadgeProps) {
    return (
        <>
            <span className="nk-avatar" style={getAvatarColor(username)} aria-hidden="true">
                {getAvatarInitials(username) || fallback}
            </span>
            {username && <span className="nk-action-label nk-account-name">{username}</span>}
        </>
    )
}
