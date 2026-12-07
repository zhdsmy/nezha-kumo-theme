import { LAND_HEIGHT, LAND_RLE_BASE64, LAND_WIDTH, REGION_COORDS_PACKED } from "./globe-data"

export const DEG_TO_RAD = Math.PI / 180
export const RAD_TO_DEG = 180 / Math.PI

/** Back-face culling threshold in view space (+Z faces viewer). */
export const CULL_Z = 0.02

/** Number of quantized brightness/alpha buckets for batched dot rendering. */
export const LIGHT_BUCKETS = 16

/** Latitude band count for equal-latitude staggered dot sampling (~2.3° per band, ~2,400 land dots). */
const LAT_BANDS = 79

/** Camera latitude limits during weighted auto-aim and user vertical drag. */
export const MAX_AUTO_LAT_DEG = 45
export const MAX_DRAG_LAT_DEG = 65

/** Marker radius bounds, minimum edge-to-edge gap (px), halo spread, and pulse spread. */
export const MIN_MARKER_RADIUS_PX = 4.5
export const MAX_MARKER_RADIUS_PX = 8.5
export const MIN_MARKER_GAP_PX = 4
export const HALO_SPREAD_PX = 7
export const PULSE_SPREAD_PX = 7

/**
 * Sphere padding inside the canvas short edge: accommodates both outer atmospheric halo
 * (+HALO_SPREAD_PX) and a limb marker's pulse ring (MAX_MARKER_RADIUS_PX + PULSE_SPREAD_PX)
 * without clipping.
 */
export const SPHERE_PADDING_PX = 16

// Normalized directional light vector (-0.42, +0.48, +0.77) from upper-left-front.
const LIGHT_RAW_X = -0.42
const LIGHT_RAW_Y = 0.48
const LIGHT_RAW_Z = 0.77
const LIGHT_LEN = Math.hypot(LIGHT_RAW_X, LIGHT_RAW_Y, LIGHT_RAW_Z)
export const LIGHT_X = LIGHT_RAW_X / LIGHT_LEN
export const LIGHT_Y = LIGHT_RAW_Y / LIGHT_LEN
export const LIGHT_Z = LIGHT_RAW_Z / LIGHT_LEN

function decodeBase64Bytes(b64: string): Uint8Array {
    const binary = atob(b64)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
    return out
}

/** Decodes the varint-RLE 1-bit land mask (LAND_WIDTH × LAND_HEIGHT). */
export function decodeLandMask(): Uint8Array {
    const totalBits = LAND_WIDTH * LAND_HEIGHT
    const bits = new Uint8Array((totalBits + 7) >> 3)
    const src = decodeBase64Bytes(LAND_RLE_BASE64)
    let bitIndex = 0
    let value = 0
    let run = 0
    let shift = 0
    for (let i = 0; i < src.length; i++) {
        const byte = src[i]
        run |= (byte & 0x7f) << shift
        if (byte & 0x80) {
            shift += 7
            continue
        }
        if (value === 1) {
            const end = Math.min(totalBits, bitIndex + run)
            for (let p = bitIndex; p < end; p++) {
                bits[p >> 3] |= 1 << (p & 7)
            }
        }
        bitIndex += run
        value ^= 1
        run = 0
        shift = 0
    }
    return bits
}

let cachedLandMask: Uint8Array | null = null

export function getLandMask(): Uint8Array {
    if (!cachedLandMask) cachedLandMask = decodeLandMask()
    return cachedLandMask
}

/** Looks up whether geographic (lat, lon) in degrees falls on a land cell. */
export function isLandAt(lat: number, lon: number, mask: Uint8Array = getLandMask()): boolean {
    const row = Math.min(LAND_HEIGHT - 1, Math.max(0, Math.floor(((90 - lat) / 180) * LAND_HEIGHT)))
    const normLon = ((((lon + 180) % 360) + 360) % 360) / 360
    const col = Math.min(LAND_WIDTH - 1, Math.max(0, Math.floor(normLon * LAND_WIDTH)))
    const idx = row * LAND_WIDTH + col
    return ((mask[idx >> 3] >> (idx & 7)) & 1) === 1
}

