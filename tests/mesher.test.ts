import { describe, expect, it } from 'vitest'
import { Block } from '../src/world/blocks'
import { meshChunk, vertexAO } from '../src/render/mesher'
import type { GetBlock } from '../src/player/raycast'

type XYZ = readonly [number, number, number]

/** Synthetic chunk accessor: listed blocks, anything else via `fallback`. */
function makeWorld(
  list: ReadonlyArray<readonly [XYZ, Block]>,
  fallback: GetBlock = () => Block.Air
): GetBlock {
  const map = new Map<string, Block>()
  for (const [[x, y, z], b] of list) map.set(`${x},${y},${z}`, b)
  return (x, y, z) => map.get(`${x},${y},${z}`) ?? fallback(x, y, z)
}

describe('mesher: face culling', () => {
  it('a single floating block emits all 6 faces', () => {
    const data = meshChunk(makeWorld([[[5, 10, 5], Block.Stone]]))
    expect(data.opaque.indexCount).toBe(6 * 6) // 6 quads × 2 tris × 3 verts
    expect(data.opaque.vertexCount).toBe(6 * 4)
    expect(data.cutout.indexCount).toBe(0)
    expect(data.transparent.indexCount).toBe(0)
  })

  it('two adjacent opaque blocks share no internal face', () => {
    const data = meshChunk(
      makeWorld([
        [[5, 10, 5], Block.Stone],
        [[6, 10, 5], Block.Stone]
      ])
    )
    // 2 blocks × 6 faces − 2 culled internal faces = 10 quads
    expect(data.opaque.indexCount).toBe(10 * 6)
  })

  it('a solid ground plane culls all side faces between neighbors', () => {
    const world: Array<readonly [XYZ, Block]> = []
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) world.push([[x, 0, z], Block.Grass])
    }
    // the plane continues beyond the chunk at y ≤ 0 and is open above:
    // border side faces and bottom faces must cull against it
    const data = meshChunk(makeWorld(world, (_x, y, _z) => (y <= 0 ? Block.Grass : Block.Air)))
    // only the top face of each of the 256 blocks is visible
    expect(data.opaque.indexCount).toBe(256 * 1 * 6)
  })

  it('water–water neighbors produce no internal faces', () => {
    const data = meshChunk(
      makeWorld([
        [[5, 10, 5], Block.Water],
        [[5, 10, 6], Block.Water]
      ])
    )
    expect(data.transparent.indexCount).toBe(10 * 6)
  })

  it('an opaque neighbor culls the face facing it, air keeps it', () => {
    // stone with dirt to its +X side: the +X face of stone is hidden
    const data = meshChunk(
      makeWorld([
        [[5, 10, 5], Block.Stone],
        [[6, 10, 5], Block.Dirt]
      ])
    )
    expect(data.opaque.indexCount).toBe(10 * 6)
  })

  it('glass and stone adjacency renders the stone face behind the glass', () => {
    const data = meshChunk(
      makeWorld([
        [[5, 10, 5], Block.Stone],
        [[6, 10, 5], Block.Glass]
      ])
    )
    // stone renders all 6 faces (glass is see-through, not opaque);
    // glass culls the face touching opaque stone → 5 faces
    expect(data.opaque.indexCount).toBe(6 * 6)
    expect(data.transparent.indexCount).toBe(5 * 6)
  })

  it('flowers become two crossed quads in the cutout pass', () => {
    const data = meshChunk(makeWorld([[[3, 8, 3], Block.Flower]]))
    expect(data.cutout.indexCount).toBe(2 * 6)
    expect(data.opaque.indexCount).toBe(0)
  })
})

describe('mesher: ambient occlusion', () => {
  it('vertexAO: full occlusion when both sides are solid', () => {
    expect(vertexAO(Block.Stone, Block.Stone, Block.Air)).toBe(0)
  })

  it('vertexAO: counts solid neighbors', () => {
    expect(vertexAO(Block.Air, Block.Air, Block.Air)).toBe(3)
    expect(vertexAO(Block.Stone, Block.Air, Block.Air)).toBe(2)
    expect(vertexAO(Block.Stone, Block.Air, Block.Stone)).toBe(1)
  })

  it('non-opaque blocks do not cast AO', () => {
    expect(vertexAO(Block.Water, Block.Air, Block.Air)).toBe(3)
    expect(vertexAO(Block.Leaves, Block.Air, Block.Air)).toBe(3)
  })

  it('a floor block gets darker corners next to a wall block', () => {
    // floor at y=0 plus a wall column at x=6 rising from the floor
    const world: Array<readonly [XYZ, Block]> = []
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) world.push([[x, 0, z], Block.Grass])
    }
    world.push([[6, 1, 8], Block.Stone])

    // top face of the floor block at (5,0,8): the vertex nearest the wall (x=6)
    // must have lower AO than the vertex at x=5
    const data = meshChunk(makeWorld(world))
    const pos = data.opaque.positions
    const ao = data.opaque.ao
    let aoAt5 = -1
    let aoAt6 = -1
    for (let v = 0; v < data.opaque.vertexCount; v++) {
      const x = pos[v * 3] as number
      const y = pos[v * 3 + 1] as number
      const z = pos[v * 3 + 2] as number
      if (y === 1 && z === 8 && (x === 5 || x === 6)) {
        if (x === 5) aoAt5 = ao[v * 3] as number
        else aoAt6 = ao[v * 3] as number
      }
    }
    expect(aoAt5).toBeGreaterThan(aoAt6)
    expect(aoAt6).toBeLessThan(1) // corner is shadowed
  })

  it('AO values in an open chunk are all full brightness', () => {
    const data = meshChunk(makeWorld([[[5, 10, 5], Block.Stone]]))
    for (const a of data.opaque.ao) expect(a).toBeCloseTo(1.0)
  })
})
