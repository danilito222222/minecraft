import * as THREE from 'three'
import { Block, BLOCKS, isSolid } from '../world/blocks'
import type { World } from '../world/world'
import { moveWithCollisions, PHYSICS_CONSTANTS, type PhysicsBody, type Vec3 } from './physics'
import { raycastVoxels, aimTarget, type RaycastHit } from './raycast'

/**
 * First-person controller: Pointer Lock mouse look, WASD, jump/sprint,
 * creative flight (double-Space), swimming, block interaction.
 */

export interface ControllerCallbacks {
  onBreak: (hit: RaycastHit) => void
  onPlace: (hit: RaycastHit, block: Block) => boolean
  onFootstep: (speed: number) => void
  onSplash: () => void
  onFlyToggle: (flying: boolean) => void
}

const EYE_HEIGHT = 1.62
const REACH = 6

/** Base vertical FOV — comfortable framing on 16:9 and narrower. */
export const BASE_FOV = 65
/** Aspect the base vertical FOV is tuned for. */
export const BASE_ASPECT = 16 / 9
/** Projection plane distance: sees the full render radius without clipping. */
export const CAMERA_FAR = 1200

/**
 * True when a fresh (non-autorepeat) Space press lands within
 * DOUBLE_TAP_WINDOW_SEC of the previous fresh press — the classic
 * double-tap that toggles creative flight. Autorepeat events never toggle.
 */
export const DOUBLE_TAP_WINDOW_SEC = 0.3
export function shouldToggleFlight(now: number, lastFreshPress: number, isRepeat: boolean): boolean {
  if (isRepeat) return false
  return lastFreshPress >= 0 && now - lastFreshPress < DOUBLE_TAP_WINDOW_SEC
}

/**
 * Vertical FOV for a window aspect: BASE_FOV up to 16:9, then derived from a
 * fixed horizontal FOV so ultrawide screens gain horizontal view instead of a
 * stretched vertical one.
 */
export function verticalFov(aspect: number): number {
  if (aspect <= BASE_ASPECT) return BASE_FOV
  const halfH = Math.atan(Math.tan((BASE_FOV * Math.PI) / 360) * BASE_ASPECT)
  return (2 * Math.atan(Math.tan(halfH) / aspect) * 180) / Math.PI
}

export class PlayerController {
  readonly camera: THREE.PerspectiveCamera
  readonly body: PhysicsBody
  selectedBlock: Block = Block.Grass

  private yaw = 0
  private pitch = 0
  private keys = new Set<string>()
  private flying = false
  private lastSpaceTime = -Infinity // time of the last fresh (non-repeat) press
  private wasOnGround = false
  private stepDistance = 0
  private mouseDown: { left: boolean; right: boolean } = { left: false, right: false }
  private repeatTimer = 0
  private sensitivity = 0.0023
  private enabled = false

