import { useEffect, useState } from 'react'
import { ChevronDown, Medal } from 'lucide-react'
import type { AnimeIq, MindStats, PlayerStats, Versus } from '../../../packages/contracts/index.ts'
import { client, enterAgain, explain, social, useLive } from './live.ts'
import { modeName } from './modes.ts'

const percent = (v: number | null) => v === null ? '—' : Math.round(100 * v) + '%'
const seconds = (v: number | null) => v === null ? '—' : (v / 1000).toFixed(2) + ' s'

function Knowledge({ iq }: { iq: AnimeIq }) {
  return <div className="iq-plate">
    <div className="iq-top">
      <div data-iq>{iq.value ?? '—'}</div>
      <div>
        <h3>Anime IQ</h3>
        <strong>{iq.provisional ? 'Provisional' : 'Settled'}</strong>
        <div>{iq.value === null ? 'No range yet' : `95% range · ${iq.low}–${iq.high}`}</div>
      </div>
    </div>
    <p>{iq.value === null ? 'Play a match to start estimating your anime knowledge.' : `Based on ${iq.counted} counted ${iq.counted === 1 ? 'answer' : 'answers'} across all opponents. A score of 100 means about half of medium pictures recognised without hints.`}</p>
    <details>
      <summary>{iq.provisional ? 'How to settle your score' : 'How scoring works'} <ChevronDown aria-hidden size={16}/></summary>
      {iq.provisional && iq.needs.map(n => <div className="iq-goal" key={n.text}>
        <div>{n.text} <b>{n.have} / {n.goal}</b></div>
        <progress aria-label={n.text} max={n.goal} value={n.have} />
      </div>)}
      <p>Correct answers on harder pictures carry the most weight. Speed matters a little. Repeats are ignored. Play a variety of shows until the estimate is precise enough to settle.</p>
    </details>
  </div>
}

/** Plain list for testing. Shown once somebody has played the mode. */
function MindFigures({ vs }: { vs: PlayerStats['vs'] }) {
  const [all, set] = useState<MindStats>()
  useEffect(() => { let on = true; client.get<MindStats>('/api/v1/me/mind-games').then(s => on && set(s)).catch(() => {}); return () => { on = false } }, [])
  const m = all?.[vs === 'bot' ? 'bots' : 'people']
  if (!m?.rounds) return null
  const rows: [string, string][] = [
    ['Rounds solved', `${m.correct} / ${m.rounds}`], ['Clues bought', `${m.cluesPurchased}`], ['Points kept', percent(m.pointsRetained)], ['Solved without buying', `${m.correctWithoutPurchases}`],
    ['Private Investigations', `${m.privateSolved} solved of ${m.privateUsed}`], ['Solved with a rival’s clue', `${m.opponentAssisted}`], ['Black Cases solved', `${m.blackCasesSolved} / ${m.blackCases}`], ['Fastest', seconds(m.fastest?.ms ?? null)], ['Best round', percent(m.mostEfficient?.share ?? null)]
  ]
  return <details><summary>Mind Games <ChevronDown size={16} aria-hidden/></summary>{rows.map(([k, v]) => <div className="iq-line" key={k}><span>{k}</span><b>{v}</b></div>)}</details>
}

function Split({ stats }: { stats: PlayerStats }) {
  const { matches: m, answers: a, records, modes, trend } = stats
  if (!m.matches) return <p>No detailed matches against {stats.vs === 'bot' ? 'bots' : 'people'} yet.</p>
  const weeks = trend.points.filter(p => p.answered).reverse()
  return <>
    <dl className="iq-totals">
      <div><dt>Wins</dt><dd>{m.wins} / {m.matches}</dd></div>
      <div><dt>Best win streak</dt><dd>{m.longestWinStreak}</dd></div>
      <div><dt>Accuracy</dt><dd>{percent(a.answered ? a.accuracy : null)}</dd></div>
      <div><dt>Avg. correct</dt><dd>{seconds(a.averageMs)}</dd></div>
    </dl>
    <h4>Accuracy by difficulty</h4>
    {(['easy', 'medium', 'hard'] as const).map(t => {
      const slice = stats.difficulty[t]
      return <div key={t} className="iq-tier">
        <span>{t}</span>
        {slice.answered ? <>
          <div><i style={{ width: percent(slice.accuracy) }} /></div>
          <span>{slice.correct}/{slice.answered}</span>
          <b>{percent(slice.accuracy)}</b>
        </> : <span>No answers</span>}
      </div>
    })}
    {!!records.length && <details open>
      <summary><Medal size={17} aria-hidden/>Personal bests <ChevronDown size={16} aria-hidden/></summary>
      {records.map(r => <div className="iq-line" key={r.kind}>
        <span>{r.label}<span>{modeName(r.mode)}</span></span>
        <b>{r.unit === 'ms' ? seconds(r.value) : r.unit === 'share' ? percent(r.value) : r.value}</b>
      </div>)}
    </details>}
    <details>
      <summary>Game modes <ChevronDown size={16} aria-hidden/></summary>
      {Object.entries(modes).map(([mode, row]) => <div className="iq-line" key={mode}>
        <span>{modeName(mode as keyof typeof modes)}<span>{row.wins} wins in {row.matches} matches</span></span>
        <b>{percent(row.answers.answered ? row.answers.accuracy : null)}<span>accuracy</span></b>
      </div>)}
    </details>
    <MindFigures vs={stats.vs} />
    {!!weeks.length && <details>
      <summary>Weekly accuracy <ChevronDown size={16} aria-hidden/></summary>
      {weeks.map(p => <div className="iq-line" key={p.from}>
        <span>Week of {new Date(p.from).toLocaleDateString(undefined, { day:'numeric', month:'short', timeZone:'UTC' })}<span>{p.answered} answers</span></span>
        <b>{percent(p.accuracy)}<span>{seconds(p.averageMs)} avg.</span></b>
      </div>)}
    </details>}
  </>
}

function Metrics() {
  const [iq, setIq] = useState<AnimeIq>(), [stats, setStats] = useState<PlayerStats>()
  const [vs, choose] = useState<Versus>('human')
  const [iqError, failIq] = useState(''), [error, fail] = useState(''), [attempt, retry] = useState(0)
  useEffect(() => {
    let current = true
    failIq('')
    enterAgain().then(() => social.iq()).then(v => current && setIq(v)).catch(e => current && failIq(explain(e)))
    return () => { current = false }
  }, [attempt])
  useEffect(() => {
    let current = true
    fail('')
    enterAgain().then(() => social.stats({vs, trend:'week'})).then(v => current && setStats(v)).catch(e => current && fail(explain(e)))
    return () => { current = false }
  }, [vs, attempt])
  return <section className="iq-stats" tabIndex={-1} id="iq">
    {iq ? <Knowledge iq={iq}/> : !iqError && <p role="status">Loading Anime IQ…</p>}
    <h3>By opponent</h3>
    <div className="segments" role="group" aria-label="Opponents">
      {(['human','bot'] as const).map(v => <button key={v} aria-pressed={v === vs} onClick={() => choose(v)}>{v === 'human' ? 'People' : 'Bots'}</button>)}
    </div>
    {stats?.vs === vs ? <Split stats={stats}/> : !error && <p role="status">Loading matches…</p>}
    {(iqError || error) && <div role="alert">{iqError || error} <button className="glass" onClick={() => retry(n=>n+1)}>Retry</button></div>}
  </section>
}

export function StatsMore() {
  const { account } = useLive()
  return <Metrics key={account?.playerId ?? 'guest'}/>
}
