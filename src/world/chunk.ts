import { Block } from './blocks'

export const CHUNK_SIZE = 16
export const CHUNK_HEIGHT = 128
export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT

export const SEA_LEVEL = 62

/** Flat index into a chunk's block array (x, z in [0,16), y in [0,128)). */
export function blockIndex(x: number, y: number, z: number): number {
  return y * CHUNK_SIZE * CHUNK_SIZE + z * CHUNK_SIZE + x
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`
}

export interface Chunk {
  readonly cx: number
  readonly cz: number
  blocks: Uint8Array
  /** set when any block differs from procedural generation (needs saving) */
  dirty: boolean
}

export function createChunk(cx: number, cz: number, blocks: Uint8Array): Chunk {
  if (blocks.length !== CHUNK_VOLUME) {
    throw new Error(`chunk data length ${blocks.length} != ${CHUNK_VOLUME}`)
  }
  return { cx, cz, blocks, dirty: false }
}

export function chunkGet(chunk: Chunk, x: number, y: number, z: number): Block {
  if (x < 0 || x >= CHUNK_SIZE || z < 0 || z >= CHUNK_SIZE || y < 0 || y >= CHUNK_HEIGHT) {
    return Block.Air
  }
  return chunk.blocks[blockIndex(x, y, z)] as Block
}

export function chunkSet(chunk: Chunk, x: number, y: number, z: number, b: Block): void {
  if (x < 0 || x >= CHUNK_SIZE || z < 0 || z >= CHUNK_SIZE || y < 0 || y >= CHUNK_HEIGHT) {
    return
  }
  chunk.blocks[blockIndex(x, y, z)] = b
}
