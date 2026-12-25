// Difficulty in two separate halves: how well known the answer is, and how much the picture gives away.
// Everything here is an ESTIMATE from public popularity figures and measured pictures until real matches correct it (calibrate.ts).
import type { Tier } from '../../../packages/contracts/index.ts'
import type { Category } from './content-schema.ts'

export type Difficulty = {
  /** 0 easiest to 100 hardest. The tier follows from it. */
  score: number
  /** Halves of the estimate, same scale. `knowledge`: how few people know the answer. `picture`: how little the picture helps. */
  knowledge: number; picture: number
  /** Correction learned from real matches, already inside `score`. */
  shift: number
  source: 'estimate' | 'measured' | 'curated' | 'pack'
  /** Never scored easier than this: rarely known shows stay Hard and side characters are never Easy. */
  floor?: number
}
export const borders = { medium: 38, hard: 58 } as const
export const tierOf = (score: number): Tier => score < borders.medium ? 'easy' : score < borders.hard ? 'medium' : 'hard'
export const midpoint: Record<Tier, number> = { easy: 24, medium: 48, hard: 74 }
const unit = (v: number) => Math.min(1, Math.max(0, v))

/** From how many people keep a show on their AniList list: a million is as famous as it gets, 20,000 is obscure. */
export const showKnowledge = (people: number) => 100 * unit(1 - (Math.log10(Math.max(1, people)) - 4.3) / 1.7) ** 1.2
/** Easy is for shows most casual fans know (about 250,000 people or more). Below about 125,000 a show is rarely known, and always Hard. */
export const knownBy = { easy: showKnowledge(250_000), medium: showKnowledge(125_000) }
/** From this many favourites a character is famous without being a lead. */
export const famousCharacter = 300
/** The lowest score a question may have, whatever its picture shows. `star`: a leading or famous character, or no character at all. */
export const floorOf = (title: number, star: boolean) => title > knownBy.medium ? borders.hard : title > knownBy.easy || !star ? borders.medium : 0
/** From how many people named the character a favourite. */
export const characterKnowledge = (favourites: number) => 100 * unit(1 - Math.log10(1 + favourites) / Math.log10(1201)) ** 1.35

export type PictureFacts = {
  /** Area of the largest face as a share of the picture; 0 when none was found. */
  face: number
  /** 0 to 1: share of the picture with something to see. */
  richness: number
  /** 0 common look, 1 unlike other shows' pictures. */
  unique: number
  keyArt: boolean
  /** Shown in the opening episode, which most viewers have seen. */
  early: boolean
}
export const pictureDifficulty = (f: PictureFacts, category: Category) => category === 'cast'
  ? 100 * unit(0.5 - 0.15 * unit(f.face / 0.12) - 0.2 * f.unique + 0.3 * (0.6 - f.richness))
  : 100 * unit(0.78 - 0.3 * unit(f.face / 0.07) - 0.28 * f.unique + 0.35 * (0.55 - f.richness) - (f.keyArt ? 0.3 : 0) - (f.early ? 0.06 : 0))

/** Weights by format: how much knowing the answer matters against how much the picture matters, and what the format itself adds. */
const mix: Record<string, { knowledge: number; add: number }> = {
  cast: { knowledge: 0.82, add: 0 }, show: { knowledge: 0.6, add: -5 }, dna: { knowledge: 0.62, add: -2 }, connect: { knowledge: 0.64, add: -2 }
}
export const blend = (category: Category, knowledge: number, picture: number) => {
  const m = mix[category] ?? { knowledge: 0.5, add: 0 }
  return Math.min(100, Math.max(0, m.knowledge * knowledge + (1 - m.knowledge) * picture + m.add))
}
