import { Block, type Block as BlockType } from '../world/blocks'

/**
 * Voxel DDA raycast (Amanatides & Woo). Returns the first non-air block's
 * position and the face it was entered through — the block placement anchor.
 */

export interface RaycastHit {
  /** hit block coordinates */
  x: number
  y: number
  z: number
  /** face normal of the entered face */
  nx: number
  ny: number
  nz: number
  block: Block
  distance: number
}

export type GetBlock = (x: number, y: number, z: number) => Block

/**
 * Aiming filter: the crosshair passes through water (and only water) so
 * blocks behind and beneath it are reachable. Every other block — including
 * flowers — stays a valid target.
 */
export function aimTarget(getBlock: GetBlock): GetBlock {
  return (x, y, z) => {
    const b: BlockType = getBlock(x, y, z)
    return b === Block.Water ? Block.Air : b
  }
}

export function raycastVoxels(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
  getBlock: GetBlock
): RaycastHit | null {
  const len = Math.hypot(dx, dy, dz)
  if (len === 0) return null
  const rx = dx / len
  const ry = dy / len
  const rz = dz / len

  let x = Math.floor(ox)
  let y = Math.floor(oy)
  let z = Math.floor(oz)

  const stepX = rx > 0 ? 1 : -1
  const stepY = ry > 0 ? 1 : -1
  const stepZ = rz > 0 ? 1 : -1

  const tDeltaX = rx !== 0 ? Math.abs(1 / rx) : Infinity
  const tDeltaY = ry !== 0 ? Math.abs(1 / ry) : Infinity
  const tDeltaZ = rz !== 0 ? Math.abs(1 / rz) : Infinity

  let tMaxX = rx !== 0 ? (rx > 0 ? x + 1 - ox : ox - x) * tDeltaX : Infinity
  let tMaxY = ry !== 0 ? (ry > 0 ? y + 1 - oy : oy - y) * tDeltaY : Infinity
  let tMaxZ = rz !== 0 ? (rz > 0 ? z + 1 - oz : oz - z) * tDeltaZ : Infinity

  let nx = 0
  let ny = 0
  let nz = 0
  let t = 0

  for (let i = 0; i < 256; i++) {
    const b = getBlock(x, y, z)
    if (b !== 0) {
      return { x, y, z, nx, ny, nz, block: b, distance: t }
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX
      t = tMaxX
      tMaxX += tDeltaX
      nx = -stepX
      ny = 0
      nz = 0
    } else if (tMaxY < tMaxZ) {
      y += stepY
      t = tMaxY
      tMaxY += tDeltaY
      nx = 0
      ny = -stepY
      nz = 0
    } else {
      z += stepZ
      t = tMaxZ
      tMaxZ += tDeltaZ
      nx = 0
      ny = 0
      nz = -stepZ
    }
    if (t > maxDistance) return null
  }
  return null
}
