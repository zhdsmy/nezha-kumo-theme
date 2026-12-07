import { type Page, expect, test } from "@playwright/test"

import {
    REGION_COORDS,
    type RegionMarkerInput,
    clampLat,
    clusterMarkers,
    computeSphereMetrics,
    prepareCamera,
    weightedCameraCenter,
} from "../src/core/globe-math"
import frameFixture from "./fixtures/nezha-frame.json" with { type: "json" }
import { mockNezha } from "./mock"

declare global {
    interface Window {
        __nktRafCount?: number
        __nktHomeRenders?: number
        __nktDprListeners?: (() => void)[]
        __nktTouchPrevented?: boolean[]
    }
}

function markerPointOnCanvas(
    regions: readonly [string, number][],
    width: number,
    height: number,
    pickedRegion: string | null,
    targetCode: string,
) {
    const inputs: RegionMarkerInput[] = regions
        .filter(([code]) => code in REGION_COORDS)
        .map(([code, total]) => ({
            code,
            total,
            online: total,
            lat: REGION_COORDS[code][0],
            lon: REGION_COORDS[code][1],
        }))
    const camTarget =
        pickedRegion && REGION_COORDS[pickedRegion]
            ? { lat: REGION_COORDS[pickedRegion][0], lon: REGION_COORDS[pickedRegion][1] }
            : weightedCameraCenter(inputs)
    const cam = prepareCamera(camTarget.lat, camTarget.lon)
    const { cx, cy, radius } = computeSphereMetrics(width, height)
    const clusters = clusterMarkers(inputs, cam, cx, cy, radius, pickedRegion)
    const found = clusters.find((c) => c.members.some((m) => m.code === targetCode))
    if (!found) throw new Error(`Marker ${targetCode} not visible on front hemisphere`)
    return { x: found.x, y: found.y }
}

async function measureOverview(page: Page) {
    return page.evaluate(() => {
        const grid = document.querySelector<HTMLElement>(".metric-grid")!
        const tiles = Array.from(grid.querySelectorAll<HTMLElement>(".metric-tile")).map((el) => {
            const r = el.getBoundingClientRect()
            return {
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
                width: r.width,
                height: r.height,
            }
        })
        const globeEl = grid.querySelector<HTMLElement>(".globe-card")
        const g = globeEl?.getBoundingClientRect()
        const gr = grid.getBoundingClientRect()
        const main = document.querySelector<HTMLElement>(".nk-main")!
        return {
            mainWidth: main.getBoundingClientRect().width,
            grid: { left: gr.left, right: gr.right, top: gr.top, bottom: gr.bottom },
            tiles,
            globe: g
                ? {
                      left: g.left,
                      right: g.right,
                      top: g.top,
                      bottom: g.bottom,
                      width: g.width,
                      height: g.height,
                      diameter: Number(globeEl!.dataset.globeDiameter ?? 0),
                  }
                : null,
            docOverflow: document.documentElement.scrollWidth > window.innerWidth,
            mainOverflow: main.scrollWidth > main.clientWidth,
        }
    })
}

function assertAlignedGeometry(m: Awaited<ReturnType<typeof measureOverview>>, width: number) {
    expect(m.docOverflow, `doc overflow at ${width}`).toBe(false)
    expect(m.mainOverflow, `main overflow at ${width}`).toBe(false)
    expect(m.tiles).toHaveLength(4)
    expect(m.globe, `globe present at ${width}`).not.toBeNull()

    const [t0, t1, t2, t3] = m.tiles
    const g = m.globe!

    // 2x2 tile grid internal spacing = 12px and aligned edges
    expect(Math.abs(t0.top - t1.top)).toBeLessThanOrEqual(1)
    expect(Math.abs(t2.top - t3.top)).toBeLessThanOrEqual(1)
    expect(Math.abs(t1.left - t0.right - 12)).toBeLessThanOrEqual(1)
    expect(Math.abs(t3.left - t2.right - 12)).toBeLessThanOrEqual(1)
    expect(Math.abs(t2.top - t0.bottom - 12)).toBeLessThanOrEqual(1)

    if (m.mainWidth >= 640) {
        // Side-by-side: 2x2 tiles on left, globe spans 2 rows on right
        expect(Math.abs(g.top - t0.top), `side-by-side top at ${width}`).toBeLessThanOrEqual(1)
        expect(
            Math.abs(g.bottom - t2.bottom),
            `side-by-side bottom at ${width}`,
        ).toBeLessThanOrEqual(1)
        expect(
            Math.abs(g.left - t1.right - 12),
            `side-by-side gap at ${width}`,
        ).toBeLessThanOrEqual(1)
        expect(
            Math.abs(g.right - m.grid.right),
            `side-by-side right at ${width}`,
        ).toBeLessThanOrEqual(1)
    } else {
        // Stacked: 2x2 tiles on top, globe full-width below
        expect(Math.abs(g.left - t0.left), `stacked left at ${width}`).toBeLessThanOrEqual(1)
        expect(Math.abs(g.right - t1.right), `stacked right at ${width}`).toBeLessThanOrEqual(1)
        expect(Math.abs(g.top - t2.bottom - 12), `stacked gap at ${width}`).toBeLessThanOrEqual(1)
        if (width < 500) {
            expect(g.diameter).toBeGreaterThanOrEqual(240)
            expect(g.diameter).toBeLessThanOrEqual(300)
        }
    }
}

