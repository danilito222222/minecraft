import type { SoundKind } from '../world/blocks'

/**
 * Procedural WebAudio: every sound is synthesized — footsteps, block
 * break/place, splash, wind bed. No audio files; unlocked by the first
 * user gesture (browser autoplay policy).
 */

export class SoundEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private windGain: GainNode | null = null
  private windFilter: BiquadFilterNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private volume = 0.6

  /** Must be called from a user gesture; idempotent. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    this.ctx = new AudioContext()
    this.master = this.ctx.createGain()
    this.master.gain.value = this.volume
    this.master.connect(this.ctx.destination)
    this.noiseBuffer = this.makeNoiseBuffer(2)
    this.startWind()
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v))
    if (this.master) this.master.gain.value = this.volume
  }

  private makeNoiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx as AudioContext
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    return buffer
  }

  private startWind(): void {
    if (!this.ctx || !this.master || !this.noiseBuffer) return
    const source = this.ctx.createBufferSource()
    source.buffer = this.noiseBuffer
    source.loop = true
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 320
    filter.Q.value = 0.6
    const gain = this.ctx.createGain()
    gain.gain.value = 0.05
    // slow LFO on the cutoff so the wind "breathes"
    const lfo = this.ctx.createOscillator()
    lfo.frequency.value = 0.09
    const lfoGain = this.ctx.createGain()
    lfoGain.gain.value = 140
    lfo.connect(lfoGain)
    lfoGain.connect(filter.frequency)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    source.start()
    lfo.start()
    this.windGain = gain
    this.windFilter = filter
  }

  setWindStrength(strength: number): void {
    if (this.windGain && this.ctx) {
      this.windGain.gain.setTargetAtTime(0.03 + strength * 0.05, this.ctx.currentTime, 0.5)
    }
    if (this.windFilter && this.ctx) {
      this.windFilter.frequency.setTargetAtTime(280 + strength * 220, this.ctx.currentTime, 0.5)
    }
  }

  /** Short filtered-noise burst — the workhorse behind most effects. */
  private burst(opts: {
    duration: number
    freq: number
    q: number
    type: BiquadFilterType
    gain: number
    attack?: number
  }): void {
    if (!this.ctx || !this.master || !this.noiseBuffer) return
    const ctx = this.ctx
    const source = ctx.createBufferSource()
    source.buffer = this.noiseBuffer
    source.loop = true
    source.playbackRate.value = 0.8 + Math.random() * 0.4
    const filter = ctx.createBiquadFilter()
    filter.type = opts.type
    filter.frequency.value = opts.freq * (0.9 + Math.random() * 0.2)
    filter.Q.value = opts.q
    const gain = ctx.createGain()
    const now = ctx.currentTime
    const attack = opts.attack ?? 0.004
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(opts.gain, now + attack)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    source.start(now)
    source.stop(now + opts.duration + 0.05)
  }

  /** A pitched ping for glass/wood tones. */
  private ping(freq: number, duration: number, gain: number): void {
    if (!this.ctx || !this.master) return
    const ctx = this.ctx
    const osc = ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.value = freq * (0.95 + Math.random() * 0.1)
    const g = ctx.createGain()
    const now = ctx.currentTime
    g.gain.setValueAtTime(gain, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    osc.connect(g)
    g.connect(this.master)
    osc.start(now)
    osc.stop(now + duration + 0.05)
  }

  footstep(surface: SoundKind): void {
    switch (surface) {
      case 'stone':
        this.burst({ duration: 0.09, freq: 900, q: 1.2, type: 'bandpass', gain: 0.12 })
        break
      case 'wood':
        this.burst({ duration: 0.1, freq: 500, q: 2, type: 'bandpass', gain: 0.13 })
        break
      case 'gravel':
        this.burst({ duration: 0.12, freq: 1400, q: 0.8, type: 'bandpass', gain: 0.11 })
        break
      case 'liquid':
        this.burst({ duration: 0.15, freq: 700, q: 0.6, type: 'lowpass', gain: 0.1 })
        break
      default:
        this.burst({ duration: 0.11, freq: 380, q: 0.7, type: 'lowpass', gain: 0.14 })
    }
  }

  blockBreak(surface: SoundKind): void {
    switch (surface) {
      case 'stone':
      case 'gravel':
        this.burst({ duration: 0.18, freq: 1100, q: 1, type: 'bandpass', gain: 0.22 })
        break
      case 'wood':
        this.burst({ duration: 0.16, freq: 600, q: 2.2, type: 'bandpass', gain: 0.2 })
        this.ping(220, 0.08, 0.05)
        break
      case 'glass':
        this.ping(2400, 0.15, 0.08)
        this.ping(3200, 0.1, 0.06)
        this.burst({ duration: 0.12, freq: 4000, q: 1, type: 'highpass', gain: 0.12 })
        break
      case 'plant':
        this.burst({ duration: 0.09, freq: 2600, q: 0.6, type: 'bandpass', gain: 0.1 })
        break
      default:
        this.burst({ duration: 0.15, freq: 420, q: 0.8, type: 'lowpass', gain: 0.2 })
    }
  }

  blockPlace(surface: SoundKind): void {
    switch (surface) {
      case 'stone':
        this.burst({ duration: 0.1, freq: 800, q: 1.5, type: 'bandpass', gain: 0.18 })
        break
      case 'glass':
        this.ping(1800, 0.08, 0.06)
        break
      case 'wood':
        this.ping(320, 0.09, 0.08)
        break
      default:
        this.burst({ duration: 0.1, freq: 350, q: 1, type: 'lowpass', gain: 0.17 })
    }
  }

  splash(): void {
    this.burst({ duration: 0.45, freq: 1200, q: 0.4, type: 'bandpass', gain: 0.25, attack: 0.01 })
    this.burst({ duration: 0.3, freq: 500, q: 0.5, type: 'lowpass', gain: 0.15, attack: 0.02 })
  }
}
