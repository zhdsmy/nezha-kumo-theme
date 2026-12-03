import { chromium, expect, test, webkit } from "@playwright/test"

// Nezha ends every OAuth sign-in on the admin login page. One that started in
// the theme must go back to the theme page it started on.
for (const [engine, driver] of Object.entries({ chromium, webkit })) {
    test(`${engine}: an OAuth sign-in started in the theme returns to its page`, async ({
        baseURL,
    }) => {
        expect(new URL(baseURL!).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/)
        const browser = await driver.launch()
        try {
            const page = await browser.newPage({ viewport: { width: 375, height: 667 } })
            await page.route(/\/server\/6(\?|#|$)/, (route) =>
                route.fulfill({ contentType: "text/html", body: "<h1>Theme node page</h1>" }),
            )
            await page.route("**/api/v1/**", (route) =>
                route.fulfill({
                    json: route.request().url().endsWith("/profile")
                        ? { success: true, data: { id: 1, username: "admin", role: 0 } }
                        : { success: true, data: { config: { oauth2_providers: ["GitHub"] } } },
                }),
            )
            // Stands in for the theme page that started the sign-in.
            await page.goto(`${baseURL}/server/6`)
            await page.evaluate(() => {
                sessionStorage.setItem("nk-oauth-provider", "GitHub")
                sessionStorage.setItem("nk-oauth-return", "/server/6#load")
            })
            await page.goto(`${baseURL}/dashboard/login?oauth2=true`)
            await expect(page.getByRole("heading", { name: "Theme node page" })).toBeVisible()
            expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe("/server/6#load")
            expect(
                await page.evaluate(() => [
                    sessionStorage.getItem("nk-oauth-provider"),
                    sessionStorage.getItem("nk-oauth-return"),
                ]),
            ).toEqual([null, null])
            // The callback page replaced itself, so Back skips it.
            await page.goBack()
            expect(new URL(page.url()).pathname).toBe("/server/6")
        } finally {
            await browser.close()
        }
    })
}
