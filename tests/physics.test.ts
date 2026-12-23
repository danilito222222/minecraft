import { describe, expect, it } from 'vitest'
import { boxIntersectsWorld, moveWithCollisions, type PhysicsBody, type SolidAt } from '../src/player/physics'

type XYZ = readonly [number, number, number]

function makeSolid(list: ReadonlyArray<XYZ>): SolidAt {
  const set = new Set<string>()
  for (const [x, y, z] of list) set.add(`${x},${y},${z}`)
  return (x, y, z) => set.has(`${x},${y},${z}`)
}

function body(x: number, y: number, z: number): PhysicsBody {
  return { pos: { x, y, z }, vel: { x: 0, y: 0, z: 0 }, halfWidth: 0.3, height: 1.8 }
}

describe('AABB collision', () => {
  it('detects box overlap with a solid block', () => {
    const solid = makeSolid([[0, 0, 0]])
    expect(boxIntersectsWorld({ x: 0.5, y: 0, z: 0.5 }, 0.3, 1.8, solid)).toBe(true)
    expect(boxIntersectsWorld({ x: 0.5, y: 1.9, z: 0.5 }, 0.3, 1.8, solid)).toBe(false)
  })

  it('falling onto a floor lands on top with onGround=true', () => {
    const solid = makeSolid([[0, 0, 0]])
    const b = body(0.5, 1.4, 0.5)
    b.vel.y = -10
    const r = moveWithCollisions(b, { x: 0, y: -10 * 0.05, z: 0 }, solid)
    expect(r.onGround).toBe(true)
    expect(r.pos.y).toBeCloseTo(1, 5) // floor top is y=1
    expect(b.vel.y).toBe(0)
  })

  it('a very fast fall cannot tunnel through the floor', () => {
    const solid = makeSolid([[0, 0, 0]])
    const b = body(0.5, 3, 0.5)
    b.vel.y = -50
    const r = moveWithCollisions(b, { x: 0, y: -50 * 0.05, z: 0 }, solid)
    expect(r.onGround).toBe(true)
    expect(r.pos.y).toBeCloseTo(1, 5)
  })

  it('a wall blocks horizontal movement but the other axis slides', () => {
    // wall column at x=2..: block at (2, 0..1, 0)
    const solid = makeSolid([
      [2, 0, 0],
      [2, 1, 0]
    ])
    const b = body(1.5, 0, 0.5)
    b.vel.x = 5
    b.vel.z = 5
    const r = moveWithCollisions(b, { x: 5 * 0.1, y: 0, z: 5 * 0.1 }, solid)
    // x was stopped just before the wall (wall face at x=2, half-width 0.3)
    expect(r.pos.x).toBeLessThan(2 - 0.3 + 1e-6)
    expect(r.hitX).toBe(true)
    // z movement was unaffected — sliding along the wall
    expect(r.pos.z).toBeCloseTo(0.5 + 0.5, 5)
    expect(r.hitZ).toBe(false)
  })

  it('a ceiling stops upward movement', () => {
    const solid = makeSolid([
      [0, 3, 0],
      [0, 0, 0]
    ])
    const b = body(0.5, 1.2, 0.5)
    b.vel.y = 8
    const r = moveWithCollisions(b, { x: 0, y: 8 * 0.05, z: 0 }, solid)
    expect(r.hitY).toBe(true)
    // head (pos.y + 1.8) must be just below the ceiling at y=3
    expect(r.pos.y + 1.8).toBeLessThanOrEqual(3)
    expect(b.vel.y).toBe(0)
  })

  it('a large step cannot tunnel through a thick wall', () => {
    // 3-block-thick wall along x=5..7
    const solid = makeSolid([
      [5, 0, 0],
      [6, 0, 0],
      [7, 0, 0]
    ])
    const b = body(3, 0, 0.5)
    const r = moveWithCollisions(b, { x: 8, y: 0, z: 0 }, solid)
    expect(r.pos.x).toBeLessThan(5)
    expect(r.hitX).toBe(true)
  })

  it('free fall in open air keeps onGround=false', () => {
    const solid = makeSolid([])
    const b = body(10.5, 50, 10.5)
    b.vel.y = -5
    const r = moveWithCollisions(b, { x: 0, y: -5 * 0.016, z: 0 }, solid)
    expect(r.onGround).toBe(false)
    expect(r.pos.y).toBeCloseTo(50 - 0.08, 5)
  })

  it('walking off a ledge loses ground contact', () => {
    const solid = makeSolid([[0, 0, 0]])
    const b = body(0.5, 1.0000001, 0.5)
    // move horizontally off the block
    const r = moveWithCollisions(b, { x: 2, y: -0.01, z: 0 }, solid)
    expect(r.onGround).toBe(false)
  })
})
