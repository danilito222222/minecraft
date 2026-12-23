/**
 * Block registry — single source of truth for block types and materials.
 * `opaque` drives face culling and ambient occlusion; `solid` drives physics.
 */

export enum Block {
  Air = 0,
  Stone = 1,
  Dirt = 2,
  Grass = 3,
  Sand = 4,
  Water = 5,
  Log = 6,
  Leaves = 7,
  Glass = 8,
  Gravel = 9,
  Snow = 10,
  Flower = 11
}

export type TileName =
  | 'grass_top'
  | 'grass_side'
  | 'dirt'
  | 'stone'
  | 'sand'
  | 'log_side'
  | 'log_top'
  | 'leaves'
  | 'glass'
  | 'gravel'
  | 'snow'
  | 'flower'
  | 'water'

export type SoundKind = 'soft' | 'gravel' | 'stone' | 'wood' | 'glass' | 'liquid' | 'plant'

export interface BlockDef {
  readonly name: string
  /** atlas tile per face group; bottom/side/top */
  readonly tiles: readonly [TileName, TileName, TileName]
  /** blocks light — neighbors' faces toward it are culled and it casts AO */
  readonly opaque: boolean
  /** blocks player movement */
  readonly solid: boolean
  /** rendered in the translucent pass (water, glass) or alpha-tested (leaves, flower) */
  readonly translucent: boolean
  readonly hardness: number
  readonly sound: SoundKind
}

export const BLOCKS: readonly BlockDef[] = [
  /* Air     */ { name: 'air', tiles: ['dirt', 'dirt', 'dirt'], opaque: false, solid: false, translucent: false, hardness: 0, sound: 'soft' },
  /* Stone   */ { name: 'stone', tiles: ['stone', 'stone', 'stone'], opaque: true, solid: true, translucent: false, hardness: 3, sound: 'stone' },
  /* Dirt    */ { name: 'dirt', tiles: ['dirt', 'dirt', 'dirt'], opaque: true, solid: true, translucent: false, hardness: 1, sound: 'soft' },
  /* Grass   */ { name: 'grass', tiles: ['grass_side', 'grass_side', 'grass_top'], opaque: true, solid: true, translucent: false, hardness: 1, sound: 'soft' },
  /* Sand    */ { name: 'sand', tiles: ['sand', 'sand', 'sand'], opaque: true, solid: true, translucent: false, hardness: 1, sound: 'gravel' },
  /* Water   */ { name: 'water', tiles: ['water', 'water', 'water'], opaque: false, solid: false, translucent: true, hardness: 0, sound: 'liquid' },
  /* Log     */ { name: 'log', tiles: ['log_side', 'log_side', 'log_top'], opaque: true, solid: true, translucent: false, hardness: 2, sound: 'wood' },
  /* Leaves  */ { name: 'leaves', tiles: ['leaves', 'leaves', 'leaves'], opaque: false, solid: true, translucent: false, hardness: 1, sound: 'plant' },
  /* Glass   */ { name: 'glass', tiles: ['glass', 'glass', 'glass'], opaque: false, solid: true, translucent: true, hardness: 1, sound: 'glass' },
  /* Gravel  */ { name: 'gravel', tiles: ['gravel', 'gravel', 'gravel'], opaque: true, solid: true, translucent: false, hardness: 2, sound: 'gravel' },
  /* Snow    */ { name: 'snow', tiles: ['snow', 'snow', 'snow'], opaque: true, solid: true, translucent: false, hardness: 1, sound: 'soft' },
  /* Flower  */ { name: 'flower', tiles: ['flower', 'flower', 'flower'], opaque: false, solid: false, translucent: false, hardness: 0, sound: 'plant' }
]

export function isOpaque(b: Block): boolean {
  return BLOCKS[b]?.opaque ?? false
}

export function isSolid(b: Block): boolean {
  return BLOCKS[b]?.solid ?? false
}

export function isTranslucent(b: Block): boolean {
  return BLOCKS[b]?.translucent ?? false
}

/** Blocks the player can hold in the hotbar (order = slots 1..9). */
export const HOTBAR_BLOCKS: readonly Block[] = [
  Block.Dirt,
  Block.Grass,
  Block.Stone,
  Block.Sand,
  Block.Log,
  Block.Leaves,
  Block.Glass,
  Block.Snow,
  Block.Water
]
