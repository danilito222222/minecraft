import * as THREE from 'three'
import type { TileName } from '../world/blocks'
import { ATLAS_PX, CELL_PX, PAD_PX, TILE_PX, TILE_ORDER, tileCell } from './atlasLayout'
import { Simplex, mulberry32 } from '../world/noise'

/**
 * Procedural PBR atlas: every tile is painted on canvas at startup —
 * albedo, a normal map derived from a per-tile height field, and a
 * roughness map (three.js reads roughness from the green channel).
 * No binary assets; the repo stays self-sufficient.
 */

interface TilePaint {
  /** RGBA pixels, TILE_PX × TILE_PX */
  rgba: Uint8ClampedArray
  /** height field in [0,1] used to derive the normal map */
  height: Float32Array
  /** base roughness */
  roughness: number
  /** roughness graininess (per-pixel variance amplitude) */
  roughGrain: number
}

const rng = mulberry32(0xc0ffee)
const texNoise = new Simplex(0x7e3c1a55)

function makePaint(roughness: number, roughGrain: number): { p: TilePaint; put: (x: number, y: number, r: number, g: number, b: number, a: number, h: number) => void } {
  const rgba = new Uint8ClampedArray(TILE_PX * TILE_PX * 4)
  const height = new Float32Array(TILE_PX * TILE_PX)
  return {
    p: { rgba, height, roughness, roughGrain },
    put: (x, y, r, g, b, a, h) => {
      const i = (y * TILE_PX + x) * 4
      rgba[i] = r
      rgba[i + 1] = g
      rgba[i + 2] = b
      rgba[i + 3] = a
      height[y * TILE_PX + x] = h
    }
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function jitterColor(base: readonly [number, number, number], t: number): readonly [number, number, number] {
  const k = 1 + (t - 0.5) * 0.35
  return [clamp01(base[0] * k), clamp01(base[1] * k), clamp01(base[2] * k)]
}

type Painter = (_p: TilePaint, put: (x: number, y: number, r: number, g: number, b: number, a: number, h: number) => void) => void

const painters: Record<TileName, Painter> = {
  grass_top: (_p, put) => {
    const base: [number, number, number] = [0.32, 0.52, 0.18]
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = texNoise.fbm2(x * 0.35, y * 0.35, 3) * 0.5 + 0.5
        const [r, g, b] = jitterColor(base, n)
        const blade = texNoise.noise2(x * 1.4, y * 2.2) > 0.55 ? 1.25 : 1
        put(x, y, r * blade * 255, g * blade * 255, b * blade * 255, 255, 0.5 + n * 0.3)
      }
    }
  },
  grass_side: (_p, put) => {
    painters.dirt(_p, put)
    // overlay a jagged grass lip on the top ~10 px
    for (let x = 0; x < TILE_PX; x++) {
      const lip = 8 + Math.floor((texNoise.noise2(x * 0.6, 7.3) * 0.5 + 0.5) * 6)
      for (let y = 0; y < lip; y++) {
        const n = texNoise.fbm2(x * 0.35, y * 0.35, 3) * 0.5 + 0.5
        const [r, g, b] = jitterColor([0.32, 0.52, 0.18], n)
        put(x, y, r * 255, g * 255, b * 255, 255, 0.7)
      }
    }
  },
  dirt: (_p, put) => {
    const base: [number, number, number] = [0.42, 0.29, 0.17]
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = texNoise.fbm2(x * 0.3, y * 0.3, 3) * 0.5 + 0.5
        const speck = rng() < 0.06 ? 0.7 + rng() * 0.5 : 1
        const [r, g, b] = jitterColor(base, n * speck)
        put(x, y, r * 255, g * 255, b * 255, 255, 0.4 + n * 0.25)
      }
    }
  },
  stone: (_p, put) => {
    const base: [number, number, number] = [0.5, 0.5, 0.52]
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = texNoise.fbm2(x * 0.22, y * 0.22, 4) * 0.5 + 0.5
        const crack = Math.abs(texNoise.noise2(x * 0.15 + 40, y * 0.15 - 40)) < 0.03 ? 0.55 : 1
        const [r, g, b] = jitterColor(base, n)
        put(x, y, r * crack * 255, g * crack * 255, b * crack * 255, 255, crack < 1 ? 0.15 : 0.5 + n * 0.3)
      }
    }
  },
  sand: (_p, put) => {
    const base: [number, number, number] = [0.85, 0.78, 0.55]
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = texNoise.fbm2(x * 0.8, y * 0.8, 2) * 0.5 + 0.5
        const ripple = Math.sin((x + texNoise.noise2(x * 0.05, y * 0.05) * 8) * 0.5) * 0.04
        const [r, g, b] = jitterColor(base, clamp01(n + ripple))
        put(x, y, r * 255, g * 255, b * 255, 255, 0.5 + ripple * 4)
      }
    }
  },
  log_side: (_p, put) => {
    const base: [number, number, number] = [0.4, 0.28, 0.15]
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const grain = Math.sin(x * 1.7 + texNoise.noise2(x * 0.2, y * 0.08) * 5) * 0.5 + 0.5
        const [r, g, b] = jitterColor(base, 0.3 + grain * 0.7)
        put(x, y, r * 255, g * 255, b * 255, 255, 0.35 + grain * 0.4)
      }
    }
  },
  log_top: (_p, put) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const dx = x - TILE_PX / 2
        const dy = y - TILE_PX / 2
        const d = Math.hypot(dx, dy) + texNoise.noise2(x * 0.3, y * 0.3) * 1.5
        const ring = Math.sin(d * 1.6) * 0.5 + 0.5
        const [r, g, b] = jitterColor([0.55, 0.42, 0.25], 0.4 + ring * 0.6)
        put(x, y, r * 255, g * 255, b * 255, 255, 0.5 + ring * 0.3)
      }
    }
  },
  leaves: (_p, put) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = texNoise.fbm2(x * 0.5, y * 0.5, 3) * 0.5 + 0.5
        // ~18% alpha holes for a see-through canopy
        const hole = rng() < 0.18
        const [r, g, b] = jitterColor([0.2, 0.42, 0.12], n)
        put(x, y, r * 255, g * 255, b * 255, hole ? 0 : 255, 0.5 + n * 0.3)
      }
    }
  },
  glass: (_p, put) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const border = x < 3 || y < 3 || x >= TILE_PX - 3 || y >= TILE_PX - 3
        const streak = Math.abs(x - y) < 4 && x > TILE_PX * 0.3 && x < TILE_PX * 0.7
        if (border) put(x, y, 200, 220, 225, 200, 0.9)
        else if (streak) put(x, y, 255, 255, 255, 60, 0.8)
        else put(x, y, 220, 235, 240, 24, 0.6)
      }
    }
  },
  gravel: (_p, put) => {
    painters.stone(_p, put)
    for (let i = 0; i < 26; i++) {
      const cx = rng() * TILE_PX
      const cy = rng() * TILE_PX
      const r = 2 + rng() * 4
      const shade = 0.5 + rng() * 0.6
      for (let y = Math.floor(cy - r); y <= cy + r; y++) {
        for (let x = Math.floor(cx - r); x <= cx + r; x++) {
          if (x < 0 || y < 0 || x >= TILE_PX || y >= TILE_PX) continue
          if (Math.hypot(x - cx, y - cy) > r) continue
          put(x, y, shade * 130, shade * 128, shade * 125, 255, 0.8)
        }
      }
    }
  },
  snow: (_p, put) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = texNoise.fbm2(x * 0.4, y * 0.4, 2) * 0.5 + 0.5
        const v = 0.9 + n * 0.1
        put(x, y, v * 245, v * 248, v * 255, 255, 0.6 + n * 0.1)
      }
    }
  },
  flower: (_p, put) => {
    // transparent background
    for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) put(x, y, 0, 0, 0, 0, 0.5)
    // stem
    for (let y = TILE_PX * 0.45; y < TILE_PX; y++) {
      const x = Math.floor(TILE_PX / 2 + Math.sin(y * 0.2) * 1.5)
      put(x, y, 40, 110, 40, 255, 0.7)
    }
    // petals
    const cx = TILE_PX / 2
    const cy = TILE_PX * 0.32
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const d = Math.hypot(x - cx, (y - cy) * 1.15)
        if (d < 4) put(x, y, 120, 70, 30, 255, 0.9)
        else if (d < 10 && Math.abs(texNoise.noise2(x * 0.8, y * 0.8)) < 0.6) {
          put(x, y, 200, 40, 35, 255, 0.8)
        }
      }
    }
  },
  water: (_p, put) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const n = texNoise.fbm2(x * 0.25, y * 0.25, 3) * 0.5 + 0.5
        const v = 0.75 + n * 0.25
        put(x, y, 30 * v * 255 / 255 * 1.2, 90 * v, 160 * v, 150, 0.5 + n * 0.1)
      }
    }
  }
}

