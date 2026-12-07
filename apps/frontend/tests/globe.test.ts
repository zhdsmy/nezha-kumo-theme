import { describe, expect, it } from "vitest"

import {
    CULL_Z,
    HALO_SPREAD_PX,
    LIGHT_BUCKETS,
    MAX_MARKER_RADIUS_PX,
    MIN_MARKER_GAP_PX,
    PULSE_SPREAD_PX,
    REGION_COORDS,
    type RegionMarkerInput,
    clampLat,
    clusterMarkers,
    clusterPreparedMarkers,
    computeSphereMetrics,
    dotLightBucket,
    getLandDots,
    isLandAt,
    latLonToVec3,
    markerRadius,
    nextRegionOnClusterClick,
    prepareCamera,
    prepareMarkers,
    projectLatLon,
    resolveCameraTarget,
    shortestLonDelta,
    stepCriticallyDamped,
    stepLongitudeSpring,
    weightedCameraCenter,
} from "../src/core/globe-math"
import { GLOBE_CODES } from "../src/core/globe.manifest"

describe("globe Natural Earth data", () => {
    it("matches GLOBE_CODES manifest with REGION_COORDS keys and covers required ISO alpha-2 regions", () => {
        const coordCodes = Object.keys(REGION_COORDS).sort()
        expect([...GLOBE_CODES].sort()).toEqual(coordCodes)

        const required = [
            "TW",
            "HK",
            "MO",
            "SG",
            "CN",
            "US",
            "JP",
            "DE",
            "GB",
            "FR",
            "NO",
            "BR",
        ] as const
        for (const code of required) {
            expect(GLOBE_CODES.has(code), `GLOBE_CODES missing ${code}`).toBe(true)
            const coord = REGION_COORDS[code]
            expect(coord, `REGION_COORDS missing ${code}`).toBeDefined()
            const [lat, lon] = coord
            expect(lat).toBeGreaterThanOrEqual(-90)
            expect(lat).toBeLessThanOrEqual(90)
            expect(lon).toBeGreaterThanOrEqual(-180)
            expect(lon).toBeLessThanOrEqual(180)
        }

        // France and Norway (-99 ISO_A2 in Natural Earth) must resolve to European mainland
        expect(REGION_COORDS.FR[0]).toBeGreaterThan(40)
        expect(REGION_COORDS.FR[1]).toBeGreaterThan(-5)
        expect(REGION_COORDS.NO[0]).toBeGreaterThan(58)
    })

    it("distinguishes land and ocean at reference coordinates and builds unit-length land dot vectors", () => {
        expect(isLandAt(39.9, 116.4)).toBe(true) // Beijing 39.9N 116.4E
        expect(isLandAt(23, 13)).toBe(true) // Sahara 23N 13E
        expect(isLandAt(0, -160)).toBe(false) // Central Pacific 0N 160W
        expect(isLandAt(40, -40)).toBe(false) // North Atlantic 40N 40W

        const dots = getLandDots()
        expect(dots.length % 3).toBe(0)
        expect(dots.length / 3).toBeGreaterThan(2000)
        for (let i = 0; i < dots.length; i += 3) {
            const len = Math.hypot(dots[i], dots[i + 1], dots[i + 2])
            expect(len).toBeCloseTo(1, 5)
        }
    })
})