test.describe("overview dot-matrix globe", () => {
    test("syncs tab <-> globe selection, filters via marker click/toggle, coexists with ?group=, and renders tooltip", async ({
        page,
    }) => {
        await mockNezha(page)
        await page.addInitScript(() => localStorage.setItem("nkt:language", "en"))
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto("/")

        const globeCard = page.locator(".globe-card")
        const canvas = globeCard.locator("canvas.globe-canvas")
        await expect(canvas).toBeVisible()
        await expect(globeCard).toHaveAttribute("data-selected-region", "all")
        await expect(globeCard).toHaveAttribute("data-interactive", "true")
        await expect(canvas).toHaveAttribute(
            "aria-label",
            /China.*6\/6 online.*Hong Kong.*5\/6 online.*United States 5\/5 online.*Brazil 1\/1 online.*Japan 1\/1 online/,
        )

        const regionTabs = page.locator(".region-tabs")

        // 1. Clicking region tab updates URL, syncs globe data-selected-region and aria-label Selected
        await regionTabs.getByRole("tab", { name: /HK/ }).click()
        await expect(page).toHaveURL(/\/\?region=HK$/)
        await expect(globeCard).toHaveAttribute("data-selected-region", "HK")
        await expect(canvas).toHaveAttribute("aria-label", /Selected: Hong Kong/)
        await expect(page.locator("[data-server]")).toHaveCount(6)

        // 2. Clicking the selected HK marker (centered under reduced motion) toggles back to All
        const box = (await canvas.boundingBox())!
        const allRegions: [string, number][] = [
            ["CN", 6],
            ["HK", 6],
            ["US", 5],
            ["BR", 1],
            ["JP", 1],
        ]
        const hkSelectedPos = markerPointOnCanvas(allRegions, box.width, box.height, "HK", "HK")
        await canvas.click({ position: hkSelectedPos })
        await expect(page).toHaveURL(/\/$/)
        await expect(globeCard).toHaveAttribute("data-selected-region", "all")
        await expect(page.locator("[data-server]")).toHaveCount(20)
        await expect(regionTabs.getByRole("tab").first()).toHaveAttribute("aria-selected", "true")

        // 3. Hovering CN marker shows flag + regionName + online/total tooltip; clicking selects CN
        const cnAllPos = markerPointOnCanvas(allRegions, box.width, box.height, null, "CN")
        await canvas.hover({ position: cnAllPos })
        const tooltip = globeCard.locator('.globe-tooltip[role="tooltip"]')
        await expect(tooltip).toBeVisible()
        await expect(tooltip.locator("img.region-flag")).toHaveAttribute("src", "/flags/cn.svg")
        await expect(tooltip).toContainText("China")
        await expect(tooltip).toContainText("6/6")

        await canvas.click({ position: cnAllPos })
        await expect(page).toHaveURL(/\/\?region=CN$/)
        await expect(globeCard).toHaveAttribute("data-selected-region", "CN")
        // Stale tooltip hides when selection changes and camera jumps to CN; the pick keeps a label
        await expect(tooltip).toHaveCount(0)
        const pin = globeCard.locator('.globe-tooltip[aria-hidden="true"]')
        await expect(pin).toHaveText(/China.*6\/6/)
        await expect(page.locator("[data-server]")).toHaveCount(6)
        await expect(regionTabs.getByRole("tab", { name: /CN/ })).toHaveAttribute(
            "aria-selected",
            "true",
        )

        // 4. Coexists with ?group= filter: pick group first, then click CN marker on globe
        await page
            .locator("nav a")
            .filter({ has: page.locator('.nk-nav-label[title="🛜 宽带"]') })
            .click()
        await expect(page).toHaveURL(/\/\?group=/)
        await expect(page.locator("[data-server]")).toHaveCount(2)

        const groupBox = (await canvas.boundingBox())!
        const broadbandRegions: [string, number][] = [
            ["CN", 1],
            ["HK", 1],
        ]
        const cnGroupAllPos = markerPointOnCanvas(
            broadbandRegions,
            groupBox.width,
            groupBox.height,
            null,
            "CN",
        )
        await canvas.click({ position: cnGroupAllPos })
        await expect(page).toHaveURL(/group=.*region=CN/)
        await expect(globeCard).toHaveAttribute("data-selected-region", "CN")
        await expect(page.locator("[data-server]")).toHaveCount(1)

        // Toggle CN off via marker click while keeping ?group=
        const cnGroupPickedPos = markerPointOnCanvas(
            broadbandRegions,
            groupBox.width,
            groupBox.height,
            "CN",
            "CN",
        )
        await canvas.click({ position: cnGroupPickedPos })
        await expect(page).toHaveURL(/\/\?group=/)
        await expect(page).not.toHaveURL(/region=/)
        await expect(page.locator("[data-server]")).toHaveCount(2)

        // 5. Single-region group (offerRegions === false): globe stays visible, marker click does not filter
        await page
            .locator("nav a")
            .filter({ has: page.locator('.nk-nav-label[title="🏠 HomeLab"]') })
            .click()
        await expect(page.locator(".region-tabs")).toHaveCount(0)
        await expect(globeCard).toBeVisible()
        await expect(globeCard).toHaveAttribute("data-interactive", "false")
        const singleBox = (await canvas.boundingBox())!
        const cnSinglePos = markerPointOnCanvas(
            [["CN", 3]],
            singleBox.width,
            singleBox.height,
            null,
            "CN",
        )
        await canvas.click({ position: cnSinglePos })
        await expect(page).not.toHaveURL(/region=/)
        await expect(page.locator("[data-server]")).toHaveCount(3)
    })

    test("reveals the picked tab in the region strip and labels the picked marker", async ({
        page,
    }) => {
        await mockNezha(page)
        await page.addInitScript(() => localStorage.setItem("nkt:language", "en"))
        await page.setViewportSize({ width: 375, height: 812 })
        await page.goto("/?region=CN")

        const globeCard = page.locator(".globe-card")
        const canvas = globeCard.locator("canvas.globe-canvas")
        await expect(globeCard).toHaveAttribute("data-selected-region", "CN")
        const pin = globeCard.locator('.globe-tooltip[aria-hidden="true"]')
        await expect(pin).toHaveText(/China.*6\/6/)

        // How far the tab sits under an edge fade or outside the strip (0 = fully shown). A side
        // fades only while the strip can still scroll that way.
        const tabOverflow = (code: string) =>
            page.evaluate((c) => {
                const list = document.querySelector<HTMLElement>(".region-tabs .kumo-tabs-list")!
                const tab = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) =>
                    el.textContent?.includes(c),
                )!
                const fade = parseFloat(getComputedStyle(list).scrollPaddingLeft)
                const box = list.getBoundingClientRect()
                const r = tab.getBoundingClientRect()
                const start = box.left + (list.hasAttribute("data-overflow-start") ? fade : 0)
                const end = box.right - (list.hasAttribute("data-overflow-end") ? fade : 0)
                return Math.max(0, start - r.left, r.right - end)
            }, code)
        expect(await tabOverflow("JP")).toBeGreaterThan(0)

        const box = (await canvas.boundingBox())!
        const regions: [string, number][] = [
            ["CN", 6],
            ["HK", 6],
            ["US", 5],
            ["BR", 1],
            ["JP", 1],
        ]
        await canvas.click({
            position: markerPointOnCanvas(regions, box.width, box.height, "CN", "JP"),
        })
        await expect(page).toHaveURL(/\/\?region=JP$/)
        await expect.poll(() => tabOverflow("JP")).toBeLessThan(1)
        await expect(pin).toHaveText(/Japan\s*1\/1/)
        // The label stays over the picked marker, which the camera has centred.
        const pinBox = (await pin.boundingBox())!
        expect(Math.abs(pinBox.x + pinBox.width / 2 - (box.x + box.width / 2))).toBeLessThanOrEqual(
            1,
        )
        expect(pinBox.y + pinBox.height).toBeLessThan(box.y + box.height / 2)

        // A middle tab from the address: scrolling to it brings in the start button, which
        // narrows the strip, and the tab must still clear the end fade afterwards.
        await page.goto("/?region=US")
        await expect(globeCard).toHaveAttribute("data-selected-region", "US")
        await expect.poll(() => tabOverflow("US")).toBeLessThan(1)
        expect(await tabOverflow("US")).toBeLessThan(1)
    })

    test("aligns globe and tile grid across 375–1440, fold transitions, scrolled .nk-main, and matches no-globe baseline when showRegions is off", async ({
        page,
    }) => {
        let showRegions = true
        let stripCodes = false
        await mockNezha(page)
        await page.route("**/config.js", (route) =>
            route.fulfill({
                contentType: "application/javascript",
                body: `window.NezhaKumoConfig = ${JSON.stringify({ showRegions })};`,
            }),
        )
        await page.routeWebSocket("**/api/v1/ws/server", (ws) => {
            const now = Date.now()
            const servers = structuredClone(frameFixture.servers)
            servers.forEach((s) => {
                s.last_active = new Date(now).toISOString()
                if (stripCodes) {
                    s.country_code = ""
                    s.name = s.name.replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, "")
                }
            })
            ws.send(JSON.stringify({ now, servers }))
        })

        // 1. All 7 widths: 375, 393, 867, 952, 1024, 1280, 1440
        await page.goto("/")
        await expect(page.locator(".globe-canvas")).toBeVisible()

        for (const width of [375, 393, 867, 952, 1024, 1280, 1440]) {
            await page.setViewportSize({ width, height: 900 })
            await expect
                .poll(async () => (await measureOverview(page)).globe?.diameter ?? 0)
                .toBeGreaterThan(0)
            const m = await measureOverview(page)
            assertAlignedGeometry(m, width)
        }

        // 2. Geometry holds after scrolling .nk-main
        await page.setViewportSize({ width: 1440, height: 640 })
        await page.evaluate(() => {
            document.querySelector<HTMLElement>(".nk-main")!.scrollTop = 140
        })
        expect(
            await page.evaluate(() => document.querySelector<HTMLElement>(".nk-main")!.scrollTop),
        ).toBeGreaterThan(0)
        assertAlignedGeometry(await measureOverview(page), 1440)

        // 3. Fold flow: fresh 375x667 vs fresh 952x670 vs 375x667 -> 952x670 -> 375x667 without reload
        const trafficSub = page.locator(".metric-tile").nth(2).locator(".tile-sub")

        await page.setViewportSize({ width: 952, height: 670 })
        await page.goto("/")
        await expect(page.locator(".globe-canvas")).toBeVisible()
        await expect(trafficSub).toHaveText("Since local midnight")
        const fresh952 = await measureOverview(page)

        await page.setViewportSize({ width: 375, height: 667 })
        await page.goto("/")
        await expect(page.locator(".globe-canvas")).toBeVisible()
        await expect(trafficSub).toHaveText("Since local midnight")
        const fresh375 = await measureOverview(page)
        assertAlignedGeometry(fresh375, 375)

        await page.setViewportSize({ width: 952, height: 670 })
        await expect
            .poll(async () => (await measureOverview(page)).globe?.diameter)
            .toBe(fresh952.globe!.diameter)
        const unfolded952 = await measureOverview(page)
        assertAlignedGeometry(unfolded952, 952)
        expect(Math.abs(unfolded952.globe!.width - fresh952.globe!.width)).toBeLessThanOrEqual(1)
        expect(Math.abs(unfolded952.globe!.height - fresh952.globe!.height)).toBeLessThanOrEqual(1)
        expect(Math.abs(unfolded952.tiles[0].width - fresh952.tiles[0].width)).toBeLessThanOrEqual(
            1,
        )

        await page.setViewportSize({ width: 375, height: 667 })
        await expect
            .poll(async () => (await measureOverview(page)).globe?.diameter)
            .toBe(fresh375.globe!.diameter)
        const refolded375 = await measureOverview(page)
        assertAlignedGeometry(refolded375, 375)
        expect(Math.abs(refolded375.globe!.width - fresh375.globe!.width)).toBeLessThanOrEqual(1)
        expect(Math.abs(refolded375.globe!.height - fresh375.globe!.height)).toBeLessThanOrEqual(1)
        expect(Math.abs(refolded375.tiles[0].width - fresh375.tiles[0].width)).toBeLessThanOrEqual(
            1,
        )

        // 4. showRegions: false matches no-region-coords baseline pixel-for-pixel (4 cols at 1440)
        showRegions = true
        stripCodes = true
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto("/")
        await expect(page.locator("[data-server]")).toHaveCount(20)
        await expect(page.locator(".globe-card")).toHaveCount(0)
        const noCoordsBaseline = await measureOverview(page)

        showRegions = false
        stripCodes = false
        await page.reload()
        await expect(page.locator("[data-server]")).toHaveCount(20)
        await expect(page.locator(".globe-card")).toHaveCount(0)
        const showRegionsOff = await measureOverview(page)

        expect(showRegionsOff.tiles).toHaveLength(4)
        // All 4 tiles in one row at 1440px
        expect(
            Math.abs(showRegionsOff.tiles[0].top - showRegionsOff.tiles[3].top),
        ).toBeLessThanOrEqual(1)
        for (let i = 0; i < 4; i++) {
            expect(
                Math.abs(showRegionsOff.tiles[i].left - noCoordsBaseline.tiles[i].left),
            ).toBeLessThanOrEqual(1)
            expect(
                Math.abs(showRegionsOff.tiles[i].width - noCoordsBaseline.tiles[i].width),
            ).toBeLessThanOrEqual(1)
            expect(
                Math.abs(showRegionsOff.tiles[i].height - noCoordsBaseline.tiles[i].height),
            ).toBeLessThanOrEqual(1)
        }
    })

    test("stops requestAnimationFrame under prefers-reduced-motion, when scrolled offscreen, and when tab is hidden", async ({
        browser,
        baseURL,
    }) => {
        const countRafScript = () => {
            window.__nktRafCount = 0
            const orig = window.requestAnimationFrame.bind(window)
            window.requestAnimationFrame = (cb: FrameRequestCallback) => {
                window.__nktRafCount = (window.__nktRafCount ?? 0) + 1
                return orig(cb)
            }
        }

        // 1. Reduced motion: 0 continuous rAF over 3 seconds
        const reducedCtx = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            reducedMotion: "reduce",
        })
        const reducedPage = await reducedCtx.newPage()
        try {
            await reducedPage.addInitScript(countRafScript)
            await mockNezha(reducedPage)
            await reducedPage.goto(`${baseURL}/`)
            await expect(reducedPage.locator(".globe-canvas")).toBeVisible()
            await expect(reducedPage.locator(".globe-canvas")).toHaveCSS("touch-action", "pan-y")
            await reducedPage.waitForTimeout(150)

            const before3s = await reducedPage.evaluate(() => window.__nktRafCount ?? 0)
            await reducedPage.waitForTimeout(3000)
            const after3s = await reducedPage.evaluate(() => window.__nktRafCount ?? 0)
            expect(after3s - before3s).toBe(0)
        } finally {
            await reducedCtx.close()
        }

        // 2. Normal motion: spins in view, stops when scrolled offscreen or document hidden
        const motionCtx = await browser.newContext({
            viewport: { width: 375, height: 600 },
            reducedMotion: "no-preference",
        })
        const motionPage = await motionCtx.newPage()
        try {
            await motionPage.addInitScript(countRafScript)
            await mockNezha(motionPage)
            await motionPage.goto(`${baseURL}/`)
            await expect(motionPage.locator(".globe-canvas")).toBeVisible()

            const startCount = await motionPage.evaluate(() => window.__nktRafCount ?? 0)
            await motionPage.waitForTimeout(450)
            const spinningCount = await motionPage.evaluate(() => window.__nktRafCount ?? 0)
            expect(spinningCount - startCount).toBeGreaterThan(5)

            // Scroll .nk-main far down so .globe-card is completely offscreen
            await motionPage.evaluate(() => {
                const main = document.querySelector<HTMLElement>(".nk-main")!
                main.scrollTop = main.scrollHeight
            })
            await expect
                .poll(() =>
                    motionPage.evaluate(
                        () =>
                            document.querySelector(".globe-card")!.getBoundingClientRect().bottom <
                            0,
                    ),
                )
                .toBe(true)
            await motionPage.waitForTimeout(150)

            const offStart = await motionPage.evaluate(() => window.__nktRafCount ?? 0)
            await motionPage.waitForTimeout(1000)
            const offEnd = await motionPage.evaluate(() => window.__nktRafCount ?? 0)
            expect(offEnd - offStart).toBe(0)

            // Scroll back into view, then mark tab hidden
            await motionPage.evaluate(() => {
                document.querySelector<HTMLElement>(".nk-main")!.scrollTop = 0
            })
            await motionPage.waitForTimeout(200)
            await motionPage.evaluate(() => {
                Object.defineProperty(document, "visibilityState", {
                    value: "hidden",
                    configurable: true,
                })
                document.dispatchEvent(new Event("visibilitychange"))
            })
            await motionPage.waitForTimeout(100)

            const hidStart = await motionPage.evaluate(() => window.__nktRafCount ?? 0)
            await motionPage.waitForTimeout(1000)
            const hidEnd = await motionPage.evaluate(() => window.__nktRafCount ?? 0)
            expect(hidEnd - hidStart).toBe(0)
        } finally {
            await motionCtx.close()
        }
    })

    test("isolates GlobeCard chunk failure so tiles, region tabs, and all 20 servers keep working", async ({
        page,
    }) => {
        await mockNezha(page)
        await page.addInitScript(() => localStorage.setItem("nkt:language", "en"))
        await page.route(/GlobeCard/, (route) => route.abort("failed"))

        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto("/")

        await expect(page.locator("[data-server]")).toHaveCount(20)
        await expect(page.locator(".metric-tile")).toHaveCount(4)
        await expect(page.locator(".globe-card")).toHaveCount(0)

        const regionTabs = page.locator(".region-tabs")
        await expect(regionTabs).toBeVisible()
        await regionTabs.getByRole("tab", { name: /HK/ }).click()
        await expect(page).toHaveURL(/\/\?region=HK$/)
        await expect(page.locator("[data-server]")).toHaveCount(6)
    })

    test("keeps dragged camera across live frames, refreshes live tooltip counts, ignores swallowed pointerup, and avoids HomePage renders on tab hover", async ({
        page,
    }) => {
        await page.addInitScript(() => {
            localStorage.setItem("nkt:language", "en")
            window.__nktHomeRenders = 0
        })
        await page.route("**/src/pages/HomePage.tsx*", async (route) => {
            const response = await route.fetch()
            let body = await response.text()
            body = body.replace(
                /(export function HomePage\(\)\s*\{)/,
                "$1 window.__nktHomeRenders = (window.__nktHomeRenders || 0) + 1;",
            )
            await route.fulfill({ response, body })
        })

        await mockNezha(page)
        let pushServers: ((cnOnlineCount: number) => void) | null = null
        await page.routeWebSocket("**/api/v1/ws/server", (ws) => {
            pushServers = (cnOnlineCount: number) => {
                const now = Date.now()
                const servers = structuredClone(frameFixture.servers)
                let cnSeen = 0
                servers.forEach((s) => {
                    const isCn =
                        (s.country_code ?? "").toLowerCase() === "cn" || s.name.startsWith("🇨🇳")
                    const online = !isCn || cnSeen++ < cnOnlineCount
                    s.last_active = new Date(online ? now : now - 600_000).toISOString()
                })
                ws.send(JSON.stringify({ now, servers }))
            }
            pushServers(6)
        })

        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto("/")
        const globeCard = page.locator(".globe-card")
        const canvas = globeCard.locator("canvas.globe-canvas")
        await expect(canvas).toBeVisible()
        await expect(page.locator("[data-server]")).toHaveCount(20)
        // Wait for startup daily traffic & live seed fetches to settle before counting renders
        await expect(page.locator(".metric-tile").nth(2).locator(".tile-sub")).toHaveText(
            "Since local midnight",
        )
        // On a loaded machine those fetches keep rendering for a few seconds: count from a page
        // that has rendered nothing for 750 ms.
        let lastRenders = -1
        await expect
            .poll(
                async () => {
                    const renders = await page.evaluate(() => window.__nktHomeRenders ?? 0)
                    const quiet = renders === lastRenders
                    lastRenders = renders
                    return quiet
                },
                { intervals: [750], timeout: 15_000 },
            )
            .toBe(true)

        // 1. Hovering region tabs triggers 0 HomePage re-renders
        const rendersBeforeHover = await page.evaluate(() => window.__nktHomeRenders ?? 0)
        expect(rendersBeforeHover).toBeGreaterThan(0)
        const tabs = page.locator(".region-tabs").getByRole("tab")
        await tabs.nth(1).locator(".region-tab-inner").hover()
        await tabs.nth(2).locator(".region-tab-inner").hover()
        await tabs.nth(3).locator(".region-tab-inner").hover()
        await page.mouse.move(10, 10)
        const rendersAfterHover = await page.evaluate(() => window.__nktHomeRenders ?? 0)
        expect(rendersAfterHover).toBe(rendersBeforeHover)

        // 2. Live WebSocket update refreshes open tooltip's online/total count in place
        const box = (await canvas.boundingBox())!
        const allRegions: [string, number][] = [
            ["CN", 6],
            ["HK", 6],
            ["US", 5],
            ["BR", 1],
            ["JP", 1],
        ]
        const cnInitialPos = markerPointOnCanvas(allRegions, box.width, box.height, null, "CN")
        await canvas.hover({ position: cnInitialPos })
        const tooltip = globeCard.locator(".globe-tooltip")
        await expect(tooltip).toContainText("6/6")
        pushServers!(4)
        await expect(tooltip).toContainText("4/6")
        await expect(canvas).toHaveAttribute("aria-label", /China.*4\/6 online/)
        await page.mouse.move(10, 10)
        await expect(tooltip).toHaveCount(0)

        // 3. Swallowed pointerup (pointerdown with no pointerup, followed by buttons===0 hover) never drags
        await canvas.evaluate((el) => {
            const r = el.getBoundingClientRect()
            el.dispatchEvent(
                new PointerEvent("pointerdown", {
                    bubbles: true,
                    pointerId: 41,
                    pointerType: "mouse",
                    button: 0,
                    buttons: 1,
                    clientX: r.left + r.width / 2,
                    clientY: r.top + r.height / 2,
                }),
            )
            el.dispatchEvent(
                new PointerEvent("pointermove", {
                    bubbles: true,
                    pointerId: 41,
                    pointerType: "mouse",
                    button: 0,
                    buttons: 0,
                    clientX: r.left + r.width / 2 + 80,
                    clientY: r.top + r.height / 2,
                }),
            )
        })
        await expect(canvas).not.toHaveCSS("cursor", "grabbing")
        // CN marker is still at its un-dragged initial position
        await canvas.hover({ position: cnInitialPos })
        await expect(tooltip).toContainText("4/6")
        await page.mouse.move(10, 10)

        // 4. Dragging in All view under reduced motion stays put when live WebSocket frames arrive
        const startClientX = box.x + box.width / 2
        const startClientY = box.y + box.height / 2
        await page.mouse.move(startClientX, startClientY)
        await page.mouse.down()
        await page.mouse.move(startClientX + 70, startClientY, { steps: 6 })
        await page.mouse.up()

        // Push another live frame (CN online 4 -> 5); camera must NOT snap back to initial position
        pushServers!(5)
        await expect(canvas).toHaveAttribute("aria-label", /China.*5\/6 online/)

        const { radius } = computeSphereMetrics(box.width, box.height)
        const dLon = -(70 * (180 / Math.PI)) / Math.max(60, radius)
        const inputs: RegionMarkerInput[] = allRegions.map(([code, total]) => ({
            code,
            total,
            online: total,
            lat: REGION_COORDS[code][0],
            lon: REGION_COORDS[code][1],
        }))
        const baseCenter = weightedCameraCenter(inputs)
        const draggedCam = prepareCamera(baseCenter.lat, baseCenter.lon + dLon)
        const draggedClusters = clusterMarkers(
            inputs,
            draggedCam,
            box.width / 2,
            box.height / 2,
            radius,
            null,
        )
        const draggedCn = draggedClusters.find((c) => c.members.some((m) => m.code === "CN"))!
        expect(
            Math.hypot(draggedCn.x - cnInitialPos.x, draggedCn.y - cnInitialPos.y),
        ).toBeGreaterThan(35)
        await canvas.click({ position: { x: draggedCn.x, y: draggedCn.y } })
        await expect(page).toHaveURL(/\/\?region=CN$/)
    })

    test("a touch that starts on the sphere tilts the globe and keeps the page still; one beside it does neither", async ({
        browser,
        baseURL,
    }) => {
        const context = await browser.newContext({
            viewport: { width: 375, height: 812 },
            hasTouch: true,
            reducedMotion: "reduce",
        })
        const page = await context.newPage()
        try {
            await page.addInitScript(() => localStorage.setItem("nkt:language", "en"))
            await mockNezha(page)
            await page.goto(`${baseURL}/`)
            const canvas = page.locator(".globe-card canvas.globe-canvas")
            await expect(canvas).toBeVisible()
            await expect(page.locator("[data-server]")).toHaveCount(20)
            const box = (await canvas.boundingBox())!
            const { cx, cy, radius } = computeSphereMetrics(box.width, box.height)
            // The canvas corner is on the card but outside the sphere disk.
            expect(Math.hypot(cx - 3, cy - 3)).toBeGreaterThan(radius)

            const touchDrag = (fromX: number, fromY: number, dy: number) =>
                page.evaluate(
                    ({ fromX, fromY, dy }) => {
                        const el = document.querySelector<HTMLCanvasElement>(
                            ".globe-card canvas.globe-canvas",
                        )!
                        const r = el.getBoundingClientRect()
                        const fire = (type: string, step: number) =>
                            el.dispatchEvent(
                                new PointerEvent(type, {
                                    bubbles: true,
                                    pointerId: 9,
                                    pointerType: "touch",
                                    isPrimary: true,
                                    buttons: type === "pointerup" ? 0 : 1,
                                    clientX: r.left + fromX,
                                    clientY: r.top + fromY + (dy * step) / 7,
                                }),
                            )
                        fire("pointerdown", 0)
                        for (let step = 1; step <= 7; step++) fire("pointermove", step)
                        fire("pointerup", 7)
                    },
                    { fromX, fromY, dy },
                )
            const regions: [string, number][] = [
                ["CN", 6],
                ["HK", 6],
                ["US", 5],
                ["BR", 1],
                ["JP", 1],
            ]
            const inputs: RegionMarkerInput[] = regions.map(([code, total]) => ({
                code,
                total,
                online: total,
                lat: REGION_COORDS[code][0],
                lon: REGION_COORDS[code][1],
            }))
            const markerAt = (lat: number, lon: number, picked: string | null, code: string) => {
                const clusters = clusterMarkers(
                    inputs,
                    prepareCamera(lat, lon),
                    cx,
                    cy,
                    radius,
                    picked,
                )
                const found = clusters.find((c) => c.members.some((m) => m.code === code))!
                return { x: found.x, y: found.y }
            }

            // Only a touch that starts on the sphere cancels the page's own scrolling. Real taps go
            // through the browser's touch input; a listener after the canvas's reads the result.
            await page.evaluate(() => {
                window.__nktTouchPrevented = []
                document.addEventListener("touchstart", (e) =>
                    window.__nktTouchPrevented!.push(e.defaultPrevented),
                )
            })
            const center = weightedCameraCenter(inputs)
            const allView = clusterMarkers(
                inputs,
                prepareCamera(center.lat, center.lon),
                cx,
                cy,
                radius,
                null,
            )
            const bare = [
                [0, 0],
                [0, 60],
                [0, -60],
                [60, 0],
                [-60, 0],
            ]
                .map(([dx, dy]) => ({ x: cx + dx, y: cy + dy }))
                .find((p) =>
                    allView.every((c) => Math.hypot(c.x - p.x, c.y - p.y) > c.radius + 24),
                )!
            await canvas.tap({ position: bare })
            await canvas.tap({ position: { x: 3, y: 3 } })
            expect(await page.evaluate(() => window.__nktTouchPrevented)).toEqual([true, false])
            await expect(page).toHaveURL(/\/$/)

            // A vertical drag from the corner leaves the camera alone: CN is still where it was.
            await touchDrag(3, 3, 70)
            await canvas.tap({ position: markerAt(center.lat, center.lon, null, "CN") })
            await expect(page).toHaveURL(/\/\?region=CN$/)

            // The same drag on the sphere tilts it by the dragged distance, so HK moves with it.
            const [cnLat, cnLon] = REGION_COORDS.CN
            await touchDrag(cx, cy, -70)
            const tiltedLat = clampLat(cnLat - (70 * (180 / Math.PI)) / Math.max(60, radius))
            const hkBefore = markerAt(cnLat, cnLon, "CN", "HK")
            const hkAfter = markerAt(tiltedLat, cnLon, "CN", "HK")
            expect(Math.hypot(hkAfter.x - hkBefore.x, hkAfter.y - hkBefore.y)).toBeGreaterThan(35)
            await canvas.tap({ position: hkAfter })
            await expect(page).toHaveURL(/\/\?region=HK$/)
        } finally {
            await context.close()
        }
    })

    test("rebuilds the canvas backing store when the screen pixel ratio changes", async ({
        page,
        browserName,
    }) => {
        test.skip(browserName !== "chromium", "pixel ratio emulation uses CDP")
        // Headless Chromium changes devicePixelRatio under CDP emulation but never fires the
        // resolution query's change event, so record the globe's listener and fire it by hand.
        await page.addInitScript(() => {
            const listeners: (() => void)[] = []
            window.__nktDprListeners = listeners
            const matchMedia = window.matchMedia.bind(window)
            window.matchMedia = (query) => {
                const list = matchMedia(query)
                if (query.startsWith("(resolution:")) {
                    const add = list.addEventListener.bind(list)
                    list.addEventListener = ((type: string, listener: () => void) => {
                        if (type === "change") listeners.push(listener)
                        add(type, listener)
                    }) as typeof list.addEventListener
                }
                return list
            }
        })
        await mockNezha(page)
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto("/")
        const canvas = page.locator("canvas.globe-canvas")
        await expect(canvas).toBeVisible()
        const backing = () => canvas.evaluate((c) => (c as HTMLCanvasElement).width)
        const cssWidth = await canvas.evaluate((c) => c.getBoundingClientRect().width)
        await expect.poll(backing).toBe(Math.round(cssWidth))

        // Same CSS size on a denser screen: the ResizeObserver stays quiet.
        const cdp = await page.context().newCDPSession(page)
        await cdp.send("Emulation.setDeviceMetricsOverride", {
            width: 1440,
            height: 900,
            deviceScaleFactor: 2,
            mobile: false,
        })
        expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2)
        await page.evaluate(() => window.__nktDprListeners!.at(-1)!())
        await expect.poll(backing).toBe(Math.round(cssWidth * 2))
    })

    test("loading skeleton reserves the globe card only while the last fleet had a placeable region", async ({
        page,
    }) => {
        await mockNezha(page)
        await page.setViewportSize({ width: 1440, height: 900 })
        let release = () => {}
        const gate = new Promise<void>((resolve) => (release = resolve))
        await page.route("**/api/v1/setting", async (route) => {
            await gate
            await route.fallback()
        })
        const skeleton = page.locator(".loading-state .metric-grid")

        // First visit: nothing remembered, so the skeleton reserves the card.
        await page.goto("/")
        await expect(skeleton).toHaveAttribute("data-has-globe", "true")
        await expect(skeleton.locator(".globe-card")).toHaveCount(1)
        release()
        await expect(page.locator("canvas.globe-canvas")).toBeVisible()
        expect(await page.evaluate(() => localStorage.getItem("nkt:globe"))).toBe("true")

        // A fleet without placeable regions leaves the four-tile skeleton.
        await page.unrouteAll()
        await mockNezha(page)
        const held = new Promise<void>(() => {})
        await page.route("**/api/v1/setting", async (route) => {
            await held
            await route.fallback()
        })
        await page.evaluate(() => localStorage.setItem("nkt:globe", "false"))
        await page.reload()
        await expect(skeleton).toBeVisible()
        await expect(skeleton).not.toHaveAttribute("data-has-globe")
        await expect(skeleton.locator(".globe-card")).toHaveCount(0)
    })
})
