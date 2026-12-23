import { describe, expect, it } from 'vitest'
import { World } from '../src/world/world'
import { Block } from '../src/world/blocks'
import { CHUNK_SIZE } from '../src/world/chunk'

/** World with chunk (0,0) and all four neighbors generated. */
function makeWorld(): World {
  const world = new World('remesh-test')
  for (const [cx, cz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    world.ensureChunk(cx, cz)
  }
  return world
}

describe('setBlock remesh queueing', () => {
  it('queues the chunk containing the changed block, even away from borders', () => {
    const world = makeWorld()
    const queued: string[] = []
    world.onRemesh = (cx, cz) => queued.push(`${cx},${cz}`)

    world.setBlock(8, 40, 8, Block.Stone) // center of chunk 0,0
    expect(queued).toEqual(['0,0'])
  })

  it('queues the own chunk plus the neighbor when the change touches a border', () => {
    const world = makeWorld()
    const queued: string[] = []
    world.onRemesh = (cx, cz) => queued.push(`${cx},${cz}`)

    world.setBlock(0, 40, 8, Block.Stone) // west edge of chunk 0,0
    expect(queued).toEqual(['0,0', '-1,0'])
  })

  it('queues the own chunk plus both edge neighbors in a corner change', () => {
    const world = makeWorld()
    const queued: string[] = []
    world.onRemesh = (cx, cz) => queued.push(`${cx},${cz}`)

    world.setBlock(CHUNK_SIZE - 1, 40, CHUNK_SIZE - 1, Block.Stone)
    expect(queued).toEqual(['0,0', '1,0', '0,1'])
  })

  it('marks the chunk dirty so meshing picks the change up even off-queue', () => {
    const world = makeWorld()
    world.onRemesh = () => {}
    world.setBlock(5, 40, 5, Block.Stone)
    expect(world.getChunk(0, 0)?.dirty).toBe(true)
    expect(world.getBlock(5, 40, 5)).toBe(Block.Stone)
  })
})
