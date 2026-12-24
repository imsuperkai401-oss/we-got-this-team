import type { PlayMode } from './modes.ts'

export function ModeIcon({ mode }: { mode: PlayMode | 'focus' }) {
  return <span className="mode-icon" aria-hidden="true">
    <img src={'/modes/' + mode + '.svg'} width="23" height="23" alt="" />
  </span>
}
