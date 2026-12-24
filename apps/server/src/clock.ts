/** Epoch milliseconds that never jump: wall clock at startup plus monotonic elapsed time. */
export interface Clock {
  now(): number
  after(ms: number, run: () => void): () => void
}
const origin = Date.now() - performance.now()
export const systemClock: Clock = {
  now: () => origin + performance.now(),
  after(ms, run) { const t = setTimeout(run, Math.max(0, Math.ceil(ms))); return () => clearTimeout(t) }
}
