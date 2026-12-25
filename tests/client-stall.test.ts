// A stalled phone connection neither answers nor fails. The client has to give up by itself.
import assert from 'node:assert/strict'
import test from 'node:test'
import { AniqError, createAniqClient } from '../packages/client/index.ts'

const timedOut = (code: string) => (e: unknown) => e instanceof AniqError && e.code === code && e.retryable
/** Like the real fetch, this only ends when it is told to stop. */
const silent = ((_: unknown, init: RequestInit) => new Promise((_, no) => { init.signal!.addEventListener('abort', () => no(init.signal!.reason)) })) as typeof fetch

test('a request that never answers fails with a clear, retryable error', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const c = createAniqClient('http://x', { fetch: silent }), short = c.guest('A', 'nova', undefined, 500), usual = c.get('/api/v1/content')
  t.mock.timers.tick(500); await assert.rejects(short, timedOut('timeout'))
  t.mock.timers.tick(11_500); await assert.rejects(usual, timedOut('timeout'))
})
test('a socket that never opens is given up, and pressing again opens a new one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); let opened = 0
  const socket = () => { opened++; return { readyState: 0, send() {}, close() {}, onopen: null, onclose: null, onerror: null, onmessage: null } }
  const c = createAniqClient('http://x', { fetch: silent, socket }), first = c.connect()
  t.mock.timers.tick(12_000); await assert.rejects(first, timedOut('disconnected')); assert.equal(c.status, 'offline')
  const second = c.connect(); assert.equal(opened, 2); t.mock.timers.tick(12_000); await assert.rejects(second, timedOut('disconnected'))
})
