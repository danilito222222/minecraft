/**
 * Pure AABB voxel physics — no three.js, fully unit-testable.
 * The player is a vertical capsule approximated by an axis-aligned box:
 * halfWidth × 2 wide, `height` tall, eye at `eyeHeight`.
 */

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface PhysicsBody {
  /** feet position */
  pos: Vec3
  vel: Vec3
  halfWidth: number
  height: number
}

export type SolidAt = (x: number, y: number, z: number) => boolean

export interface MoveResult {
  pos: Vec3
  onGround: boolean
  hitX: boolean
  hitY: boolean
  hitZ: boolean
}

const EPS = 1e-8

function blockRange(min: number, max: number): [number, number] {
  return [Math.floor(min + EPS), Math.floor(max - EPS)]
}

/** Does the box (feet pos, halfWidth, height) intersect any solid block? */
export function boxIntersectsWorld(
  pos: Vec3,
  halfWidth: number,
  height: number,
  solidAt: SolidAt
): boolean {
  const [x0, x1] = blockRange(pos.x - halfWidth, pos.x + halfWidth)
  const [y0, y1] = blockRange(pos.y, pos.y + height)
  const [z0, z1] = blockRange(pos.z - halfWidth, pos.z + halfWidth)
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        if (solidAt(x, y, z)) return true
      }
    }
  }
  return false
}

/**
 * Move `delta` with per-axis resolution: slide along walls, land on floors,
 * never tunnel through blocks. `delta` is the *desired* displacement for
 * this step (already scaled by dt). Large steps are subdivided so a single
 * frame can never jump past a block boundary.
 */
export function moveWithCollisions(
  body: PhysicsBody,
  delta: Vec3,
  solidAt: SolidAt
): MoveResult {
  const pos = { ...body.pos }
  let onGround = false
  let hitX = false
  let hitY = false
  let hitZ = false

  const maxComponent = Math.max(Math.abs(delta.x), Math.abs(delta.y), Math.abs(delta.z))
  const steps = Math.max(1, Math.ceil(maxComponent / 0.4))
  const step: Vec3 = { x: delta.x / steps, y: delta.y / steps, z: delta.z / steps }

  for (let i = 0; i < steps; i++) {
    // horizontal axes first, then Y against the already-moved position,
    // so stepping off a ledge releases ground contact in the same frame
    if (step.x !== 0) {
      pos.x += step.x
      if (boxIntersectsWorld(pos, body.halfWidth, body.height, solidAt)) {
        if (step.x > 0) pos.x = Math.floor(pos.x + body.halfWidth) - body.halfWidth - EPS
        else pos.x = Math.floor(pos.x - body.halfWidth) + 1 + body.halfWidth + EPS
        body.vel.x = 0
        hitX = true
      }
    }
    if (step.z !== 0) {
      pos.z += step.z
      if (boxIntersectsWorld(pos, body.halfWidth, body.height, solidAt)) {
        if (step.z > 0) pos.z = Math.floor(pos.z + body.halfWidth) - body.halfWidth - EPS
        else pos.z = Math.floor(pos.z - body.halfWidth) + 1 + body.halfWidth + EPS
        body.vel.z = 0
        hitZ = true
      }
    }
    if (step.y !== 0) {
      pos.y += step.y
      if (boxIntersectsWorld(pos, body.halfWidth, body.height, solidAt)) {
        if (step.y < 0) {
          pos.y = Math.floor(pos.y) + 1 + EPS
        } else {
          // head entered the block at floor(pos.y + height) — clamp just below it
          pos.y = Math.floor(pos.y + body.height) - body.height - EPS
        }
        body.vel.y = 0
        hitY = true
      }
    }
  }

  // ground probe: a hair below the feet
  if (!onGround) {
    const probe = { x: pos.x, y: pos.y - 0.02, z: pos.z }
    onGround = boxIntersectsWorld(probe, body.halfWidth, 0.02, solidAt)
  }
  return { pos, onGround, hitX, hitY, hitZ }
}

export const PHYSICS_CONSTANTS = {
  /** m/s² */
  gravity: 26,
  jumpImpulse: 8.6,
  walkSpeed: 4.6,
  sprintSpeed: 7.2,
  flySpeed: 11,
  groundAccel: 42,
  airAccel: 12,
  groundFriction: 9,
  /** water drag multiplier applied per second */
  waterDrag: 0.7,
  swimSpeed: 2.6
} as const
