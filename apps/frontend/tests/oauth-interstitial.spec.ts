import { type Route, chromium, expect, test, webkit } from "@playwright/test"

import { mockNezha } from "./mock"

for (const [engine, driver] of Object.entries({ chromium, webkit })) {
    test(`${engine}: OAuth sign-in covers the page until the provider page loads`, async ({
        baseURL,
    }) => {
        const browser = await driver.launch()
        try {
            const page = await browser.newPage({ viewport: { width: 375, height: 667 } })
            await mockNezha(page)
            const held: Route[] = []
            await page.route("**/api/v1/oauth2/**", (route) => void held.push(route))
            await page.route("https://auth.example.test/**", (route) =>
                route.fulfill({
                    contentType: "text/html",
                    body: "<title>Provider</title><h1>Provider sign-in</h1>",
                }),
            )
            await page.goto(`${baseURL}/`)
            await page.getByRole("button", { name: "Sign in", exact: true }).click()
            const dialog = page.getByRole("dialog")
            const interstitial = page.locator(".nk-oauth")

            await dialog.getByRole("button", { name: "Continue with GitHub" }).click()
            await expect(interstitial).toContainText("Going to GitHub…")
            await expect(dialog).toHaveCount(0)
            expect(await interstitial.boundingBox()).toEqual({
                x: 0,
                y: 0,
                width: 375,
                height: 667,
            })

            // A failed request brings the dialog back with the error.
            await expect.poll(() => held.length).toBe(1)
            await held.shift()!.fulfill({ status: 500, json: { success: false, error: "down" } })
            await expect(interstitial).toHaveCount(0)
            await expect(dialog.getByRole("alert")).toHaveText(
                "Could not reach the server. Try again.",
            )

            await dialog.getByRole("button", { name: "Continue with GitHub" }).click()
            await expect(interstitial).toBeVisible()
            await expect.poll(() => held.length).toBe(1)
            await held.shift()!.fulfill({
                json: { success: true, data: { redirect: "https://auth.example.test/authorize" } },
            })
            await expect(page.getByRole("heading", { name: "Provider sign-in" })).toBeVisible()

            // Back from the provider, with or without the bfcache.
            await page.goBack()
            await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible()
            await expect(interstitial).toHaveCount(0)
            // The admin callback page reads these to name GitHub and come back here.
            expect(
                await page.evaluate(() => [
                    sessionStorage.getItem("nk-oauth-provider"),
                    sessionStorage.getItem("nk-oauth-return"),
                ]),
            ).toEqual(["GitHub", "/"])
        } finally {
            await browser.close()
        }
    })
}
