import { type Locator, type Page, chromium, expect, test, webkit } from "@playwright/test"

import { mockNezha } from "./mock"

const box = async (l: Locator) => (await l.boundingBox())!

// The avatar sits in the middle of the button: equal space above and below, and left and right
// when the button shows only the avatar.
async function expectCentered(button: Locator, avatar: Locator, horizontal: boolean) {
    const b = await box(button)
    const a = await box(avatar)
    expect(Math.abs(a.y - b.y - (b.y + b.height - a.y - a.height))).toBeLessThanOrEqual(1)
    if (horizontal)
        expect(Math.abs(a.x - b.x - (b.x + b.width - a.x - a.width))).toBeLessThanOrEqual(1)
}

async function openMenu(page: Page, trigger: Locator) {
    await trigger.click()
    const menu = page.getByRole("menu")
    await expect(menu).toBeVisible()
    // Kumo menus scale in from 95 % once the starting style is gone.
    await expect
        .poll(() =>
            menu.evaluate(
                (el) => !el.hasAttribute("data-starting-style") && !el.getAnimations().length,
            ),
        )
        .toBe(true)
    return menu
}

for (const [engine, driver] of Object.entries({ chromium, webkit })) {
    test(`${engine}: the account button shows the avatar and name and signs out`, async ({
        baseURL,
    }) => {
        const browser = await driver.launch()
        try {
            const context = await browser.newContext({ viewport: { width: 1000, height: 700 } })
            await context.addCookies([{ name: "nz-csrf", value: "csrf-token", url: baseURL! }])
            const page = await context.newPage()
            await mockNezha(page, { loggedIn: true })
            await page.goto(`${baseURL}/`)

            const trigger = page.getByRole("button", { name: "fixture", exact: true })
            const avatar = trigger.locator(".nk-avatar")
            await expect(avatar).toHaveText("FI")
            // getAvatarColor("fixture"), the same green as the admin's.
            await expect(avatar).toHaveCSS("background-color", "rgb(21, 128, 61)")
            expect(await box(avatar)).toMatchObject({ width: 20, height: 20 })
            await expect(trigger.locator(".nk-account-name")).toHaveText("fixture")
            await expectCentered(trigger, avatar, false)
            await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(0)

            // Rows match the other top-bar menus.
            const appearance = await openMenu(
                page,
                page.getByRole("button", { name: "Appearance" }),
            )
            const rowHeight = (await box(appearance.getByRole("menuitemradio").first())).height
            await page.keyboard.press("Escape")
            await expect(appearance).toHaveCount(0)

            const menu = await openMenu(page, trigger)
            // The button names the account, so the menu does not.
            await expect(menu.getByText("fixture", { exact: true })).toBeHidden()
            const dashboard = menu.getByRole("menuitem", { name: "Dashboard" })
            const signOut = menu.getByRole("menuitem", { name: "Sign out" })
            await expect(dashboard).toHaveAttribute("href", "/dashboard")
            expect((await box(dashboard)).height).toBe(rowHeight)
            expect((await box(signOut)).height).toBe(rowHeight)

            const logout = page.waitForRequest("**/api/v1/logout")
            await signOut.click()
            const request = await logout
            expect(request.method()).toBe("POST")
            expect(request.headers()["x-csrf-token"]).toBe("csrf-token")
            await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
            await expect(trigger).toHaveCount(0)
        } finally {
            await browser.close()
        }
    })

    test(`${engine}: below 768 px the account button shows only the avatar`, async ({
        baseURL,
    }) => {
        const browser = await driver.launch()
        try {
            const page = await browser.newPage({ viewport: { width: 375, height: 667 } })
            await mockNezha(page, { loggedIn: true })
            await page.goto(`${baseURL}/`)

            const trigger = page.getByRole("button", { name: "fixture", exact: true })
            const avatar = trigger.locator(".nk-avatar")
            await expect(avatar).toHaveText("FI")
            await expect(trigger.locator(".nk-account-name")).toBeHidden()
            expect(await box(trigger)).toMatchObject({ width: 44, height: 44 })
            await expectCentered(trigger, avatar, true)

            // The menu names the account instead.
            const menu = await openMenu(page, trigger)
            await expect(menu.getByText("fixture", { exact: true })).toBeVisible()
            await expect(menu.getByRole("menuitem")).toHaveText(["Dashboard", "Sign out"])
            await page.keyboard.press("Escape")
            await expect(menu).toHaveCount(0)

            // Unfolded and folded again without a reload, as on the foldable phone.
            for (const [width, height, wide] of [
                [952, 670, true],
                [375, 667, false],
            ] as const) {
                await page.setViewportSize({ width, height })
                await expect(trigger.locator(".nk-account-name")).toBeVisible({ visible: wide })
                await expectCentered(trigger, avatar, !wide)
                const reopened = await openMenu(page, trigger)
                await expect(reopened.getByText("fixture", { exact: true })).toBeVisible({
                    visible: !wide,
                })
                await page.keyboard.press("Escape")
                await expect(reopened).toHaveCount(0)
            }
            expect(await box(trigger)).toMatchObject({ width: 44, height: 44 })
        } finally {
            await browser.close()
        }
    })
}

test("a long account name is cut short and keeps the top bar on one line at 768 px", async ({
    page,
    baseURL,
}) => {
    await page.setViewportSize({ width: 768, height: 700 })
    await mockNezha(page, { loggedIn: true })
    const name = "a-very-long-account-name-for-truncation"
    await page.route("**/api/v1/profile", (route) =>
        route.fulfill({ json: { success: true, data: { username: name } } }),
    )
    await page.goto(`${baseURL}/`)
    const trigger = page.getByRole("button", { name, exact: true })
    const label = trigger.locator(".nk-account-name")
    await expect(label).toBeVisible()
    expect((await box(label)).width).toBeLessThanOrEqual(160)
    expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    const bar = page.locator(".nk-topbar")
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect((await box(trigger)).x + (await box(trigger)).width).toBeLessThanOrEqual(768)
})
