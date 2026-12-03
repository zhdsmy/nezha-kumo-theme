import { type Page, expect, test } from "@playwright/test"

import { mockNezha } from "./mock"

// The admin top bar shares these rules (apps/admin/tests/e2e/visual-backlog.spec.ts, X10).
const geometry = (page: Page) =>
    page.evaluate(() => {
        const r = (el: Element) => el.getBoundingClientRect()
        const bar = r(document.querySelector(".nk-topbar")!)
        const drawer = document.querySelector(".nk-drawer-trigger svg")
        const actions = [...document.querySelectorAll(".nk-topbar-actions > :is(button, a)")]
        const glyph = (el: Element) => r(el.querySelector("svg, .nk-avatar")!)
        return {
            drawerInset: drawer ? r(drawer).left - bar.left : null,
            endInset: bar.right - glyph(actions.at(-1)!).right,
            gaps: actions.slice(1).map((a, i) => r(a).left - r(actions[i]).right),
            targets: actions.map((a) => {
                const b = r(a),
                    g = glyph(a)
                return {
                    width: b.width,
                    height: b.height,
                    glyph: g.width,
                    dx: g.left - b.left - (b.right - g.right),
                    dy: g.top - b.top - (b.bottom - g.bottom),
                }
            }),
            labels: [
                ...document.querySelectorAll(
                    ".nk-topbar-actions :is(.action-label, .nk-action-label)",
                ),
            ].filter((l) => r(l).width > 0).length,
        }
    })

test("phone top bar: 44 px targets edge to edge, centered 18 px glyphs, matching end insets", async ({
    page,
}) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockNezha(page, { loggedIn: true })
    await page.goto("/")
    await page.locator("[data-server]").first().waitFor()
    const g = await geometry(page)
    expect(g.targets).toHaveLength(4)
    for (const t of g.targets) {
        expect(t.width).toBe(44)
        expect(t.height).toBe(44)
        expect(Math.abs(t.dx)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(t.dy)).toBeLessThanOrEqual(0.5)
    }
    // Three 18 px glyphs like the drawer icon, then the 20 px account avatar.
    expect(g.targets.map((t) => t.glyph)).toEqual([18, 18, 18, 20])
    expect(g.gaps).toEqual([0, 0, 0])
    // The avatar is 2 px wider than the drawer glyph, so its inset is 1 px smaller.
    expect(Math.abs(g.drawerInset! - g.endInset)).toBeLessThanOrEqual(1)
    expect(g.labels).toBe(0)
})

test("wide top bar: labelled actions and a 600-weight brand beside a 24 px logo", async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockNezha(page, { loggedIn: true })
    await page.goto("/")
    await page.locator("[data-server]").first().waitFor()
    const g = await geometry(page)
    // Three button labels and the account name.
    expect(g.labels).toBe(4)
    for (const t of g.targets) expect(t.height).toBe(32)
    expect(g.targets.map((t) => t.glyph)).toEqual([16, 16, 16, 20])
    const brand = await page.locator(".nk-sidebar:not([data-mobile]) .brand").evaluate((a) => ({
        logo: a.querySelector("svg")!.getBoundingClientRect().width,
        weight: getComputedStyle(a).fontWeight,
    }))
    expect(brand).toEqual({ logo: 24, weight: "600" })
})
