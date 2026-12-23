import { describe, expect, it } from 'vitest'
import {
  DOUBLE_TAP_WINDOW_SEC,
  shouldToggleFlight,
  verticalFov,
  BASE_FOV,
  BASE_ASPECT
} from '../src/player/controller'

describe('double-tap flight window', () => {
  it('never toggles on autorepeat events, even inside the window', () => {
    const t0 = 100
    expect(shouldToggleFlight(t0 + 0.05, t0, true)).toBe(false)
    expect(shouldToggleFlight(t0 + 0.1, t0, true)).toBe(false)
  })

  it('toggles on a second fresh press inside the window', () => {
    const t0 = 100
    expect(shouldToggleFlight(t0 + DOUBLE_TAP_WINDOW_SEC - 0.01, t0, false)).toBe(true)
  })

  it('does not toggle when the second press is outside the window', () => {
    const t0 = 100
    expect(shouldToggleFlight(t0 + DOUBLE_TAP_WINDOW_SEC + 0.01, t0, false)).toBe(false)
  })

  it('the very first press never toggles (no previous fresh press recorded)', () => {
    expect(shouldToggleFlight(0.05, -Infinity, false)).toBe(false)
  })

  it('simulated held-space sequence: repeats keep flight off, two fresh presses toggle', () => {
    let flying = false
    let lastFreshPress = -Infinity
    const press = (time: number, repeat: boolean): void => {
      if (shouldToggleFlight(time, lastFreshPress, repeat)) flying = !flying
      if (!repeat) lastFreshPress = time
    }
    press(1.0, false) // first press — no toggle
    expect(flying).toBe(false)
    for (let i = 1; i <= 10; i++) press(1.0 + i * 0.03, true) // OS autorepeat while held
    expect(flying).toBe(false) // held space acted as jump only
    press(1.2, false) // second distinct press inside the window
    expect(flying).toBe(true)
    press(1.35, false) // third distinct press toggles back
    expect(flying).toBe(false)
    press(3.0, false) // much later — outside the window
    expect(flying).toBe(false)
  })
})

describe('verticalFov wide-screen correction', () => {
  it('keeps the base vertical FOV at and below 16:9', () => {
    expect(verticalFov(BASE_ASPECT)).toBe(BASE_FOV)
    expect(verticalFov(16 / 10)).toBe(BASE_FOV)
  })

  it('narrows the vertical FOV on ultrawide so the horizontal FOV stays fixed', () => {
    const wide = verticalFov(21 / 9)
    expect(wide).toBeLessThan(BASE_FOV)
    expect(wide).toBeGreaterThan(30)
  })

  it('yields the same horizontal FOV as the 16:9 baseline', () => {
    const tanHalf = (deg: number): number => Math.tan((deg * Math.PI) / 360)
    const hFovBaseline = 2 * Math.atan(tanHalf(BASE_FOV) * BASE_ASPECT)
    const hFovWide = 2 * Math.atan(tanHalf(verticalFov(21 / 9)) * (21 / 9))
    expect(hFovWide).toBeCloseTo(hFovBaseline, 6)
  })
})