/** Paint one tile into the atlas canvases with edge-extended padding. */
function paintTileInto(
  name: TileName,
  albedo: ImageData,
  normal: ImageData,
  rough: ImageData
): void {
  const maker = makePaint(0.8, 0.1)
  painters[name](maker.p, maker.put)
  const { rgba, height, roughness, roughGrain } = maker.p
  const { col, row } = tileCell(name)
  const cellX = col * CELL_PX
  const cellY = row * CELL_PX

  // build padded tile (TILE_PX + 2*PAD) by clamping edges
  const pad = PAD_PX
  const padded = TILE_PX + pad * 2
  const sample = (x: number, y: number): number => {
    const cx = clamp01(x / (padded - 1)) * (TILE_PX - 1)
    const cy = clamp01(y / (padded - 1)) * (TILE_PX - 1)
    return Math.round(cy) * TILE_PX + Math.round(cx)
  }

  for (let py = 0; py < padded; py++) {
    for (let px = 0; px < padded; px++) {
      const si = sample(px, py)
      const di = ((cellY + py) * ATLAS_PX + (cellX + px)) * 4
      albedo.data[di] = rgba[si * 4]!
      albedo.data[di + 1] = rgba[si * 4 + 1]!
      albedo.data[di + 2] = rgba[si * 4 + 2]!
      albedo.data[di + 3] = rgba[si * 4 + 3]!

      // normal map from the height field via central differences (wrap at tile edges)
      const hL = height[Math.floor(clamp01((px - 1) / (padded - 1)) * (TILE_PX - 1)) + Math.round(clamp01(py / (padded - 1)) * (TILE_PX - 1)) * TILE_PX]!
      const hR = height[Math.floor(clamp01((px + 1) / (padded - 1)) * (TILE_PX - 1)) + Math.round(clamp01(py / (padded - 1)) * (TILE_PX - 1)) * TILE_PX]!
      const hU = height[Math.round(clamp01(px / (padded - 1)) * (TILE_PX - 1)) + Math.floor(clamp01((py - 1) / (padded - 1)) * (TILE_PX - 1)) * TILE_PX]!
      const hD = height[Math.round(clamp01(px / (padded - 1)) * (TILE_PX - 1)) + Math.floor(clamp01((py + 1) / (padded - 1)) * (TILE_PX - 1)) * TILE_PX]!
      const strength = 2.2
      let nx = (hL - hR) * strength
      let ny = (hU - hD) * strength
      const nz = 1
      const len = Math.hypot(nx, ny, nz)
      nx /= len
      ny /= len
      normal.data[di] = Math.round((nx * 0.5 + 0.5) * 255)
      normal.data[di + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      normal.data[di + 2] = Math.round((nz / len * 0.5 + 0.5) * 255)
      normal.data[di + 3] = 255

      const grain = (texNoise.noise2(px * 0.9 + cellX, py * 0.9 + cellY) * 0.5 + 0.5) * roughGrain
      const rv = clamp01(roughness + grain - roughGrain / 2) * 255
      rough.data[di] = 255
      rough.data[di + 1] = Math.round(rv)
      rough.data[di + 2] = 255
      rough.data[di + 3] = 255
    }
  }
}

export interface AtlasSet {
  albedo: THREE.CanvasTexture
  normal: THREE.CanvasTexture
  roughness: THREE.CanvasTexture
}

function makeCanvas(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  return c
}

/** Build the full PBR atlas set. Browser-only (needs canvas). */
export function buildAtlas(): AtlasSet {
  const albedoCanvas = makeCanvas(ATLAS_PX)
  const normalCanvas = makeCanvas(ATLAS_PX)
  const roughCanvas = makeCanvas(ATLAS_PX)
  const albedoCtx = albedoCanvas.getContext('2d')
  const normalCtx = normalCanvas.getContext('2d')
  const roughCtx = roughCanvas.getContext('2d')
  if (!albedoCtx || !normalCtx || !roughCtx) throw new Error('2D canvas context unavailable')

  const albedo = albedoCtx.createImageData(ATLAS_PX, ATLAS_PX)
  const normal = normalCtx.createImageData(ATLAS_PX, ATLAS_PX)
  const rough = roughCtx.createImageData(ATLAS_PX, ATLAS_PX)

  const painted = new Set<TileName>()
  for (const tile of TILE_ORDER) {
    if (painted.has(tile)) continue
    painted.add(tile)
    paintTileInto(tile, albedo, normal, rough)
  }

  albedoCtx.putImageData(albedo, 0, 0)
  normalCtx.putImageData(normal, 0, 0)
  roughCtx.putImageData(rough, 0, 0)

  const albedoTex = new THREE.CanvasTexture(albedoCanvas)
  albedoTex.colorSpace = THREE.SRGBColorSpace
  const normalTex = new THREE.CanvasTexture(normalCanvas)
  const roughTex = new THREE.CanvasTexture(roughCanvas)
  for (const t of [albedoTex, normalTex, roughTex]) {
    t.generateMipmaps = true
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.magFilter = THREE.LinearFilter
    t.anisotropy = 4
  }
  return { albedo: albedoTex, normal: normalTex, roughness: roughTex }
}
