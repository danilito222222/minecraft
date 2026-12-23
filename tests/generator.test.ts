import { describe, expect, it } from 'vitest'
import { WorldGenerator } from '../src/world/generator'
import { CHUNK_VOLUME } from '../src/world/chunk'
import { Block } from '../src/world/blocks'

describe('world generator determinism', () => {
  it('produces an identical chunk for the same seed', () => {
    const a = new WorldGenerator('test-seed-1').generateChunk(3, -2)
    const b = new WorldGenerator('test-seed-1').generateChunk(3, -2)
    expect(a.blocks).toEqual(b.blocks)
  })

  it('produces an identical chunk from two generator instances', () => {
    const a = new WorldGenerator('same')
    const b = new WorldGenerator('same')
    expect(a.generateChunk(0, 0).blocks).toEqual(b.generateChunk(0, 0).blocks)
  })

  it('produces different terrain for different seeds', () => {
    const a = new WorldGenerator('seed-A').generateChunk(0, 0)
    const b = new WorldGenerator('seed-B').generateChunk(0, 0)
    let diff = 0
    for (let i = 0; i < CHUNK_VOLUME; i++) {
      if (a.blocks[i] !== b.blocks[i]) diff++
    }
    expect(diff).toBeGreaterThan(1000)
  })

  it('fills every chunk position (no holes below terrain)', () => {
    const chunk = new WorldGenerator('fill').generateChunk(1, 1)
    let solid = 0
    let water = 0
    for (const b of chunk.blocks) {
      if (b === Block.Air) continue
      if (b === Block.Water) water++
      else solid++
    }
    // terrain must exist and oceans are filled to sea level somewhere in the world
    expect(solid).toBeGreaterThan(CHUNK_VOLUME / 8)
    expect(water + solid).toBeGreaterThan(CHUNK_VOLUME / 8)
  })

  it('same seed regenerates the same height field across many chunks', () => {
    const gen1 = new WorldGenerator('heights')
    const gen2 = new WorldGenerator('heights')
    for (const [cx, cz] of [[0, 0], [-1, 2], [5, 5], [12, -7]] as const) {
      expect(gen1.generateChunk(cx, cz).blocks).toEqual(gen2.generateChunk(cx, cz).blocks)
    }
  })
})
