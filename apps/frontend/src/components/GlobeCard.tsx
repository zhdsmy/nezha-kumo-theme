import { useResolvedMode } from "@/app/prefs"
import { RegionFlag } from "@/components/RegionFlag"
import {
    CULL_Z,
    HALO_SPREAD_PX,
    LIGHT_BUCKETS,
    type MarkerCluster,
    PULSE_SPREAD_PX,
    type PreparedMarker,
    RAD_TO_DEG,
    REGION_COORDS,
    type RegionMarkerInput,
    SPHERE_PADDING_PX,
    type Vec3Mut,
    clampLat,
    clusterPreparedMarkers,
    computeSphereMetrics,
    dotLightBucket,
    getLandDots,
    hitTestCluster,
    nextRegionOnClusterClick,
    prepareCamera,
    prepareMarkers,
    resolveCameraTarget,
    rotateVec3,
    shortestLonDelta,
    stepCriticallyDamped,
    stepLongitudeSpring,
    weightedCameraCenter,
    wrapLon,
} from "@/core/globe-math"
import { regionName } from "@/core/region"
import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

const TAU = Math.PI * 2
const MAX_DPR = 2
const AUTO_SPIN_DEG_PER_SEC = 14
const RESUME_SPIN_DELAY_MS = 1500
const SPRING_OMEGA = 7.5
const INERTIA_DECAY = 4.5
const MIN_INERTIA_VEL_DEG = 0.05
const LAT_EASE_RATE = 3.5
const PULSE_HZ = 0.45
const CLICK_SLOP_PX = 5
const MAX_DRAG_VEL_DEG = 320
const STALE_MOVE_MS = 80
const BASE_DOT_RADIUS_RATIO = 0.0122
const IDLE_FRAME_DELAY_MS = 42

const SELECTED_RADIUS_BOOST_PX = 1.25
const UNSELECTED_DIM_ALPHA = 0.36
const UNSELECTED_HOVER_ALPHA = 0.78

const TOOLTIP_HALF_WIDTH_CLAMP_PX = 72
const TOOLTIP_FLIP_TOP_PX = 52
const TOOLTIP_OFFSET_ABOVE_PX = 12
const TOOLTIP_OFFSET_BELOW_PX = 14

const DOT_BUCKET_ALPHAS = Float32Array.from({ length: LIGHT_BUCKETS }, (_, i) => {
    const t = (i + 0.5) / LIGHT_BUCKETS
    return 0.08 + t * 0.42
})

const GLOBE_CSS_VARS = {
    base: "var(--color-kumo-base)",
    oceanInner: "var(--globe-ocean-inner)",
    oceanOuter: "var(--globe-ocean-outer)",
    haloInner: "var(--globe-halo-inner)",
    haloOuter: "var(--globe-halo-outer)",
    limbInner: "var(--globe-limb-inner)",
    limbOuter: "var(--globe-limb-outer)",
    rim: "var(--color-kumo-line)",
    dot: "var(--text-color-kumo-default)",
    offline: "var(--text-color-kumo-placeholder)",
    online: "var(--color-kumo-brand)",
} as const

interface ResolvedPalette {
    mode: "light" | "dark"
    base: string
    oceanInner: string
    oceanOuter: string
    haloInner: string
    haloOuter: string
    limbInner: string
    limbOuter: string
    rim: string
    dot: string
    offline: string
    online: string
}

interface BackdropGradients {
    halo: CanvasGradient
    ocean: CanvasGradient
    limb: CanvasGradient
}

interface HoverAnchor {
    primaryCode: string
    codes: readonly string[]
    x: number
    y: number
    cardWidth: number
}

interface PinAnchor {
    x: number
    y: number
    cardWidth: number
}

/** Places a tooltip above its marker (below near the top edge), kept inside the card. */
function placeTooltip({ x, y, cardWidth }: PinAnchor) {
    const clampedX = Math.max(
        TOOLTIP_HALF_WIDTH_CLAMP_PX,
        Math.min(Math.max(TOOLTIP_HALF_WIDTH_CLAMP_PX, cardWidth - TOOLTIP_HALF_WIDTH_CLAMP_PX), x),
    )
    const placeBelow = y < TOOLTIP_FLIP_TOP_PX
    return {
        left: `${clampedX}px`,
        top: `${placeBelow ? y + TOOLTIP_OFFSET_BELOW_PX : y - TOOLTIP_OFFSET_ABOVE_PX}px`,
        transform: placeBelow ? "translate(-50%, 0)" : "translate(-50%, -100%)",
    } as const
}

export interface RegionHoverChannel {
    get: () => string | null
    set: (code: string | null) => void
    subscribe: (listener: () => void) => () => void
}

