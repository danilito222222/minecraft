import type { TileName } from '../world/blocks'

/**
 * Atlas layout shared by the mesher (UVs) and the texture painter (pixels).
 * 4×4 grid of 128px cells; each cell holds a 64px tile centered with 32px
 * padding so mipmaps blend across padding, never into a neighboring tile.
 */

export const ATLAS_COLS = 4
export const CELL_PX = 128
export const TILE_PX = 64
export const PAD_PX = (CELL_PX - TILE_PX) / 2
export const ATLAS_PX = ATLAS_COLS * CELL_PX

export const TILE_ORDER: readonly TileName[] = [
  'grass_top',
  'grass_side',
  'dirt',
  'stone',
  'sand',
  'log_side',
  'log_top',
  'leaves',
  'glass',
  'gravel',
  'snow',
  'flower',
  'water',
  'dirt', // filler cell 13
  'dirt', // filler cell 14
  'dirt' // filler cell 15
]

export interface TileUV {
  u0: number
  v0: number
  u1: number
  v1: number
}

/** Inset the UV rect by half a texel to kill bleeding at tile edges. */
const TEXEL = 1 / ATLAS_PX

export function tileUV(tile: TileName): TileUV {
  const index = TILE_ORDER.indexOf(tile)
  if (index < 0) throw new Error(`unknown tile: ${tile}`)
  const col = index % ATLAS_COLS
  const row = Math.floor(index / ATLAS_COLS)
  const x0 = col * CELL_PX + PAD_PX
  const y0 = row * CELL_PX + PAD_PX
  const u0 = x0 / ATLAS_PX + TEXEL
  const u1 = (x0 + TILE_PX) / ATLAS_PX - TEXEL
  // CanvasTexture flipY=true → v measured from the bottom
  const v1 = 1 - y0 / ATLAS_PX - TEXEL
  const v0 = 1 - (y0 + TILE_PX) / ATLAS_PX + TEXEL
  return { u0, v0, u1, v1 }
}

export function tileCell(tile: TileName): { col: number; row: number } {
  const index = TILE_ORDER.indexOf(tile)
  if (index < 0) throw new Error(`unknown tile: ${tile}`)
  return { col: index % ATLAS_COLS, row: Math.floor(index / ATLAS_COLS) }
}
