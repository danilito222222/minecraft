import { Block } from './blocks'
import { CHUNK_SIZE, CHUNK_HEIGHT, SEA_LEVEL, blockIndex, type Chunk } from './chunk'
import { Simplex, hash2, hashSeed } from './noise'

export type Biome = 'plains' | 'forest' | 'desert' | 'snow'

interface GenNoise {
  height: Simplex
  mountain: Simplex
  temperature: Simplex
  moisture: Simplex
  cave: Simplex
  ore: Simplex
}

/**
 * Pure, seed-deterministic world generator.
 * Chunk generation never reads other chunks: trees that can overhang a border
 * are evaluated over a ±2 block margin so chunk seams are impossible.
 */
export class WorldGenerator {
  private readonly n: GenNoise
  private readonly seedNum: number

  constructor(readonly seed: string) {
    this.seedNum = hashSeed(seed)
    const base = hashSeed(seed)
    this.n = {
      height: new Simplex(base ^ 0x1a2b3c4d),
      mountain: new Simplex(base ^ 0x5e6f7081),
      temperature: new Simplex(base ^ 0x9aabbccd),
      moisture: new Simplex(base ^ 0xdeeff011),
      cave: new Simplex(base ^ 0x22334455),
      ore: new Simplex(base ^ 0x66778899)
    }
  }

  /** Surface height (top solid block y) for world column (x, z). */
  heightAt(wx: number, wz: number): number {
    const base = this.n.height.fbm2(wx * 0.0045, wz * 0.0045, 4)
    const mountainMask = Math.max(0, this.n.mountain.fbm2(wx * 0.0016, wz * 0.0016, 2))
    const ridged = 1 - Math.abs(this.n.mountain.fbm2(wx * 0.012, wz * 0.012, 3))
    const h = SEA_LEVEL + 4 + base * 18 + mountainMask * mountainMask * ridged * 38
    return Math.max(4, Math.min(CHUNK_HEIGHT - 12, Math.round(h)))
  }

  biomeAt(wx: number, wz: number): Biome {
    const t = this.n.temperature.fbm2(wx * 0.0012, wz * 0.0012, 2)
    const m = this.n.moisture.fbm2(wx * 0.0015 + 100, wz * 0.0015 - 100, 2)
    if (t < -0.35) return 'snow'
    if (t > 0.4 && m < -0.05) return 'desert'
    if (m > 0.15) return 'forest'
    return 'plains'
  }

  private isCave(wx: number, wy: number, wz: number, surface: number): boolean {
    if (wy < 6 || wy > surface - 3) return false
    const c = this.n.cave.fbm3(wx * 0.055, wy * 0.085, wz * 0.055, 2)
    return c > 0.58
  }

  private isOre(wx: number, wy: number, wz: number, surface: number): boolean {
    if (wy > surface - 6 || wy < 6) return false
    return this.n.ore.fbm3(wx * 0.11, wy * 0.13, wz * 0.11, 2) > 0.72
  }

  private treeAt(wx: number, wz: number): { height: number } | null {
    const biome = this.biomeAt(wx, wz)
    const density = biome === 'forest' ? 0.028 : biome === 'plains' ? 0.004 : 0
    if (density === 0) return null
    const h = this.heightAt(wx, wz)
    if (h <= SEA_LEVEL + 1) return null // no trees on beaches/underwater
    if (hash2(wx, wz, this.seedNum) >= density) return null
    return { height: 4 + Math.floor(hash2(wx * 7 + 1, wz * 7 - 3, this.seedNum) * 3) }
  }

