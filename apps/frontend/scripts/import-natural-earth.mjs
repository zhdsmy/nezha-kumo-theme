#!/usr/bin/env node
// Generates src/core/globe.manifest.ts and src/core/globe-data.ts from Natural Earth (Public Domain).
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const expectedCommit = "ca96624a56bd078437bca8184e78163e5039ad19"
const expectedHashes = {
    "LICENSE.md": "2631b5b39b6d1acc56de75235109b5af2dbb4b0ac5a127b6f06185977247fd4b",
    "geojson/ne_50m_land.geojson":
        "e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b",
    "geojson/ne_50m_admin_0_countries.geojson":
        "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb",
}

const LAND_WIDTH = 360
const LAND_HEIGHT = 180
const SUBSAMPLES = 3
const SUBSAMPLE_MIN_HITS = 3

const root = fileURLToPath(new URL("../", import.meta.url))
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex")

async function loadInputs(arg) {
    if (arg === "--fetch") {
        const base = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${expectedCommit}`
        const out = {}
        for (const [relPath, expected] of Object.entries(expectedHashes)) {
            const res = await fetch(`${base}/${relPath}`)
            assert.ok(res.ok, `Failed to fetch ${relPath}: HTTP ${res.status}`)
            const bytes = Buffer.from(await res.arrayBuffer())
            assert.equal(sha256(bytes), expected, `SHA256 mismatch for ${relPath}`)
            out[relPath] = bytes
        }
        return out
    }

    const source = resolve(arg)
    if (existsSync(join(source, ".git"))) {
        const commit = execFileSync("git", ["-C", source, "rev-parse", "HEAD"], {
            encoding: "utf8",
        }).trim()
        assert.equal(
            commit,
            expectedCommit,
            `natural-earth-vector HEAD must match ${expectedCommit}`,
        )
    }

    const out = {}
    for (const [relPath, expected] of Object.entries(expectedHashes)) {
        const candidates = [join(source, relPath), join(source, relPath.replace(/^geojson\//, ""))]
        const found = candidates.find((p) => existsSync(p))
        assert.ok(found, `Missing ${relPath} in ${source}`)
        const bytes = readFileSync(found)
        assert.equal(sha256(bytes), expected, `SHA256 mismatch for ${relPath}`)
        out[relPath] = bytes
    }
    return out
}

function rasterizeLand(geojson) {
    const polygons = []
    for (const feature of geojson.features) {
        const geom = feature.geometry
        if (!geom) continue
        if (geom.type === "Polygon") polygons.push(geom.coordinates)
        else if (geom.type === "MultiPolygon") polygons.push(...geom.coordinates)
    }

    const subW = LAND_WIDTH * SUBSAMPLES
    const subH = LAND_HEIGHT * SUBSAMPLES
    const subMask = new Uint8Array(subW * subH)

    for (let sRow = 0; sRow < subH; sRow++) {
        const lat = 90 - (sRow + 0.5) * (180 / subH)
        const crossings = []
        for (const rings of polygons) {
            for (const ring of rings) {
                for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                    const y1 = ring[j][1]
                    const y2 = ring[i][1]
                    if (y1 > lat !== y2 > lat) {
                        const x1 = ring[j][0]
                        const x2 = ring[i][0]
                        crossings.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1))
                    }
                }
            }
            crossings.sort((a, b) => a - b)
            for (let k = 0; k + 1 < crossings.length; k += 2) {
                const c0 = Math.max(0, Math.floor(((crossings[k] + 180) / 360) * subW))
                const c1 = Math.min(subW - 1, Math.floor(((crossings[k + 1] + 180) / 360) * subW))
                for (let sCol = c0; sCol <= c1; sCol++) {
                    const lon = -180 + (sCol + 0.5) * (360 / subW)
                    if (lon >= crossings[k] && lon <= crossings[k + 1]) {
                        subMask[sRow * subW + sCol] = 1
                    }
                }
            }
            crossings.length = 0
        }
    }

    const bits = new Uint8Array((LAND_WIDTH * LAND_HEIGHT + 7) >> 3)
    for (let row = 0; row < LAND_HEIGHT; row++) {
        for (let col = 0; col < LAND_WIDTH; col++) {
            let hits = 0
            for (let sy = 0; sy < SUBSAMPLES; sy++) {
                const base = (row * SUBSAMPLES + sy) * subW + col * SUBSAMPLES
                for (let sx = 0; sx < SUBSAMPLES; sx++) {
                    hits += subMask[base + sx]
                }
            }
            if (hits >= SUBSAMPLE_MIN_HITS) {
                const idx = row * LAND_WIDTH + col
                bits[idx >> 3] |= 1 << (idx & 7)
            }
        }
    }
    return bits
}

function encodeBitsRleBase64(bits, totalBits) {
    const runs = []
    let current = 0
    let length = 0
    for (let i = 0; i < totalBits; i++) {
        const bit = (bits[i >> 3] >> (i & 7)) & 1
        if (bit === current) {
            length++
        } else {
            runs.push(length)
            current = bit
            length = 1
        }
    }
    runs.push(length)

    const varintBytes = []
    for (let run of runs) {
        while (run >= 128) {
            varintBytes.push((run & 127) | 128)
            run >>= 7
        }
        varintBytes.push(run)
    }
    return Buffer.from(varintBytes).toString("base64")
}

function isLandBit(bits, lat, lon) {
    const row = Math.min(LAND_HEIGHT - 1, Math.max(0, Math.floor(((90 - lat) / 180) * LAND_HEIGHT)))
    const wrappedLon = ((((lon + 180) % 360) + 360) % 360) / 360
    const col = Math.min(LAND_WIDTH - 1, Math.max(0, Math.floor(wrappedLon * LAND_WIDTH)))
    const idx = row * LAND_WIDTH + col
    return ((bits[idx >> 3] >> (idx & 7)) & 1) === 1
}

function extractRegionCoords(geojson) {
    const isAlpha2 = (v) => typeof v === "string" && /^[A-Z]{2}$/.test(v)
    const best = new Map()
    for (const feature of geojson.features) {
        const p = feature.properties ?? {}
        const primary = isAlpha2(p.ISO_A2) ? p.ISO_A2 : null
        const fallback = isAlpha2(p.ISO_A2_EH) ? p.ISO_A2_EH : isAlpha2(p.WB_A2) ? p.WB_A2 : null
        const code = primary ?? fallback
        if (!code) continue
        const lat = Number(p.LABEL_Y)
        const lon = Number(p.LABEL_X)
        assert.ok(
            Number.isFinite(lat) &&
                lat >= -90 &&
                lat <= 90 &&
                Number.isFinite(lon) &&
                lon >= -180 &&
                lon <= 180,
            `Invalid coordinates for ${code}`,
        )
        const rank = (primary ? 0 : 10) + Number(p.ADM0_DIF || 0) * 5 + Number(p.LABELRANK || 5)
        const prev = best.get(code)
        if (!prev || rank < prev.rank) {
            best.set(code, {
                code,
                lat100: Math.round(lat * 100),
                lon100: Math.round(lon * 100),
                rank,
            })
        }
    }
    return [...best.values()].sort((a, b) => a.code.localeCompare(b.code))
}

async function main() {
    assert.equal(
        process.argv.length,
        3,
        "Usage: node scripts/import-natural-earth.mjs </path/to/natural-earth-vector | --fetch>",
    )
    const inputs = await loadInputs(process.argv[2])
    const landGeo = JSON.parse(inputs["geojson/ne_50m_land.geojson"].toString("utf8"))
    const countriesGeo = JSON.parse(
        inputs["geojson/ne_50m_admin_0_countries.geojson"].toString("utf8"),
    )

    const landBits = rasterizeLand(landGeo)
    assert.equal(isLandBit(landBits, 39.9, 116.4), true, "Beijing must be land")
    assert.equal(isLandBit(landBits, 23, 13), true, "Sahara must be land")
    assert.equal(isLandBit(landBits, 0, -160), false, "Central Pacific must be ocean")
    assert.equal(isLandBit(landBits, 40, -40), false, "North Atlantic must be ocean")

    const regions = extractRegionCoords(countriesGeo)
    const codeSet = new Set(regions.map((r) => r.code))
    for (const required of [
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
    ]) {
        assert.ok(codeSet.has(required), `Missing required region coordinate: ${required}`)
    }

    const rleBase64 = encodeBitsRleBase64(landBits, LAND_WIDTH * LAND_HEIGHT)

    const byFirst = new Map()
    for (const { code } of regions) {
        byFirst.set(code[0], (byFirst.get(code[0]) ?? "") + code[1])
    }
    const packedCodes = [...byFirst].map(([first, seconds]) => first + seconds).join(" ")

    const manifestSource = [
        "// Generated by scripts/import-natural-earth.mjs; do not edit manually.",
        `// Source: https://github.com/nvkelso/natural-earth-vector (${expectedCommit}, Public Domain).`,
        "export const GLOBE_CODES: ReadonlySet<string> = /* @__PURE__ */ new Set(",
        `    "${packedCodes}"`,
        '        .split(" ")',
        "        .flatMap((group) => Array.from(group.slice(1), (second) => group[0] + second)),",
        ")",
        "",
    ].join("\n")

    const packedCoords = regions.map((r) => `${r.code}:${r.lat100},${r.lon100}`).join(";")
    const dataSource = [
        "// Generated by scripts/import-natural-earth.mjs; do not edit manually.",
        `// Source: https://github.com/nvkelso/natural-earth-vector (${expectedCommit}, Public Domain).`,
        `// ne_50m_land.geojson sha256: ${expectedHashes["geojson/ne_50m_land.geojson"]}`,
        `// ne_50m_admin_0_countries.geojson sha256: ${expectedHashes["geojson/ne_50m_admin_0_countries.geojson"]}`,
        "",
        `export const LAND_WIDTH = ${LAND_WIDTH}`,
        `export const LAND_HEIGHT = ${LAND_HEIGHT}`,
        `export const LAND_RLE_BASE64 = "${rleBase64}"`,
        `export const REGION_COORDS_PACKED = "${packedCoords}"`,
        "",
    ].join("\n")

    mkdirSync(join(root, "src", "core"), { recursive: true })
    writeFileSync(join(root, "src", "core", "globe.manifest.ts"), manifestSource)
    writeFileSync(join(root, "src", "core", "globe-data.ts"), dataSource)
    console.log(
        `Generated globe assets (${LAND_WIDTH}x${LAND_HEIGHT} land bitmap, ${regions.length} region coordinates).`,
    )
}

main().catch((error) => {
    console.error(
        `Natural Earth import failed: ${error instanceof Error ? error.message : String(error)}`,
    )
    process.exitCode = 1
})
