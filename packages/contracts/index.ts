export * from './aniq-contract-v1.ts'
export * from './aniq-extensions-v1.ts'
export * from './validate.ts'
export type * from './aniq-progress-v1.ts'
export type * from './aniq-social-v1.ts'

// Optional row selections for Connecting Images. Preserve the frozen v1 brief.
import type * as Base from './aniq-contract-v1.ts'
export type Command = Exclude<Base.Command, {type:'guess'}> | (Extract<Base.Command, {type:'guess'}> & {links?: string[]})
export type Reveal = Base.Reveal & { links?: string[] }
export type Room = Base.Room & { reveal: Reveal | null }
