import { Block, BLOCKS, isOpaque, isTranslucent } from '../world/blocks'
import { tileUV } from './atlasLayout'

/**
 * Chunk mesher: face culling against non-opaque neighbors + per-vertex
 * ambient occlusion baked into a color attribute. Pure — no three.js —
 * so the geometry math is unit-testable without a renderer.
 */

export interface MeshBuffers {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  /** AO brightness per vertex (r=g=b) */
  ao: Float32Array
  indices: Uint32Array
  vertexCount: number
  indexCount: number
}

export interface ChunkMeshData {
  opaque: MeshBuffers
  cutout: MeshBuffers
  transparent: MeshBuffers
}

type GetBlock = (x: number, y: number, z: number) => Block

/** Brightness lookup for AO levels 0..3 (0 = darkest corner). */
const AO_LEVELS = [0.42, 0.62, 0.82, 1.0]

// Face tables: axis, sign, in-plane axes (u, v) chosen so u×v = outward normal.
interface FaceDef {
  axis: 0 | 1 | 2
  sign: 1 | -1
  u: 0 | 1 | 2
  v: 0 | 1 | 2
  /** tile slot: 0=bottom, 1=side, 2=top */
  tileSlot: 0 | 1 | 2
}

const FACES: readonly FaceDef[] = [
  { axis: 0, sign: -1, u: 2, v: 1, tileSlot: 1 }, // -X
  { axis: 0, sign: 1, u: 1, v: 2, tileSlot: 1 }, // +X
  { axis: 1, sign: -1, u: 0, v: 2, tileSlot: 0 }, // -Y bottom
  { axis: 1, sign: 1, u: 2, v: 0, tileSlot: 2 }, // +Y top
  { axis: 2, sign: -1, u: 1, v: 0, tileSlot: 1 }, // -Z
  { axis: 2, sign: 1, u: 0, v: 1, tileSlot: 1 } // +Z
]

const AXIS_VEC: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1]
]

function occ(b: Block): 0 | 1 {
  return isOpaque(b) ? 1 : 0
}

/** Standard 0..3 vertex AO from two side neighbors and a corner. */
export function vertexAO(side1: Block, side2: Block, corner: Block): number {
  const s1 = occ(side1)
  const s2 = occ(side2)
  if (s1 > 0 && s2 > 0) return 0
  return 3 - (s1 + s2 + occ(corner))
}

class MeshBuilder {
  positions: number[] = []
  normals: number[] = []
  uvs: number[] = []
  ao: number[] = []
  indices: number[] = []

  empty(): boolean {
    return this.indices.length === 0
  }

  build(): MeshBuffers {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      ao: new Float32Array(this.ao),
      indices: new Uint32Array(this.indices),
      vertexCount: this.positions.length / 3,
      indexCount: this.indices.length
    }
  }
}

function emptyBuffers(): MeshBuffers {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    uvs: new Float32Array(0),
    ao: new Float32Array(0),
    indices: new Uint32Array(0),
    vertexCount: 0,
    indexCount: 0
  }
}

function isCutout(b: Block): boolean {
  return b === Block.Leaves || b === Block.Flower
}

function isTransparentPass(b: Block): boolean {
  return isTranslucent(b)
}

/**
 * Mesh one chunk. `getBlock` receives local coordinates, possibly outside
 * [0, CHUNK_SIZE) for border faces — the caller supplies a world-aware accessor.
 */
export function meshChunk(getBlock: GetBlock): ChunkMeshData {
  const opaque = new MeshBuilder()
  const cutout = new MeshBuilder()
  const transparent = new MeshBuilder()

  for (let y = 0; y < 128; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const b = getBlock(x, y, z)
        if (b === Block.Air) continue
        const def = BLOCKS[b]
        if (!def) continue
        const target = isTransparentPass(b) ? transparent : isCutout(b) ? cutout : opaque

        if (b === Block.Flower) {
          addCross(target, x, y, z, def.tiles[1])
          continue
        }

        for (let f = 0; f < 6; f++) {
          const face = FACES[f] as FaceDef
          const dir = AXIS_VEC[face.axis]!
          const nx = x + dir[0] * face.sign
          const ny = y + dir[1] * face.sign
          const nz = z + dir[2] * face.sign
          const neighbor = getBlock(nx, ny, nz)
          if (isOpaque(neighbor)) continue
          if (neighbor === b && isTransparentPass(b)) continue // water-water, glass-glass
          addFace(target, face, x, y, z, b, getBlock, def.tiles[face.tileSlot])
        }
      }
    }
  }

  return {
    opaque: opaque.empty() ? emptyBuffers() : opaque.build(),
    cutout: cutout.empty() ? emptyBuffers() : cutout.build(),
    transparent: transparent.empty() ? emptyBuffers() : transparent.build()
  }
}