function parseRegionCoords(packed: string): Readonly<Record<string, readonly [number, number]>> {
    const out: Record<string, readonly [number, number]> = {}
    for (const entry of packed.split(";")) {
        if (!entry) continue
        const colon = entry.indexOf(":")
        const comma = entry.indexOf(",", colon + 1)
        if (colon < 0 || comma < 0) continue
        const code = entry.slice(0, colon)
        const lat = Number(entry.slice(colon + 1, comma)) / 100
        const lon = Number(entry.slice(comma + 1)) / 100
        out[code] = [lat, lon]
    }
    return out
}

export const REGION_COORDS: Readonly<Record<string, readonly [lat: number, lon: number]>> =
    /* @__PURE__ */ parseRegionCoords(REGION_COORDS_PACKED)

/** Clamps latitude in degrees to [-limit, +limit]. */
export function clampLat(lat: number, limit = MAX_DRAG_LAT_DEG): number {
    return Math.max(-limit, Math.min(limit, lat))
}

/** Converts geographic (lat, lon) in degrees to a right-handed unit sphere vector (+Z at 0°N, 0°E). */
export function latLonToVec3(lat: number, lon: number): [x: number, y: number, z: number] {
    const phi = lat * DEG_TO_RAD
    const lam = lon * DEG_TO_RAD
    const cosPhi = Math.cos(phi)
    return [cosPhi * Math.sin(lam), Math.sin(phi), cosPhi * Math.cos(lam)]
}

let cachedLandDots: Float32Array | null = null

/**
 * Generates unit-sphere vectors [x0, y0, z0, x1, y1, z1, ...] for equal-latitude
 * staggered grid points that fall on land.
 */
export function getLandDots(): Float32Array {
    if (cachedLandDots) return cachedLandDots
    const mask = getLandMask()
    const coords: number[] = []
    for (let r = 0; r < LAT_BANDS; r++) {
        const lat = -90 + ((r + 0.5) * 180) / LAT_BANDS
        const cols = Math.max(6, Math.round(LAT_BANDS * 2 * Math.cos(lat * DEG_TO_RAD)))
        const offset = (r & 1) * 0.5
        for (let c = 0; c < cols; c++) {
            const lon = -180 + ((c + offset) / cols) * 360
            if (!isLandAt(lat, lon, mask)) continue
            const [wx, wy, wz] = latLonToVec3(lat, lon)
            coords.push(wx, wy, wz)
        }
    }
    cachedLandDots = new Float32Array(coords)
    return cachedLandDots
}

export interface CameraBasis {
    sinLat: number
    cosLat: number
    sinLon: number
    cosLon: number
}

export function prepareCamera(lat: number, lon: number): CameraBasis {
    const phi = lat * DEG_TO_RAD
    const lam = lon * DEG_TO_RAD
    return {
        sinLat: Math.sin(phi),
        cosLat: Math.cos(phi),
        sinLon: Math.sin(lam),
        cosLon: Math.cos(lam),
    }
}

export interface Vec3Mut {
    x: number
    y: number
    z: number
}

/**
 * Rotates a world unit vector into camera space where (camLat, camLon) maps to (0, 0, +1).
 * Pass `out` in hot loops to avoid per-point object allocations.
 */
export function rotateVec3(
    wx: number,
    wy: number,
    wz: number,
    cam: CameraBasis,
    out: Vec3Mut = { x: 0, y: 0, z: 0 },
): Vec3Mut {
    const z1 = wx * cam.sinLon + wz * cam.cosLon
    out.x = wx * cam.cosLon - wz * cam.sinLon
    out.y = wy * cam.cosLat - z1 * cam.sinLat
    out.z = wy * cam.sinLat + z1 * cam.cosLat
    return out
}

