import { Genres } from './Discovery.tsx'
import { Emblem } from './Emblem.tsx'
import { useEffect, useState, useRef } from 'react'
import { matchStats } from '../../../packages/client/events.ts'
import type {
  Progress,
  History,
  MatchSummary,
  MatchBreakdown,
  MatchReview,
  Rewards,
  LiveMatch,
  Room,
} from '../../../packages/contracts/index.ts'
import { ChevronDown } from 'lucide-react'
import { client, enterAgain, social } from './live.ts'
import { modeName } from './modes.ts'
import { Portrait, Title, sky } from './Identity.tsx'

export function Count({ value, initial = value }: { value: number; initial?: number }) {
  const [n, set] = useState(initial),
    last = useRef(initial)
  useEffect(() => {
    const start = performance.now(),
      from = last.current
    let f = 0
    function run(t: number) {
      const p = matchMedia('(prefers-reduced-motion:reduce)').matches ? 1 : Math.min(1, (t - start) / 480)
      last.current = Math.round(value + (from - value) * (1 - p) ** 3)
      set(last.current)
      if (p < 1) f = requestAnimationFrame(run)
    }
    run(start)
    return () => cancelAnimationFrame(f)
  }, [value])
  return <span>{n}</span>
}
export function Dial({ left }: { left: number }) {
  return (
    <svg
      className="dial"
      viewBox="0 0 48 48"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
    >
      <circle cx="23" cy="23" r="18" opacity=".2" />
      <circle
        cx="23"
        cy="23"
        r="18"
        transform="rotate(-90 23 23)"
        pathLength="100"
        strokeDasharray={left * 100 + ' 100'}
      />
      <path d="M30 31l14 14" />
      <path fill="#ffd3ae" stroke="none" d="M10 23Q23 8 36 23Q23 38 10 23" />
      <circle cx="23" cy="23" r="5" stroke="none" fill="#061a31" />
      <circle cx="25" cy="21" r="1.6" fill="white" stroke="none" />
    </svg>
  )
}
export function useLooks(room: Room) {
  const [live, set] = useState<LiveMatch>()
  useEffect(() => {
    let off = false
    client
      .get<LiveMatch>('/api/v1/match/live')
      .then((l) => {
        if (!off && l.code === room.code && l.matchId === room.matchId) set(l)
      })
      .catch(() => {})
    return () => {
      off = true
    }
  }, [room.matchId, room.code, room.players.length])
  return (id: string) =>
    live?.code === room.code && live.matchId === room.matchId
      ? live?.players.find((p) => p.id === id)
      : undefined
}
export function Intro({ room, look }: { room: Room; look: ReturnType<typeof useLooks> }) {
  const [tick, set] = useState('')
  useEffect(() => {
    if (room.startAt === null) return
    const update = () => set((Math.max(0, room.startAt! - client.serverNow()) / 1000).toFixed(1))
    update()
    const timer = setInterval(update, 50)
    return () => clearInterval(timer)
  }, [room.startAt])
  const q = room.question!,
    sudden = room.reason === 'sudden_death'
  return (
    <div className="intro">
      {(q.number === 1 || q.boss || sudden) && (
        <>
          <small>{sudden ? 'Sudden death' : q.boss ? 'Final Boss' : 'Rival found'}</small>
          <div className="versus">
            {[...room.players]
              .sort((a, b) => Number(b.id === client.selfId) - Number(a.id === client.selfId))
              .map((p) => {
                const l = look(p.id)
                return (
                  <div key={p.id} className={'player-card ' + sky(l?.equipped.banner)}>
                    <Portrait
                      id={p.avatarId}
                      gear={l?.equipped}
                      bot={p.id.startsWith('bot:')}
                      legacy={p.id !== client.selfId}
                    />
                    <div>
                      {l && <small>Lv. {l.level}</small>}
                      <strong>{p.name}</strong>
                      <Title id={p.avatarId} gear={l?.equipped} />
                    </div>
                  </div>
                )
              })}
            <em>VS</em>
          </div>
        </>
      )}
      <b role="timer">{room.startAt === null ? 'Syncing pictures…' : 'Starts in ' + tick + 's'}</b>
    </div>
  )
}
const seconds = (ms: number | null) => (ms === null ? '—' : (ms / 1000).toFixed(3) + 's')
const signed = (v: number) => (v > 0 ? '+' : '') + v
const pct = (n: number) => Math.round(100 * n) + '%'
function Metrics({ items }: { items: [string, string | number][] }) {
  return (
    <dl className="metrics">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
export function Breakdown({ review, id }: { review: MatchReview; id: string }) {
  const s = matchStats(review).find((x) => x.playerId === id)
  return s && s.answered ? (
    <Metrics
      items={[
        [`Accuracy · ${s.correct}/${s.answered}`, pct(s.accuracy)],
        ['Avg. correct', seconds(s.averageMs)],
        ['Fastest correct', seconds(s.fastestMs)],
        ['Speed points', signed(s.speedPoints)],
      ]}
    />
  ) : null
}
export function Prize({ id }: { id: string }) {
  const [gift, set] = useState<Rewards>()
  useEffect(() => {
    let off = false
    client
      .get<Rewards>('/api/v1/matches/' + id + '/rewards')
      .then((r) => {
        if (!off && r.matchId === id) set(r)
      })
      .catch(() => {})
    return () => {
      off = true
    }
  }, [id])
  if (!gift || gift.matchId !== id || gift.result === 'void') return null
  return (
    <details className="prize">
      <summary>
        Lv. {gift.after.level} · +{gift.xp} XP {gift.unlocked.length > 0 && '· New gear'}
      </summary>
      {gift.lines.map((l, i) => (
        <div key={i} className="row">
          {l.label}
          <b>+{l.xp}</b>
        </div>
      ))}
      {gift.achievements.map((a) => (
        <p key={a.id}>
          <Emblem id={a.id} /> Achieved · {a.name}
        </p>
      ))}
      {gift.unlocked.map((a) => (
        <p key={a.id}>
          Unlocked · {a.name} ({a.slot})
        </p>
      ))}
    </details>
  )
}
export function Review({ review, id }: { review: MatchReview; id: string }) {
  return (
    <div className="review review-list">
      <h3>Picture review</h3>
      {review.questions.map(({ question: q, answer, outcomes, explanation, credits, links, mind }) => {
        const solved = mind ? mind.pictures.map(p => p.asset) : links ? q.assets.filter(a => links.includes(a.id)) : q.assets
        const o = outcomes.find((v) => v.playerId === id)
        return (
          <details key={q.instanceId}>
            <summary>
              <span role="img" className="round-index" aria-label={`Round ${q.number}`}>{String(q.number).padStart(2, "0")}</span>
              <img loading="lazy" src={solved.at(-1)?.url} alt="" />
              <span>
                {answer}
                <span>
                  {o?.result === 'correct'
                    ? seconds(o.elapsedMs) + ' · ' + signed(o.speedAward) + ' speed'
                    : o?.result}
                </span>
              </span>
              <b className={o?.result === 'correct' ? 'ice' : 'gold'}>{o && signed(o.delta)}</b>
            </summary>
            {solved.map((a) => (
              <img key={a.id} loading="lazy" src={a.url} alt={answer} />
            ))}
            <p>{explanation}</p>
            {credits.map((c) => (
              <p key={c.assetId} className="note">
                {c.credit}
              </p>
            ))}
          </details>
        )
      })}
    </div>
  )
}
const size = 20
type Entry = History['matches'][number] | MatchSummary
type Page = { matches: Entry[]; next: string | number | null }
async function pageOfHistory(cursor?: string | number): Promise<Page> {
  if (typeof cursor !== 'number') {
    const page = await social.matches({ limit: size, cursor })
    if (cursor || page.matches.length) return page
  }
  // Older saves can contain history rows without any detailed matches.
  const { matches } = await client.get<History>(
    '/api/v1/me/history?limit=' + (size + 1) + (cursor === undefined ? '' : '&before=' + cursor),
  )
  return { matches: matches.slice(0, size), next: matches.length > size ? matches[size - 1]!.finishedAt : null }
}

function MatchDetails({ match: g, playerId }: { match: Entry; playerId: string }) {
  const [detail, setDetail] = useState<MatchBreakdown>()
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)
  const archived = !('detail' in g) || !g.detail
  useEffect(() => {
    if (archived) return
    let gone = false
    social.breakdown(g.matchId).then(d => { if (!gone) setDetail(d) })
      .catch(() => { if (!gone) setError(true) })
    return () => { gone = true }
  }, [g.matchId, archived, attempt])
  return <div className="duel-detail">
    <Metrics items={[
      ['Correct', g.correct + ' / ' + g.answered],
      ['Fastest correct', seconds(g.fastestMs)],
      ['Avg. correct', seconds(g.averageMs)],
      ['Speed points', 'speedPoints' in g && g.speedPoints !== null ? signed(g.speedPoints) : '—'],
    ]} />
    {archived ? <p className="note">Only the summary is available for this match.</p>
      : error ? <button className="glass" onClick={() => { setError(false); retry(n => n + 1) }}>Retry breakdown</button>
      : !detail ? <p role="status">Loading breakdown…</p>
      : <>
        {detail.rewards && <div className="duel-xp">Match rewards <strong>+{detail.rewards.xp} XP</strong></div>}
        {([['Difficulty', detail.difficulty], ['Genre', detail.genres]] as const).map(([title, entries]) =>
          Object.keys(entries).length > 0 && <div className="duel-slices" key={title}>
            <div><span>{title}</span><span>Correct</span><span>Unaided</span></div>
            {Object.entries(entries).map(([name, x]) => <div key={name}>
              <span>{name.replaceAll('-', ' ')}</span><span>{x.correct}/{x.answered}</span><span>{x.unaided}</span>
            </div>)}
          </div>)}
        {detail.review && detail.review.questions.length > 0 && <Review review={detail.review} id={playerId} />}
      </>}
  </div>
}

function MatchRow({ match: g, playerId }: { match: Entry; playerId: string }) {
  const [open, toggle] = useState(false)
  const date = new Date(g.finishedAt)
  return <div className="duel-log">
    <button className="row item history-entry" aria-expanded={open} onClick={() => toggle(!open)}>
      <span>
        {g.rival?.name ?? 'Rival'}
        <time dateTime={date.toISOString()}>{date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</time>
        <span className="alias">
          {modeName(g.mode)} · {g.result} · {'xp' in g ? g.xp + ' XP' : g.vs === 'bot' ? 'Bot' : 'Player'}
        </span>
      </span>
      <b className={g.result === 'win' ? 'ice' : g.result === 'loss' ? 'gold' : ''}>
        {g.score} {g.rival && ' / ' + g.rival.score}
      </b>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <MatchDetails match={g} playerId={playerId} />}
  </div>
}

function Challenges({ group, label }: { group: Progress['weekly'] | Progress['daily']; label: string }) {
  const reset = new Date(group.resetsAt)
  const complete = group.challenges.filter(c => c.done).length
  return <details className="challenge-set">
    <summary>{label} challenges <span>{complete}/{group.challenges.length}</span></summary>
    <time dateTime={reset.toISOString()}>Resets {reset.toLocaleString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
    })}</time>
    {group.challenges.map(c => <div key={c.id} className="challenge-line">
      <strong>{c.name}</strong><span className="gold">{c.xp} XP</span>
      <progress aria-label={c.name} max={c.goal} value={c.progress} />
      <span className="ice">{c.done ? 'Complete' : c.progress + ' / ' + c.goal}</span>
    </div>)}
  </details>
}
export function RecordPage() {
  const [cursor, updateCursor] = useState<Page['next']>(null),
    [loading, wait] = useState(false),
    [pageError, error] = useState(false)
  async function older() {
    if (loading) return
    wait(true)
    error(false)
    try {
      const page = await pageOfHistory(cursor ?? undefined)
      const seen = new Set(history?.matches.map((m) => m.matchId))
      load({ matches: [...(history?.matches ?? []), ...page.matches.filter(m => !seen.has(m.matchId))] })
      updateCursor(page.next)
    } catch {
      error(true)
    } finally {
      wait(false)
    }
  }
  const [data, set] = useState<Progress>(),
    [history, load] = useState<Pick<Page, 'matches'>>(),
    [failed, fail] = useState(false)
  useEffect(() => {
    let off = false
    enterAgain()
      .then(() =>
        Promise.all([
          client.get<Progress>('/api/v1/me/progress').then((x) => !off && set(x)),
          pageOfHistory()
            .then((x) => {
              if (!off) {
                load(x)
                updateCursor(x.next)
              }
            })
            .catch(() => {
              if (!off) error(true)
            }),
        ]),
      )
      .catch(() => !off && fail(true))
    return () => {
      off = true
    }
  }, [])
  if (!data)
    return <p role="status">{failed ? 'Record unavailable. Reopen Stats to retry.' : 'Syncing record…'}</p>
  const { level: l, answers: a, record: r } = data
  return (
    <>
      <h3>
        Level {l.level} <span className="ice">· {l.xp} XP</span>{' '}
        <small className="nextLevel">
          {l.into} / {l.needed}
        </small>
      </h3>
      <progress aria-label="Next level" max={l.needed} value={l.into} />
      <Metrics
        items={[
          ['Matches', r.played],
          ['Wins / Losses / Draws', r.wins + ' / ' + r.losses + ' / ' + r.draws],
          ['Accuracy', a.answered ? pct(a.accuracy) : '—'],
          ['Best streak', a.bestStreak],
          ['Fastest correct', seconds(a.fastestMs)],
          ['Avg. correct', seconds(a.averageMs)],
        ]}
      />
      <Genres data={data.genres} />
      <h3 id="goals" tabIndex={-1}>Challenges</h3>
      <Challenges group={data.daily} label="Daily" />
      <Challenges group={data.weekly} label="Weekly" />
      <details>
        <summary>
          Achievements · {data.achievements.filter((c) => c.earnedAt !== null).length}/
          {data.achievements.length}
        </summary>
        {data.achievements.map((c) => (
          <p key={c.id} className={'feat ' + (c.earnedAt !== null ? 'earned' : '')}>
            <Emblem id={c.id} />
            <span>
              <b className={c.earnedAt !== null ? 'gold' : ''}>
                {c.name} · {c.progress}/{c.goal}
              </b>
              <br />
              {c.about}
            </span>
          </p>
        ))}
      </details>
      <h3 id="matches" tabIndex={-1}>Match history</h3>
      {!history ? (
        pageError ? null : (
          <p>Loading…</p>
        )
      ) : !history.matches.length ? (
        <p>Finish a duel to start your history.</p>
      ) : (
        history.matches.map((g) => (
          <MatchRow key={g.matchId} match={g} playerId={data.playerId} />
        ))
      )}
      {pageError && <p role="alert">Couldn’t load matches. Try again.</p>}
      {(cursor !== null || pageError) && (
        <button className="glass older" onClick={older} disabled={loading}>
          {loading ? 'Loading…' : pageError ? 'Retry history' : 'Load older matches'}
        </button>
      )}
    </>
  )
}
