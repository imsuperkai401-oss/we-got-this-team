// The v1 types as they are used today: the frozen brief in aniq-contract-v1.ts plus later additions.
import type * as Base from './aniq-contract-v1.ts'
import type { Investigate, MindReveal, MindView } from './aniq-mind-v1.ts'

export type Mode = Base.Mode | 'mindgames'
export type Rules = Omit<Base.Rules, 'mode'> & { mode: Mode }
export type Reveal = Base.Reveal & { /** Connecting Images: the right picture of each row. */ links?: string[]; mind?: MindReveal }
/** `mind` is this player's own view of a Mind Games question. */
export type Room = Omit<Base.Room, 'rules' | 'reveal'> & { rules: Rules; reveal: Reveal | null; mind?: MindView }
export type Command = Exclude<Base.Command, { type: 'guess' | 'create' | 'configure' }> | { type: 'create' | 'configure'; rules: Rules }
  | (Extract<Base.Command, { type: 'guess' }> & { links?: string[] }) | Investigate
export type ClientMessage = Command & { requestId: string }
export type ServerMessage = Exclude<Base.ServerMessage, { type: 'snapshot' }> | { serverAt: number; type: 'snapshot'; selfId: string; room: Room }
