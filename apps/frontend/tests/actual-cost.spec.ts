import { type Page, expect, test } from "@playwright/test"

import { mockNezha } from "./mock"

// Server 6 is the first card. Its private note makes it free, so the cost total sits $1.00/mo
// below the fee total (every other paid plan is USD 12.00 a year).
const privateNotes = { 6: JSON.stringify({ billingDataMod: { actualAmount: "USD 0.00" } }) }

const card = (page: Page) => page.locator('[data-server="6"]')
const total = async (page: Page) =>
    Number((await page.locator(".cost-button .cost-value").innerText()).replace(/[^\d.]/g, ""))
const basisButton = (page: Page) => page.getByRole("button", { name: "Billing view", exact: true })

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nkt:language", "en"))
})

test("visitors get no billing view switch and see plan fees", async ({ page }) => {
    await mockNezha(page, { privateNotes })
    await page.goto("/")
    await expect(page.locator(".cost-button")).toContainText("Monthly fees")
    await expect(card(page).locator(".card-facts")).toContainText("Plan fee")
    await expect(card(page).locator(".card-facts")).not.toContainText("Actual cost")
    await expect(page.getByRole("button", { name: "Appearance" })).toBeVisible()
    await expect(basisButton(page)).toHaveCount(0)
})

test("signed in, the top bar switches the home page between actual costs and plan fees", async ({
    page,
    browser,
}) => {
    const visitor = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await visitor.addInitScript(() => localStorage.setItem("nkt:language", "en"))
    await mockNezha(visitor, { privateNotes })
    await visitor.goto("/")
    await expect(card(visitor).locator(".card-facts")).toContainText("Plan fee")
    await expect(visitor.locator(".cost-button .cost-value")).toHaveText(/\d/)
    const visitorHeight = await card(visitor).evaluate((e) => e.getBoundingClientRect().height)
    const visitorFees = await total(visitor)
    await visitor.close()

    await mockNezha(page, { privateNotes, loggedIn: true })
    await page.goto("/")
    // actual costs by default once signed in
    await expect(basisButton(page)).toContainText("Actual cost")
    await expect(card(page).locator(".card-facts")).toContainText("Actual cost$0.00/mo")
    await expect(card(page).locator(".card-facts")).not.toContainText("Plan fee")
    await expect(page.locator(".cost-button")).toContainText("Monthly cost")
    await expect.poll(() => total(page)).toBeCloseTo(visitorFees - 1, 2)
    // one cell swaps for another, so the card keeps the visitor's height
    expect(await card(page).evaluate((e) => e.getBoundingClientRect().height)).toBeCloseTo(
        visitorHeight,
        0,
    )
    // a node without a private amount costs its plan fee
    await expect(page.locator('[data-server="19"] .card-facts')).toContainText(
        "Actual cost$1.00/mo",
    )

    await basisButton(page).click()
    await expect(page.getByRole("menuitemradio")).toHaveText(["Plan fee", "Actual cost"])
    await page.getByRole("menuitemradio", { name: "Plan fee", exact: true }).click()
    await expect(basisButton(page)).toContainText("Plan fee")
    await expect(card(page).locator(".card-facts")).toContainText("Plan fee$1.00/mo")
    await expect(page.locator(".cost-button")).toContainText("Monthly fees")
    await expect.poll(() => total(page)).toBeCloseTo(visitorFees, 2)

    // the choice is kept per browser, and the yearly period still applies to it
    await page.reload()
    await expect(basisButton(page)).toContainText("Plan fee")
    await page.locator(".cost-button").click()
    await page.getByRole("menuitemradio", { name: "Yearly", exact: true }).click()
    await expect(page.locator(".cost-button")).toContainText("Yearly fees")
    await page.keyboard.press("Escape")
    await basisButton(page).click()
    await page.getByRole("menuitemradio", { name: "Actual cost", exact: true }).click()
    await expect(page.locator(".cost-button")).toContainText("Yearly cost")
    await expect(card(page).locator(".card-facts")).toContainText("Actual cost$0.00/yr")
})

test("the switch fits the top bar as an icon on a phone in every language", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 })
    await mockNezha(page, { privateNotes, loggedIn: true })
    for (const lang of ["zh-CN", "zh-HK", "zh-TW", "ja", "en"]) {
        await page.addInitScript((l) => localStorage.setItem("nkt:language", l), lang)
        await page.goto("/")
        await expect(page.locator(".cost-button .cost-value")).toHaveText(/\d/)
        const m = await page.evaluate(() => {
            const bar = document.querySelector(".nk-topbar")!
            const rects = [...bar.querySelectorAll("button, a")]
                .map((b) => b.getBoundingClientRect())
                .filter((r) => r.width > 0)
            return {
                count: rects.length,
                overflow: document.documentElement.scrollWidth - innerWidth,
                barOverflow: bar.scrollWidth - bar.clientWidth,
                overlaps: rects.some((a, i) =>
                    rects.some(
                        (b, j) =>
                            i < j &&
                            a.left < b.right - 1 &&
                            b.left < a.right - 1 &&
                            a.top < b.bottom - 1 &&
                            b.top < a.bottom - 1,
                    ),
                ),
                rightmost: Math.max(...rects.map((r) => r.right)) - innerWidth,
            }
        })
        expect(m.count, lang).toBeGreaterThanOrEqual(4)
        expect(m.overflow, lang).toBeLessThanOrEqual(0)
        expect(m.barOverflow, lang).toBeLessThanOrEqual(0)
        expect(m.overlaps, lang).toBe(false)
        expect(m.rightmost, lang).toBeLessThanOrEqual(0)
    }
})
