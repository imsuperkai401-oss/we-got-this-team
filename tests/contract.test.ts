import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { duel, isClientMessage, isRules, isServerMessage } from '../packages/contracts/index.ts'
import { award, maxStake, pictureVisible, stageAt } from '../packages/rules/index.ts'
import type { Question, Stage } from '../packages/contracts/index.ts'

test('embedded contract is byte-identical to the V5 brief', () => {
  const file = readFileSync(new URL('../packages/contracts/aniq-contract-v1.ts', import.meta.url))
  assert.equal(createHash('sha256').update(file).digest('hex'), '1d932a245c3d54a340c5763af7cbc0083cdab9525931e10a21b80151f8d83ac7')
})
test('client message validation', () => {
  const ok = (m: object) => assert.ok(isClientMessage({ requestId: 'r', ...m }), JSON.stringify(m))
  const no = (m: unknown) => assert.ok(!isClientMessage(m), JSON.stringify(m))
  ok({ type: 'create', rules: duel }); ok({ type: 'wager', matchId: 'm', amount: 'skip' }); ok({ type: 'wager', matchId: 'm', amount: 0 }); ok({ type: 'leave' })
  no({ type: 'leave' }); no(null); no([]); no('x'); no({ type: 'constructor', requestId: 'r' }); no({ type: 'toString', requestId: 'r' })
  no({ requestId: 'r', type: 'wager', matchId: 'm', amount: -1 }); no({ requestId: 'r', type: 'wager', matchId: 'm', amount: 1.5 })
  no({ requestId: 'r', type: 'guess', matchId: 'm', instanceId: 'i' }); no({ requestId: 'r', type: 'sync', sentAt: Infinity })
  for (const bad of [{ capacity: 9 }, { capacity: 1 }, { count: 0 }, { mode: 'x' }, { hints: 1 }, { genres: 'a' }]) assert.ok(!isRules({ ...duel, ...bad }))
})
test('server message validation rejects malformed snapshots', () => {
  assert.ok(isServerMessage({ type: 'ack', serverAt: 1, requestId: 'r', status: 'ok' }))
  assert.ok(!isServerMessage({ type: 'ack', serverAt: 1, requestId: 'r', status: 'correct' }))
  assert.ok(!isServerMessage({ type: 'snapshot', serverAt: 1, selfId: 'a', room: {} }))
})
const stages: Stage[] = [0, 7000, 14000].map((atMs, i) => ({ atMs, assetIds: ['a'], effect: 'zoom', baseFactor: [1, .9, .75][i]! }))
const q = (base: number, speedCap: number, s = stages, durationMs = 20000) => ({ base, speedCap, durationMs, stages: s }) satisfies Partial<Question>
test('scoring matches the brief at every boundary', () => {
  assert.deepEqual(award(q(200, 30), 8000), { stage: 1, base: 180, speed: 18, total: 198 })
  assert.equal(stageAt(stages, 6999.999), 0); assert.equal(stageAt(stages, 7000), 1); assert.equal(stageAt(stages, 13999), 1); assert.equal(stageAt(stages, 14000), 2)
  assert.deepEqual([award(q(350, 50), 0).total, award(q(350, 50), 14000).base, award(q(100, 15), 20000).speed], [400, 263, 0])
  const connect: Stage[] = [{ atMs: 0, assetIds: ['a', 'b', 'c'], effect: 'still', baseFactor: 1 }]
  assert.equal(award(q(200, 30, connect), 15000).base, 200, 'Connecting Images keeps full base at 15 s')
  assert.equal(award(q(200, 30, stages.slice(0, 2), 10000), 5000).speed, 15, 'short Speedrun window sets the denominator')
  assert.deepEqual([maxStake(0), maxStake(99), maxStake(995), maxStake(5000)], [0, 9, 99, 100])
})
test('Memory Flash windows', () => {
  const flash: Stage[] = [{ atMs: 0, visibleMs: 1000 }, { atMs: 7000, visibleMs: 2000 }, { atMs: 14000 }].map(s => ({ ...s, assetIds: ['a'], effect: 'flash', baseFactor: 1 }))
  assert.deepEqual([0, 999, 1000, 6999, 7000, 8999, 9000, 13999, 14000, 19999].map(t => pictureVisible(flash, t)), [true, true, false, false, true, true, false, false, true, true])
})