export interface ProjectedPoint {
    x: number
    y: number
    z: number
}

const projectScratch: Vec3Mut = { x: 0, y: 0, z: 0 }

/** Projects geographic (lat, lon) onto screen (cx, cy, radius), returning null if back-face culled. */
export function projectLatLon(
    lat: number,
    lon: number,
    cam: CameraBasis,
    cx: number,
    cy: number,
    radius: number,
): ProjectedPoint | null {
    const [wx, wy, wz] = latLonToVec3(lat, lon)
    const v = rotateVec3(wx, wy, wz, cam, projectScratch)
    if (v.z <= CULL_Z) return null
    return {
        x: cx + v.x * radius,
        y: cy - v.y * radius,
        z: v.z,
    }
}

/** Quantizes view-space normal (vx, vy, z) illumination + limb falloff into 0 .. LIGHT_BUCKETS-1. */
export function dotLightBucket(vx: number, vy: number, z: number): number {
    const ndotl = Math.max(0, vx * LIGHT_X + vy * LIGHT_Y + z * LIGHT_Z)
    const t = Math.min(1, Math.max(0, (z - CULL_Z) / (0.36 - CULL_Z)))
    const limb = t * t * (3 - 2 * t)
    const brightness = limb * (0.24 + 0.76 * ndotl)
    return Math.min(LIGHT_BUCKETS - 1, Math.max(0, Math.floor(brightness * LIGHT_BUCKETS)))
}

export interface SphereMetrics {
    cx: number
    cy: number
    radius: number
    diameter: number
}

/** Computes centered sphere geometry inside a canvas CSS box. */
export function computeSphereMetrics(width: number, height: number): SphereMetrics {
    const diameter = Math.max(0, Math.min(width, height) - SPHERE_PADDING_PX * 2)
    return {
        cx: width / 2,
        cy: height / 2,
        radius: diameter / 2,
        diameter,
    }
}

/** Wraps an angle in degrees into [-180, 180]. */
export function wrapLon(deg: number): number {
    const wrapped = ((((deg + 180) % 360) + 360) % 360) - 180
    return wrapped === -180 && deg > 0 ? 180 : wrapped
}

/** Shortest signed longitude delta target - current in [-180, 180]. */
export function shortestLonDelta(current: number, target: number): number {
    return wrapLon(target - current)
}

/** Exact analytical step for a 1D critically damped spring x'' + 2ω x' + ω²(x - target) = 0. */
export function stepCriticallyDamped(
    pos: number,
    vel: number,
    target: number,
    omega: number,
    dt: number,
): [nextPos: number, nextVel: number] {
    const d = pos - target
    const exp = Math.exp(-omega * dt)
    const term = vel + omega * d
    const nextD = (d + term * dt) * exp
    const nextVel = (vel - omega * term * dt) * exp
    return [target + nextD, nextVel]
}

/** Critically damped spring step along the shortest arc of longitude. */
export function stepLongitudeSpring(
    lon: number,
    vel: number,
    targetLon: number,
    omega: number,
    dt: number,
): [nextLon: number, nextVel: number] {
    const virtualTarget = lon + shortestLonDelta(lon, targetLon)
    const [nextPos, nextVel] = stepCriticallyDamped(lon, vel, virtualTarget, omega, dt)
    return [wrapLon(nextPos), nextVel]
}

export interface RegionMarkerInput {
    code: string
    total: number
    online: number
    lat: number
    lon: number
}

