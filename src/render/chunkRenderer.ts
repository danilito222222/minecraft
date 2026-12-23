import * as THREE from 'three'
import { CHUNK_HEIGHT, CHUNK_SIZE, chunkKey, type Chunk } from '../world/chunk'
import { Block } from '../world/blocks'
import { meshChunk, type MeshBuffers } from './mesher'
import type { AtlasSet } from './atlas'
import type { World } from '../world/world'

/**
 * Owns the three.js meshes for streamed chunks: rebuilds geometry from the
 * mesher, swaps it in place, and disposes GPU buffers on unload. Border
 * faces read neighbor chunks through the World (chunks are meshed only
 * once all four neighbors exist, so lookups always resolve).
 */

interface ChunkMeshes {
  opaque: THREE.Mesh | null
  cutout: THREE.Mesh | null
  transparent: THREE.Mesh | null
}

function geometryFrom(buffers: MeshBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(buffers.normals, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(buffers.uvs, 2))
  geo.setAttribute('color', new THREE.BufferAttribute(buffers.ao, 3))
  geo.setIndex(new THREE.BufferAttribute(buffers.indices, 1))
  geo.computeBoundingSphere()
  return geo
}

/** Water waves via an injected vertex-shader displacement. */
const WATER_TIME_UNIFORM = 'uWaveTime'

function makeWaterMaterial(atlas: AtlasSet): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: atlas.albedo,
    normalMap: atlas.normal,
    roughnessMap: atlas.roughness,
    roughness: 0.15,
    metalness: 0,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    vertexColors: true
  })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms[WATER_TIME_UNIFORM] = { value: 0 }
    shader.vertexShader = `uniform float ${WATER_TIME_UNIFORM};\n` + shader.vertexShader
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec4 wp = modelMatrix * vec4(position, 1.0);
      transformed.y += sin(wp.x * 0.6 + ${WATER_TIME_UNIFORM} * 1.7) * 0.05
                     + cos(wp.z * 0.45 + ${WATER_TIME_UNIFORM} * 1.3) * 0.05;
      `
    )
    ;(mat.userData as Record<string, unknown>).shader = shader
  }
  return mat
}

export class ChunkRenderer {
  private readonly meshes = new Map<string, ChunkMeshes>()
  readonly opaqueMaterial: THREE.MeshStandardMaterial
  readonly cutoutMaterial: THREE.MeshStandardMaterial
  readonly waterMaterial: THREE.MeshStandardMaterial
  private waveTime = 0

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: World,
    atlas: AtlasSet
  ) {
    this.opaqueMaterial = new THREE.MeshStandardMaterial({
      map: atlas.albedo,
      normalMap: atlas.normal,
      roughnessMap: atlas.roughness,
      roughness: 1,
      metalness: 0,
      vertexColors: true
    })
    this.cutoutMaterial = new THREE.MeshStandardMaterial({
      map: atlas.albedo,
      normalMap: atlas.normal,
      roughnessMap: atlas.roughness,
      roughness: 1,
      metalness: 0,
      vertexColors: true,
      transparent: false,
      alphaTest: 0.5,
      side: THREE.DoubleSide
    })
    this.waterMaterial = makeWaterMaterial(atlas)
  }

  /** Rebuild (or create) the meshes for a chunk. */
  rebuild(chunk: Chunk): void {
    const key = chunkKey(chunk.cx, chunk.cz)
    this.disposeChunkMeshes(key)

    const getBlock = (x: number, y: number, z: number): Block => {
      if (y < 0 || y >= CHUNK_HEIGHT) return Block.Air
      if (x >= 0 && x < CHUNK_SIZE && z >= 0 && z < CHUNK_SIZE) {
        return chunk.blocks[(y * CHUNK_SIZE + z) * CHUNK_SIZE + x] as Block
      }
      const wx = chunk.cx * CHUNK_SIZE + x
      const wz = chunk.cz * CHUNK_SIZE + z
      return this.world.getBlock(wx, y, wz)
    }
    const data = meshChunk(getBlock)

    const group: ChunkMeshes = { opaque: null, cutout: null, transparent: null }
    const ox = chunk.cx * CHUNK_SIZE
    const oz = chunk.cz * CHUNK_SIZE

    const attach = (buffers: MeshBuffers, material: THREE.Material, slot: keyof ChunkMeshes, renderOrder: number, castShadow: boolean): void => {
      if (buffers.indexCount === 0) return
      const mesh = new THREE.Mesh(geometryFrom(buffers), material)
      mesh.position.set(ox, 0, oz)
      mesh.castShadow = castShadow
      mesh.receiveShadow = true
      mesh.renderOrder = renderOrder
      this.scene.add(mesh)
      group[slot] = mesh
    }

    attach(data.opaque, this.opaqueMaterial, 'opaque', 0, true)
    attach(data.cutout, this.cutoutMaterial, 'cutout', 0, true)
    attach(data.transparent, this.waterMaterial, 'transparent', 10, false)
    this.meshes.set(key, group)
  }

  unloadChunk(cx: number, cz: number): void {
    const key = chunkKey(cx, cz)
    this.disposeChunkMeshes(key)
    this.meshes.delete(key)
  }

  /** Dispose every chunk mesh — used when switching worlds. */
  disposeAll(): void {
    for (const key of [...this.meshes.keys()]) {
      this.disposeChunkMeshes(key)
      this.meshes.delete(key)
    }
  }

  private disposeChunkMeshes(key: string): void {
    const group = this.meshes.get(key)
    if (!group) return
    for (const mesh of [group.opaque, group.cutout, group.transparent]) {
      if (!mesh) continue
      this.scene.remove(mesh)
      mesh.geometry.dispose()
    }
  }

  /** Animate water waves. */
  update(dt: number): void {
    this.waveTime += dt
    const shader = (this.waterMaterial.userData as Record<string, { uniforms?: Record<string, { value: number }> }>).shader
    if (shader?.uniforms?.[WATER_TIME_UNIFORM]) {
      shader.uniforms[WATER_TIME_UNIFORM]!.value = this.waveTime
    }
  }

  /** Total triangle count across all chunk meshes (for the F3 panel). */
  triangleCount(): number {
    let tris = 0
    for (const group of this.meshes.values()) {
      for (const mesh of [group.opaque, group.cutout, group.transparent]) {
        if (mesh) tris += (mesh.geometry.index?.count ?? 0) / 3
      }
    }
    return tris
  }

  chunkMeshCount(): number {
    return this.meshes.size
  }
}