  /** Blocks written into local chunk coords for a tree rooted at world (wx, wz). */
  private placeTree(
    wx: number, wz: number, trunkHeight: number,
    set: (lx: number, ly: number, lz: number, b: Block) => void
  ): void {
    const baseY = this.heightAt(wx, wz) + 1
    for (let i = 0; i < trunkHeight; i++) {
      set(0, baseY + i, 0, Block.Log)
    }
    const topY = baseY + trunkHeight - 1
    for (let dy = -2; dy <= 1; dy++) {
      const r = dy >= 1 ? 1 : 2
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx === 0 && dz === 0 && dy < 1) continue // trunk space
          if (Math.abs(dx) === r && Math.abs(dz) === r && hash2(wx + dx, wz + dz + dy * 31, this.seedNum) < 0.5) continue
          set(dx, topY + dy, dz, Block.Leaves)
        }
      }
    }
    set(0, topY + 2, 0, Block.Leaves)
  }

  /** Generate one chunk's block array. Pure: same seed → identical result. */
  generateChunk(cx: number, cz: number, applyDeltas?: (chunk: Chunk) => void): Chunk {
    const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT)
    const ox = cx * CHUNK_SIZE
    const oz = cz * CHUNK_SIZE

    // Layer 1–2: relief + biome surface.
    const surfaceY = new Int16Array(CHUNK_SIZE * CHUNK_SIZE)
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const wx = ox + x
        const wz = oz + z
        const h = this.heightAt(wx, wz)
        surfaceY[z * CHUNK_SIZE + x] = h
        const biome = this.biomeAt(wx, wz)
        const beach = h <= SEA_LEVEL + 1
        for (let y = 0; y <= h; y++) {
          let b: Block
          if (y === h) {
            b = beach || biome === 'desert' ? Block.Sand : biome === 'snow' ? Block.Snow : Block.Grass
          } else if (y > h - 4) {
            b = beach || biome === 'desert' ? Block.Sand : Block.Dirt
          } else {
            b = this.isOre(wx, y, wz, h) ? Block.Gravel : Block.Stone
          }
          if (y < h - 1 && this.isCave(wx, y, wz, h)) b = Block.Air
          blocks[blockIndex(x, y, z)] = b
        }
        for (let y = h + 1; y <= SEA_LEVEL; y++) {
          blocks[blockIndex(x, y, z)] = Block.Water
        }
      }
    }

    // Layer 4: details — trees (with margin so canopies cross borders) and flowers.
    const setLocal = (dx: number, dy: number, dz: number, b: Block): void => {
      const x = dx
      const z = dz
      if (x < 0 || x >= CHUNK_SIZE || z < 0 || z >= CHUNK_SIZE || dy < 0 || dy >= CHUNK_HEIGHT) return
      const i = blockIndex(x, dy, z)
      // leaves never replace terrain, trunks do
      if (blocks[i] === Block.Air || blocks[i] === Block.Water || blocks[i] === Block.Leaves || b === Block.Log) {
        blocks[i] = b
      }
    }
    for (let z = -2; z < CHUNK_SIZE + 2; z++) {
      for (let x = -2; x < CHUNK_SIZE + 2; x++) {
        const wx = ox + x
        const wz = oz + z
        const tree = this.treeAt(wx, wz)
        if (tree) this.placeTree(wx, wz, tree.height, (dx, dy, dz, b) => setLocal(x + dx, dy, z + dz, b))
        else if (
          x >= 0 && x < CHUNK_SIZE && z >= 0 && z < CHUNK_SIZE &&
          hash2(wx * 3 + 11, wz * 3 - 7, this.seedNum) < 0.015
        ) {
          const h = surfaceY[z * CHUNK_SIZE + x] as number
          const i = blockIndex(x, h, z)
          if (blocks[i] === Block.Grass && blocks[blockIndex(x, h + 1, z)] === Block.Air) {
            blocks[blockIndex(x, h + 1, z)] = Block.Flower
          }
        }
      }
    }

    const chunk = { cx, cz, blocks, dirty: false } as Chunk
    if (applyDeltas) applyDeltas(chunk)
    return chunk
  }

  /** First y where the player can stand at world (wx, wz), or -1 if none. */
  surfaceSpawnY(wx: number, wz: number): number {
    const h = this.heightAt(wx, wz)
    if (h <= SEA_LEVEL) return -1 // ocean
    return h + 2
  }
}
