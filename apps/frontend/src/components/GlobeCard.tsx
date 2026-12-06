import { useResolvedMode } from "@/app/prefs"
import { RegionFlag } from "@/components/RegionFlag"
import {
    CULL_Z,
    LIGHT_BUCKETS,
    MAX_AUTO_LAT_DEG,
    MAX_DRAG_LAT_DEG,
    type MarkerCluster,
    RAD_TO_DEG,
    REGION_COORDS,
    type RegionMarkerInput,
    clusterMarkers,
    computeSphereMetrics,
    dotLightBucket,
    getLandDots,
    hitTestCluster,
    nextRegionOnClusterClick,
    prepareCamera,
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
const LAT_EASE_RATE = 3.5
const PULSE_HZ = 0.45
const CLICK_SLOP_PX = 5
const MAX_DRAG_VEL_DEG = 320
const STALE_MOVE_MS = 80
const BASE_DOT_RADIUS_RATIO = 0.0122
const IDLE_FRAME_DELAY_MS = 30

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
    selected: "var(--text-color-kumo-brand)",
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
    selected: string
}

interface BackdropGradients {
    halo: CanvasGradient
    ocean: CanvasGradient
    limb: CanvasGradient
}

interface TooltipState {
    primaryCode: string
    x: number
    y: number
    cardWidth: number
    members: { code: string; online: number; total: number }[]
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
        selected: resolveVar(GLOBE_CSS_VARS.selected),
    }
}

function buildGradients(
    ctx: CanvasRenderingContext2D,
    palette: ResolvedPalette,
    cx: number,
    cy: number,
    radius: number,
): BackdropGradients {
    const halo = ctx.createRadialGradient(cx, cy, radius * 0.92, cx, cy, radius + 7)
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
    hoveredRegion?: string | null
    interactive: boolean
    onSelectRegion: (region: string | null) => void
}

