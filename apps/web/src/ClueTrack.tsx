import type { Room, Question } from '../../../packages/contracts/index.ts'
import { isPlayMode } from './modes.ts'

export function cue(room: Room, q: Question, stage: number, lives?: number) {
  if (room.reason === 'sudden_death') return 'Sudden death'
  if (q.boss) return ['Trace the outline', 'Read the scene', 'Final reveal'][stage] ?? 'Final Boss'
  switch (room.rules.mode) {
    case 'connect':
      return 'Link three scenes'
    case 'mastery':
      return stage ? 'Hint used · Play for points' : 'Solve now for mastery'
    case 'survival':
      return lives === 1 ? 'Last life' : `${lives ?? 3} lives left`
    case 'tower':
      return `Floor ${q.number} · ${q.tier}`
    case 'speedrun':
      return 'One shared clock'
    case 'revenge':
      return 'Second chance'
    case 'daily':
      return 'Daily set'
    case 'adaptive':
      return `Adaptive · ${q.tier}`
    case 'focus':
      return 'Identify the character'
    case 'memory':
      return q.stages[stage]?.effect === 'flash' ? 'Remember the details' : 'Full view'
    case 'show':
      return ['Find a detail', 'Compare scenes', 'Name the anime'][stage]
    case 'dna':
      return ['First impression', 'Compare both clues', 'Key art'][stage]
    case 'mixed':
      return `Arcade · ${q.tier}`
    default:
      return q.input.kind === 'search' ? `Find the ${q.input.target}` : q.prompt
  }
}

export function ClueTrack({
  room,
  stage,
  elapsed,
  links,
  lives,
}: {
  room: Room
  stage: number
  elapsed: number
  links: string[]
  lives?: number | undefined
}) {
  const q = room.question!,
    mode = room.rules.mode
  const grid = q.category === 'connect' && q.assets.length === 9
  const next = q.stages[stage + 1]
  const seconds = next ? Math.max(1, Math.ceil((next.atMs - elapsed) / 1000)) : 0
  const purpose = cue(room, q, stage, lives)
  return (
    <div className="clue-track">
      {isPlayMode(mode) && <img aria-hidden="true" alt="" width="25" height="25" src={`/modes/${mode}.svg`} />}
      <div>
        {purpose}
        <span>
          {grid
            ? links.every(Boolean)
              ? 'Type the shared title'
              : 'Tap to pick · Hold to inspect'
            : elapsed < 0
              ? 'Preparing clues'
              : next
                ? `${mode === 'memory' ? 'Next look' : 'Next clue'} in ${seconds}s`
                : 'Enter picks the highlighted match'}
        </span>
      </div>
      {grid ? (
        <div className="row-progress" aria-label="Row selections">
          {links.map((id, i) => (
            <b key={i} className={id ? 'filled' : ''} aria-label={`Row ${i + 1} ${id ? 'picked' : 'open'}`}>
              {id ? '✓' : i + 1}
            </b>
          ))}
        </div>
      ) : (
        q.stages.length > 1 && (
          <div className="stage-steps" aria-hidden="true">
            {q.stages.map((s, i) => (
              <i key={s.atMs} data-on={i <= stage && elapsed >= 0} />
            ))}
          </div>
        )
      )}
    </div>
  )
}
