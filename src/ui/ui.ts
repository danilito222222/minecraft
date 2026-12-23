import { Block, BLOCKS, HOTBAR_BLOCKS } from '../world/blocks'

/**
 * DOM overlay UI: start screen, loading bar, crosshair, hotbar with block
 * previews, pause menu with settings, F3 debug panel, underwater tint.
 * The UI never touches three.js — main.ts drives it.
 */

export interface UICallbacks {
  onPlay: (seed: string) => void
  onResume: () => void
  onSettingsChanged: (s: Settings) => void
  onSaveExit: () => void
  onHotbarSelect: (index: number) => void
}

export interface Settings {
  renderRadius: number // 2..12
  volume: number // 0..1
  mouseSensitivity: number // 0.5..2
  fogEnabled: boolean
}

/** Saved settings survive reloads — a new default never clobbers them. */
const SETTINGS_STORE_KEY = 'voxelcraft-settings'
const RADIUS_MIN = 2
const RADIUS_MAX = 12
const DEFAULT_SETTINGS: Settings = {
  renderRadius: 6,
  volume: 0.6,
  mouseSensitivity: 1,
  fogEnabled: true
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORE_KEY)
    if (raw === null) return { ...DEFAULT_SETTINGS }
    const saved = JSON.parse(raw) as Partial<Settings>
    return {
      renderRadius: clamp(Number(saved.renderRadius ?? DEFAULT_SETTINGS.renderRadius), RADIUS_MIN, RADIUS_MAX),
      volume: clamp(Number(saved.volume ?? DEFAULT_SETTINGS.volume), 0, 1),
      mouseSensitivity: clamp(Number(saved.mouseSensitivity ?? DEFAULT_SETTINGS.mouseSensitivity), 0.5, 2),
      fogEnabled: typeof saved.fogEnabled === 'boolean' ? saved.fogEnabled : DEFAULT_SETTINGS.fogEnabled
    }
  } catch (err) {
    console.warn('Failed to load settings:', err)
    return { ...DEFAULT_SETTINGS }
  }
}

function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_STORE_KEY, JSON.stringify(s))
  } catch (err) {
    console.warn('Failed to save settings:', err)
  }
}

export interface F3Stats {
  fps: number
  frameMs: number
  meshMs: number
  position: string
  chunks: number
  triangles: number
  biome: string
  clock: string
}

export class GameUI {
  private selectedSlot = 1
  private settings: Settings = loadSettings()
  private callbacks: UICallbacks

  private readonly root: HTMLDivElement
  private startScreen: HTMLDivElement
  private seedInput: HTMLInputElement
  private loadingBar: HTMLDivElement
  private loadingFill: HTMLDivElement
  private loadingText: HTMLSpanElement
  private crosshair: HTMLDivElement
  private hotbar: HTMLDivElement
  private pauseMenu: HTMLDivElement
  private hint: HTMLDivElement
  private underwater: HTMLDivElement
  private f3: HTMLDivElement
  private f3Visible = false

