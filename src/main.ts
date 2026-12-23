import * as THREE from 'three'
import './ui/styles.css'
import { Block, HOTBAR_BLOCKS, BLOCKS } from './world/blocks'
import { CHUNK_SIZE, SEA_LEVEL } from './world/chunk'
import { World } from './world/world'
import { buildAtlas } from './render/atlas'
import { ChunkRenderer } from './render/chunkRenderer'
import { PlayerController, BASE_FOV, CAMERA_FAR } from './player/controller'
import { SoundEngine } from './audio/sound'
import { Atmosphere } from './atmosphere/atmosphere'
import { DAY_LENGTH_SEC, clockString } from './atmosphere/dayNight'
import { GameUI, type Settings } from './ui/ui'

/**
 * Game orchestration: renderer + scene, start screen with slow world flyby,
 * loading, chunk streaming with a per-frame mesh budget, day/night, sounds.
 */

class Game {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private atlas = buildAtlas()
  private atmosphere = new Atmosphere(this.scene)
  private sound = new SoundEngine()
  private ui = new GameUI({
    onPlay: (seed) => this.startGame(seed),
    onResume: () => this.resume(),
    onSettingsChanged: (s) => this.applySettings(s),
    onSaveExit: () => this.saveAndExit(),
    onHotbarSelect: (index) => {
      const block = HOTBAR_BLOCKS[index]
      if (block !== undefined) this.controller?.selectBlock(block)
    }
  })

  private world: World | null = null
  private chunkRenderer: ChunkRenderer | null = null
  private controller: PlayerController | null = null
  private highlight: THREE.LineSegments
  // persistent preview camera for the start-screen flyby (and any frame
  // before the player controller exists); never allocated per frame
  private previewCamera = new THREE.PerspectiveCamera(
    BASE_FOV,
    window.innerWidth / window.innerHeight,
    0.1,
    CAMERA_FAR
  )

  private timeOfDay = 0.08 // just after sunrise
  private playing = false
  private paused = false
  private lastFrame = performance.now()
  private fpsFrames = 0
  private fpsTime = 0
  private fps = 0
  private lastMeshMs = 0
  private remeshQueue = new Set<string>()
  private previewAngle = 0

  constructor() {
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    } catch (err) {
      console.error('WebGL context failed:', err)
      this.ui.showError('Не удалось создать WebGL-контекст. Нужен десктопный браузер с WebGL2.')
      throw err
    }
    this.renderer = renderer
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(window.innerWidth, window.innerHeight)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.domElement.classList.add('game-canvas')
    document.body.prepend(renderer.domElement)

