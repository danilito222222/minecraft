import { Block, isSolid } from './blocks'
import { CHUNK_SIZE, CHUNK_HEIGHT, chunkKey, type Chunk } from './chunk'
import { WorldGenerator } from './generator'
import { applyDeltasToChunk, deltaKey, loadDeltas, saveDeltas, type Deltas } from './deltas'

export interface StreamResult {
  generated: number
  unloaded: number
}

/**
 * Chunked world: deterministic generation, player deltas on top,
 * ring-buffered streaming around the player.
 */
export class World {
  readonly generator: WorldGenerator
  private readonly chunks = new Map<string, Chunk>()
  private readonly deltas: Deltas
  private readonly pending = new Set<string>()
  private saveDirty = false
  private saveTimer: ReturnType<typeof setTimeout> | null = null

  constructor(readonly seed: string) {
    this.generator = new WorldGenerator(seed)
    this.deltas = loadDeltas(seed)
  }

  getChunk(cx: number, cz: number): Chunk | undefined {
    return this.chunks.get(chunkKey(cx, cz))
  }

  hasChunk(cx: number, cz: number): boolean {
    return this.chunks.has(chunkKey(cx, cz))
  }

  getChunkCount(): number {
    return this.chunks.size
  }

  getBlock(wx: number, wy: number, wz: number): Block {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return Block.Air
    const cx = Math.floor(wx / CHUNK_SIZE)
    const cz = Math.floor(wz / CHUNK_SIZE)
    const chunk = this.chunks.get(chunkKey(cx, cz))
    if (!chunk) return Block.Air
    const lx = wx - cx * CHUNK_SIZE
    const lz = wz - cz * CHUNK_SIZE
    return chunk.blocks[(wy * CHUNK_SIZE + lz) * CHUNK_SIZE + lx] as Block
  }

  /** True when the block is solid for physics purposes. */
  isSolidAt(wx: number, wy: number, wz: number): boolean {
    if (wy < 0) return true // bedrock floor — never fall out of the world
    return isSolid(this.getBlock(wx, wy, wz))
  }

  setBlock(wx: number, wy: number, wz: number, b: Block, markDirty = true): void {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return
    const cx = Math.floor(wx / CHUNK_SIZE)
    const cz = Math.floor(wz / CHUNK_SIZE)
    const key = chunkKey(cx, cz)
    const chunk = this.chunks.get(key)
    if (!chunk) return
    const lx = wx - cx * CHUNK_SIZE
    const lz = wz - cz * CHUNK_SIZE
    chunk.blocks[(wy * CHUNK_SIZE + lz) * CHUNK_SIZE + lx] = b
    chunk.dirty = true
    if (markDirty) {
      this.deltas.set(deltaKey(wx, wy, wz), b)
      this.queueSave()
      // the changed chunk itself always needs a fresh mesh, not only its neighbors
      this.markRemesh(cx, cz)
      // remesh neighbors when the change touches a chunk border
      if (lx === 0) this.markRemesh(cx - 1, cz)
      if (lx === CHUNK_SIZE - 1) this.markRemesh(cx + 1, cz)
      if (lz === 0) this.markRemesh(cx, cz - 1)
      if (lz === CHUNK_SIZE - 1) this.markRemesh(cx, cz + 1)
    }
  }

  private queueSave(): void {
    this.saveDirty = true
    if (this.saveTimer === null) {
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null
        if (this.saveDirty) {
          saveDeltas(this.seed, this.deltas)
          this.saveDirty = false
        }
      }, 500)
    }
  }

  flushSave(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    saveDeltas(this.seed, this.deltas)
    this.saveDirty = false
  }

  /** Regenerate or fetch a chunk with deltas applied. */
  ensureChunk(cx: number, cz: number): Chunk {
    const key = chunkKey(cx, cz)
    let chunk = this.chunks.get(key)
    if (!chunk) {
      chunk = this.generator.generateChunk(cx, cz, (c) => applyDeltasToChunk(c, this.deltas))
      this.chunks.set(key, chunk)
      this.pending.delete(key)
    }
    return chunk
  }

  markRemesh(cx: number, cz: number): void {
    this.onRemesh?.(cx, cz)
  }

  onRemesh: ((cx: number, cz: number) => void) | null = null

  /**
   * Streaming: generate missing chunks nearest-first, budgeted per frame,
   * and unload chunks beyond the radius. Returns how much work was done.
   */
  update(pcx: number, pcz: number, radius: number, maxGenerate: number): StreamResult {
    let generated = 0
    // spiral ring order: closest first
    for (let r = 0; r <= radius && generated < maxGenerate; r++) {
      for (let dx = -r; dx <= r && generated < maxGenerate; dx++) {
        for (let dz = -r; dz <= r && generated < maxGenerate; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const key = chunkKey(pcx + dx, pcz + dz)
          if (!this.chunks.has(key) && !this.pending.has(key)) {
            this.pending.add(key)
            this.ensureChunk(pcx + dx, pcz + dz)
            generated++
          }
        }
      }
    }
    // unload far chunks
    let unloaded = 0
    for (const [key, chunk] of this.chunks) {
      if (Math.max(Math.abs(chunk.cx - pcx), Math.abs(chunk.cz - pcz)) > radius + 1) {
        this.chunks.delete(key)
        this.onUnload?.(chunk.cx, chunk.cz)
        unloaded++
      }
    }
    if (unloaded > 0 && this.saveDirty) this.flushSave()
    return { generated, unloaded }
  }

  onUnload: ((cx: number, cz: number) => void) | null = null

  /** Ready chunks around center — meshing requires all 4 neighbors. */
  isMeshable(cx: number, cz: number): boolean {
    return (
      this.hasChunk(cx, cz) &&
      this.hasChunk(cx + 1, cz) &&
      this.hasChunk(cx - 1, cz) &&
      this.hasChunk(cx, cz + 1) &&
      this.hasChunk(cx, cz - 1)
    )
  }

  /** Spiral search for the nearest dry spawn column at/around (0,0). */
  findSpawn(): { x: number; y: number; z: number } {
    for (let r = 0; r < 64; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const y = this.generator.surfaceSpawnY(dx * 8, dz * 8)
          if (y > 0) return { x: dx * 8 + 0.5, y, z: dz * 8 + 0.5 }
        }
      }
    }
    return { x: 0.5, y: 80, z: 0.5 }
  }
}