/** Count-weighted camera center: clamped mean latitude and circular-mean longitude. */
export function weightedCameraCenter(markers: readonly RegionMarkerInput[]): {
    lat: number
    lon: number
} {
    if (!markers.length) return { lat: 20, lon: 0 }
    let weightSum = 0
    let latSum = 0
    let sinSum = 0
    let cosSum = 0
    for (const m of markers) {
        const w = Math.max(1, m.total)
        const lam = m.lon * DEG_TO_RAD
        weightSum += w
        latSum += m.lat * w
        sinSum += Math.sin(lam) * w
        cosSum += Math.cos(lam) * w
    }
    const lat = clampLat(latSum / weightSum, MAX_AUTO_LAT_DEG)
    const lon =
        Math.hypot(sinSum, cosSum) > 1e-6 ? Math.atan2(sinSum, cosSum) * RAD_TO_DEG : markers[0].lon
    return { lat, lon: wrapLon(lon) }
}

/** Resolves the target camera orientation: the picked region's coordinates if mapped, else fallbackCenter. */
export function resolveCameraTarget(
    pickedRegion: string | null,
    fallbackCenter: { lat: number; lon: number },
): { lat: number; lon: number } {
    const coord = pickedRegion ? REGION_COORDS[pickedRegion] : undefined
    return coord ? { lat: coord[0], lon: coord[1] } : fallbackCenter
}

/** Marker radius grows sub-linearly with server count and caps at MAX_MARKER_RADIUS_PX. */
export function markerRadius(total: number): number {
    return Math.min(
        MAX_MARKER_RADIUS_PX,
        MIN_MARKER_RADIUS_PX + Math.log2(Math.max(1, total)) * 1.15,
    )
}

/** Deterministic per-region pulse phase in [0, 1) from its 2-letter code. */
export function regionPulsePhase(code: string): number {
    let h = 2166136261
    for (let i = 0; i < code.length; i++) {
        h ^= code.charCodeAt(i)
        h = Math.imul(h, 16777619)
    }
    return ((h >>> 0) % 1000) / 1000
}

export interface PreparedMarker extends RegionMarkerInput {
    wx: number
    wy: number
    wz: number
    radius: number
    phase: number
}

function compareMembers(a: { total: number; code: string }, b: { total: number; code: string }) {
    return b.total - a.total || a.code.localeCompare(b.code)
}

/**
 * Precomputes unit-sphere vectors, radii, pulse phases, and canonical ordering once
 * when `inputs` changes so per-frame projection does no trig or string sorting.
 */
export function prepareMarkers(inputs: readonly RegionMarkerInput[]): PreparedMarker[] {
    return inputs
        .map((m) => {
            const [wx, wy, wz] = latLonToVec3(m.lat, m.lon)
            return {
                ...m,
                wx,
                wy,
                wz,
                radius: markerRadius(m.total),
                phase: regionPulsePhase(m.code),
            }
        })
        .sort(compareMembers)
}

export interface MarkerCluster {
    /** Canonical primary code (members[0].code). */
    primaryCode: string
    /** Members ordered by total desc, code asc. */
    members: PreparedMarker[]
    total: number
    online: number
    x: number
    y: number
    z: number
    radius: number
    phase: number
    selected: boolean
}

/** Sweep cap for marker avoidance; two markers settle in one sweep, small groups in a few. */
const AVOID_SWEEPS = 24
/** Extra push per separated pair, so float error cannot leave it a hair short of the gap. */
const AVOID_SLOP_PX = 0.05

/**
 * Moves a marker toward (x, y), at most its own radius from its anchor and never outside the
 * sphere disk, and returns how far it moved.
 */
function placeMarker(
    c: MarkerCluster,
    x: number,
    y: number,
    anchorX: number,
    anchorY: number,
    cx: number,
    cy: number,
    sphereRadius: number,
): number {
    let ox = x - anchorX
    let oy = y - anchorY
    const offset = Math.hypot(ox, oy)
    if (offset > c.radius) {
        ox *= c.radius / offset
        oy *= c.radius / offset
    }
    let nx = anchorX + ox
    let ny = anchorY + oy
    const fromCenter = Math.hypot(nx - cx, ny - cy)
    if (fromCenter > sphereRadius) {
        nx = cx + ((nx - cx) * sphereRadius) / fromCenter
        ny = cy + ((ny - cy) * sphereRadius) / fromCenter
    }
    const moved = Math.hypot(nx - c.x, ny - c.y)
    c.x = nx
    c.y = ny
    return moved
}