describe("globe rotation, projection, and back-face culling", () => {
    it("projects the camera target to screen center with z = 1 and culls the antipode", () => {
        const cam = prepareCamera(22.45, 114.1)
        const center = projectLatLon(22.45, 114.1, cam, 150, 130, 120)
        expect(center).not.toBeNull()
        expect(center!.x).toBeCloseTo(150, 5)
        expect(center!.y).toBeCloseTo(130, 5)
        expect(center!.z).toBeCloseTo(1, 5)

        // Antipodal point (-22.45, -65.9) faces away from viewer -> culled
        expect(projectLatLon(-22.45, -65.9, cam, 150, 130, 120)).toBeNull()

        // Horizon point just past 90° arc (z <= CULL_Z) is culled
        const eqCam = prepareCamera(0, 0)
        expect(projectLatLon(0, 90, eqCam, 100, 100, 100)).toBeNull()
        const nearLimb = projectLatLon(0, 88, eqCam, 100, 100, 100)
        expect(nearLimb).not.toBeNull()
        expect(nearLimb!.z).toBeGreaterThan(CULL_Z)
    })

    it("maps east to +x on screen and north to -y on screen", () => {
        const cam = prepareCamera(0, 0)
        const east = projectLatLon(0, 45, cam, 100, 100, 100)!
        const north = projectLatLon(45, 0, cam, 100, 100, 100)!
        expect(east.x).toBeGreaterThan(100)
        expect(east.y).toBeCloseTo(100, 5)
        expect(north.x).toBeCloseTo(100, 5)
        expect(north.y).toBeLessThan(100)

        const [ux, uy, uz] = latLonToVec3(35.6, 139.7)
        expect(Math.hypot(ux, uy, uz)).toBeCloseTo(1, 6)
        const bucket = dotLightBucket(0, 0, 1)
        expect(bucket).toBeGreaterThanOrEqual(0)
        expect(bucket).toBeLessThan(LIGHT_BUCKETS)
    })

    it("converges critically damped springs across the antimeridian without overshoot", () => {
        expect(shortestLonDelta(170, -170)).toBeCloseTo(20, 6)
        expect(shortestLonDelta(-170, 170)).toBeCloseTo(-20, 6)

        let lon = 170
        let vel = 0
        for (let i = 0; i < 90; i++) {
            ;[lon, vel] = stepLongitudeSpring(lon, vel, -170, 8, 1 / 60)
        }
        expect(shortestLonDelta(lon, -170)).toBeCloseTo(0, 2)

        let lat = 0
        let latVel = 0
        for (let i = 0; i < 90; i++) {
            ;[lat, latVel] = stepCriticallyDamped(lat, latVel, 35, 8, 1 / 60)
            expect(lat).toBeLessThanOrEqual(35.001)
        }
        expect(lat).toBeCloseTo(35, 2)
    })
})

