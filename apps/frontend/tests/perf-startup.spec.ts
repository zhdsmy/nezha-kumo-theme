import {
    type Browser,
    type Page,
    type Route,
    chromium,
    expect,
    test,
    webkit,
} from "@playwright/test"

import fixture from "./fixtures/nezha-frame.json" with { type: "json" }
import { mockNezha } from "./mock"

declare global {
    interface Window {
        __wsCount: number
        __hidden: boolean
    }
}

async function trackWebSockets(page: Page) {
    await page.addInitScript(() => {
        window.__wsCount = 0
        const Orig = window.WebSocket
        window.WebSocket = class extends Orig {
            constructor(url: string | URL, protocols?: string | string[]) {
                super(url, protocols)
                if (String(url).includes("/api/v1/ws/server")) window.__wsCount++
            }
        }
    })
}

async function installVisibilityControl(page: Page, initiallyHidden = false) {
    await page.addInitScript((hidden) => {
        window.__hidden = hidden
        Object.defineProperty(document, "hidden", {
            configurable: true,
            get: () => window.__hidden,
        })
        Object.defineProperty(document, "visibilityState", {
            configurable: true,
            get: () => (window.__hidden ? "hidden" : "visible"),
        })
    }, initiallyHidden)
}

async function setPageHidden(page: Page, hidden: boolean) {
    await page.evaluate((next) => {
        window.__hidden = next
        document.dispatchEvent(new Event("visibilitychange"))
    }, hidden)
}

