import { useState } from 'react'
import type { Progress, QueueStatus } from '../../../packages/contracts/index.ts'
import { modeName } from './modes.ts'
import { ModeIcon } from './ModeIcon.tsx'
import { isPlayMode } from './modes.ts'
import { useLive } from './live.ts'

export type Waiting = Extract<QueueStatus, { status: 'waiting' }>
export function SearchActivity() {
  const { waiting, user } = useLive()
  const rows = waiting?.elsewhere ?? []
  return (
    <div className="activity">
      <p role="status">
        Searching in <b className="ice">{modeName(user.mode)}</b>
        {waiting && waiting.waitingPlayers > 1 && <> · {waiting.waitingPlayers} in queue</>}
      </p>
      {rows.length > 0 ? (
        <>
          <small>Also searching</small>
          {rows.map(({ mode, players }) => (
            <div key={mode} className="row">
              {isPlayMode(mode) && <ModeIcon mode={mode} />}
              <span>
                {modeName(mode)}
                {mode === user.mode && <span className="alias">Different settings</span>}
              </span>
              <b>{players} waiting</b>
            </div>
          ))}
          <p className="note">Your search stays in {modeName(user.mode)}.</p>
        </>
      ) : (
        <p className="note">Waiting for a player with matching settings.</p>
      )}
    </div>
  )
}
export function Genres({ data }: { data: Progress['genres'] }) {
  const [order, set] = useState('played')
  const rows = Object.entries(data)
    .filter(([, x]) => x.answered > 0)
    .sort(
      ([a, x], [b, y]) =>
        (order === 'accuracy'
          ? y.accuracy - x.accuracy
          : order === 'speed'
            ? (x.averageMs ?? Infinity) - (y.averageMs ?? Infinity)
            : 0) ||
        y.answered - x.answered ||
        a.localeCompare(b),
    )
  return (
    <details className="genres">
      <summary>
        Genre stats <span className="nextLevel">{rows.length} tracked</span>
      </summary>
      {!rows.length ? (
        <p>Play a match with genre-tagged pictures to see your breakdown.</p>
      ) : (
        <>
          <div className="row">
            <small>Accuracy</small>
            <select aria-label="Sort genres" value={order} onChange={(e) => set(e.target.value)}>
              <option value="played">Most played</option>
              <option value="accuracy">Best accuracy</option>
              <option value="speed">Fastest average</option>
            </select>
          </div>
          {rows.map(([genre, t]) => (
            <div className="genre" key={genre}>
              <div className="row">
                <b>{genre.replace(/[-_]/g, ' ')}</b>
                <b className="ice">{Math.round(t.accuracy * 100)}%</b>
              </div>
              <div className="meter" aria-hidden="true">
                <div style={{ transform: 'scaleX(' + t.accuracy + ')' }} />
              </div>
              <div className="row">
                <span>
                  {t.correct} / {t.answered} correct
                </span>
                <span>{t.averageMs === null ? '—' : (t.averageMs / 1000).toFixed(3) + 's avg.'}</span>
              </div>
            </div>
          ))}
          <p className="note">A picture can count toward several genres. Times include correct answers only.</p>
        </>
      )}
    </details>
  )
}