describe("marker clustering and click cycle rules", () => {
    it("merges close markers (HK + MO), prevents halo/pulse clipping, and keeps mock fleet markers non-overlapping at 375px", () => {
        const { cx, cy, radius } = computeSphereMetrics(343, 274)
        expect(radius * 2).toBeGreaterThanOrEqual(240)
        expect(radius * 2).toBeLessThanOrEqual(300)
        // Neither outer atmospheric halo nor extreme limb marker pulse ring clips at card edges
        expect(radius + HALO_SPREAD_PX).toBeLessThanOrEqual(cy)
        expect(radius + MAX_MARKER_RADIUS_PX + PULSE_SPREAD_PX).toBeLessThanOrEqual(cy)

        expect(clampLat(85)).toBe(65)
        expect(clampLat(-80, 45)).toBe(-45)
        expect(resolveCameraTarget("HK", { lat: 0, lon: 0 })).toEqual({
            lat: REGION_COORDS.HK[0],
            lon: REGION_COORDS.HK[1],
        })
        expect(resolveCameraTarget("ZZ", { lat: 12, lon: 34 })).toEqual({ lat: 12, lon: 34 })
        expect(resolveCameraTarget(null, { lat: 12, lon: 34 })).toEqual({ lat: 12, lon: 34 })

        // Mock fleet regions (CN 6, HK 6, US 5, BR 1, JP 1) + nearby MO 2 & TW 2
        const inputs: RegionMarkerInput[] = [
            ["CN", 6, 6],
            ["HK", 6, 6],
            ["US", 5, 5],
            ["MO", 2, 2],
            ["TW", 2, 1],
            ["BR", 1, 1],
            ["JP", 1, 1],
        ].map(([code, total, online]) => ({
            code: code as string,
            total: total as number,
            online: online as number,
            lat: REGION_COORDS[code as string][0],
            lon: REGION_COORDS[code as string][1],
        }))

        const prepared = prepareMarkers(inputs)
        for (let lon = -180; lon < 180; lon += 15) {
            const cam = prepareCamera(weightedCameraCenter(inputs).lat, lon)
            const clusters = clusterPreparedMarkers(prepared, cam, cx, cy, radius, "MO")
            for (let i = 1; i < clusters.length; i++) {
                expect(clusters[i].z).toBeGreaterThanOrEqual(clusters[i - 1].z)
            }
            for (const c of clusters) {
                expect(Math.hypot(c.x - cx, c.y - cy)).toBeLessThanOrEqual(radius + 1e-6)
            }
            for (let i = 0; i < clusters.length; i++) {
                for (let j = i + 1; j < clusters.length; j++) {
                    const dist = Math.hypot(
                        clusters[i].x - clusters[j].x,
                        clusters[i].y - clusters[j].y,
                    )
                    expect(dist).toBeGreaterThanOrEqual(
                        clusters[i].radius + clusters[j].radius + MIN_MARKER_GAP_PX - 1e-6,
                    )
                }
            }
        }

        // Facing Pearl River Delta: HK (6) and MO (2) are < 2px apart and merge deterministically
        const prdCam = prepareCamera(22.3, 113.8)
        const prdClusters = clusterMarkers(
            inputs.filter((m) => m.code === "HK" || m.code === "MO"),
            prdCam,
            cx,
            cy,
            radius,
            null,
        )
        expect(prdClusters).toHaveLength(1)
        const merged = prdClusters[0]
        expect(merged.members.map((m) => m.code)).toEqual(["HK", "MO"])
        expect(merged.total).toBe(8)
        expect(merged.radius).toBeCloseTo(markerRadius(8), 5)

        // Deterministic click cycle: none -> HK -> MO -> null ("all")
        expect(nextRegionOnClusterClick(merged, null)).toBe("HK")
        expect(nextRegionOnClusterClick(merged, "US")).toBe("HK")
        expect(nextRegionOnClusterClick(merged, "HK")).toBe("MO")
        expect(nextRegionOnClusterClick(merged, "MO")).toBeNull()

        // Single-member cluster toggles: none -> JP -> null
        const single = { members: [inputs.find((m) => m.code === "JP")! as never] }
        expect(nextRegionOnClusterClick(single, null)).toBe("JP")
        expect(nextRegionOnClusterClick(single, "JP")).toBeNull()
    })

    it("nudges HK and TW apart instead of merging them, each by at most its own radius", () => {
        // 375 px viewport: the live globe canvas is 341 x 274.
        const { cx, cy, radius } = computeSphereMetrics(341, 274)
        const inputs: RegionMarkerInput[] = [
            ["HK", 7],
            ["TW", 3],
            ["CN", 4],
        ].map(([code, total]) => ({
            code: code as string,
            total: total as number,
            online: total as number,
            lat: REGION_COORDS[code as string][0],
            lon: REGION_COORDS[code as string][1],
        }))
        for (const [lat, lon] of [
            [REGION_COORDS.HK[0], REGION_COORDS.HK[1]],
            [REGION_COORDS.TW[0], REGION_COORDS.TW[1]],
            [30, 100],
        ]) {
            const cam = prepareCamera(lat, lon)
            const clusters = clusterMarkers(inputs, cam, cx, cy, radius, "HK")
            expect(clusters.map((c) => c.members.map((m) => m.code)).sort()).toEqual([
                ["CN"],
                ["HK"],
                ["TW"],
            ])
            const hk = clusters.find((c) => c.primaryCode === "HK")!
            const tw = clusters.find((c) => c.primaryCode === "TW")!
            expect(hk.selected).toBe(true)
            expect(tw.selected).toBe(false)
            const at = (code: string) => {
                const [la, lo] = REGION_COORDS[code]
                return projectLatLon(la, lo, cam, cx, cy, radius)!
            }
            // Without the nudge the two would overlap and merge.
            expect(Math.hypot(at("HK").x - at("TW").x, at("HK").y - at("TW").y)).toBeLessThan(
                hk.radius + tw.radius + MIN_MARKER_GAP_PX,
            )
            expect(Math.hypot(hk.x - tw.x, hk.y - tw.y)).toBeGreaterThanOrEqual(
                hk.radius + tw.radius + MIN_MARKER_GAP_PX - 1e-6,
            )
            for (const c of clusters) {
                const p = at(c.primaryCode)
                expect(Math.hypot(c.x - p.x, c.y - p.y)).toBeLessThanOrEqual(c.radius + 1e-6)
            }
            expect(Math.hypot(hk.x - at("HK").x, hk.y - at("HK").y)).toBeLessThan(4)
        }
    })
})
