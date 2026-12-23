/**
 * Day/night cycle math — pure, no three.js.
 * t ∈ [0, 1): 0 = sunrise, 0.25 = noon, 0.5 = sunset, 0.75 = midnight.
 * Full day = 10 real-time minutes (locked in the spec).
 */

export const DAY_LENGTH_SEC = 600

export interface SkyState {
  sunDir: readonly [number, number, number]
  moonDir: readonly [number, number, number]
  /** 0 at night, 1 at noon */
  daylight: number
  /** warm tint strength at sunrise/sunset */
  duskiness: number
  /** star field opacity */
  starOpacity: number
  sunColor: readonly [number, number, number]
  sunIntensity: number
  moonIntensity: number
  ambientColor: readonly [number, number, number]
  ambientIntensity: number
  skyTop: readonly [number, number, number]
  skyHorizon: readonly [number, number, number]
  fogColor: readonly [number, number, number]
  fogDensity: number
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function mix3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): [number, number, number] {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]
}

interface Phase {
  /** phase center in t; interpolation spans ±width */
  at: number
  daylight: number
  duskiness: number
  sun: [number, number, number]
  sunIntensity: number
  ambient: [number, number, number]
  ambientIntensity: number
  top: [number, number, number]
  horizon: [number, number, number]
  fog: [number, number, number]
}

// Reference phases: sunrise, noon, sunset, midnight.
const PHASES: readonly Phase[] = [
  { at: 0.0, daylight: 0.35, duskiness: 1, sun: [1.0, 0.55, 0.3], sunIntensity: 2.2, ambient: [0.35, 0.3, 0.32], ambientIntensity: 0.5, top: [0.35, 0.4, 0.6], horizon: [1.0, 0.6, 0.35], fog: [0.85, 0.6, 0.45] },
  { at: 0.25, daylight: 1, duskiness: 0, sun: [1.0, 0.98, 0.92], sunIntensity: 3.2, ambient: [0.55, 0.6, 0.7], ambientIntensity: 0.9, top: [0.25, 0.45, 0.85], horizon: [0.65, 0.78, 0.92], fog: [0.7, 0.78, 0.88] },
  { at: 0.5, daylight: 0.35, duskiness: 1, sun: [1.0, 0.45, 0.22], sunIntensity: 2.0, ambient: [0.33, 0.27, 0.3], ambientIntensity: 0.5, top: [0.3, 0.32, 0.55], horizon: [0.95, 0.5, 0.28], fog: [0.8, 0.5, 0.38] },
  { at: 0.75, daylight: 0.02, duskiness: 0.2, sun: [0.5, 0.6, 0.9], sunIntensity: 0.05, ambient: [0.12, 0.14, 0.22], ambientIntensity: 0.25, top: [0.02, 0.03, 0.08], horizon: [0.06, 0.08, 0.15], fog: [0.04, 0.05, 0.1] }
]

function wrapT(t: number): number {
  return ((t % 1) + 1) % 1
}

/** Compute every atmosphere parameter for a point in the day cycle. */
export function skyState(timeOfDay: number): SkyState {
  const t = wrapT(timeOfDay)

  // 4 equally spaced phases → blend within the segment [i, i+1)
  const seg = t * PHASES.length
  const i = Math.floor(seg)
  const u = seg - i
  const bestA = PHASES[i] as Phase
  const bestB = PHASES[(i + 1) % PHASES.length] as Phase

  const daylight = mix(bestA.daylight, bestB.daylight, u)
  const duskiness = mix(bestA.duskiness, bestB.duskiness, u)

  // sun elevation: t=0 sunrise (east horizon), t=0.25 noon (up), t=0.5 sunset (west)
  const angle = t * Math.PI * 2
  const sunY = Math.sin(angle)
  const sunX = Math.cos(angle)
  const sunDir: [number, number, number] = [sunX * 0.8, sunY, 0.35]
  const sunLen = Math.hypot(sunDir[0], sunDir[1], sunDir[2])
  const sunDirN: [number, number, number] = [sunDir[0] / sunLen, sunDir[1] / sunLen, sunDir[2] / sunLen]
  const moonDir: [number, number, number] = [-sunDirN[0], -sunDirN[1], -sunDirN[2]]

  const sunIntensity = mix(bestA.sunIntensity, bestB.sunIntensity, u) * (sunY > -0.1 ? 1 : 0.15)
  const moonIntensity = sunY < 0.1 ? 0.22 * (1 - daylight) : 0

  const starOpacity = Math.max(0, 1 - daylight * 2.2)
  const fogDensity = 0.012 + (1 - daylight) * 0.008

  return {
    sunDir: sunDirN,
    moonDir,
    daylight,
    duskiness,
    starOpacity,
    sunColor: mix3(bestA.sun, bestB.sun, u),
    sunIntensity,
    moonIntensity,
    ambientColor: mix3(bestA.ambient, bestB.ambient, u),
    ambientIntensity: mix(bestA.ambientIntensity, bestB.ambientIntensity, u),
    skyTop: mix3(bestA.top, bestB.top, u),
    skyHorizon: mix3(bestA.horizon, bestB.horizon, u),
    fogColor: mix3(bestA.fog, bestB.fog, u),
    fogDensity
  }
}

/** Format in-game clock for the HUD: sunrise = 06:00. */
export function clockString(timeOfDay: number): string {
  const t = wrapT(timeOfDay)
  const hours = (t * 24 + 6) % 24
  const h = Math.floor(hours)
  const m = Math.floor((hours - h) * 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