function readPalette(probeEl: HTMLElement, mode: "light" | "dark"): ResolvedPalette {
    const resolveVar = (expr: string): string => {
        probeEl.style.color = expr
        return getComputedStyle(probeEl).color
    }
    return {
        mode,
        base: resolveVar(GLOBE_CSS_VARS.base),
        oceanInner: resolveVar(GLOBE_CSS_VARS.oceanInner),
        oceanOuter: resolveVar(GLOBE_CSS_VARS.oceanOuter),
        haloInner: resolveVar(GLOBE_CSS_VARS.haloInner),
        haloOuter: resolveVar(GLOBE_CSS_VARS.haloOuter),
        limbInner: resolveVar(GLOBE_CSS_VARS.limbInner),
        limbOuter: resolveVar(GLOBE_CSS_VARS.limbOuter),
        rim: resolveVar(GLOBE_CSS_VARS.rim),
        dot: resolveVar(GLOBE_CSS_VARS.dot),
        offline: resolveVar(GLOBE_CSS_VARS.offline),
        online: resolveVar(GLOBE_CSS_VARS.online),
    }
}

function buildGradients(
    ctx: CanvasRenderingContext2D,
    palette: ResolvedPalette,
    cx: number,
    cy: number,
    radius: number,
): BackdropGradients {
    const halo = ctx.createRadialGradient(cx, cy, radius * 0.92, cx, cy, radius + HALO_SPREAD_PX)
    halo.addColorStop(0, palette.haloInner)
    halo.addColorStop(1, palette.haloOuter)

    const ocean = ctx.createRadialGradient(
        cx - radius * 0.28,
        cy - radius * 0.28,
        radius * 0.08,
        cx,
        cy,
        radius,
    )
    ocean.addColorStop(0, palette.oceanInner)
    ocean.addColorStop(1, palette.oceanOuter)

    const limb = ctx.createRadialGradient(cx, cy, radius * 0.72, cx, cy, radius)
    limb.addColorStop(0, palette.limbInner)
    limb.addColorStop(1, palette.limbOuter)

    return { halo, ocean, limb }
}

export interface GlobeCardProps {
    regions: readonly (readonly [string, number])[]
    onlineByRegion: Readonly<Record<string, number>>
    fed: boolean
    pickedRegion: string | null
    hoverChannel?: RegionHoverChannel
    interactive: boolean
    onSelectRegion: (region: string | null) => void
}

