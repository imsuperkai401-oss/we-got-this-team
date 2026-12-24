// Turns room snapshots into the moments a screen wants to animate. Pure: no timers, no network.
import type { LiveMatch, MatchEvent, MatchReview, Room } from '../contracts/index.ts'

/**
 * Feed every snapshot in order; each call returns what changed since the previous one.
 * After a reload, pass the LiveMatch reply to `seed` so streaks continue instead of starting again.
 */
export const createMatchEvents = () => {
  let last: Room | null = null, leader: string | null = null
  const streaks = new Map<string, number>()
  const top = (r: Room) => {
    const [a, b] = [...r.players].sort((x, y) => y.score - x.score), margin = a ? a.score - (b?.score ?? 0) : 0
    return { playerId: a && margin > 0 ? a.id : null, margin }
  }
  return {
    get leaderId() { return leader },
    streak: (playerId: string) => streaks.get(playerId) ?? 0,
    seed(live: LiveMatch) { if (live.matchId && live.matchId === last?.matchId) for (const p of live.players) streaks.set(p.id, p.streak) },
    feed(room: Room): MatchEvent[] {
      const was = last, out: MatchEvent[] = [], q = room.question
      if (was && was.code === room.code && room.revision <= was.revision) return out
      last = room
      const same = !!was && was.code === room.code && was.matchId === room.matchId
      if (!same) { streaks.clear(); leader = top(room).playerId; if (room.matchId) out.push({ type: 'match_start', matchId: room.matchId, playerIds: room.players.map(p => p.id) }) }
      const before = new Map((same ? was!.players : []).map(p => [p.id, p]))
      for (const p of room.players) {
        const b = before.get(p.id); if (!b) continue
        if (b.connected !== p.connected) out.push({ type: 'connection', playerId: p.id, connected: p.connected })
        if (p.lives !== undefined && b.lives !== undefined && p.lives < b.lives) out.push({ type: 'life_lost', playerId: p.id, left: p.lives })
        if (p.locked && !b.locked && q && was!.question?.instanceId === q.instanceId) out.push({ type: 'locked', playerId: p.id })
      }
      if (q && q.instanceId !== was?.question?.instanceId) {
        out.push({ type: 'question', instanceId: q.instanceId, number: q.number, boss: q.boss, suddenDeath: room.reason === 'sudden_death', replaced: room.reason === 'asset_replaced' || room.reason === 'question_voided' })
      }
      if (q && room.startAt !== null && room.endAt !== null && (was?.startAt !== room.startAt || was.question?.instanceId !== q.instanceId)) out.push({ type: 'question_ready', instanceId: q.instanceId, startAt: room.startAt, endAt: room.endAt })
      if (room.reveal && room.reveal.instanceId !== was?.reveal?.instanceId) {
        for (const o of room.reveal.outcomes) {
          out.push({ type: 'score', playerId: o.playerId, result: o.result, delta: o.delta, total: o.total })
          if (o.result === 'skip') continue
          const had = streaks.get(o.playerId) ?? 0, n = o.result === 'correct' ? had + 1 : 0
          streaks.set(o.playerId, n)
          if (n >= 2) out.push({ type: 'streak', playerId: o.playerId, count: n }); else if (!n && had >= 2) out.push({ type: 'streak_lost', playerId: o.playerId, was: had })
        }
        const now = top(room)
        if (now.playerId !== leader) { leader = now.playerId; out.push({ type: 'leader', ...now }) }
      }
      if (room.phase === 'wager' && was?.phase !== 'wager' && room.wagerDeadline !== undefined) out.push({ type: 'boss_wager', deadline: room.wagerDeadline })
      if (room.matchId && (room.phase === 'results' || room.phase === 'cancelled') && was?.phase !== room.phase) out.push({ type: 'match_end', matchId: room.matchId, winnerIds: room.winnerIds, contest: room.phase === 'results', reason: room.reason ?? null })
      return out
    }
  }
}

/** Per-player numbers for a results screen, worked out from the review. */
export const matchStats = (review: MatchReview) => review.players.map(p => {
  const mine = review.questions.flatMap(q => q.outcomes.filter(o => o.playerId === p.id && o.result !== 'skip')), right = mine.filter(o => o.result === 'correct'), times = right.flatMap(o => o.elapsedMs ?? [])
  let run = 0, best = 0
  for (const o of mine) { run = o.result === 'correct' ? run + 1 : 0; best = Math.max(best, run) }
  return {
    playerId: p.id, name: p.name, score: p.score, answered: mine.length, correct: right.length, accuracy: mine.length ? right.length / mine.length : 0,
    averageMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null, fastestMs: times.length ? Math.min(...times) : null, bestStreak: best,
    speedPoints: right.reduce((n, o) => n + o.speedAward, 0)
  }
})
