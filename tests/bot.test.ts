import assert from 'node:assert/strict'
import { test } from 'node:test'
import { botPlan } from '../apps/server/src/bot.ts'
import { Bot as Person, serve } from './support/live.ts'

test('bot levels differ in accuracy and speed', () => {
  const rate = (l: 'easy' | 'normal' | 'hard') => { const all = Array.from({ length: 4000 }, () => botPlan(l, 'medium', 20_000)), hit = all.filter(x => x !== null); assert.ok(hit.every(x => x >= 2400 && x <= 18_000)); return { solved: hit.length / 4000, at: hit.reduce((a, b) => a + b, 0) / hit.length } }
  const [e, n, h] = [rate('easy'), rate('normal'), rate('hard')]
  assert.ok(e.solved < n.solved && n.solved < h.solved && e.at > n.at && n.at > h.at)
})
test('one person plays a full match and a rematch against a bot, then the bot leaves', async () => {
  const app = await serve({ questionMs: 1500 })
  try {
    const me = new Person(app.url, 'Solo')
    await me.client.guest('Solo', 'fox')
    const call = (level: string) => me.client.post<{ code: string }>('/api/v1/practice', { level })
    await assert.rejects(call('normal'), (e: any) => e.code === 'not_connected')
    await me.client.connect()
    await assert.rejects(call('genius'), (e: any) => e.code === 'bad_level')
    await call('hard')
    const ids = new Set<string>(); let solved = 0
    for (let round = 0; round < 2; round++) {
      if (!round) { await me.until(r => r.players.length === 2 && r.players.some(p => p.id.startsWith('bot:') && p.ready)); assert.equal(me.room.hostId, me.client.selfId); await me.client.send({ type: 'ready', ready: true, revision: me.room.revision }) }
      else { await me.until(r => r.players.some(p => p.id.startsWith('bot:') && p.ready)); await me.client.send({ type: 'rematch', matchId: me.room.matchId! }) }
      let last = ''
      for (;;) {
        const r = await me.until(r => (r.phase === 'preparing' && r.question!.instanceId !== last) || (r.phase === 'results' && !ids.has(r.matchId!)))
        if (r.phase === 'results') break
        last = r.question!.instanceId
        await me.prepare(); await me.until(r => r.phase === 'active'); await me.guess(true)
        const shown = await me.until(r => r.phase === 'reveal'), bot = shown.reveal!.outcomes.find(o => o.playerId.startsWith('bot:'))!
        assert.ok(['correct', 'pass', 'timeout'].includes(bot.result)); if (bot.result === 'correct') { solved++; assert.ok(bot.elapsedMs! >= 150 && bot.delta > 0) }
      }
      ids.add(me.room.matchId!)
      const review = await me.client.get<any>(`/api/v1/matches/${me.room.matchId}/review`)
      assert.ok(review.questions.length >= 8 && review.players.some((p: any) => p.name === 'Hard bot'))
      const bot = me.room.players.find(p => p.id.startsWith('bot:'))!
      assert.deepEqual(app.store.recentFrames(bot.id), [])
      assert.equal(app.store.skill(bot.id), 0.5)
      assert.ok(app.store.skill(me.client.selfId!) > 0.5)
    }
    assert.ok(solved > 0 && ids.size === 2)
    await me.client.send({ type: 'leave' })
    assert.equal(app.hub.counts.rooms, 0)
    await call('easy'); await me.client.send({ type: 'leave' }); assert.equal(app.hub.counts.rooms, 0)
  } finally { await app.stop() }
})