function addFace(
  out: MeshBuilder,
  face: FaceDef,
  x: number,
  y: number,
  z: number,
  b: Block,
  getBlock: GetBlock,
  tile: Parameters<typeof tileUV>[0]
): void {
  const base = out.positions.length / 3
  const uv = tileUV(tile)
  const dir = AXIS_VEC[face.axis]!
  const uAxis = AXIS_VEC[face.u]!
  const vAxis = AXIS_VEC[face.v]!

  // neighbor plane origin, one block out along the face normal
  const px = x + dir[0] * face.sign
  const py = y + dir[1] * face.sign
  const pz = z + dir[2] * face.sign

  const ao: number[] = []
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const su = i * 2 - 1 // -1 or +1 along u
      const sv = j * 2 - 1 // -1 or +1 along v
      const s1 = getBlock(
        px + uAxis[0] * su,
        py + uAxis[1] * su,
        pz + uAxis[2] * su
      )
      const s2 = getBlock(
        px + vAxis[0] * sv,
        py + vAxis[1] * sv,
        pz + vAxis[2] * sv
      )
      const c = getBlock(
        px + uAxis[0] * su + vAxis[0] * sv,
        py + uAxis[1] * su + vAxis[1] * sv,
        pz + uAxis[2] * su + vAxis[2] * sv
      )
      ao.push(vertexAO(s1, s2, c))
    }
  }
  // corner order: (u,v) = (0,0), (1,0), (1,1), (0,1)
  const aoByVertex = [ao[0] as number, ao[1] as number, ao[3] as number, ao[2] as number]

  // water surface drop: top face of water with air above sits below the block top
  const drop = b === Block.Water && face.axis === 1 && face.sign === 1 ? 0.12 : 0

  for (let k = 0; k < 4; k++) {
    const i = k === 1 || k === 2 ? 1 : 0
    const j = k >= 2 ? 1 : 0
    let vx = x + (face.axis === 0 && face.sign === 1 ? 1 : 0)
    let vy = y + (face.axis === 1 && face.sign === 1 ? 1 : 0)
    let vz = z + (face.axis === 2 && face.sign === 1 ? 1 : 0)
    // in-plane offsets
    if (face.u !== face.axis) {
      const amt = i
      if (face.u === 0) vx += amt
      else if (face.u === 1) vy += amt
      else vz += amt
    }
    if (face.v !== face.axis) {
      const amt = j
      if (face.v === 0) vx += amt
      else if (face.v === 1) vy += amt
      else vz += amt
    }
    if (drop > 0 && vy === y + 1) vy -= drop
    out.positions.push(vx, vy, vz)
    out.normals.push(dir[0] * face.sign, dir[1] * face.sign, dir[2] * face.sign)
    out.uvs.push(i ? uv.u1 : uv.u0, j ? uv.v1 : uv.v0)
    const a = AO_LEVELS[aoByVertex[k]] as number
    out.ao.push(a, a, a)
  }

  // flip triangulation so AO interpolates without the anisotropy artifact
  if (aoByVertex[0] + aoByVertex[2] > aoByVertex[1] + aoByVertex[3]) {
    out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  } else {
    out.indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base)
  }
}

/** Two crossed quads for plant blocks (flowers). */
function addCross(out: MeshBuilder, x: number, y: number, z: number, tile: Parameters<typeof tileUV>[0]): void {
  const uv = tileUV(tile)
  // diagonal quad endpoints on the block's bottom plane
  const quads: ReadonlyArray<readonly [number, number, number, number]> = [
    [x + 0.15, z + 0.15, x + 0.85, z + 0.85], // ax, az, bx, bz
    [x + 0.85, z + 0.15, x + 0.15, z + 0.85]
  ]
  const uvCorners: ReadonlyArray<readonly [number, number]> = [
    [uv.u0, uv.v0],
    [uv.u1, uv.v0],
    [uv.u1, uv.v1],
    [uv.u0, uv.v1]
  ]
  for (const [ax, az, bx, bz] of quads) {
    const base = out.positions.length / 3
    const dx = bx - ax
    const dz = bz - az
    const len = Math.hypot(dx, dz)
    const nx = dz / len
    const nz = -dx / len
    const corners: ReadonlyArray<readonly [number, number, number]> = [
      [ax, y, az],
      [bx, y, bz],
      [bx, y + 1, bz],
      [ax, y + 1, az]
    ]
    for (let k = 0; k < 4; k++) {
      const [cx, cy, cz] = corners[k] as readonly [number, number, number]
      const [cu, cv] = uvCorners[k] as readonly [number, number]
      out.positions.push(cx, cy, cz)
      out.normals.push(nx, 0, nz)
      out.uvs.push(cu, cv)
      out.ao.push(1, 1, 1)
    }
    // one winding; the cutout material is double-sided
    out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
}