/**
 * Index pairs [i, j, i, j, ...] that can still touch: each marker moves at most its own radius,
 * so a pair whose anchors are farther apart than 2 (rA + rB) + MIN_MARKER_GAP_PX never overlaps.
 */
function nearPairs(
    clusters: readonly MarkerCluster[],
    anchorX: readonly number[],
    anchorY: readonly number[],
): number[] {
    const pairs: number[] = []
    for (let i = 0; i < clusters.length; i++) {
        for (let j = i + 1; j < clusters.length; j++) {
            const reach = 2 * (clusters[i].radius + clusters[j].radius) + MIN_MARKER_GAP_PX
            if (Math.hypot(anchorX[i] - anchorX[j], anchorY[i] - anchorY[j]) < reach) {
                pairs.push(i, j)
            }
        }
    }
    return pairs
}

/**
 * Starts every marker at its projected anchor and pushes overlapping pairs apart. The caps in
 * placeMarker keep each marker near its true place; pairs they cannot separate stay overlapping
 * for the caller to merge.
 */
function avoidOverlaps(
    clusters: MarkerCluster[],
    pairs: readonly number[],
    anchorX: readonly number[],
    anchorY: readonly number[],
    cx: number,
    cy: number,
    sphereRadius: number,
): void {
    for (let i = 0; i < clusters.length; i++) {
        clusters[i].x = anchorX[i]
        clusters[i].y = anchorY[i]
    }
    for (let sweep = 0; sweep < AVOID_SWEEPS; sweep++) {
        let moved = 0
        for (let k = 0; k < pairs.length; k += 2) {
            const i = pairs[k]
            const j = pairs[k + 1]
            const a = clusters[i]
            const b = clusters[j]
            const minDist = a.radius + b.radius + MIN_MARKER_GAP_PX
            let dx = b.x - a.x
            let dy = b.y - a.y
            const dist = Math.hypot(dx, dy)
            if (dist >= minDist) continue
            // Coincident centers have no direction; split them along x to stay deterministic.
            if (dist < 1e-6) {
                dx = 1
                dy = 0
            } else {
                dx /= dist
                dy /= dist
            }
            const push = (minDist - dist) / 2 + AVOID_SLOP_PX
            moved += placeMarker(
                a,
                a.x - dx * push,
                a.y - dy * push,
                anchorX[i],
                anchorY[i],
                cx,
                cy,
                sphereRadius,
            )
            moved += placeMarker(
                b,
                b.x + dx * push,
                b.y + dy * push,
                anchorX[j],
                anchorY[j],
                cx,
                cy,
                sphereRadius,
            )
        }
        if (moved < 1e-3) break
    }
}

/**
 * Projects precomputed markers and nudges screen-overlapping markers apart, each by at most its
 * own radius and inside the sphere disk. Markers the nudge cannot separate merge
 * deterministically, so no two output clusters have center distance < rA + rB + MIN_MARKER_GAP_PX.
 * Returned clusters are sorted back-to-front by `z` for direct painter's-order rendering.
 */
