export interface TabStripMetrics {
    scrollLeft: number
    clientWidth: number
    scrollWidth: number
    /** Tab edges in the strip's scroll coordinates. */
    tabStart: number
    tabEnd: number
    /** Edge fade inset; a side has one only while the strip can still scroll that way. */
    fade: number
    /** Width of one scroll button; Kumo shows one on each side that can still scroll. */
    button: number
    canScrollStart: boolean
    canScrollEnd: boolean
}

/**
 * Scroll position that shows the tab clear of the edge fades, or null when it already is.
 * Scrolling shows or hides Kumo's scroll buttons, which resizes the strip, so each candidate is
 * judged with the buttons its own position will show.
 */
export function revealTabScroll(m: TabStripMetrics): number | null {
    if (!m.canScrollStart && !m.canScrollEnd) return null
    const outer = m.clientWidth + (Number(m.canScrollStart) + Number(m.canScrollEnd)) * m.button
    let best: number | null = null
    for (const start of [false, true]) {
        for (const end of [false, true]) {
            const width = outer - (Number(start) + Number(end)) * m.button
            const max = Math.max(0, m.scrollWidth - width)
            // Kumo counts a side as scrollable once more than 1 px is left on it.
            let lo = Math.max(0, m.tabEnd - width + (end ? m.fade : 0), start ? 2 : 0)
            let hi = Math.min(max, m.tabStart - (start ? m.fade : 0), start ? max : 0)
            if (end) hi = Math.min(hi, max - 2)
            else lo = Math.max(lo, max)
            if (lo > hi) continue
            const x = Math.min(Math.max(m.scrollLeft, lo), hi)
            if (best === null || Math.abs(x - m.scrollLeft) < Math.abs(best - m.scrollLeft))
                best = x
        }
    }
    return best === null || Math.abs(best - m.scrollLeft) < 1 ? null : best
}
