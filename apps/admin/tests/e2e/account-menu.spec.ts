import { type Locator, type Page, expect, test } from "@playwright/test"

async function mockDashboard(page: Page) {
    await page.route("**/api/v1/**", (route) => {
        const path = new URL(route.request().url()).pathname.slice("/api/v1/".length)
        const data =
            path === "profile"
                ? { id: 1, role: 0, username: "Michael" }
                : path === "setting"
                  ? { config: { site_name: "Fixture", language: "en-US" } }
                  : []
        return route.fulfill({ json: { success: true, data } })
    })
}

const box = async (l: Locator) => (await l.boundingBox())!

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

test("the account button shows the avatar and name, and its menu matches the language menu", async ({
    page,
}) => {
    await page.setViewportSize({ width: 1000, height: 700 })
    await mockDashboard(page)
    await page.goto("/dashboard/")

    const trigger = page.getByRole("button", { name: "Michael", exact: true })
    const avatar = trigger.locator(".nk-avatar")
    await expect(avatar).toHaveText("MI")
    // getAvatarColor("Michael"); the theme draws the same avatar for the same name.
    await expect(avatar).toHaveCSS("background-color", "rgb(21, 128, 61)")
    expect(await box(avatar)).toMatchObject({ width: 20, height: 20 })
    await expect(trigger.locator(".nk-account-name")).toHaveText("Michael")
    const b = await box(trigger)
    const a = await box(avatar)
    expect(Math.abs(a.y - b.y - (b.y + b.height - a.y - a.height))).toBeLessThanOrEqual(1)

    const language = await openMenu(page, page.getByRole("button", { name: "Language" }))
    const radio = language.getByRole("menuitemradio").first()
    const row = await radio.evaluate((el) => {
        const s = getComputedStyle(el)
        return { height: el.getBoundingClientRect().height, font: s.fontSize, weight: s.fontWeight }
    })
    await page.keyboard.press("Escape")
    await expect(language).toHaveCount(0)

    const menu = await openMenu(page, trigger)
    // The button names the account, so the menu does not.
    await expect(menu.getByText("Michael", { exact: true })).toBeHidden()
    const items = menu.getByRole("menuitem")
    await expect(items).toHaveText(["Profile", "System settings", "Log out"])
    for (const item of await items.all()) {
        expect(
            await item.evaluate((el) => {
                const s = getComputedStyle(el)
                return {
                    height: el.getBoundingClientRect().height,
                    font: s.fontSize,
                    weight: s.fontWeight,
                }
            }),
        ).toEqual(row)
        // Phosphor icons, as in the top bar and the sidebar.
        await expect(item.locator("svg")).toHaveCount(1)
        await expect(item.locator("svg.lucide")).toHaveCount(0)
        expect(await box(item.locator("svg"))).toMatchObject({ width: 16, height: 16 })
    }
})

test("below 768 px the account button shows only the avatar and the menu names the account", async ({
    page,
}) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await mockDashboard(page)
    await page.goto("/dashboard/")

    const trigger = page.getByRole("button", { name: "Michael", exact: true })
    await expect(trigger.locator(".nk-avatar")).toHaveText("MI")
    await expect(trigger.locator(".nk-account-name")).toBeHidden()
    expect(await box(trigger)).toMatchObject({ width: 44, height: 44 })

    const menu = await openMenu(page, trigger)
    await expect(menu.getByText("Michael", { exact: true })).toBeVisible()
    await expect(menu.getByRole("menuitem")).toHaveText(["Profile", "System settings", "Log out"])
})
