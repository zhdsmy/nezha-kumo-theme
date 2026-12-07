import { describe, expect, it } from "vitest"

import { type TabStripMetrics, revealTabScroll } from "../src/core/tab-strip"

// Measured at 375 px: All, CN, HK, US, BR, JP in an 418 px strip with 44 px scroll buttons.
const TABS = { all: [2, 60], cn: [60, 131], us: [202, 273], jp: [345, 416] } as const
const atStart = { scrollLeft: 0, clientWidth: 299, canScrollStart: false, canScrollEnd: true }
const atEnd = { scrollLeft: 119, clientWidth: 299, canScrollStart: true, canScrollEnd: false }

function strip(
    tab: keyof typeof TABS,
    position: Pick<
        TabStripMetrics,
        "scrollLeft" | "clientWidth" | "canScrollStart" | "canScrollEnd"
    >,
): TabStripMetrics {
    const [tabStart, tabEnd] = TABS[tab]
    return { ...position, scrollWidth: 418, tabStart, tabEnd, fade: 48, button: 44 }
}

describe("revealTabScroll", () => {
    it("scrolls to the end for the last tab", () => {
        expect(revealTabScroll(strip("jp", atStart))).toBe(119)
    })

    it("leaves room for the start button that the scroll itself brings in", () => {
        // On the current 299 px width 22 px would do, but the start button then narrows the
        // strip to 255 px and pushes US back under the end fade.
        const x = revealTabScroll(strip("us", atStart))!
        expect(x).toBe(66)
        expect(273 - x).toBeLessThanOrEqual(255 - 48)
    })

    it("scrolls back to the start for the first tabs", () => {
        expect(revealTabScroll(strip("all", atEnd))).toBe(0)
        expect(revealTabScroll(strip("cn", atEnd))).toBe(12)
    })

    it("keeps a tab that is already clear", () => {
        expect(revealTabScroll(strip("cn", atStart))).toBeNull()
        expect(revealTabScroll(strip("jp", atEnd))).toBeNull()
    })

    it("does nothing when the strip does not scroll", () => {
        expect(
            revealTabScroll({
                ...strip("jp", atStart),
                clientWidth: 600,
                canScrollEnd: false,
            }),
        ).toBeNull()
    })
})
