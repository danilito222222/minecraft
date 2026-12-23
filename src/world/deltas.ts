import { Block, BLOCKS } from './blocks'
import { chunkKey, type Chunk } from './chunk'

/**
 * Player-modified blocks ("deltas"), persisted to localStorage keyed by seed.
 * The procedural world is the source of truth; deltas replay on top of it.
 */

const STORAGE_PREFIX = 'voxelcraft.deltas.'

export type Deltas = Map<string, Block> // key "wx,wy,wz"

export function deltaKey(wx: number, wy: number, wz: number): string {
  return `${wx},${wy},${wz}`
}

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function getStorage(): StorageLike | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage
  } catch (err) {
    console.error('localStorage unavailable:', err)
  }
  return null
}

export function loadDeltas(seed: string): Deltas {
  const deltas: Deltas = new Map()
  const storage = getStorage()
  if (!storage) return deltas
  const raw = storage.getItem(STORAGE_PREFIX + seed)
  if (!raw) return deltas
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) throw new Error('bad deltas format')
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const b = value as Block
      if (!Number.isInteger(b) || b < 0 || b >= BLOCKS.length) {
        throw new Error(`unknown block id ${String(value)} at ${key}`)
      }
      deltas.set(key, b)
    }
  } catch (err) {
    console.error(`Failed to parse saved deltas for seed "${seed}":`, err)
  }
  return deltas
}

export function saveDeltas(seed: string, deltas: Deltas): void {
  const storage = getStorage()
  if (!storage) return
  const obj: Record<string, number> = {}
  for (const [key, b] of deltas) obj[key] = b
  try {
    storage.setItem(STORAGE_PREFIX + seed, JSON.stringify(obj))
  } catch (err) {
    console.error('Failed to save deltas:', err)
  }
}

export function clearDeltas(seed: string): void {
  const storage = getStorage()
  if (!storage) return
  storage.removeItem(STORAGE_PREFIX + seed)
}

/** Apply saved deltas on top of a freshly generated chunk. */
export function applyDeltasToChunk(chunk: Chunk, deltas: Deltas): void {
  if (deltas.size === 0) return
  const ox = chunk.cx * 16
  const oz = chunk.cz * 16
  for (const [key, b] of deltas) {
    const parts = key.split(',')
    if (parts.length !== 3) continue
    const wx = Number(parts[0])
    const wy = Number(parts[1])
    const wz = Number(parts[2])
    if (wx < ox || wx >= ox + 16 || wz < oz || wz >= oz + 16) continue
    if (wy < 0 || wy >= 128) continue
    chunk.blocks[(wy * 16 + (wz - oz)) * 16 + (wx - ox)] = b
    chunk.dirty = true
  }
}

export { chunkKey }