export default function GlobeCard({
    regions,
    onlineByRegion,
    fed,
    pickedRegion,
    hoveredRegion = null,
    interactive,
    onSelectRegion,
}: GlobeCardProps) {
    const { t, i18n } = useTranslation()
    const mode = useResolvedMode()
    const cardRef = useRef<HTMLDivElement>(null)
    const backdropRef = useRef<HTMLCanvasElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const probeRef = useRef<HTMLSpanElement>(null)
    const [tooltip, setTooltip] = useState<TooltipState | null>(null)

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

    const summaryLabel = useMemo(() => {
        const items = regions
            .map(([code, count]) => `${regionName(code, i18n.language)} ${count}`)
            .join(", ")
        return items ? `${t("overview.regions")}: ${items}` : t("overview.regions")
    }, [regions, i18n.language, t])

    const runtimeRef = useRef<{
        camLat: number
        camLon: number
        velLat: number
        velLon: number
        flyTarget: { lat: number; lon: number } | null
        userDraggedOnPick: boolean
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
        lastClusters: MarkerCluster[]
        palette: ResolvedPalette | null
        backdropKey: string
        markerInputs: RegionMarkerInput[]
        pickedRegion: string | null
        hoveredRegion: string | null
        fed: boolean
        interactive: boolean
        onSelectRegion: (region: string | null) => void
        initializedCamera: boolean
        prevPicked: string | null | undefined
        requestSync: () => void
    } | null>(null)

    if (!runtimeRef.current) {
        const initialTarget =
            pickedRegion && REGION_COORDS[pickedRegion]
                ? { lat: REGION_COORDS[pickedRegion][0], lon: REGION_COORDS[pickedRegion][1] }
                : weightedCameraCenter(markerInputs)
        runtimeRef.current = {
            camLat: initialTarget.lat,
            camLon: initialTarget.lon,
            velLat: 0,
            velLon: 0,
            flyTarget: null,
            userDraggedOnPick: false,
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
            lastClusters: [],
            palette: null,
            backdropKey: "",
            markerInputs,
            pickedRegion,
            hoveredRegion,
            fed,
            interactive,
            onSelectRegion,
            initializedCamera: markerInputs.length > 0,
            prevPicked: pickedRegion,
            requestSync: () => {},
        }
    }

    const rt = runtimeRef.current
    rt.markerInputs = markerInputs
    rt.pickedRegion = pickedRegion
    rt.hoveredRegion = hoveredRegion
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

        const needsContinuousLoop = (): boolean => {
            if (!s.inView || s.docHidden || s.reducedMotion) return false
            if (s.width <= 0 || s.height <= 0) return false
            if (s.dragging) return true
            if (s.flyTarget !== null) return true
            if (Math.hypot(s.velLat, s.velLon) > 0.05) return true
            if (s.pickedRegion === null && s.hoveredPrimary === null) return true
            return s.markerInputs.some((m) => !s.fed || m.online > 0)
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

            if (Math.hypot(s.velLat, s.velLon) > 0.05) {
                s.camLon = wrapLon(s.camLon + s.velLon * dt)
                s.camLat = Math.max(
                    -MAX_DRAG_LAT_DEG,
                    Math.min(MAX_DRAG_LAT_DEG, s.camLat + s.velLat * dt),
                )
                const decay = Math.exp(-INERTIA_DECAY * dt)
                s.velLon *= decay
                s.velLat *= decay
                if (Math.hypot(s.velLat, s.velLon) <= 0.05) {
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
                const targetLat = weightedCameraCenter(s.markerInputs).lat
                s.camLat += (targetLat - s.camLat) * (1 - Math.exp(-LAT_EASE_RATE * dt))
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
                bgCtx.arc(cx, cy, radius + 7, 0, TAU)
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
            const clearSpan = radius + 20
            ctx.clearRect(cx - clearSpan, cy - clearSpan, clearSpan * 2, clearSpan * 2)

            // Land dot matrix quantized into 16 directional-light + limb-falloff opacity buckets
            const cam = prepareCamera(s.camLat, s.camLon)
            bucketCounts.fill(0)
            const baseDotR = Math.max(0.85, radius * BASE_DOT_RADIUS_RATIO)

            for (let i = 0; i < dots.length; i += 3) {
                const wx = dots[i]
                const wy = dots[i + 1]
                const wz = dots[i + 2]
                const z1 = wx * cam.sinLon + wz * cam.cosLon
                const z = wy * cam.sinLat + z1 * cam.cosLat
                if (z <= CULL_Z) continue
                const vx = wx * cam.cosLon - wz * cam.sinLon
                const vy = wy * cam.cosLat - z1 * cam.sinLat
                const bucket = dotLightBucket(vx, vy, z)
                const offset = bucketCounts[bucket] * 3
                bucketCounts[bucket]++
                const buf = bucketBuffers[bucket]
                buf[offset] = cx + vx * radius
                buf[offset + 1] = cy - vy * radius
                buf[offset + 2] = baseDotR * (0.65 + 0.42 * z)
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

            // Region markers (clustered deterministically, sorted back-to-front)
            const clusters = clusterMarkers(s.markerInputs, cam, cx, cy, radius, s.pickedRegion)
            s.lastClusters = clusters
            const drawOrder = [...clusters].sort((a, b) => a.z - b.z)
            const timeSec = now / 1000

            for (const c of drawOrder) {
                const isOffline = s.fed && c.online === 0
                const isSelected = c.selected
                const isHovered =
                    s.hoveredPrimary === c.primaryCode ||
                    (s.hoveredRegion !== null && c.members.some((m) => m.code === s.hoveredRegion))

                if (!s.reducedMotion && !isOffline) {
                    const phase = (((timeSec * PULSE_HZ + c.phase) % 1) + 1) % 1
                    const pulseRadius = c.radius + phase * 9
                    const pulseAlpha = (1 - phase) * (1 - phase) * 0.44
                    ctx.beginPath()
                    ctx.arc(c.x, c.y, pulseRadius, 0, TAU)
                    ctx.strokeStyle = isSelected ? palette.selected : palette.online
                    ctx.lineWidth = 1.25
                    ctx.globalAlpha = pulseAlpha
                    ctx.stroke()
                    ctx.globalAlpha = 1
                }

                if (isSelected || isHovered) {
                    ctx.beginPath()
                    ctx.arc(c.x, c.y, c.radius + 4, 0, TAU)
                    ctx.strokeStyle = isSelected ? palette.selected : palette.online
                    ctx.lineWidth = isSelected ? 1.75 : 1.35
                    ctx.stroke()
                }

                // Backing ring separates marker cleanly from land dots
                ctx.beginPath()
                ctx.arc(c.x, c.y, c.radius + 1.5, 0, TAU)
                ctx.fillStyle = palette.base
                ctx.fill()

                ctx.beginPath()
                ctx.arc(c.x, c.y, c.radius, 0, TAU)
                ctx.fillStyle = isOffline
                    ? palette.offline
                    : isSelected
                      ? palette.selected
                      : palette.online
                ctx.fill()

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
            const highRate =
                s.dragging || s.flyTarget !== null || Math.hypot(s.velLat, s.velLon) > 0.05
            if (highRate) {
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
                if (s.pickedRegion && REGION_COORDS[s.pickedRegion] && !s.userDraggedOnPick) {
                    ;[s.camLat, s.camLon] = REGION_COORDS[s.pickedRegion]
                } else if (s.pickedRegion === null && !s.userDraggedOnPick) {
                    const center = weightedCameraCenter(s.markerInputs)
                    s.camLat = center.lat
                    s.camLon = center.lon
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
        let movedBeyondSlop = false
        let captured = false

        const clearHover = () => {
            if (s.hoveredPrimary !== null) {
                s.hoveredPrimary = null
                setTooltip(null)
                requestSync()
            }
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

        const onPointerDown = (e: PointerEvent) => {
            if (e.pointerType === "mouse" && e.button !== 0) return
            activePointerId = e.pointerId
            pointerType = e.pointerType
            downX = e.clientX
            downY = e.clientY
            lastX = e.clientX
            lastY = e.clientY
            lastMoveTime = performance.now()
            movedBeyondSlop = false
            captured = false
            s.velLat = 0
            s.velLon = 0
        }

        const onPointerMove = (e: PointerEvent) => {
            const rect = canvas.getBoundingClientRect()
            const px = e.clientX - rect.left
            const py = e.clientY - rect.top

            if (activePointerId === e.pointerId) {
                const totalDist = Math.hypot(e.clientX - downX, e.clientY - downY)
                if (!movedBeyondSlop && totalDist >= CLICK_SLOP_PX) {
                    movedBeyondSlop = true
                    s.dragging = true
                    s.flyTarget = null
                    if (s.pickedRegion !== null) s.userDraggedOnPick = true
                    clearHover()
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
                    const dLat = pointerType === "touch" ? 0 : dy * degPerPx

                    s.camLon = wrapLon(s.camLon + dLon)
                    if (dLat !== 0) {
                        s.camLat = Math.max(
                            -MAX_DRAG_LAT_DEG,
                            Math.min(MAX_DRAG_LAT_DEG, s.camLat + dLat),
                        )
                    }

                    const instVelLon = Math.max(
                        -MAX_DRAG_VEL_DEG,
                        Math.min(MAX_DRAG_VEL_DEG, dLon / dt),
                    )
                    const instVelLat = Math.max(
                        -MAX_DRAG_VEL_DEG,
                        Math.min(MAX_DRAG_VEL_DEG, dLat / dt),
                    )
                    s.velLon = s.velLon * 0.35 + instVelLon * 0.65
                    s.velLat = s.velLat * 0.35 + instVelLat * 0.65
                    requestSync()
                    return
                }
            }

            if (e.pointerType === "touch") return
            const hit = hitTestCluster(s.lastClusters, px, py)
            updateCursor(hit)
            const nextPrimary = hit?.primaryCode ?? null
            if (nextPrimary !== s.hoveredPrimary) {
                s.hoveredPrimary = nextPrimary
                if (hit) {
                    setTooltip({
                        primaryCode: hit.primaryCode,
                        x: hit.x,
                        y: hit.y,
                        cardWidth: s.width,
                        members: hit.members.map((m) => ({
                            code: m.code,
                            online: m.online,
                            total: m.total,
                        })),
                    })
                } else {
                    setTooltip(null)
                }
                requestSync()
            }
        }

        const finishPointer = (e: PointerEvent, allowClick: boolean) => {
            if (activePointerId !== e.pointerId) return
            const wasDrag = movedBeyondSlop
            if (captured) {
                try {
                    canvas.releasePointerCapture(e.pointerId)
                } catch {
                    // Ignore if already released.
                }
            }
            activePointerId = null
            movedBeyondSlop = false
            captured = false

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

        const onPointerUp = (e: PointerEvent) => finishPointer(e, true)
        const onPointerCancel = (e: PointerEvent) => finishPointer(e, false)
        const onPointerLeave = (e: PointerEvent) => {
            if (activePointerId === null && e.pointerType !== "touch") {
                clearHover()
            }
        }

        canvas.addEventListener("pointerdown", onPointerDown)
        canvas.addEventListener("pointermove", onPointerMove)
        canvas.addEventListener("pointerup", onPointerUp)
        canvas.addEventListener("pointercancel", onPointerCancel)
        canvas.addEventListener("pointerleave", onPointerLeave)

        requestSync()

        return () => {
            stopLoop()
            ro.disconnect()
            io.disconnect()
            document.removeEventListener("visibilitychange", onVisibility)
            motionMedia.removeEventListener("change", onMotionChange)
            canvas.removeEventListener("pointerdown", onPointerDown)
            canvas.removeEventListener("pointermove", onPointerMove)
            canvas.removeEventListener("pointerup", onPointerUp)
            canvas.removeEventListener("pointercancel", onPointerCancel)
            canvas.removeEventListener("pointerleave", onPointerLeave)
        }
    }, [])

    useEffect(() => {
        const s = runtimeRef.current
        const probe = probeRef.current
        if (!s || !probe) return
        s.palette = readPalette(probe, mode)
        s.backdropKey = ""
        s.requestSync()
    }, [mode])

    useEffect(() => {
        const s = runtimeRef.current
        if (!s) return

        const pickedChanged = s.prevPicked !== pickedRegion
        s.prevPicked = pickedRegion

        if (!s.initializedCamera && markerInputs.length > 0) {
            s.initializedCamera = true
            if (pickedRegion && REGION_COORDS[pickedRegion]) {
                ;[s.camLat, s.camLon] = REGION_COORDS[pickedRegion]
            } else {
                const center = weightedCameraCenter(markerInputs)
                s.camLat = center.lat
                s.camLon = center.lon
            }
        }

        if (pickedChanged) {
            s.userDraggedOnPick = false
            s.velLat = 0
            s.velLon = 0
            if (pickedRegion && REGION_COORDS[pickedRegion]) {
                const [tLat, tLon] = REGION_COORDS[pickedRegion]
                if (s.reducedMotion) {
                    s.camLat = tLat
                    s.camLon = tLon
                    s.flyTarget = null
                } else {
                    s.flyTarget = { lat: tLat, lon: tLon }
                }
            } else {
                s.flyTarget = null
                if (s.reducedMotion) {
                    const center = weightedCameraCenter(markerInputs)
                    s.camLat = center.lat
                    s.camLon = center.lon
                }
            }
        } else if (pickedRegion === null && s.reducedMotion && !s.userDraggedOnPick) {
            const center = weightedCameraCenter(markerInputs)
            s.camLat = center.lat
            s.camLon = center.lon
        }

        s.camLat = Math.max(-MAX_DRAG_LAT_DEG, Math.min(MAX_DRAG_LAT_DEG, s.camLat))
        if (s.pickedRegion === null && s.reducedMotion && !s.userDraggedOnPick) {
            s.camLat = Math.max(-MAX_AUTO_LAT_DEG, Math.min(MAX_AUTO_LAT_DEG, s.camLat))
        }

        s.requestSync()
    }, [pickedRegion, markerInputs, hoveredRegion, fed, interactive])

    const tooltipStyle = useMemo(() => {
        if (!tooltip) return undefined
        const clampedX = Math.max(72, Math.min(Math.max(72, tooltip.cardWidth - 72), tooltip.x))
        const placeBelow = tooltip.y < 52
        return {
            left: `${clampedX}px`,
            top: `${placeBelow ? tooltip.y + 14 : tooltip.y - 12}px`,
            transform: placeBelow ? "translate(-50%, 0)" : "translate(-50%, -100%)",
        } as const
    }, [tooltip])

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
            {tooltip && (
                <div className="globe-tooltip" style={tooltipStyle} role="tooltip">
                    {tooltip.members.map((m) => (
                        <div
                            key={m.code}
                            className="globe-tooltip-row"
                            data-active={pickedRegion === m.code ? "true" : undefined}
                        >
                            <RegionFlag code={m.code} />
                            <span className="globe-tooltip-name">
                                {regionName(m.code, i18n.language)}
                            </span>
                            <span className="globe-tooltip-count num">
                                {fed ? m.online : "—"}/{m.total}
                            </span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}