test.describe("startup, early socket handoff, hidden pause, and progressive counters", () => {
    const browsers: Partial<Record<"chromium" | "webkit", Browser>> = {}

    test.beforeAll(async () => {
        browsers.chromium = await chromium.launch()
        browsers.webkit = await webkit.launch()
    })

    test.afterAll(async () => {
        await Promise.all([browsers.chromium?.close(), browsers.webkit?.close()])
    })

    for (const engine of ["chromium", "webkit"] as const) {
        test(`${engine}: opens 1 WebSocket per load and starts profile, setting and groups in parallel`, async ({
            baseURL,
        }) => {
            const context = await browsers[engine]!.newContext({
                viewport: { width: 1280, height: 800 },
                locale: "en-US",
            })
            const page = await context.newPage()
            try {
                await mockNezha(page)
                await trackWebSockets(page)

                let releaseProfile!: () => void
                let profileReleased = false
                let wsCountWhileProfilePending = 0
                const profileGate = new Promise<void>((r) => {
                    releaseProfile = r
                })
                const seen = new Set<string>()
                const checkParallel = async () => {
                    if (
                        !profileReleased &&
                        seen.has("profile") &&
                        seen.has("setting") &&
                        seen.has("server-group")
                    ) {
                        profileReleased = true
                        wsCountWhileProfilePending = await page.evaluate(() => window.__wsCount)
                        releaseProfile()
                    }
                }
                await page.route("**/api/v1/**", async (route) => {
                    const path = new URL(route.request().url()).pathname
                    if (path.endsWith("/profile")) {
                        seen.add("profile")
                        void checkParallel()
                        await profileGate
                    } else if (path.endsWith("/setting")) {
                        seen.add("setting")
                        void checkParallel()
                    } else if (path.endsWith("/server-group")) {
                        seen.add("server-group")
                        void checkParallel()
                    }
                    await route.fallback()
                })

                await page.goto(`${baseURL}/`)
                await expect(page.locator("[data-server]")).toHaveCount(20)
                expect(wsCountWhileProfilePending).toBe(1)
                expect(await page.evaluate(() => window.__wsCount)).toBe(1)

                await page.reload()
                await expect(page.locator("[data-server]")).toHaveCount(20)
                expect(await page.evaluate(() => window.__wsCount)).toBe(1)

                await page.goto(`${baseURL}/server/6`)
                await expect(page.locator("#node-panel-network")).toBeAttached()
                expect(await page.evaluate(() => window.__wsCount)).toBe(1)
            } finally {
                await context.close()
            }
        })

        test(`${engine}: adopts early WebSocket and renders latest buffered frame without waiting for next frame`, async ({
            baseURL,
        }) => {
            const context = await browsers[engine]!.newContext({
                viewport: { width: 1280, height: 800 },
                locale: "en-US",
            })
            const page = await context.newPage()
            try {
                await mockNezha(page)
                await trackWebSockets(page)

                let releaseMain!: () => void
                const mainGate = new Promise<void>((r) => {
                    releaseMain = r
                })
                await page.route("**/src/main.tsx*", async (route) => {
                    await mainGate
                    await route.continue()
                })
                await page.routeWebSocket("**/api/v1/ws/server", (ws) => {
                    const now = Date.now()
                    const base = fixture.servers[0]
                    // Frame 1 carries public_note ($12/yr => $1.00/mo); Frame 2 updates CPU to 77% and omits public_note.
                    ws.send(
                        JSON.stringify({
                            now,
                            servers: [
                                {
                                    ...base,
                                    id: 6,
                                    name: "Early Server",
                                    last_active: new Date(now).toISOString(),
                                    public_note: JSON.stringify({
                                        billingDataMod: { amount: "USD 12.00", cycle: "Year" },
                                    }),
                                    state: { ...base.state, cpu: 15 },
                                },
                            ],
                        }),
                    )
                    ws.send(
                        JSON.stringify({
                            now: now + 2000,
                            servers: [
                                {
                                    ...base,
                                    id: 6,
                                    name: "Early Server",
                                    last_active: new Date(now + 2000).toISOString(),
                                    state: { ...base.state, cpu: 77 },
                                },
                            ],
                        }),
                    )
                    setTimeout(releaseMain, 30)
                })

                await page.goto(`${baseURL}/`)
                const card = page.locator('[data-server="6"]')
                await expect(card).toContainText("77.0%")
                await expect(card.locator(".card-facts")).toContainText("$1.00/mo")
                expect(await page.evaluate(() => window.__wsCount)).toBe(1)
            } finally {
                await context.close()
            }
        })

        test(`${engine}: opens a fresh WebSocket when the early inline connection closed before takeover`, async ({
            baseURL,
        }) => {
            const context = await browsers[engine]!.newContext({
                viewport: { width: 1280, height: 800 },
                locale: "en-US",
            })
            const page = await context.newPage()
            try {
                await mockNezha(page)
                await trackWebSockets(page)

                let releaseMain!: () => void
                const mainGate = new Promise<void>((r) => {
                    releaseMain = r
                })
                await page.route("**/src/main.tsx*", async (route) => {
                    await mainGate
                    await route.continue()
                })
                let attempt = 0
                await page.routeWebSocket("**/api/v1/ws/server", (ws) => {
                    attempt++
                    if (attempt === 1) {
                        ws.close()
                        setTimeout(releaseMain, 30)
                        return
                    }
                    const now = Date.now()
                    ws.send(
                        JSON.stringify({
                            now,
                            servers: fixture.servers.map((s) => ({
                                ...s,
                                last_active: new Date(now).toISOString(),
                            })),
                        }),
                    )
                })

                await page.goto(`${baseURL}/`)
                await expect(page.locator("[data-server]")).toHaveCount(20)
                await expect(page.getByRole("alert")).toHaveCount(0)
                expect(await page.evaluate(() => window.__wsCount)).toBe(2)
            } finally {
                await context.close()
            }
        })

        test(`${engine}: stays open under 30s hidden, closes at 30s, reconnects silently, and backfills live chart gap`, async ({
            baseURL,
        }) => {
            const context = await browsers[engine]!.newContext({
                viewport: { width: 1280, height: 800 },
                locale: "en-US",
            })
            const page = await context.newPage()
            try {
                let now = Date.now()
                await page.clock.install({ time: now })
                await installVisibilityControl(page, false)
                await mockNezha(page)

                let noStoreMetricFetches = 0
                await page.route("**/api/v1/server/6/metrics*", async (route) => {
                    noStoreMetricFetches++
                    await route.fallback()
                })

                const sockets: {
                    closed: boolean
                    send: (ts: number, cpu: number) => void
                }[] = []
                let holdReconnectFrame = false
                await page.routeWebSocket("**/api/v1/ws/server", (ws) => {
                    const entry = {
                        closed: false,
                        send: (ts: number, cpu: number) =>
                            ws.send(
                                JSON.stringify({
                                    now: ts,
                                    servers: [
                                        {
                                            ...fixture.servers[0],
                                            id: 6,
                                            last_active: new Date(ts).toISOString(),
                                            state: { ...fixture.servers[0].state, cpu },
                                        },
                                    ],
                                }),
                            ),
                    }
                    ws.onClose(() => {
                        entry.closed = true
                    })
                    sockets.push(entry)
                    if (!holdReconnectFrame) entry.send(now, 20)
                })

                await page.goto(`${baseURL}/server/6#load`)
                await expect(page.locator(".chart-card").first()).toBeVisible()
                await expect.poll(() => noStoreMetricFetches).toBeGreaterThanOrEqual(10)

                now = (await page.evaluate(() => Date.now())) + 100
                await page.clock.pauseAt(now)

                // Hidden for < 30 s: must NOT close.
                await setPageHidden(page, true)
                now += 15_000
                await page.clock.runFor(15_000)
                sockets[0].send(now, 22)
                await expect(page.locator("main")).toContainText("CPU22%")
                now += 14_900
                await page.clock.runFor(14_900)
                expect(sockets[0].closed).toBe(false)
                expect(sockets).toHaveLength(1)

                await setPageHidden(page, false)
                expect(sockets).toHaveLength(1)

                // Hidden for full 30 s: closes cleanly and stays closed while hidden.
                await setPageHidden(page, true)
                now += 30_000
                await page.clock.runFor(30_000)
                await expect.poll(() => sockets[0].closed).toBe(true)
                now += 30_000
                await page.clock.runFor(30_000)
                expect(sockets).toHaveLength(1)

                // Return to foreground: reconnects immediately without topbar/banner error state.
                holdReconnectFrame = true
                const fetchesBeforeResume = noStoreMetricFetches
                await setPageHidden(page, false)
                await expect.poll(() => sockets.length).toBe(2)
                await expect(page.locator(".topbar-reconnect")).toHaveCount(0)
                await expect(page.locator(".disconnect-banner")).toHaveCount(0)

                // First resumed frame after >10s gap triggers backfillLive for the chart hole.
                now += 2_000
                sockets[1].send(now, 35)
                await expect.poll(() => noStoreMetricFetches).toBeGreaterThan(fetchesBeforeResume)
                await expect(page.locator(".topbar-reconnect")).toHaveCount(0)
            } finally {
                await context.close()
            }
        })

        test(`${engine}: loads cleanly after opening in a hidden background tab without error or retry state`, async ({
            baseURL,
        }) => {
            const context = await browsers[engine]!.newContext({
                viewport: { width: 1280, height: 800 },
                locale: "en-US",
            })
            const page = await context.newPage()
            try {
                await page.clock.install({ time: Date.now() })
                await installVisibilityControl(page, true)
                await mockNezha(page)
                await trackWebSockets(page)

                await page.goto(`${baseURL}/`)
                // Exceeds both FIRST_FRAME_TIMEOUT_MS (15s) and HIDDEN_CLOSE_MS (30s) while hidden.
                await page.clock.runFor(45_000)
                expect(await page.evaluate(() => window.__wsCount)).toBe(0)
                await expect(page.getByRole("alert")).toHaveCount(0)

                await setPageHidden(page, false)
                await expect(page.locator("[data-server]")).toHaveCount(20)
                expect(await page.evaluate(() => window.__wsCount)).toBe(1)
                await expect(page.locator(".topbar-reconnect")).toHaveCount(0)
                await expect(page.locator(".disconnect-banner")).toHaveCount(0)
                await expect(page.getByRole("alert")).toHaveCount(0)
            } finally {
                await context.close()
            }
        })

        test(`${engine}: displays daily traffic progressively as each server arrives and cancels queued home counters on navigation`, async ({
            baseURL,
        }) => {
            const context = await browsers[engine]!.newContext({
                viewport: { width: 1280, height: 800 },
                locale: "en-US",
            })
            const page = await context.newPage()
            try {
                await mockNezha(page)
                let holdTransfer = true
                const held: Route[] = []
                await page.route("**/api/v1/server/*/metrics*", async (route) => {
                    const url = new URL(route.request().url())
                    const isTransfer = url.searchParams.get("metric")?.includes("transfer")
                    if (!isTransfer || !holdTransfer) return route.fallback()
                    if (url.pathname.includes("/server/6/")) return route.fallback()
                    held.push(route)
                })

                await page.goto(`${baseURL}/`)
                const tile = page
                    .locator(".metric-tile")
                    .filter({ has: page.getByText("Today’s traffic", { exact: true }) })
                await expect(tile.locator(".tile-sub")).toContainText("1/20 nodes")
                await expect(tile.locator(".tile-value")).not.toHaveText("—")
                expect(held.length).toBeGreaterThan(0)

                holdTransfer = false
                await Promise.all(held.splice(0).map((r) => r.fallback()))
                await expect(tile.locator(".tile-sub")).toHaveText("Since local midnight")
            } finally {
                await context.close()
            }

            // Part 2: Navigating from home to a tail node cancels queued home counter requests.
            const navCtx = await browsers[engine]!.newContext({
                viewport: { width: 1280, height: 800 },
                locale: "en-US",
            })
            const navPage = await navCtx.newPage()
            try {
                await mockNezha(navPage)
                let leftHome = false
                const homePending: Route[] = []
                const requestedServers = new Set<string>()
                await navPage.route("**/api/v1/server/*/metrics*", async (route) => {
                    const match = /\/server\/(\d+)\/metrics/.exec(route.request().url())
                    const serverId = match?.[1] ?? ""
                    requestedServers.add(serverId)
                    if (!leftHome) {
                        homePending.push(route)
                        return
                    }
                    await route.fallback()
                })

                await navPage.goto(`${baseURL}/`)
                await expect(navPage.locator("[data-server]")).toHaveCount(20)
                // Wait until all 8 global request slots are occupied by home metrics.
                await expect.poll(() => homePending.length).toBe(8)

                // Pick a tail server whose home counter requests are still sitting in the queue.
                const tailId = await navPage
                    .locator("[data-server]")
                    .last()
                    .getAttribute("data-server")
                expect(tailId).toBeTruthy()
                expect(requestedServers.has(tailId!)).toBe(false)

                leftHome = true
                await navPage.locator(`[data-server="${tailId}"] a.card-name`).click()
                const netTraffic = navPage
                    .locator("#node-panel-network dl > div")
                    .filter({ has: navPage.getByText("Today’s traffic", { exact: true }) })
                    .locator("dd")
                await expect(netTraffic).not.toHaveText("—")
                // Queued home counter requests were aborted rather than drained ahead of the node page.
                expect(requestedServers.size).toBeLessThanOrEqual(5)
                await Promise.all(homePending.splice(0).map((r) => r.abort().catch(() => {})))
            } finally {
                await navCtx.close()
            }
        })
    }
})
