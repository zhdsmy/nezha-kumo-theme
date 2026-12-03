import { type Browser, type Page, chromium, expect, test, webkit } from "@playwright/test"
import { type ChildProcess, spawn } from "node:child_process"
import { createServer } from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { mockNezha } from "./mock"

// The theme and the admin share the top bar. Their menus must match: same width, row height,
// font, icon size, text inset and the space right of the text.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const adminDir = path.resolve(__dirname, "../../admin")
const username = "Michael"

async function openTheme(page: Page, baseURL: string) {
    await page.addInitScript(() => localStorage.setItem("nkt:language", "zh-CN"))
    await mockNezha(page, { loggedIn: true })
    await page.route("**/api/v1/profile", (route) =>
        route.fulfill({ json: { success: true, data: { username } } }),
    )
    await page.goto(`${baseURL}/`)
}

async function openAdmin(page: Page, adminBase: string, path = "/dashboard/", signedIn = true) {
    await page.addInitScript(() => localStorage.setItem("language", "zh-CN"))
    await page.route("**/api/v1/**", (route) => {
        const api = new URL(route.request().url()).pathname.slice("/api/v1/".length)
        if (api === "profile" && !signedIn)
            return route.fulfill({ json: { success: false, error: "ApiErrorUnauthorized" } })
        const data =
            api === "profile"
                ? { id: 1, role: 0, username }
                : api === "setting"
                  ? { config: { site_name: "Fixture", language: "zh-CN" } }
                  : []
        return route.fulfill({ json: { success: true, data } })
    })
    await page.goto(adminBase + path)
}

/** The last three top-bar menus: appearance, language, account. */
const menuTriggers = (page: Page) =>
    page
        .locator('.nk-topbar-actions > [aria-haspopup="menu"]')
        .all()
        .then((all) => all.slice(-3))

async function measureMenu(page: Page, trigger: number) {
    await (await menuTriggers(page))[trigger].click()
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
    const metrics = await menu.evaluate((el) => {
        const m = el.getBoundingClientRect()
        const textBox = (node: Element) => {
            const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
            const range = document.createRange()
            let left = Infinity
            let right = 0
            while (walker.nextNode()) {
                range.selectNodeContents(walker.currentNode)
                const r = range.getBoundingClientRect()
                if (!r.width) continue
                left = Math.min(left, r.left)
                right = Math.max(right, r.right)
            }
            return { left: Math.round(left - m.left), right: Math.round(m.right - right) }
        }
        const rows = [...el.querySelectorAll('[role^="menuitem"]')].map((row) => {
            const icon = row.querySelector(":scope > svg, :scope > span > svg")
            return {
                text: row.textContent,
                height: row.getBoundingClientRect().height,
                font: getComputedStyle(row).fontSize,
                icon: icon ? icon.getBoundingClientRect().width : 0,
                ...textBox(row),
            }
        })
        const heading = [...el.querySelectorAll(".nk-account-heading")].find(
            (h) => h.getBoundingClientRect().height > 1 && h.textContent,
        )
        return {
            width: m.width,
            right: Math.round(window.innerWidth - m.right),
            rows,
            heading: heading
                ? {
                      height: heading.getBoundingClientRect().height,
                      font: getComputedStyle(heading).fontSize,
                      ...textBox(heading),
                  }
                : null,
        }
    })
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    return metrics
}

