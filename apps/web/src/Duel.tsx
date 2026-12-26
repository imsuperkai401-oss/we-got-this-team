import { ClueTrack } from './ClueTrack.tsx'
import { Count, Dial, Intro, useLooks } from './Record.tsx'
import { useLayoutEffect } from 'react'
import { Portrait, Title } from './Identity.tsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import { AniqError } from '../../../packages/client/index.ts'
import type { Receipt, Room, SearchCatalogue, SearchEntry } from '../../../packages/contracts/index.ts'
import { stageAt } from '../../../packages/rules/index.ts'
import { search } from '../../../packages/search/index.ts'
import { client, leave, send, useLive } from './live.ts'
import { lookAhead, searchReady } from './load.ts'
import { modeName } from './modes.ts'
import { CaseFile, Investigation } from './Mind.tsx'
import { Picture } from './Picture.tsx'
import { ping } from './sound.ts'

const reasons: Record<string, string> = {
  asset_replaced: 'A picture would not load, so everyone got a new one.',
  question_voided: 'That picture failed. It was replaced at no cost.',
  waiting_for_player: 'Waiting for your rival to reconnect…',
  sudden_death: 'Sudden death!',
}
export function Duel({ room }: { room: Room }) {
  const q = room.question!,
    reveal = room.reveal,
    me = room.players.find((p) => p.id === client.selfId)!,
    rival = room.players.find((p) => p.id !== me.id)!
  const grid = q.category === 'connect' && q.assets.length === 9
  const [links, setLinks] = useState(['', '', ''])
  const remaining = links.filter(x => !x).length
  const [elapsed, time] = useState(-1),
    [text, type] = useState(''),
    [selected, select] = useState(-1),
    [msg, say] = useState(''),
    [points, setPoints] = useState<number | null>(null)
  const [loaded, setLoaded] = useState(''),
    { status } = useLive(),
    [found, setCatalogue] = useState<SearchCatalogue | null>(null),
    input = useRef<HTMLInputElement>(null),
    busy = useRef(false),
    current = useRef(q.instanceId)
  const ms = current.current === q.instanceId && room.startAt !== null ? elapsed : -1
  const look = useLooks(room),
    livesFirst = room.rules.mode === 'tower' || room.rules.mode === 'survival',
    byLives = livesFirst && me.lives !== rival.lives,
    gap = byLives ? (me.lives! - rival.lives!) * 1000 : me.score - rival.score,
    last = useRef(gap)
  const [lead, announce] = useState('')
  useEffect(() => {
    if (!reveal) {
      announce('')
      return
    }
    announce(
      gap > 0 && last.current <= 0
        ? 'You lead'
        : gap < 0 && last.current >= 0
          ? 'Rival leads'
          : gap === 0
            ? 'Tied'
            : Math.abs(gap) <= 50
              ? 'Close'
              : '',
    )
    last.current = gap
  }, [reveal?.instanceId])
  current.current = q.instanceId
  // A list from the previous kind of question is never searched.
  const catalogue =
    q.input.kind === 'search' && found?.version === q.input.catalogueVersion && found.kind === q.input.target
      ? found
      : null
  const target = { matchId: room.matchId!, instanceId: q.instanceId },
    started = ms >= 0 && ['scheduled', 'active'].includes(room.phase)
  const rows = useMemo(() => (catalogue ? search(catalogue, text) : []), [catalogue, text]),
    active = Math.max(0, selected)
  const pinned = q.input.kind === 'search' ? `${q.input.target}/${q.input.catalogueVersion}` : ''

  useLayoutEffect(() => {
    const item = document.getElementById('m' + active),
      shelf = item?.parentElement
    if (!item || !shelf) return
    const a = item.getBoundingClientRect(),
      b = shelf.getBoundingClientRect()
    if (a.left < b.left || a.right > b.right) shelf.scrollLeft += a.left - b.left - 2
  }, [active, rows])
  useLayoutEffect(() => {
    type('')
    select(-1)
    say('')
    setPoints(null)
    time(-1)
    setLinks(['', '', ''])
    if (grid) input.current?.blur()
    else input.current?.focus({ preventScroll: true })
  }, [q.instanceId])
  useEffect(() => {
    if (q.input.kind !== 'search') return
    let off = false
    searchReady(q.input.target, q.input.catalogueVersion, () => !off)
      .then((c) => {
        if (!off) setCatalogue(c)
      })
      .catch(() => {})
    return () => {
      off = true
    }
  }, [pinned])
  // One shared timeline: everything derives from the server's start time.
  useEffect(() => {
    if (room.startAt === null || reveal) return
    let frame = 0
    const tick = () => {
      const n = client.serverNow() - room.startAt!
      time(n < 0 ? -1 : Math.min(n, q.durationMs))
      if (n < q.durationMs) frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [room.startAt, q.instanceId, !!reveal])
  useEffect(() => {
    if (started && !grid) input.current?.focus({ preventScroll: true })
  }, [started])

  const ready = () => {
    if (current.current === q.instanceId) setLoaded(q.instanceId)
  }
  // The clock only starts once this player can both see the picture and search for it.
  const prepared = loaded === q.instanceId && (q.input.kind !== 'search' || !!catalogue)
  useEffect(() => {
    if (prepared && !room.mind) lookAhead().catch(() => {})
  }, [prepared, q.instanceId])
  // Also repeats after a reconnect, because the server then asks for readiness again.
  useEffect(() => {
    if (prepared && room.phase === 'preparing' && status === 'online')
      send({ type: 'prepared', ...target, hashes: q.assets.map((a) => a.hash) }).catch(() => {})
  }, [prepared, room.phase, status, q.instanceId])
  const fault = () => {
    send({ type: 'fault', reason: 'decode', ...target }).catch(() => {})
  }
  const answer = async (entry: Pick<SearchEntry, 'id' | 'label'>) => {
    if (busy.current || me.locked || !started || status !== 'online') return
    if (grid && remaining) { say('Pick one picture in each row'); return }
    const typed = input.current?.value
    busy.current = true
    try {
      // Mind Games paces wrong guesses. Waiting here means nobody has to press again.
      const pause = room.mind ? room.mind.you.guessAt - client.serverNow() : 0
      if (pause > 0) { say('One moment…'); await new Promise((ok) => setTimeout(ok, pause + 30)) }
      if (current.current !== target.instanceId) return
      const r = await send({ type: 'guess', selectedId: entry.id, ...(grid ? { links } : {}), ...target })
      if (current.current !== target.instanceId || r.type !== 'ack') return
      if (r.status === 'retry') {
        say(grid ? 'Try again · Check rows and title' : `Try again · ${entry.label}`)
        ping(230)
        input.current?.focus({ preventScroll: true })
      } else {
        ping(880)
        setPoints((r as Partial<Receipt>).points?.total ?? null)
      } // the server's own figure, never an estimate
      if (grid && r.status === 'retry' && input.current?.value === typed) {
        input.current?.select()
      } else if (input.current?.value === typed) {
        type('')
        select(-1)
      } // keep anything typed since
    } catch (e) {
      if (current.current === target.instanceId)
        say(e instanceof AniqError && e.code === 'late' ? 'Just too late' : e instanceof AniqError && e.code === 'cooldown' ? e.message : 'Not sent · Try again')
    } finally {
      busy.current = false
    }
  }
  /** Recomputed against the field's current value, so fast typing can never send an older match. */
  const submit = () => {
    const now = input.current!.value
    if (!now.trim() || !catalogue) return
    const list = now === text ? rows : search(catalogue, now),
      pick = list[now === text ? active : 0]
    if (pick) void answer(pick)
    else say('No match · Keep typing')
  }
  const stage = stageAt(q.stages, Math.max(0, ms)),
    remain = Math.max(0, q.durationMs - Math.max(0, ms)),
    mine = reveal?.outcomes.find((o) => o.playerId === me.id),
    theirs = reveal?.outcomes.find((o) => o.playerId === rival.id)
  const label = {
    correct: 'Correct',
    miss: 'Missed',
    pass: 'Passed',
    timeout: 'Time up',
    skip: 'Skipped',
    forfeit: 'Left',
  }
  const watching = me.eliminated
  return (
    <section
      className={
        'game' +
        (room.reason === 'sudden_death' ? ' sudden' : q.boss ? ' boss' : '') +
        (points !== null || mine?.result === 'correct' ? ' hit' : '')
      }
    >
      <div className="row">
        <small>
          {q.boss ? room.rules.mode === 'mindgames' ? 'The Black Case' : 'Final Boss' : room.reason === 'sudden_death' ? 'Sudden death' : modeName(room.rules.mode)}
          {' · '}{String(q.number).padStart(2, '0')}
          {room.rules.mode === 'speedrun'
            ? ''
            : ` of ${String(Math.max(q.number, room.rules.count)).padStart(2, '0')}`}
        </small>
        <button
          aria-label="Leave match"
          className="circle"
          onClick={() => {
            if (confirm('Leave this match? Your rival wins.')) void leave()
          }}
        >
          <X size={18} />
        </button>
      </div>
      <div className="glass scores">
        <Portrait id={me.avatarId} gear={look(me.id)?.equipped} />
        <div className="ice">
          <strong>YOU</strong> {me.name}
          <Title id={me.avatarId} gear={look(me.id)?.equipped} />
          <b>
            <Count value={me.score} />
          </b>
          <Lives n={me.lives} />
        </div>
        <small>{room.rules.mode === 'mastery' ? 'VS' : lead || (q.number > 1 && Math.abs(gap) <= 50 ? (gap ? 'Close' : 'Tied') : 'VS')}</small>
        <div className="gold">
          {!rival.connected ? (
            'Reconnecting…'
          ) : rival.locked && !reveal ? (
            <span className="locked">✓ Locked</span>
          ) : (
            rival.name
          )}
          <Title id={rival.avatarId} gear={look(rival.id)?.equipped} />
          <b>
            <Count value={rival.score} />
          </b>
          <Lives n={rival.lives} />
        </div>
        <Portrait
          id={rival.avatarId}
          gear={look(rival.id)?.equipped}
          bot={rival.id.startsWith('bot:')}
          legacy
        />
      </div>
      <h1>{reveal ? reveal.answer : grid ? 'Find the same anime in every row' : q.prompt}</h1>
      {ms < 0 && !reveal && <Intro room={room} look={look} />}
      {(points !== null || mine?.result === 'correct') && (
        <strong aria-hidden="true" className="gain" key={q.instanceId}>
          +{mine?.delta ?? points}
        </strong>
      )}
      {reveal?.mind ? <CaseFile key={q.instanceId} mind={reveal.mind} names={new Map(room.players.map((p) => [p.id, p.name]))} self={me.id} />
        : room.mind ? <Investigation key={q.instanceId} room={room} question={q} elapsed={ms} onReady={ready} onFault={fault} />
        : <Picture
        key={q.instanceId}
        question={q}
        picks={reveal?.links ?? links}
        choose={(row, id) => {
          if (me.locked || watching || !started || reveal || busy.current) return
          const next = links.map((x, i) => i === row ? id : x)
          setLinks(next)
          say('')
          if (next.every(Boolean) && remaining && matchMedia('(pointer:fine)').matches) input.current?.focus({ preventScroll: true })
        }}
        frozen={me.locked || watching}
        stage={stage}
        elapsed={Math.max(0, ms)}
        open={ms >= 0 || !!reveal}
        reveal={!!reveal}
        onReady={ready}
        onFault={fault}
      />}
      {reveal ? (
        <>
          <p className="row">
            <b className="ice">
              {mine ? `${label[mine.result]} ${mine.delta >= 0 ? '+' : ''}${mine.delta}` : 'No points'}
            </b>
            <Credit room={room} />
            <b className="gold">
              {rival.name} {(theirs?.delta ?? 0) >= 0 ? '+' : ''}
              {theirs?.delta ?? 0}
            </b>
          </p>
          <p className="note" role="status" style={{ textAlign: 'center' }}>
            {reasons[room.reason ?? ''] ??
              (mine?.result === 'correct'
                ? `${mine.baseAward} picture + ${mine.speedAward} speed · Next up shortly`
                : 'Next up shortly')}
          </p>
        </>
      ) : (
        <>
          <div className={'clock' + (started && remain <= 5000 ? ' urgent' : '')} role="timer">
            <Dial left={remain / q.durationMs} />
            {ms < 0 ? 'Preparing…' : `${(remain / 1000).toFixed(3)}s`}
            <span>
              {room.roundRemainingAtStartMs !== undefined
                ? `${Math.ceil(Math.max(0, room.roundRemainingAtStartMs - Math.max(0, ms)) / 1000)}s total · `
                : ''}
              {room.roundRemainingAtStartMs === undefined && q.stages.length > 1 ? `Clue ${stage + 1}/${q.stages.length} · ` : ''}
              {started && !me.locked && !watching && (
                <b>+{Math.round((q.speedCap * remain) / q.durationMs)} speed</b>
              )}
            </span>
          </div>
          {me.locked || watching ? (
            <div className="glass row waiting" role="status" style={{ padding: 16 }}>
              {watching ? 'You are out' : points !== null ? `✓ Locked · +${points}` : 'Locked in'} · Waiting for{' '}
              {rival.name}
            </div>
          ) : q.input.kind === 'choice' ? (
            <div className="choices">
              {q.input.options.map((o) => (
                <button key={o.id} className="glass" disabled={!started} onClick={() => answer(o)}>
                  {o.label}
                </button>
              ))}
            </div>
          ) : null}
        </>
      )}
      {q.input.kind === 'search' && (
        <div className={reveal || me.locked || watching ? 'away' : 'dock'}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            {!rows.length && !reveal && !me.locked && !room.mind && <ClueTrack room={room} stage={stage} elapsed={ms} lives={me.lives} links={links} />}
            <input
              ref={input}
              role="combobox"
              aria-expanded={rows.length > 0}
              aria-controls="matches"
              aria-autocomplete="list"
              aria-activedescendant={rows.length ? `m${active}` : undefined}
              aria-label={q.prompt}
              tabIndex={reveal || me.locked ? -1 : 0}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              placeholder={grid && remaining ? 'Pick one per row…' : q.input.target === 'anime' ? 'Search anime…' : `Search ${q.input.target}s…`}
              value={text}
              onChange={(e) => {
                type(e.target.value)
                select(-1)
                say('')
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Escape') {
                  type('')
                  select(-1)
                }
                const next = e.key === 'ArrowDown' || (e.key === 'ArrowRight' && e.altKey)
                if ((next || e.key === 'ArrowUp' || (e.key === 'ArrowLeft' && e.altKey)) && rows.length) {
                  e.preventDefault()
                  select((active + (next ? 1 : -1) + rows.length) % rows.length)
                }
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (!e.repeat) submit()
                }
              }}
            />
            <button
              className="primary"
              disabled={!started || (grid && !!remaining)}
              aria-label="Guess"
              onPointerDown={(e) => e.preventDefault()}
            >
              <ArrowRight />
            </button>
            {rows.length > 0 && !reveal && !me.locked && (
              <div
                className="list"
                role="listbox"
                aria-orientation="horizontal"
                id="matches"
                aria-label="Matches"
              >
                {rows.map((a, k) => (
                  <button
                    type="button"
                    role="option"
                    id={`m${k}`}
                    aria-selected={active === k}
                    tabIndex={-1}
                    key={a.id}
                    className={(active === k ? 'selected' : '') + (a.label.length > 50 ? ' long-title' : '')}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => answer(a)}
                  >
                    {a.label}
                    {a.detail && <small>{a.detail}</small>}
                  </button>
                ))}
              </div>
            )}
          </form>
          <div className="row hint">
            <span key={msg} className={msg ? 'retry' : ''} aria-live="polite">
              {msg ||
                (text.trim() && catalogue && !rows.length
                  ? 'No match · Keep typing'
                  : (reasons[room.reason ?? ''] ?? (grid ? remaining ? `Pick row ${links.findIndex(id=>!id)+1} · ${3-remaining}/3` : '3 picked · Unlimited tries' : 'Unlimited guesses')))}
            </span>
            <button
              disabled={!started}
              onClick={() => {
                void send({ type: 'pass', ...target }).catch(() => {})
              }}
            >
              Pass
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
function Lives({ n }: { n: number | undefined }) {
  return n === undefined ? null : (
    <span className="lives" role="img" aria-label={`${n} lives left`}>
      {'♥'.repeat(n)}
      <i>{'♥'.repeat(Math.max(0, 3 - n))}</i>
    </span>
  )
}
function Credit({ room }: { room: Room }) {
  const c = room.reveal!.credits[0]
  if (!c) return null
  return /^https:\/\//.test(c.source) ? (
    <a className="note" style={{ margin: 0 }} href={c.source} target="_blank" rel="noreferrer">
      {c.credit} ↗
    </a>
  ) : (
    <span className="note" style={{ margin: 0 }}>
      {c.credit}
    </span>
  )
}
