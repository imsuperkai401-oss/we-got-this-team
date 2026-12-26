import {
  Sunrise,
  Trophy,
  Crown,
  Swords,
  Bot,
  Eye,
  ScanLine,
  Film,
  LightbulbOff,
  Scissors,
  Zap,
  Flame,
  Gem,
  Undo2,
  UsersRound,
  Layers3,
  Library,
  Palette,
  Compass,
  CalendarCheck,
  MoonStar,
  Orbit,
  Mountain,
  ShieldHalf,
  Handshake,
  CalendarRange,
  Telescope,
  Star,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const symbols: Record<string, LucideIcon> = {
  'first-win': Sunrise,
  'wins-10': Trophy,
  'wins-50': Crown,
  'rival-5': Swords,
  'hard-bot': Bot,
  'correct-50': Eye,
  'correct-250': ScanLine,
  'correct-1000': Film,
  'unaided-100': LightbulbOff,
  'hard-25': Scissors,
  'fast-2s': Zap,
  'run-10': Flame,
  flawless: Gem,
  comeback: Undo2,
  'characters-50': UsersRound,
  'shows-25': Layers3,
  'shows-100': Library,
  'genres-6': Palette,
  'modes-8': Compass,
  'daily-7': CalendarCheck,
  'days-3': MoonStar,
  'days-7': Orbit,
  'tower-1': Mountain,
  'rival-25': ShieldHalf,
  'met-5': Handshake,
  'weekly-10': CalendarRange,
  calibrated: Telescope,
}
export function Emblem({ id }: { id: string }) {
  const key = id.replace(/^badge-/, '')
  const Icon = symbols[key] ?? Star
  const index = Object.keys(symbols).indexOf(key)
  return (
    <span aria-hidden="true" className={'emblem tint' + (index % 5)}>
      <Icon strokeWidth={2.2} />
    </span>
  )
}
