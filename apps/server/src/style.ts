// How alike two pictures look: colour, brightness, colourfulness, line sharpness and business. Used to pick decoys and to score uniqueness.
import { richness } from './clues.ts'
import type { Sight } from './clues.ts'

export type Style = Float32Array
export const styleOf = (s: Sight): Style => {
  const v: number[] = [], mean = [0, 0, 0]
  for (let i = 0; i < 48; i++) mean[i % 3]! += s.colour[i]! / 16
  const grey = (mean[0]! + mean[1]! + mean[2]!) / 3
  v.push(grey / 45, (mean[0]! - mean[2]!) / 25, (mean[1]! - (mean[0]! + mean[2]!) / 2) / 14, s.vivid / 28, richness(s) * 3.5, Math.min(200, s.sharp) / 55)
  for (let i = 0; i < 12; i++) v.push((s.hues[i]! + s.hues[(i + 1) % 12]! / 2 + s.hues[(i + 11) % 12]! / 2) / 150)
  for (let i = 0; i < 16; i++) v.push(((s.colour[i * 3]! + s.colour[i * 3 + 1]! + s.colour[i * 3 + 2]!) / 3 - grey) / 110)
  return Float32Array.from(v)
}
export const unlike = (a: Style, b: Style) => { let sum = 0; for (let i = 0; i < a.length; i++) sum += (a[i]! - b[i]!) ** 2; return Math.sqrt(sum) }

/** Could someone who has seen none of these shows guess the row picks by eye? 0 means the answer is the most alike set of three on the board; 1 means it is the least alike. */
export const disguise = (rows: Style[][], answer: number[]): number => {
  const total = (p: number[]) => unlike(rows[0]![p[0]!]!, rows[1]![p[1]!]!) + unlike(rows[0]![p[0]!]!, rows[2]![p[2]!]!) + unlike(rows[1]![p[1]!]!, rows[2]![p[2]!]!)
  const mine = total(answer); let closer = 0, all = 0
  for (let a = 0; a < rows[0]!.length; a++) for (let b = 0; b < rows[1]!.length; b++) for (let c = 0; c < rows[2]!.length; c++) {
    if (a === answer[0] && b === answer[1] && c === answer[2]) continue
    all++; if (total([a, b, c]) < mine) closer++
  }
  return all ? closer / all : 1
}