  constructor(
    private readonly world: World,
    private readonly canvas: HTMLElement,
    private readonly callbacks: ControllerCallbacks
  ) {
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.1, CAMERA_FAR)
    this.body = {
      pos: { x: 0.5, y: 80, z: 0.5 },
      vel: { x: 0, y: 0, z: 0 },
      halfWidth: 0.3,
      height: 1.8
    }
    this.bindEvents()
  }

  get isFlying(): boolean {
    return this.flying
  }

  get inWater(): boolean {
    return this.world.getBlock(
      Math.floor(this.body.pos.x),
      Math.floor(this.body.pos.y + 0.4),
      Math.floor(this.body.pos.z)
    ) === Block.Water
  }

  setSensitivity(value: number): void {
    this.sensitivity = value
  }

  /** Re-derive the projection for a window size (resize, visibilitychange). */
  updateAspect(aspect: number): void {
    this.camera.aspect = aspect
    this.camera.fov = verticalFov(aspect)
    this.camera.updateProjectionMatrix()
  }

  selectBlock(b: Block): void {
    this.selectedBlock = b
  }

  teleport(pos: Vec3): void {
    this.body.pos = { ...pos }
    this.body.vel = { x: 0, y: 0, z: 0 }
    this.syncCamera()
  }

  setEnabled(on: boolean): void {
    this.enabled = on
    if (!on) this.keys.clear()
  }

  private bindEvents(): void {
    document.addEventListener('keydown', (e) => this.onKeyDown(e))
    document.addEventListener('keyup', (e) => this.keys.delete(e.code))
    document.addEventListener('mousemove', (e) => {
      if (!this.enabled || document.pointerLockElement !== this.canvas) return
      this.yaw -= e.movementX * this.sensitivity
      this.pitch -= e.movementY * this.sensitivity
      const limit = Math.PI / 2 - 0.01
      this.pitch = Math.max(-limit, Math.min(limit, this.pitch))
    })
    document.addEventListener('mousedown', (e) => {
      if (!this.enabled || document.pointerLockElement !== this.canvas) return
      if (e.button === 0) {
        this.mouseDown.left = true
        this.interactBreak()
        this.repeatTimer = 0.25
      }
      if (e.button === 2) {
        this.mouseDown.right = true
        this.interactPlace()
        this.repeatTimer = 0.25
      }
    })
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown.left = false
      if (e.button === 2) this.mouseDown.right = false
    })
    document.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.enabled) return
    this.keys.add(e.code)
    if (e.code === 'Space') {
      const now = performance.now() / 1000
      // only a genuine double press toggles flight — OS autorepeat of a
      // held Space must keep acting as a jump, never switch modes
      if (shouldToggleFlight(now, this.lastSpaceTime, e.repeat)) {
        this.flying = !this.flying
        this.body.vel.y = 0
        this.callbacks.onFlyToggle(this.flying)
      }
      if (!e.repeat) this.lastSpaceTime = now
      e.preventDefault()
    }
  }

  /** Current raycast target from screen center. */
  currentTarget(): RaycastHit | null {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion)
    const eye = this.camera.position
    return raycastVoxels(
      eye.x,
      eye.y,
      eye.z,
      dir.x, dir.y, dir.z,
      REACH,
      aimTarget((x, y, z) => this.world.getBlock(x, y, z))
    )
  }

  private interactBreak(): void {
    const hit = this.currentTarget()
    if (!hit || hit.block === Block.Water) return
    this.world.setBlock(hit.x, hit.y, hit.z, Block.Air)
    this.callbacks.onBreak(hit)
  }

  private interactPlace(): void {
    const hit = this.currentTarget()
    if (!hit) return
    const tx = hit.x + hit.nx
    const ty = hit.y + hit.ny
    const tz = hit.z + hit.nz
    const target = this.world.getBlock(tx, ty, tz)
    if (target !== Block.Air && target !== Block.Water && target !== Block.Flower) return
    if (this.selectedBlock === Block.Water) {
      // water only into air pockets
      if (target !== Block.Air) return
    }
    // never place a solid block inside the player's own volume
    const p = this.body.pos
    const overlapsPlayer =
      isSolid(this.selectedBlock) &&
      tx + 1 > p.x - this.body.halfWidth && tx < p.x + this.body.halfWidth &&
      tz + 1 > p.z - this.body.halfWidth && tz < p.z + this.body.halfWidth &&
      ty + 1 > p.y && ty < p.y + this.body.height
    if (overlapsPlayer) return
    if (this.callbacks.onPlace(hit, this.selectedBlock)) {
      this.world.setBlock(tx, ty, tz, this.selectedBlock)
    }
  }

  /** One physics + camera step. dt clamped by the caller. */
  update(dt: number): void {
    if (!this.enabled) {
      this.syncCamera()
      return
    }

    // held-button repeat for break/place
    if (this.mouseDown.left || this.mouseDown.right) {
      this.repeatTimer -= dt
      if (this.repeatTimer <= 0) {
        if (this.mouseDown.left) this.interactBreak()
        else this.interactPlace()
        this.repeatTimer = 0.25
      }
    }

    const wasInWater = this.inWater
    const k = this.keys
    const forward = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0)
    const strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0)
    const sprint = k.has('ShiftLeft') || k.has('ShiftRight')
    const jumping = k.has('Space')
    const descending = k.has('ShiftLeft') && this.flying

    const sin = Math.sin(this.yaw)
    const cos = Math.cos(this.yaw)
    // forward is -Z in camera space rotated by yaw
    let wishX = (-sin * forward) + cos * strafe
    let wishZ = (-cos * forward) - sin * strafe
    const wishLen = Math.hypot(wishX, wishZ)
    if (wishLen > 0) {
      wishX /= wishLen
      wishZ /= wishLen
    }

    const inWater = this.inWater
    const vel = this.body.vel
    const speed = this.flying
      ? PHYSICS_CONSTANTS.flySpeed * (sprint ? 2 : 1)
      : inWater
        ? PHYSICS_CONSTANTS.swimSpeed
        : sprint
          ? PHYSICS_CONSTANTS.sprintSpeed
          : PHYSICS_CONSTANTS.walkSpeed

    if (!this.flying) {
      // horizontal acceleration toward the wish direction
      const accel = this.wasOnGround ? PHYSICS_CONSTANTS.groundAccel : PHYSICS_CONSTANTS.airAccel
      const targetVx = wishX * speed
      const targetVz = wishZ * speed
      vel.x += (targetVx - vel.x) * Math.min(1, accel * dt)
      vel.z += (targetVz - vel.z) * Math.min(1, accel * dt)
      if (wishLen === 0 && this.wasOnGround) {
        const fric = Math.min(1, PHYSICS_CONSTANTS.groundFriction * dt)
        vel.x -= vel.x * fric
        vel.z -= vel.z * fric
      }
      // gravity / swim / jump
      if (inWater) {
        vel.y -= PHYSICS_CONSTANTS.gravity * 0.28 * dt
        vel.y = Math.max(vel.y, -3.2)
        if (jumping) vel.y = Math.min(vel.y + 18 * dt, 3.4)
        vel.y *= Math.pow(PHYSICS_CONSTANTS.waterDrag, dt * 3)
      } else {
        vel.y -= PHYSICS_CONSTANTS.gravity * dt
        if (jumping && this.wasOnGround) vel.y = PHYSICS_CONSTANTS.jumpImpulse
      }
    } else {
      // creative flight: direct velocity control
      const vertical = (jumping ? 1 : 0) - (descending ? 1 : 0)
      vel.x = wishX * speed
      vel.z = wishZ * speed
      vel.y = vertical * PHYSICS_CONSTANTS.flySpeed * 0.8
    }

    const delta: Vec3 = { x: vel.x * dt, y: vel.y * dt, z: vel.z * dt }
    const result = moveWithCollisions(this.body, delta, (x, y, z) => isSolid(this.world.getBlock(x, y, z)))
    this.body.pos = result.pos
    this.wasOnGround = result.onGround

    if (!this.flying && result.onGround && this.body.vel.y <= 0) this.flying = false

    // footsteps
    const horizontalSpeed = Math.hypot(vel.x, vel.z)
    if (result.onGround && horizontalSpeed > 0.5) {
      this.stepDistance += horizontalSpeed * dt
      const stride = sprint ? 1.9 : 2.3
      if (this.stepDistance > stride) {
        this.stepDistance = 0
        this.callbacks.onFootstep(horizontalSpeed)
      }
    }

    // splash on water entry/exit
    if (inWater !== wasInWater && !this.flying) this.callbacks.onSplash()

    this.syncCamera()
  }

  private syncCamera(): void {
    const p = this.body.pos
    // subtle view bob when walking on ground
    this.camera.position.set(p.x, p.y + EYE_HEIGHT, p.z)
    this.camera.rotation.set(0, 0, 0)
    this.camera.rotateY(this.yaw)
    this.camera.rotateX(this.pitch)
  }

  /** True when the camera sits inside a water block (for the overlay). */
  isHeadUnderwater(): boolean {
    const p = this.camera.position
    return this.world.getBlock(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)) === Block.Water
  }

  blockUnderfoot(): Block {
    const p = this.body.pos
    return this.world.getBlock(Math.floor(p.x), Math.floor(p.y - 0.1), Math.floor(p.z))
  }

  blockName(b: Block): string {
    return BLOCKS[b]?.name ?? 'air'
  }
}