test.describe("theme and admin top-bar menus match", () => {
    let adminServer: ChildProcess | undefined
    let adminBase = ""
    const browsers: Record<string, Browser> = {}

    test.beforeAll(async () => {
        const port = await new Promise<number>((resolve) => {
            const probe = createServer().listen(0, "127.0.0.1", () => {
                const addr = probe.address()
                probe.close(() => resolve(typeof addr === "object" && addr ? addr.port : 0))
            })
        })
        adminBase = `http://127.0.0.1:${port}`
        // Run from the admin directory: Tailwind finds the admin's classes from there.
        adminServer = spawn(
            "pnpm",
            ["exec", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
            { cwd: adminDir, stdio: "ignore" },
        )
        await expect
            .poll(
                () =>
                    fetch(`${adminBase}/dashboard/`).then(
                        (r) => r.ok,
                        () => false,
                    ),
                {
                    timeout: 60_000,
                },
            )
            .toBe(true)
        browsers.chromium = await chromium.launch()
        browsers.webkit = await webkit.launch()
    })

    test.afterAll(async () => {
        adminServer?.kill()
        await Promise.allSettled(Object.values(browsers).map((b) => b.close()))
    })

    for (const engine of ["chromium", "webkit"])
        for (const width of [375, 1000])
            test(`${engine} @${width}`, async ({ baseURL }) => {
                const context = await browsers[engine].newContext({
                    viewport: { width, height: 700 },
                    reducedMotion: "reduce",
                })
                try {
                    const theme = await context.newPage()
                    const admin = await context.newPage()
                    await openTheme(theme, baseURL!)
                    await openAdmin(admin, adminBase)
                    for (const page of [theme, admin])
                        await expect(
                            page.getByRole("button", { name: username, exact: true }),
                        ).toBeVisible()

                    const label = (i: number) => ["appearance", "language", "account"][i]
                    for (const i of [0, 1, 2]) {
                        const t = await measureMenu(theme, i)
                        const a = await measureMenu(admin, i)
                        const at = `${label(i)} menu`
                        expect.soft(a.width, `${at} width`).toBe(t.width)
                        expect.soft(a.right, `${at} distance from the window edge`).toBe(t.right)
                        expect.soft(a.rows[0].height, `${at} row height`).toBe(t.rows[0].height)
                        expect.soft(a.rows[0].font, `${at} font size`).toBe(t.rows[0].font)
                        expect.soft(a.rows[0].left, `${at} text inset`).toBe(t.rows[0].left)
                        if (i < 2) continue
                        // 管理后台 and 个人信息 have the same length, then 登出 in both.
                        const [tFirst, tLast] = [t.rows[0], t.rows.at(-1)!]
                        const [aFirst, aLast] = [a.rows[0], a.rows.at(-1)!]
                        expect
                            .soft(aFirst.right, "space right of a four-character row")
                            .toBe(tFirst.right)
                        expect.soft(aLast.right, "space right of 登出").toBe(tLast.right)
                        expect.soft(aFirst.icon, "icon size").toBe(tFirst.icon)
                        expect.soft(aFirst.icon).toBe(16)
                        if (width < 768) {
                            expect.soft(t.heading, "theme menu names the account").not.toBeNull()
                            expect
                                .soft(a.heading, "admin menu names the account")
                                .toEqual(t.heading)
                        } else {
                            expect.soft(t.heading, "theme menu repeats the name").toBeNull()
                            expect.soft(a.heading, "admin menu repeats the name").toBeNull()
                        }
                    }
                } finally {
                    await context.close()
                }
            })

    // The admin login page has no top bar, only its buttons; they keep the theme's edge.
    for (const engine of ["chromium", "webkit"])
        for (const width of [375, 1000])
            test(`login page ${engine} @${width}`, async ({ baseURL }) => {
                const context = await browsers[engine].newContext({
                    viewport: { width, height: 700 },
                    reducedMotion: "reduce",
                })
                try {
                    const theme = await context.newPage()
                    const admin = await context.newPage()
                    await mockNezha(theme)
                    await theme.goto(`${baseURL}/`)
                    await openAdmin(admin, adminBase, "/dashboard/login", false)
                    const edge = (page: Page) =>
                        page.evaluate(() => {
                            const buttons = [
                                ...document.querySelectorAll(".nk-topbar-actions > :is(button, a)"),
                            ].filter((b) => b.getBoundingClientRect().width > 0)
                            return Math.round(
                                window.innerWidth - buttons.at(-1)!.getBoundingClientRect().right,
                            )
                        })
                    await expect(
                        theme.getByRole("button", { name: "Sign in", exact: true }),
                    ).toBeVisible()
                    await expect(admin.getByRole("button", { name: "登录" })).toBeVisible()
                    expect(await edge(admin), "space right of the last button").toBe(
                        await edge(theme),
                    )
                } finally {
                    await context.close()
                }
            })
})
