import { describe, expect, it } from 'vitest'
import { raycastVoxels, aimTarget, type GetBlock } from '../src/player/raycast'
import { Block } from '../src/world/blocks'

/** Column scene: water at y=11..12, stone floor at y=10, a flower on the shore. */
function makeScene(): GetBlock {
  return (x, y, z) => {
    if (x === 0 && z === 0) {
      if (y === 10) return Block.Stone
      if (y === 11 || y === 12) return Block.Water
      return Block.Air
    }
    if (x === 3 && z === 0) {
      if (y === 11) return Block.Dirt
      if (y === 12) return Block.Flower
      return Block.Air
    }
    return Block.Air
  }
}

describe('aimTarget water filter', () => {
  it('lets the crosshair pass a water layer and hit the solid block behind it', () => {
    const hit = raycastVoxels(0.5, 20, 0.5, 0, -1, 0, 32, aimTarget(makeScene()))
    expect(hit).not.toBeNull()
    expect(hit?.block).toBe(Block.Stone)
    expect(hit?.y).toBe(10)
    expect(hit?.ny).toBe(1) // entered through the floor's top face
  })

  it('keeps flowers as valid targets (only water is skipped)', () => {
    const hit = raycastVoxels(3.5, 20, 0.5, 0, -1, 0, 32, aimTarget(makeScene()))
    expect(hit).not.toBeNull()
    expect(hit?.block).toBe(Block.Flower)
  })

  it('unfiltered raycast stops at the water surface — the fixed behavior differs', () => {
    const hit = raycastVoxels(0.5, 20, 0.5, 0, -1, 0, 32, makeScene())
    expect(hit?.block).toBe(Block.Water)
  })

  it('still stops at the first non-water block (side approach hits the dirt shore)', () => {
    const hit = raycastVoxels(3.5, 11.5, -5, 0, 0, 1, 32, aimTarget(makeScene()))
    expect(hit).not.toBeNull()
    expect(hit?.block).toBe(Block.Dirt)
    expect(hit?.z).toBe(0)
    expect(hit?.nz).toBe(-1) // entered through the face facing the ray
  })
})
