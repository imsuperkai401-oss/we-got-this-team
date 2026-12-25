import type { Rules } from '../../../packages/contracts/index.ts'
import type { LiveQuestion } from './content.ts'
import type { Presentation } from './content-schema.ts'

// Face-heavy episode thumbnails reviewed against the source sheet. Keep them for
// linking and late hints, exclude standalone scenes and prefer other frames to open a ladder.
export const lateOnly = new Set([
  'aw-11469-e5',
  'aw-11469-e8',
  'aw-11469-e12',
  'aw-10740-e8',
  'aw-1376-e1',
  'aw-1376-e5',
  'aw-3936-e5',
  'aw-3936-e8',
  'aw-8053-e5',
  'aw-7708-e5',
  'aw-7708-e8',
  'aw-4397-e5',
  'aw-4397-e8',
  'aw-4397-e12',
  'aw-6061-e8',
  'aw-5710-e5',
  'aw-7005-e12',
])

export function challenge(q: LiveQuestion, p: Presentation, r: Rules, random: () => number): Presentation {
  if (!r.hints) return p
  const memory = r.mode === 'memory',
    speed = r.mode === 'speedrun'
  const level = r.mode === 'mastery' || q.boss ? 2 : q.tier === 'easy' ? 0 : q.tier === 'medium' ? 1 : 2
  // Start on scenery, costume edges and props. Mirror the pattern per card.
  const flip = random() < 0.5
  const pattern = [12, 3, 8, 14, 4, 11, 1, 15, 7, 13, 0, 2, 9, 6, 10, 5].map((i) =>
    flip ? i + 3 - 2 * (i % 4) : i,
  )
  const tiles = (step: number) => pattern.slice(0, step === 0 ? [9, 7, 5][level] : [14, 12, 10][level])
  const sequence = ['ladder', 'connect', 'dna'].includes(p.kind)
  const single = q.category === 'scenes' || q.category === 'cast'
  if (!memory && !sequence && !single) return p
  const ids = [...new Set(p.stages.flatMap((s) => s.assetIds))]
  if (sequence && ids.length !== 3) return p
  if (sequence) {
    const end = p.kind === 'dna' ? ids.pop() : undefined
    ids.sort((a, b) => Number(lateOnly.has(a)) - Number(lateOnly.has(b)))
    if (end) ids.push(end)
  }
  const times = speed ? [0, 3000, 6500] : [0, 7000, 14000]
  const stages: Presentation['stages'] = times.map((atMs, i) => {
    const assetIds = sequence ? (p.kind === 'dna' ? ids.slice(0, i + 1) : [ids[i]!]) : [ids[0]!]
    if (i === 2) return { atMs, assetIds, effect: 'still' }
    if (memory)
      return {
        atMs,
        assetIds,
        effect: 'flash',
        visibleMs: i === 0 ? 1000 : 2000,
        ...(i === 0 ? { tiles: tiles(i) } : {}),
      }
    if (p.kind === 'connect')
      return i === 0
        ? { atMs, assetIds, effect: 'pixel', pixelWidth: 20 - level * 5 }
        : { atMs, assetIds, effect: 'blur', blurFraction: 0.009 + level * 0.003 }
    if (!sequence && p.kind === 'pixel')
      return { atMs, assetIds, effect: 'pixel', pixelWidth: (i === 0 ? 16 : 38) - level * 4 }
    if (!sequence && p.kind === 'blur')
      return { atMs, assetIds, effect: 'blur', blurFraction: (i === 0 ? 0.026 : 0.01) * (1 + 0.25 * level) }
    if (p.kind === 'ladder' || p.kind === 'zoom') {
      const size = (i === 0 ? 0.56 : 0.86) - 0.08 * level
      return { atMs, assetIds, effect: 'zoom', crop: [flip ? 1 - size : 0, 1 - size, size, size] }
    }
    return { atMs, assetIds, effect: 'tiles', tiles: tiles(i) }
  })
  return { ...p, stages, notes: memory ? p.notes : ['Detail', 'More context', 'Full frame'] }
}