export function clusterPreparedMarkers(
    prepared: readonly PreparedMarker[],
    cam: CameraBasis,
    cx: number,
    cy: number,
    sphereRadius: number,
    pickedRegion: string | null,
): MarkerCluster[] {
    let clusters: MarkerCluster[] = []
    for (let i = 0; i < prepared.length; i++) {
        const m = prepared[i]
        const v = rotateVec3(m.wx, m.wy, m.wz, cam, projectScratch)
        if (v.z <= CULL_Z) continue
        clusters.push({
            primaryCode: m.code,
            members: [m],
            total: m.total,
            online: m.online,
            x: cx + v.x * sphereRadius,
            y: cy - v.y * sphereRadius,
            z: v.z,
            radius: m.radius,
            phase: m.phase,
            selected: pickedRegion !== null && m.code === pickedRegion,
        })
    }

    // Projected positions; a merged cluster's anchor is its members' weighted anchor.
    let anchorX = clusters.map((c) => c.x)
    let anchorY = clusters.map((c) => c.y)
    for (;;) {
        const pairs = nearPairs(clusters, anchorX, anchorY)
        avoidOverlaps(clusters, pairs, anchorX, anchorY, cx, cy, sphereRadius)
        // Merge the pairs the nudge left overlapping, each cluster at most once per round, then
        // nudge again from the new anchors.
        const absorbed = new Uint8Array(clusters.length)
        const used = new Uint8Array(clusters.length)
        let mergedAny = false
        for (let k = 0; k < pairs.length; k += 2) {
            const i = pairs[k]
            const j = pairs[k + 1]
            if (used[i] || used[j]) continue
            const a = clusters[i]
            const b = clusters[j]
            if (Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius + MIN_MARKER_GAP_PX) {
                continue
            }
            const nextTotal = a.total + b.total
            const members = [...a.members, ...b.members].sort(compareMembers)
            anchorX[i] = (anchorX[i] * a.total + anchorX[j] * b.total) / nextTotal
            anchorY[i] = (anchorY[i] * a.total + anchorY[j] * b.total) / nextTotal
            clusters[i] = {
                primaryCode: members[0].code,
                members,
                total: nextTotal,
                online: a.online + b.online,
                x: anchorX[i],
                y: anchorY[i],
                z: (a.z * a.total + b.z * b.total) / nextTotal,
                radius: markerRadius(nextTotal),
                phase: members[0].phase,
                selected: pickedRegion !== null && members.some((m) => m.code === pickedRegion),
            }
            used[i] = 1
            used[j] = 1
            absorbed[j] = 1
            mergedAny = true
        }
        if (!mergedAny) break
        const keep = (_: unknown, i: number) => absorbed[i] === 0
        clusters = clusters.filter(keep)
        anchorX = anchorX.filter(keep)
        anchorY = anchorY.filter(keep)
    }

    clusters.sort((a, b) => a.z - b.z)
    return clusters
}

/** Convenience wrapper used by tests or one-off callers starting from raw RegionMarkerInput[]. */
export function clusterMarkers(
    inputs: readonly RegionMarkerInput[],
    cam: CameraBasis,
    cx: number,
    cy: number,
    sphereRadius: number,
    pickedRegion: string | null,
): MarkerCluster[] {
    return clusterPreparedMarkers(prepareMarkers(inputs), cam, cx, cy, sphereRadius, pickedRegion)
}

/**
 * Deterministic click target for a marker or merged cluster:
 * - Single marker [A]: null/other -> A -> null ("all").
 * - Multi-member cluster [A, B, ...]: null/outside -> A -> B -> ... -> null ("all").
 */
export function nextRegionOnClusterClick(
    cluster: Pick<MarkerCluster, "members">,
    pickedRegion: string | null,
): string | null {
    const idx = pickedRegion ? cluster.members.findIndex((m) => m.code === pickedRegion) : -1
    if (idx < 0) return cluster.members[0]?.code ?? null
    if (idx + 1 < cluster.members.length) return cluster.members[idx + 1].code
    return null
}

/** Hit-tests pointer (px, py) in canvas CSS coordinates against visible clusters. */
export function hitTestCluster(
    clusters: readonly MarkerCluster[],
    px: number,
    py: number,
): MarkerCluster | null {
    let best: MarkerCluster | null = null
    let bestDist = Infinity
    for (const c of clusters) {
        const hitRadius = Math.max(c.radius + 6, 12)
        const d = Math.hypot(px - c.x, py - c.y)
        if (d <= hitRadius && d < bestDist) {
            best = c
            bestDist = d
        }
    }
    return best
}