export default function GlobeCard({
    regions,
    onlineByRegion,
    fed,
    pickedRegion,
    hoverChannel,
    interactive,
    onSelectRegion,
}: GlobeCardProps) {
    const { t, i18n } = useTranslation()
    const mode = useResolvedMode()
    const cardRef = useRef<HTMLDivElement>(null)
    const backdropRef = useRef<HTMLCanvasElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const probeRef = useRef<HTMLSpanElement>(null)
    const [hoverAnchor, setHoverAnchor] = useState<HoverAnchor | null>(null)
    // The picked region keeps a label on its marker so touch screens, which never hover, can
    // read which region and how many servers the tap chose.
    const [pinAnchor, setPinAnchor] = useState<PinAnchor | null>(null)

    const regionTotalsMap = useMemo(() => new Map(regions), [regions])

    const regionCodesKey = useMemo(
        () =>
            regions
                .filter(([code]) => code in REGION_COORDS)
                .map(([code]) => code)
                .join(","),
        [regions],
    )

    const markerInputs = useMemo<RegionMarkerInput[]>(() => {
        const out: RegionMarkerInput[] = []
        for (const [code, total] of regions) {
            const coord = REGION_COORDS[code]
            if (!coord) continue
            out.push({
                code,
                total,
                online: onlineByRegion[code] ?? 0,
                lat: coord[0],
                lon: coord[1],
            })
        }
        return out
    }, [regions, onlineByRegion])

    const preparedMarkers = useMemo(() => prepareMarkers(markerInputs), [markerInputs])
    const weightedCenter = useMemo(() => weightedCameraCenter(markerInputs), [markerInputs])

    const summaryLabel = useMemo(() => {
        const items = regions
            .map(([code, total]) =>
                t("overview.regionItem", {
                    region: regionName(code, i18n.language),
                    online: fed ? (onlineByRegion[code] ?? 0) : "—",
                    total,
                }),
            )
            .join(", ")
        const base = items ? `${t("overview.regions")}: ${items}` : t("overview.regions")
        if (!pickedRegion) return base
        return `${base} · ${t("overview.regionSelected", {
            region: regionName(pickedRegion, i18n.language),
        })}`
    }, [regions, onlineByRegion, fed, pickedRegion, i18n.language, t])

    const runtimeRef = useRef<{
        camLat: number
        camLon: number
        velLat: number
        velLon: number
        flyTarget: { lat: number; lon: number } | null
        userDragged: boolean
        dragging: boolean
        releaseAt: number
        lastFrameAt: number
        rafId: number
        idleTimer: number
        inView: boolean
        docHidden: boolean
        reducedMotion: boolean
        width: number
        height: number
        dpr: number
        hoveredPrimary: string | null
        hoverX: number
        hoverY: number
        pinShown: boolean
        pinX: number
        pinY: number
        lastClusters: MarkerCluster[]
        palette: ResolvedPalette | null
        backdropKey: string
        preparedMarkers: PreparedMarker[]
        weightedCenter: { lat: number; lon: number }
        pickedRegion: string | null
        hoveredRegion: string | null
        fed: boolean
        interactive: boolean
        onSelectRegion: (region: string | null) => void
        initializedCamera: boolean
        prevPicked: string | null | undefined
        prevCodesKey: string
        requestSync: () => void
        clearHover: () => void
    } | null>(null)

    if (!runtimeRef.current) {
        const initialTarget = resolveCameraTarget(pickedRegion, weightedCenter)
        runtimeRef.current = {
            camLat: initialTarget.lat,
            camLon: initialTarget.lon,
            velLat: 0,
            velLon: 0,
            flyTarget: null,
            userDragged: false,
            dragging: false,
            releaseAt: 0,
            lastFrameAt: 0,
            rafId: 0,
            idleTimer: 0,
            inView: true,
            docHidden: typeof document !== "undefined" && document.visibilityState === "hidden",
            reducedMotion:
                typeof window !== "undefined" &&
                window.matchMedia("(prefers-reduced-motion: reduce)").matches,
            width: 0,
            height: 0,
            dpr: 1,
            hoveredPrimary: null,
            hoverX: 0,
            hoverY: 0,
            pinShown: false,
            pinX: 0,
            pinY: 0,
            lastClusters: [],
            palette: null,
            backdropKey: "",
            preparedMarkers,
            weightedCenter,
            pickedRegion,
            hoveredRegion: hoverChannel?.get() ?? null,
            fed,
            interactive,
            onSelectRegion,
            initializedCamera: preparedMarkers.length > 0,
            prevPicked: pickedRegion,
            prevCodesKey: regionCodesKey,
            requestSync: () => {},
            clearHover: () => {},
        }
    }

    const rt = runtimeRef.current
    rt.preparedMarkers = preparedMarkers
    rt.weightedCenter = weightedCenter
    rt.pickedRegion = pickedRegion
    rt.fed = fed
    rt.interactive = interactive
    rt.onSelectRegion = onSelectRegion

    useEffect(() => {
        const card = cardRef.current
        const backdrop = backdropRef.current
        const canvas = canvasRef.current
        const probe = probeRef.current
        const s = runtimeRef.current
        if (!card || !backdrop || !canvas || !probe || !s) return

        const bgCtx = backdrop.getContext("2d")
        const ctx = canvas.getContext("2d")
        if (!bgCtx || !ctx) return

        const dots = getLandDots()
        const dotCount = dots.length / 3
        const bucketCounts = new Int32Array(LIGHT_BUCKETS)
        const bucketBuffers = Array.from(
            { length: LIGHT_BUCKETS },
            () => new Float32Array(dotCount * 3),
        )
        const dotScratch: Vec3Mut = { x: 0, y: 0, z: 0 }

        const hasInertia = (): boolean => Math.hypot(s.velLat, s.velLon) > MIN_INERTIA_VEL_DEG

        const stopLoop = () => {
            if (s.idleTimer !== 0) {
                window.clearTimeout(s.idleTimer)
                s.idleTimer = 0
            }
            if (s.rafId !== 0) {
                cancelAnimationFrame(s.rafId)
                s.rafId = 0
            }
            s.lastFrameAt = 0
        }

        const clearHover = () => {
            if (s.hoveredPrimary !== null) {
                s.hoveredPrimary = null
                setHoverAnchor(null)
            }
        }
        s.clearHover = clearHover

        const needsContinuousLoop = (): boolean => {
            if (!s.inView || s.docHidden || s.reducedMotion) return false
            if (s.width <= 0 || s.height <= 0) return false
            if (s.dragging || s.flyTarget !== null || hasInertia()) return true
            if (s.pickedRegion === null && s.hoveredPrimary === null) return true
            return s.preparedMarkers.some((m) => !s.fed || m.online > 0)
        }

        const stepPhysics = (now: number) => {
            if (s.reducedMotion) {
                s.velLat = 0
                s.velLon = 0
                s.flyTarget = null
                return
            }
            const rawDt = s.lastFrameAt > 0 ? (now - s.lastFrameAt) / 1000 : 0
            s.lastFrameAt = now
            const dt = Math.min(0.05, Math.max(0, rawDt))
            if (dt <= 0 || s.dragging) return

            if (s.flyTarget) {
                const [nextLat, nextVelLat] = stepCriticallyDamped(
                    s.camLat,
                    s.velLat,
                    s.flyTarget.lat,
                    SPRING_OMEGA,
                    dt,
                )
                const [nextLon, nextVelLon] = stepLongitudeSpring(
                    s.camLon,
                    s.velLon,
                    s.flyTarget.lon,
                    SPRING_OMEGA,
                    dt,
                )
                s.camLat = nextLat
                s.velLat = nextVelLat
                s.camLon = nextLon
                s.velLon = nextVelLon
                if (
                    Math.abs(s.camLat - s.flyTarget.lat) < 0.04 &&
                    Math.abs(shortestLonDelta(s.camLon, s.flyTarget.lon)) < 0.04 &&
                    Math.hypot(s.velLat, s.velLon) < 0.1
                ) {
                    s.camLat = s.flyTarget.lat
                    s.camLon = s.flyTarget.lon
                    s.velLat = 0
                    s.velLon = 0
                    s.flyTarget = null
                }
                return
            }

            if (hasInertia()) {
                s.camLon = wrapLon(s.camLon + s.velLon * dt)
                s.camLat = clampLat(s.camLat + s.velLat * dt)
                const decay = Math.exp(-INERTIA_DECAY * dt)
                s.velLon *= decay
                s.velLat *= decay
                if (!hasInertia()) {
                    s.velLat = 0
                    s.velLon = 0
                }
            }

            if (
                s.pickedRegion === null &&
                s.hoveredPrimary === null &&
                now - s.releaseAt >= RESUME_SPIN_DELAY_MS
            ) {
                s.camLon = wrapLon(s.camLon - AUTO_SPIN_DEG_PER_SEC * dt)
                s.camLat += (s.weightedCenter.lat - s.camLat) * (1 - Math.exp(-LAT_EASE_RATE * dt))
            }
        }

        const draw = (now: number) => {
            if (s.width <= 0 || s.height <= 0) return
            if (!s.palette) {
                s.palette = readPalette(
                    probe,
                    document.documentElement.dataset.mode === "dark" ? "dark" : "light",
                )
            }
            const palette = s.palette

            const { cx, cy, radius } = computeSphereMetrics(s.width, s.height)
            if (radius <= 4) return

            const gradKey = `${palette.mode}:${s.dpr}:${cx.toFixed(1)}:${cy.toFixed(1)}:${radius.toFixed(1)}`
            if (s.backdropKey !== gradKey) {
                const gradients = buildGradients(bgCtx, palette, cx, cy, radius)
                s.backdropKey = gradKey
                bgCtx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
                bgCtx.clearRect(0, 0, s.width, s.height)

                bgCtx.beginPath()
                bgCtx.arc(cx, cy, radius + HALO_SPREAD_PX, 0, TAU)
                bgCtx.fillStyle = gradients.halo
                bgCtx.fill()

                bgCtx.beginPath()
                bgCtx.arc(cx, cy, radius, 0, TAU)
                bgCtx.fillStyle = gradients.ocean
                bgCtx.fill()

                bgCtx.beginPath()
                bgCtx.arc(cx, cy, radius, 0, TAU)
                bgCtx.fillStyle = gradients.limb
                bgCtx.fill()
                bgCtx.lineWidth = 1
                bgCtx.strokeStyle = palette.rim
                bgCtx.stroke()
            }

            ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
            ctx.globalAlpha = 1
            const clearSpan = radius + SPHERE_PADDING_PX
            ctx.clearRect(cx - clearSpan, cy - clearSpan, clearSpan * 2, clearSpan * 2)

            const cam = prepareCamera(s.camLat, s.camLon)
            bucketCounts.fill(0)
            const baseDotR = Math.max(0.85, radius * BASE_DOT_RADIUS_RATIO)

            for (let i = 0; i < dots.length; i += 3) {
                const v = rotateVec3(dots[i], dots[i + 1], dots[i + 2], cam, dotScratch)
                if (v.z <= CULL_Z) continue
                const bucket = dotLightBucket(v.x, v.y, v.z)
                const offset = bucketCounts[bucket] * 3
                bucketCounts[bucket]++
                const buf = bucketBuffers[bucket]
                buf[offset] = cx + v.x * radius
                buf[offset + 1] = cy - v.y * radius
                buf[offset + 2] = baseDotR * (0.65 + 0.42 * v.z)
            }

            ctx.fillStyle = palette.dot
            for (let b = 0; b < LIGHT_BUCKETS; b++) {
                const count = bucketCounts[b]
                if (count === 0) continue
                const buf = bucketBuffers[b]
                ctx.globalAlpha = DOT_BUCKET_ALPHAS[b]
                ctx.beginPath()
                for (let k = 0; k < count; k++) {
                    const idx = k * 3
                    const sx = buf[idx]
                    const sy = buf[idx + 1]
                    const r = buf[idx + 2]
                    ctx.moveTo(sx + r, sy)
                    ctx.arc(sx, sy, r, 0, TAU)
                }
                ctx.fill()
            }
            ctx.globalAlpha = 1

            // Clusters are already sorted back-to-front by `z` from clusterPreparedMarkers
            const clusters = clusterPreparedMarkers(
                s.preparedMarkers,
                cam,
                cx,
                cy,
                radius,
                s.pickedRegion,
            )
            s.lastClusters = clusters

            // Keep tooltip synchronized with camera motion or cull if marker rotated out of view
            if (s.hoveredPrimary !== null) {
                const tracked = clusters.find((c) => c.primaryCode === s.hoveredPrimary)
                if (!tracked) {
                    clearHover()
                } else if (Math.hypot(tracked.x - s.hoverX, tracked.y - s.hoverY) > 0.75) {
                    s.hoverX = tracked.x
                    s.hoverY = tracked.y
                    setHoverAnchor({
                        primaryCode: tracked.primaryCode,
                        codes: tracked.members.map((m) => m.code),
                        x: tracked.x,
                        y: tracked.y,
                        cardWidth: s.width,
                    })
                }
            }

            const pinned = s.pickedRegion === null ? undefined : clusters.find((c) => c.selected)
            if (!pinned) {
                if (s.pinShown) {
                    s.pinShown = false
                    setPinAnchor(null)
                }
            } else if (!s.pinShown || Math.hypot(pinned.x - s.pinX, pinned.y - s.pinY) > 0.75) {
                s.pinShown = true
                s.pinX = pinned.x
                s.pinY = pinned.y
                setPinAnchor({ x: pinned.x, y: pinned.y, cardWidth: s.width })
            }

            const hasSelection = s.pickedRegion !== null
            const timeSec = now / 1000

            for (const c of clusters) {
                const isOffline = s.fed && c.online === 0
                const isSelected = c.selected
                const isHovered =
                    s.hoveredPrimary === c.primaryCode ||
                    (s.hoveredRegion !== null && c.members.some((m) => m.code === s.hoveredRegion))
                const drawR = isSelected ? c.radius + SELECTED_RADIUS_BOOST_PX : c.radius

                if (!s.reducedMotion && !isOffline && (!hasSelection || isSelected)) {
                    const phase = (((timeSec * PULSE_HZ + c.phase) % 1) + 1) % 1
                    const pulseRadius = drawR + phase * PULSE_SPREAD_PX
                    const pulseAlpha = (1 - phase) * (1 - phase) * 0.44
                    ctx.beginPath()
                    ctx.arc(c.x, c.y, pulseRadius, 0, TAU)
                    ctx.strokeStyle = palette.online
                    ctx.lineWidth = 1.25
                    ctx.globalAlpha = pulseAlpha
                    ctx.stroke()
                    ctx.globalAlpha = 1
                }

                if (isSelected || isHovered) {
                    ctx.beginPath()
                    ctx.arc(c.x, c.y, drawR + 4, 0, TAU)
                    ctx.strokeStyle = palette.online
                    ctx.lineWidth = isSelected ? 1.8 : 1.3
                    ctx.globalAlpha = isSelected ? 1 : 0.72
                    ctx.stroke()
                    ctx.globalAlpha = 1
                }

                // Backing ring separates marker cleanly from land dots
                ctx.beginPath()
                ctx.arc(c.x, c.y, drawR + 1.5, 0, TAU)
                ctx.fillStyle = palette.base
                ctx.fill()

                const fillAlpha =
                    hasSelection && !isSelected
                        ? isHovered
                            ? UNSELECTED_HOVER_ALPHA
                            : UNSELECTED_DIM_ALPHA
                        : 1
                ctx.beginPath()
                ctx.arc(c.x, c.y, drawR, 0, TAU)
                ctx.fillStyle = isOffline ? palette.offline : palette.online
                ctx.globalAlpha = fillAlpha
                ctx.fill()
                ctx.globalAlpha = 1

                if (c.members.length > 1) {
                    ctx.beginPath()
                    ctx.arc(c.x, c.y, 1.6, 0, TAU)
                    ctx.fillStyle = palette.base
                    ctx.fill()
                }
            }
        }

        const scheduleNext = () => {
            if (!needsContinuousLoop() || s.rafId !== 0 || s.idleTimer !== 0) return
            if (s.dragging || s.flyTarget !== null || hasInertia()) {
                s.rafId = requestAnimationFrame(tick)
            } else {
                s.idleTimer = window.setTimeout(() => {
                    s.idleTimer = 0
                    if (needsContinuousLoop() && s.rafId === 0) {
                        s.rafId = requestAnimationFrame(tick)
                    }
                }, IDLE_FRAME_DELAY_MS)
            }
        }

        const tick = (now: number) => {
            s.rafId = 0
            if (!s.inView || s.docHidden) {
                s.lastFrameAt = 0
                return
            }
            stepPhysics(now)
            draw(now)
            if (needsContinuousLoop()) {
                scheduleNext()
            } else {
                s.lastFrameAt = 0
            }
        }

        const requestSync = () => {
            if (!s.inView || s.docHidden) {
                stopLoop()
                return
            }
            if (s.width <= 0 || s.height <= 0) return
            if (s.reducedMotion) {
                stopLoop()
                draw(performance.now())
                return
            }
            if (s.idleTimer !== 0) {
                window.clearTimeout(s.idleTimer)
                s.idleTimer = 0
            }
            if (s.rafId === 0) {
                s.rafId = requestAnimationFrame(tick)
            }
        }
        s.requestSync = requestSync

        const syncSize = () => {
            const rect = canvas.getBoundingClientRect()
            const w = rect.width
            const h = rect.height
            const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1)
            if (w <= 0 || h <= 0) return
            const pixelW = Math.max(1, Math.round(w * dpr))
            const pixelH = Math.max(1, Math.round(h * dpr))
            const changed =
                Math.abs(w - s.width) > 0.25 ||
                Math.abs(h - s.height) > 0.25 ||
                dpr !== s.dpr ||
                canvas.width !== pixelW ||
                canvas.height !== pixelH
            if (!changed) return
            s.width = w
            s.height = h
            s.dpr = dpr
            backdrop.width = pixelW
            backdrop.height = pixelH
            canvas.width = pixelW
            canvas.height = pixelH
            s.backdropKey = ""
            const { diameter } = computeSphereMetrics(w, h)
            card.dataset.globeDiameter = String(Math.round(diameter))
            if (s.inView && !s.docHidden) {
                draw(performance.now())
                scheduleNext()
            }
        }

        const ro = new ResizeObserver(syncSize)
        ro.observe(canvas)
        syncSize()

        // Moving the window to a screen with another pixel ratio keeps the CSS size, so the
        // ResizeObserver stays quiet; a resolution query that stops matching reports the move.
        let dprQuery: MediaQueryList | null = null
        function watchDpr() {
            dprQuery?.removeEventListener("change", onDprChange)
            dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
            dprQuery.addEventListener("change", onDprChange)
        }
        function onDprChange() {
            syncSize()
            watchDpr()
        }
        watchDpr()

        const io = new IntersectionObserver(
            (entries) => {
                const entry = entries[entries.length - 1]
                if (!entry) return
                s.inView = entry.isIntersecting
                if (!s.inView) {
                    stopLoop()
                } else {
                    requestSync()
                }
            },
            { threshold: 0 },
        )
        io.observe(card)

        const onVisibility = () => {
            s.docHidden = document.visibilityState === "hidden"
            if (s.docHidden) {
                stopLoop()
            } else {
                requestSync()
            }
        }
        document.addEventListener("visibilitychange", onVisibility)

        const motionMedia = window.matchMedia("(prefers-reduced-motion: reduce)")
        const onMotionChange = () => {
            s.reducedMotion = motionMedia.matches
            if (s.reducedMotion) {
                stopLoop()
                if (!s.userDragged) {
                    const target = resolveCameraTarget(s.pickedRegion, s.weightedCenter)
                    s.camLat = target.lat
                    s.camLon = target.lon
                }
            }
            requestSync()
        }
        motionMedia.addEventListener("change", onMotionChange)

        let activePointerId: number | null = null
        let pointerType = "mouse"
        let downX = 0
        let downY = 0
        let lastX = 0
        let lastY = 0
        let lastMoveTime = 0
        let dragVelLon = 0
        let dragVelLat = 0
        let movedBeyondSlop = false
        let captured = false
        // Mouse and pen drags tilt the globe; a touch drag tilts it only when it starts on the sphere.
        let tiltable = false

        const onSphere = (clientX: number, clientY: number) => {
            const rect = canvas.getBoundingClientRect()
            const { cx, cy, radius } = computeSphereMetrics(s.width, s.height)
            return Math.hypot(clientX - rect.left - cx, clientY - rect.top - cy) <= radius
        }

        const updateCursor = (hit: MarkerCluster | null) => {
            if (s.dragging) {
                canvas.style.cursor = "grabbing"
            } else if (hit && s.interactive) {
                canvas.style.cursor = "pointer"
            } else {
                canvas.style.cursor = "grab"
            }
        }

        const abortPointer = () => {
            if (activePointerId === null) return
            const pid = activePointerId
            const wasDrag = movedBeyondSlop
            activePointerId = null
            movedBeyondSlop = false
            if (captured) {
                captured = false
                try {
                    canvas.releasePointerCapture(pid)
                } catch {
                    // Ignore if already released.
                }
            }
            if (wasDrag) {
                s.dragging = false
                s.releaseAt = performance.now()
                s.velLat = 0
                s.velLon = 0
                updateCursor(null)
                requestSync()
            }
        }

        const onPointerDown = (e: PointerEvent) => {
            if (activePointerId !== null) return
            if (e.pointerType === "mouse" && (e.button !== 0 || e.ctrlKey)) return
            activePointerId = e.pointerId
            pointerType = e.pointerType
            tiltable = pointerType !== "touch" || onSphere(e.clientX, e.clientY)
            downX = e.clientX
            downY = e.clientY
            lastX = e.clientX
            lastY = e.clientY
            lastMoveTime = performance.now()
            dragVelLon = 0
            dragVelLat = 0
            movedBeyondSlop = false
            captured = false
        }

        const onPointerMove = (e: PointerEvent) => {
            const rect = canvas.getBoundingClientRect()
            const px = e.clientX - rect.left
            const py = e.clientY - rect.top

            if (activePointerId === e.pointerId) {
                // Guard against swallowed pointerup (e.g. contextmenu / window switch)
                if (e.pointerType !== "touch" && (e.buttons & 1) === 0) {
                    abortPointer()
                } else {
                    const totalDist = Math.hypot(e.clientX - downX, e.clientY - downY)
                    if (!movedBeyondSlop && totalDist >= CLICK_SLOP_PX) {
                        movedBeyondSlop = true
                        s.dragging = true
                        s.flyTarget = null
                        s.userDragged = true
                        s.velLat = 0
                        s.velLon = 0
                        clearHover()
                        requestSync()
                        if (pointerType !== "touch") {
                            try {
                                canvas.setPointerCapture(e.pointerId)
                                captured = true
                            } catch {
                                // Ignore synthetic events without active pointer registration.
                            }
                        }
                        updateCursor(null)
                    }

                    if (movedBeyondSlop) {
                        const now = performance.now()
                        const dt = Math.max(0.004, (now - lastMoveTime) / 1000)
                        const dx = e.clientX - lastX
                        const dy = e.clientY - lastY
                        lastX = e.clientX
                        lastY = e.clientY
                        lastMoveTime = now

                        const { radius } = computeSphereMetrics(s.width, s.height)
                        const degPerPx = RAD_TO_DEG / Math.max(60, radius)
                        const dLon = -dx * degPerPx
                        const dLat = tiltable ? dy * degPerPx : 0

                        s.camLon = wrapLon(s.camLon + dLon)
                        if (dLat !== 0) {
                            s.camLat = clampLat(s.camLat + dLat)
                        }

                        const instVelLon = Math.max(
                            -MAX_DRAG_VEL_DEG,
                            Math.min(MAX_DRAG_VEL_DEG, dLon / dt),
                        )
                        const instVelLat = Math.max(
                            -MAX_DRAG_VEL_DEG,
                            Math.min(MAX_DRAG_VEL_DEG, dLat / dt),
                        )
                        dragVelLon = dragVelLon * 0.35 + instVelLon * 0.65
                        dragVelLat = dragVelLat * 0.35 + instVelLat * 0.65
                        s.velLon = dragVelLon
                        s.velLat = dragVelLat
                        requestSync()
                        return
                    }
                }
            }

            if (e.pointerType === "touch" || activePointerId !== null) return
            const hit = hitTestCluster(s.lastClusters, px, py)
            updateCursor(hit)
            const nextPrimary = hit?.primaryCode ?? null
            if (nextPrimary !== s.hoveredPrimary) {
                s.hoveredPrimary = nextPrimary
                if (hit) {
                    s.hoverX = hit.x
                    s.hoverY = hit.y
                    setHoverAnchor({
                        primaryCode: hit.primaryCode,
                        codes: hit.members.map((m) => m.code),
                        x: hit.x,
                        y: hit.y,
                        cardWidth: s.width,
                    })
                } else {
                    setHoverAnchor(null)
                }
                requestSync()
            }
        }

        const finishPointer = (e: PointerEvent, allowClick: boolean) => {
            if (activePointerId !== e.pointerId) return
            const wasDrag = movedBeyondSlop
            if (captured) {
                captured = false
                try {
                    canvas.releasePointerCapture(e.pointerId)
                } catch {
                    // Ignore if already released.
                }
            }
            activePointerId = null
            movedBeyondSlop = false

            if (wasDrag) {
                s.dragging = false
                s.releaseAt = performance.now()
                if (s.reducedMotion || performance.now() - lastMoveTime > STALE_MOVE_MS) {
                    s.velLat = 0
                    s.velLon = 0
                }
                updateCursor(null)
                requestSync()
                return
            }

            if (allowClick && s.interactive) {
                const rect = canvas.getBoundingClientRect()
                const px = e.clientX - rect.left
                const py = e.clientY - rect.top
                const hit = hitTestCluster(s.lastClusters, px, py)
                if (hit) {
                    s.onSelectRegion(nextRegionOnClusterClick(hit, s.pickedRegion))
                }
            }
        }

        // A touch that starts on the sphere drags the globe in every direction, so the page must not
        // scroll for it. Touches on the rest of the canvas keep `touch-action: pan-y` page scrolling.
        const onTouchStart = (e: TouchEvent) => {
            const touch = e.touches[0]
            if (e.touches.length === 1 && onSphere(touch.clientX, touch.clientY)) e.preventDefault()
        }
        const onPointerUp = (e: PointerEvent) => finishPointer(e, true)
        const onPointerCancel = (e: PointerEvent) => finishPointer(e, false)
        const onLostPointerCapture = () => abortPointer()
        const onContextMenu = () => abortPointer()
        const onPointerLeave = (e: PointerEvent) => {
            if (activePointerId === null && e.pointerType !== "touch") {
                clearHover()
                requestSync()
            }
        }

        canvas.addEventListener("touchstart", onTouchStart, { passive: false })
        canvas.addEventListener("pointerdown", onPointerDown)
        canvas.addEventListener("pointermove", onPointerMove)
        canvas.addEventListener("pointerup", onPointerUp)
        canvas.addEventListener("pointercancel", onPointerCancel)
        canvas.addEventListener("lostpointercapture", onLostPointerCapture)
        canvas.addEventListener("contextmenu", onContextMenu)
        canvas.addEventListener("pointerleave", onPointerLeave)
        window.addEventListener("blur", abortPointer)

        requestSync()

        return () => {
            stopLoop()
            ro.disconnect()
            dprQuery?.removeEventListener("change", onDprChange)
            io.disconnect()
            document.removeEventListener("visibilitychange", onVisibility)
            motionMedia.removeEventListener("change", onMotionChange)
            canvas.removeEventListener("touchstart", onTouchStart)
            canvas.removeEventListener("pointerdown", onPointerDown)
            canvas.removeEventListener("pointermove", onPointerMove)
            canvas.removeEventListener("pointerup", onPointerUp)
            canvas.removeEventListener("pointercancel", onPointerCancel)
            canvas.removeEventListener("lostpointercapture", onLostPointerCapture)
            canvas.removeEventListener("contextmenu", onContextMenu)
            canvas.removeEventListener("pointerleave", onPointerLeave)
            window.removeEventListener("blur", abortPointer)
        }
    }, [])

    useEffect(() => {
        const s = runtimeRef.current
        if (!s || !hoverChannel) return
        s.hoveredRegion = hoverChannel.get()
        s.requestSync()
        return hoverChannel.subscribe(() => {
            const next = hoverChannel.get()
            if (s.hoveredRegion !== next) {
                s.hoveredRegion = next
                s.requestSync()
            }
        })
    }, [hoverChannel])

    useEffect(() => {
        const s = runtimeRef.current
        const probe = probeRef.current
        if (!s || !probe) return
        s.palette = readPalette(probe, mode)
        s.backdropKey = ""
        s.requestSync()
    }, [mode])

    // Reposition camera ONLY when pickedRegion or the set of mapped region codes changes;
    // live online/total count updates only trigger a canvas repaint.
    useEffect(() => {
        const s = runtimeRef.current
        if (!s) return

        const pickedChanged = s.prevPicked !== pickedRegion
        const codesChanged = s.prevCodesKey !== regionCodesKey
        s.prevPicked = pickedRegion
        s.prevCodesKey = regionCodesKey

        if (pickedChanged || codesChanged) {
            s.userDragged = false
            s.velLat = 0
            s.velLon = 0
            s.clearHover()

            const target = resolveCameraTarget(pickedRegion, weightedCenter)
            if (s.reducedMotion || (!pickedChanged && !s.initializedCamera)) {
                s.camLat = target.lat
                s.camLon = target.lon
                s.flyTarget = null
            } else if (pickedRegion && REGION_COORDS[pickedRegion]) {
                s.flyTarget = target
            } else {
                s.flyTarget = null
            }
            s.initializedCamera = preparedMarkers.length > 0
        }

        s.requestSync()
    }, [pickedRegion, regionCodesKey, preparedMarkers, weightedCenter, fed, interactive])

    const tooltipRows = useMemo(() => {
        if (!hoverAnchor) return []
        return hoverAnchor.codes
            .map((code) => ({
                code,
                online: onlineByRegion[code] ?? 0,
                total: regionTotalsMap.get(code) ?? 0,
            }))
            .filter((row) => row.total > 0)
    }, [hoverAnchor, onlineByRegion, regionTotalsMap])

    const pinTotal = pickedRegion ? (regionTotalsMap.get(pickedRegion) ?? 0) : 0

    return (
        <div
            ref={cardRef}
            className="globe-card"
            data-selected-region={pickedRegion ?? "all"}
            data-interactive={interactive ? "true" : "false"}
        >
            <div className="globe-heading" aria-hidden="true">
                <p className="tile-label" title={t("overview.regions")}>
                    {t("overview.regions")}
                </p>
            </div>
            <span ref={probeRef} className="sr-only" aria-hidden="true" />
            <canvas ref={backdropRef} className="globe-backdrop" aria-hidden="true" />
            <canvas ref={canvasRef} className="globe-canvas" role="img" aria-label={summaryLabel} />
            {hoverAnchor && tooltipRows.length > 0 ? (
                <div className="globe-tooltip" style={placeTooltip(hoverAnchor)} role="tooltip">
                    {tooltipRows.map((m) => (
                        <TooltipRow
                            key={m.code}
                            {...m}
                            active={pickedRegion === m.code}
                            fed={fed}
                            language={i18n.language}
                        />
                    ))}
                </div>
            ) : (
                pinAnchor &&
                pickedRegion &&
                pinTotal > 0 && (
                    <div
                        className="globe-tooltip"
                        style={placeTooltip(pinAnchor)}
                        aria-hidden="true"
                    >
                        <TooltipRow
                            code={pickedRegion}
                            online={onlineByRegion[pickedRegion] ?? 0}
                            total={pinTotal}
                            active
                            fed={fed}
                            language={i18n.language}
                        />
                    </div>
                )
            )}
        </div>
    )
}

function TooltipRow(props: {
    code: string
    online: number
    total: number
    active: boolean
    fed: boolean
    language: string
}) {
    return (
        <div className="globe-tooltip-row" data-active={props.active ? "true" : undefined}>
            <RegionFlag code={props.code} />
            <span className="globe-tooltip-name">{regionName(props.code, props.language)}</span>
            <span className="globe-tooltip-count num">
                {props.fed ? props.online : "—"}/{props.total}
            </span>
        </div>
    )
}