    // selection wireframe
    const boxGeo = new THREE.BoxGeometry(1.002, 1.002, 1.002)
    const edges = new THREE.EdgesGeometry(boxGeo)
    this.highlight = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.7 })
    )
    this.highlight.visible = false
    this.scene.add(this.highlight)

    // projection must track the window regardless of game state — the
    // start screen renders through previewCamera before any controller exists
    const syncProjection = (): void => {
      const aspect = window.innerWidth / Math.max(1, window.innerHeight)
      this.previewCamera.aspect = aspect
      this.previewCamera.updateProjectionMatrix()
      this.controller?.updateAspect(aspect)
    }

    window.addEventListener('resize', () => {
      renderer.setSize(window.innerWidth, window.innerHeight)
      syncProjection()
    })
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        renderer.setSize(window.innerWidth, window.innerHeight)
        syncProjection()
      }
    })

    // pointer lock: canvas click re-locks; losing lock during play = pause
    renderer.domElement.addEventListener('mousedown', () => {
      if (this.playing && !this.paused && document.pointerLockElement !== renderer.domElement) {
        void renderer.domElement.requestPointerLock()
      }
    })
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === renderer.domElement
      if (!this.playing) return
      if (!locked && !this.paused) this.pause()
      this.ui.hideHint()
    })
    document.addEventListener('pointerlockerror', () => {
      if (this.playing) this.ui.showHint()
    })

    // hotbar selection: 1-9 and wheel
    document.addEventListener('keydown', (e) => {
      const digit = Number(e.key)
      if (digit >= 1 && digit <= 9) this.ui.selectSlot(digit)
    })
    document.addEventListener('wheel', (e) => {
      if (!this.playing || this.paused || document.pointerLockElement !== renderer.domElement) return
      const dir = e.deltaY > 0 ? 1 : -1
      this.ui.selectSlot(((this.ui.getSelectedSlot() - 1 + dir + 9) % 9) + 1)
    }, { passive: true })

    // first user gesture unlocks audio
    document.addEventListener('mousedown', () => this.sound.unlock(), { once: true })
    document.addEventListener('keydown', () => this.sound.unlock(), { once: true })

    // preview world for the start-screen flyby
    this.createWorld(Math.random().toString(36).slice(2, 10))
    this.ui.showStart()

    requestAnimationFrame(() => this.frame())
  }

  private createWorld(seed: string): void {
    this.world?.flushSave()
    if (this.chunkRenderer) this.chunkRenderer.disposeAll()
    this.world = new World(seed)
    this.chunkRenderer = new ChunkRenderer(this.scene, this.world, this.atlas)
    this.controller = new PlayerController(this.world, this.renderer.domElement, {
      onBreak: (hit) => {
        const def = BLOCKS[hit.block]
        if (def) this.sound.blockBreak(def.sound)
      },
      onPlace: (_hit, block) => {
        const def = BLOCKS[block]
        if (def) this.sound.blockPlace(def.sound)
        return true
      },
      onFootstep: () => {
        const under = this.controller?.blockUnderfoot() ?? Block.Grass
        const def = BLOCKS[under]
        this.sound.footstep(def?.sound ?? 'soft')
      },
      onSplash: () => this.sound.splash(),
      onFlyToggle: () => {}
    })
    this.world.onRemesh = (cx, cz) => this.remeshQueue.add(`${cx},${cz}`)
    this.world.onUnload = (cx, cz) => {
      this.chunkRenderer?.unloadChunk(cx, cz)
      this.meshedKeys.delete(`${cx},${cz}`)
    }
    this.meshedKeys.clear()
    this.remeshQueue.clear()
    // a couple of chunks so the flyby backdrop isn't empty
    const spawn = this.world.findSpawn()
    this.streamAround(Math.floor(spawn.x / CHUNK_SIZE), Math.floor(spawn.z / CHUNK_SIZE), 3, Infinity)
    this.meshReady(Math.floor(spawn.x / CHUNK_SIZE), Math.floor(spawn.z / CHUNK_SIZE), Infinity)
  }

  /** Place the selected block with the controller; sound by material. */
  private applySettings(s: Settings): void {
    this.sound.setVolume(s.volume)
    this.atmosphere.setFogEnabled(s.fogEnabled)
    this.controller?.setSensitivity(0.0023 * s.mouseSensitivity)
  }

  private async startGame(seedInput: string): Promise<void> {
    const seed = seedInput.length > 0 ? seedInput : Math.random().toString(36).slice(2, 10)
    this.sound.unlock()
    this.ui.startLoading()

    // rebuild world if the seed differs from the preview world
    const currentSeed = this.world?.seed ?? ''
    if (currentSeed !== seed) this.createWorld(seed)

    const world = this.world as World
    const spawn = world.findSpawn()
    const pcx = Math.floor(spawn.x / CHUNK_SIZE)
    const pcz = Math.floor(spawn.z / CHUNK_SIZE)

    // synchronous-enough loading loop with progress; yield to the browser
    const radius = this.ui.getSettings().renderRadius
    const total = (2 * radius + 1) * (2 * radius + 1)
    while (true) {
      const generated = world.update(pcx, pcz, radius, 6).generated
      const meshed = this.meshReady(pcx, pcz, 12)
      const done = 1 - (this.countMissing(pcx, pcz, radius) / total)
      this.ui.setLoading(done * 0.9 + Math.min(1, meshed / 40) * 0.1)
      if (generated === 0 && meshed === 0 && this.countMissing(pcx, pcz, radius) === 0) break
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (done >= 1 && meshed === 0) break
    }
    this.ui.setLoading(1)

    if (this.controller) {
      this.controller.teleport(spawn)
      this.controller.setEnabled(true)
    }
    this.playing = true
    this.paused = false
    this.ui.hideStartAndShowHUD()
    this.ui.hideHint()
    try {
      await this.renderer.domElement.requestPointerLock()
    } catch (err) {
      console.error('Pointer lock refused:', err)
      this.ui.showHint()
    }
  }

  private countMissing(pcx: number, pcz: number, radius: number): number {
    let missing = 0
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (!this.world?.hasChunk(pcx + dx, pcz + dz)) missing++
      }
    }
    return missing
  }

  private pause(): void {
    this.paused = true
    this.controller?.setEnabled(false)
    this.ui.showPause()
  }

  private resume(): void {
    this.paused = false
    this.ui.hidePause()
    this.controller?.setEnabled(true)
    void this.renderer.domElement.requestPointerLock()
  }

  private saveAndExit(): void {
    this.world?.flushSave()
    this.playing = false
    this.paused = false
    this.controller?.setEnabled(false)
    document.exitPointerLock()
    this.ui.showStart()
  }

  /** Stream generation around center (used at load and per frame). */
  private streamAround(pcx: number, pcz: number, radius: number, budget: number): number {
    return this.world?.update(pcx, pcz, radius, budget).generated ?? 0
  }

  /** Mesh every meshable chunk (nearest first) within a chunk-count budget. */
  private meshReady(pcx: number, pcz: number, budget: number): number {
    if (!this.world || !this.chunkRenderer) return 0
    let meshed = 0
    const radius = this.ui.getSettings().renderRadius + 1
    for (let r = 0; r <= radius; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const cx = pcx + dx
          const cz = pcz + dz
          if (!this.world.isMeshable(cx, cz)) continue
          const chunk = this.world.getChunk(cx, cz)
          if (!chunk) continue
          const queued = this.remeshQueue.delete(`${cx},${cz}`)
          // chunk.dirty means the block data changed but no mesh was built yet
          if (queued || chunk.dirty || !this.isMeshed(cx, cz)) {
            const t0 = performance.now()
            this.chunkRenderer.rebuild(chunk)
            this.lastMeshMs = performance.now() - t0
            this.meshedKeys.add(`${cx},${cz}`)
            chunk.dirty = false
            meshed++
            if (meshed >= budget) return meshed
          }
        }
      }
    }
    return meshed
  }

  private meshedKeys = new Set<string>()

  private isMeshed(cx: number, cz: number): boolean {
    return this.meshedKeys.has(`${cx},${cz}`)
  }

  private frame(): void {
    requestAnimationFrame(() => this.frame())
    const now = performance.now()
    const dtRaw = (now - this.lastFrame) / 1000
    this.lastFrame = now
    const dt = Math.min(dtRaw, 0.05)

    const world = this.world
    const controller = this.controller
    if (!world || !controller || !this.chunkRenderer) {
      this.renderer.render(this.scene, this.previewCamera)
      return
    }

    // streaming around the player (or spawn during flyby)
    const focus = this.playing ? controller.body.pos : world.findSpawn()
    const pcx = Math.floor(focus.x / CHUNK_SIZE)
    const pcz = Math.floor(focus.z / CHUNK_SIZE)
    const radius = this.ui.getSettings().renderRadius
    world.update(pcx, pcz, radius, this.playing ? 2 : 0)
    this.meshReady(pcx, pcz, this.playing ? 2 : 4)

    if (this.playing && !this.paused) {
      controller.update(dt)
      this.timeOfDay = (this.timeOfDay + dt / DAY_LENGTH_SEC) % 1
    } else if (!this.playing) {
      // slow orbit flyby over the spawn area
      this.previewAngle += dt * 0.05
      const spawn = world.findSpawn()
      const cam = controller.camera
      cam.position.set(
        spawn.x + Math.cos(this.previewAngle) * 26,
        spawn.y + 14,
        spawn.z + Math.sin(this.previewAngle) * 26
      )
      cam.lookAt(spawn.x, spawn.y - 2, spawn.z)
      this.timeOfDay = 0.22 // late morning for the backdrop
    }

    this.chunkRenderer.update(dt)
    this.atmosphere.update(this.timeOfDay, controller.camera.position, dt)

    // selection highlight
    const hit = this.playing && !this.paused ? controller.currentTarget() : null
    this.highlight.visible = hit !== null
    if (hit) this.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5)

    this.ui.setUnderwater(controller.isHeadUnderwater())
    this.sound.setWindStrength(this.playing && !this.paused ? 0.6 : 0.25)

    // F3 stats
    this.fpsFrames++
    this.fpsTime += dtRaw
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime)
      this.fpsFrames = 0
      this.fpsTime = 0
      if (this.playing) {
        const p = controller.body.pos
        this.ui.updateF3({
          fps: this.fps,
          frameMs: 1000 / Math.max(1, this.fps),
          meshMs: this.lastMeshMs,
          position: `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`,
          chunks: world.getChunkCount(),
          triangles: this.chunkRenderer.triangleCount(),
          biome: world.generator.biomeAt(Math.floor(p.x), Math.floor(p.z)),
          clock: clockString(this.timeOfDay)
        })
      }
    }

    // keep the player above the sea floor while awaiting a chunk
    if (this.playing && !this.paused && controller.body.pos.y < SEA_LEVEL - 60) {
      controller.teleport({ x: focus.x, y: SEA_LEVEL + 20, z: focus.z })
    }

    this.renderer.render(this.scene, controller.camera)
  }
}

new Game()