  constructor(callbacks: UICallbacks) {
    this.callbacks = callbacks
    this.root = document.createElement('div')
    this.root.id = 'ui-root'
    document.body.appendChild(this.root)

    // start screen
    this.startScreen = this.el('div', 'start-screen')
    const title = this.el('h1', 'start-title')
    title.textContent = 'VOXELCRAFT'
    const subtitle = this.el('p', 'start-subtitle')
    subtitle.textContent = 'Воксельный мир · день и ночь · Тени · Вода'
    this.seedInput = document.createElement('input')
    this.seedInput.type = 'text'
    this.seedInput.placeholder = 'Seed (пусто = случайный)'
    this.seedInput.className = 'seed-input'
    this.loadingBar = this.el('div', 'loading-bar')
    this.loadingFill = this.el('div', 'loading-fill')
    this.loadingText = document.createElement('span')
    this.loadingText.className = 'loading-text'
    this.loadingText.textContent = 'Генерация мира…'
    this.loadingBar.appendChild(this.loadingFill)
    const playBtn = this.el('button', 'play-button')
    playBtn.textContent = 'Играть'
    const errorMsg = this.el('div', 'error-message hidden')
    errorMsg.id = 'gl-error'
    this.startScreen.append(title, subtitle, this.seedInput, playBtn, this.loadingBar, this.loadingText, errorMsg)
    playBtn.addEventListener('click', () => this.callbacks.onPlay(this.seedInput.value.trim()))
    this.seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.callbacks.onPlay(this.seedInput.value.trim())
    })
    this.root.appendChild(this.startScreen)

    // HUD
    this.crosshair = this.el('div', 'crosshair hidden')
    this.root.appendChild(this.crosshair)

    this.hotbar = this.el('div', 'hotbar hidden')
    this.buildHotbar()
    this.root.appendChild(this.hotbar)

    this.hint = this.el('div', 'hint hidden')
    this.hint.textContent = 'Кликните, чтобы вернуться в игру'
    this.root.appendChild(this.hint)

    this.underwater = this.el('div', 'underwater hidden')
    this.root.appendChild(this.underwater)

    this.f3 = this.el('div', 'f3 hidden')
    this.root.appendChild(this.f3)

    // pause menu
    this.pauseMenu = this.el('div', 'pause-menu hidden')
    const pauseTitle = this.el('h2', 'pause-title')
    pauseTitle.textContent = 'Пауза'
    const resumeBtn = this.el('button', 'menu-button')
    resumeBtn.textContent = 'Продолжить'
    resumeBtn.addEventListener('click', () => this.callbacks.onResume())
    const settingsBox = this.buildSettings()
    const saveExitBtn = this.el('button', 'menu-button')
    saveExitBtn.textContent = 'Сохранить и выйти'
    saveExitBtn.addEventListener('click', () => this.callbacks.onSaveExit())
    this.pauseMenu.append(pauseTitle, resumeBtn, settingsBox, saveExitBtn)
    this.root.appendChild(this.pauseMenu)

    document.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault()
        this.f3Visible = !this.f3Visible
        this.f3.classList.toggle('hidden', !this.f3Visible)
      }
    })
  }

  private el(tag: string, className: string): HTMLDivElement {
    const node = document.createElement(tag) as HTMLDivElement
    node.className = className
    return node
  }

  private buildHotbar(): void {
    this.hotbar.innerHTML = ''
    HOTBAR_BLOCKS.forEach((block, i) => {
      const slot = this.el('div', 'hotbar-slot')
      const canvas = document.createElement('canvas')
      canvas.width = 48
      canvas.height = 48
      canvas.className = 'hotbar-canvas'
      this.drawBlockPreview(canvas, block)
      const label = this.el('span', 'hotbar-label')
      label.textContent = String(i + 1)
      slot.append(canvas, label)
      slot.addEventListener('click', () => this.selectSlot(i + 1))
      this.hotbar.appendChild(slot)
    })
    this.selectSlot(this.selectedSlot)
  }

  /** Mini-render of the block's side texture as its hotbar preview. */
  private drawBlockPreview(canvas: HTMLCanvasElement, block: Block): void {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const def = BLOCKS[block]
    if (!def) return
    const colors: Record<string, string> = {
      grass_top: '#5a9c3e',
      grass_side: '#6d5a3a',
      dirt: '#6b4a2b',
      stone: '#7f7f84',
      sand: '#d9c98a',
      log_side: '#66492a',
      log_top: '#8a6f45',
      leaves: '#3d7a2a',
      glass: '#cfe6ee',
      gravel: '#807d7a',
      snow: '#f2f6ff',
      flower: '#c9453a',
      water: '#3b7ab8'
    }
    const tile = def.tiles[2] === 'dirt' && def.tiles[1] !== 'dirt' ? def.tiles[1] : def.tiles[2]
    ctx.fillStyle = colors[tile] ?? '#888'
    ctx.fillRect(0, 0, 48, 48)
    // simple grain so previews don't look flat
    for (let i = 0; i < 60; i++) {
      const shade = Math.random() > 0.5 ? 255 : 0
      ctx.fillStyle = `rgba(${shade},${shade},${shade},0.06)`
      ctx.fillRect(Math.random() * 48, Math.random() * 48, 3, 3)
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'
    ctx.strokeRect(0.5, 0.5, 47, 47)
  }

  selectSlot(slot: number): void {
    if (slot < 1 || slot > HOTBAR_BLOCKS.length) return
    this.selectedSlot = slot
    const slots = this.hotbar.children
    for (let i = 0; i < slots.length; i++) {
      slots[i]?.classList.toggle('selected', i === slot - 1)
    }
    this.callbacks.onHotbarSelect(slot - 1)
  }

  getSelectedSlot(): number {
    return this.selectedSlot
  }

  getSettings(): Settings {
    return { ...this.settings }
  }

  /** Persist and notify after any settings control changes. */
  private commitSettings(): void {
    saveSettings(this.settings)
    this.callbacks.onSettingsChanged(this.getSettings())
  }

  private buildSettings(): HTMLElement {
    const box = this.el('div', 'settings-box')
    const radiusLabel = this.el('label', 'settings-label')
    radiusLabel.textContent = 'Радиус прорисовки'
    const radius = document.createElement('input')
    radius.type = 'range'
    radius.min = '2'
    radius.max = String(RADIUS_MAX)
    radius.step = '1'
    radius.value = String(this.settings.renderRadius)
    const radiusVal = this.el('span', 'settings-value')
    radiusVal.textContent = String(this.settings.renderRadius)
    radius.addEventListener('input', () => {
      this.settings.renderRadius = Number(radius.value)
      radiusVal.textContent = radius.value
      this.commitSettings()
    })

    const volLabel = this.el('label', 'settings-label')
    volLabel.textContent = 'Громкость звука'
    const vol = document.createElement('input')
    vol.type = 'range'
    vol.min = '0'
    vol.max = '1'
    vol.step = '0.05'
    vol.value = String(this.settings.volume)
    const volVal = this.el('span', 'settings-value')
    volVal.textContent = String(this.settings.volume)
    vol.addEventListener('input', () => {
      this.settings.volume = Number(vol.value)
      volVal.textContent = String(this.settings.volume)
      this.commitSettings()
    })

    const sensLabel = this.el('label', 'settings-label')
    sensLabel.textContent = 'Чувствительность мыши'
    const sens = document.createElement('input')
    sens.type = 'range'
    sens.min = '0.5'
    sens.max = '2'
    sens.step = '0.1'
    sens.value = String(this.settings.mouseSensitivity)
    const sensVal = this.el('span', 'settings-value')
    sensVal.textContent = String(this.settings.mouseSensitivity)
    sens.addEventListener('input', () => {
      this.settings.mouseSensitivity = Number(sens.value)
      sensVal.textContent = String(this.settings.mouseSensitivity)
      this.commitSettings()
    })

    const fogLabel = this.el('label', 'settings-label')
    fogLabel.textContent = 'Туман'
    const fog = document.createElement('input')
    fog.type = 'checkbox'
    fog.checked = this.settings.fogEnabled
    fog.addEventListener('change', () => {
      this.settings.fogEnabled = fog.checked
      this.commitSettings()
    })

    for (const [label, control] of [
      [radiusLabel, radius],
      [volLabel, vol],
      [sensLabel, sens],
      [fogLabel, fog]
    ] as const) {
      label.appendChild(control as HTMLInputElement)
      if (label === radiusLabel) label.appendChild(radiusVal)
      if (label === volLabel) label.appendChild(volVal)
      if (label === sensLabel) label.appendChild(sensVal)
      box.appendChild(label)
    }
    return box
  }

  showStart(): void {
    this.startScreen.classList.remove('hidden')
    this.loadingBar.classList.add('hidden')
    this.loadingText.classList.add('hidden')
    this.setHUDVisible(false)
  }

  startLoading(): void {
    this.seedInput.disabled = true
    this.loadingBar.classList.remove('hidden')
    this.loadingText.classList.remove('hidden')
    this.setLoading(0)
  }

  setLoading(progress: number): void {
    this.loadingFill.style.width = `${Math.round(progress * 100)}%`
  }

  /** Called when the world is ready and pointer lock is about to be requested. */
  hideStartAndShowHUD(): void {
    this.seedInput.disabled = false
    this.startScreen.classList.add('hidden')
    this.setHUDVisible(true)
  }

  setHUDVisible(on: boolean): void {
    this.crosshair.classList.toggle('hidden', !on)
    this.hotbar.classList.toggle('hidden', !on)
    if (!on) {
      this.hint.classList.add('hidden')
      this.pauseMenu.classList.add('hidden')
    }
  }

  showPause(): void {
    this.pauseMenu.classList.remove('hidden')
  }

  hidePause(): void {
    this.pauseMenu.classList.add('hidden')
  }

  showHint(): void {
    this.hint.classList.remove('hidden')
  }

  hideHint(): void {
    this.hint.classList.add('hidden')
  }

  setUnderwater(on: boolean): void {
    this.underwater.classList.toggle('hidden', !on)
  }

  showError(message: string): void {
    const el = document.getElementById('gl-error')
    if (el) {
      el.textContent = message
      el.classList.remove('hidden')
    }
  }

  updateF3(stats: F3Stats): void {
    if (!this.f3Visible) return
    this.f3.innerHTML =
      `<div>FPS: ${stats.fps} (${stats.frameMs.toFixed(1)} ms, mesh ${stats.meshMs.toFixed(1)} ms)</div>` +
      `<div>XYZ: ${stats.position}</div>` +
      `<div>Биом: ${stats.biome}</div>` +
      `<div>Чанки: ${stats.chunks}, треугольников: ${stats.triangles.toLocaleString('ru-RU')}</div>` +
      `<div>Время: ${stats.clock}</div>`
  }
}
