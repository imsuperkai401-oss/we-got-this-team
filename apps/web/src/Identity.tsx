import { Emblem } from './Emblem.tsx'
import type { Equipped, Inventory, Slot, Progress } from '../../../packages/contracts/index.ts'
import { cosmetics, defaultLook } from '../../../packages/rules/progression.ts'
import { enterAgain, client, keepPlayer } from './live.ts'
import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { Check, LockKeyhole } from 'lucide-react'
import { save, useLive } from './live.ts'

const faces = ['you', 'ren', 'face0', 'face1', 'face2', 'face3', 'f0', 'f1', 'f2', 'f3']
const names = ['Frost', 'Ren', 'Iris', 'Ember', 'Kitsune', 'Rose', 'Nova', 'Wave', 'Ink', 'Sol']
const colors = ['#95f4ff', '#ffc399', '#c4afff', '#ff9abb', '#89ffd2', '#ffde82']
const hues = ['Glacier', 'Sunset', 'Violet', 'Sakura', 'Mint', 'Solar']
const titles = ['Moon Chaser', 'Frame Hunter', 'Night Owl', 'Scene Scout', 'Rival', 'Quiet Storm', 'No title']
const frames = ['Halo', 'Orbit', 'Pulse']
const code = (n: number[]) => 'lg-' + n.join('-')
function parse(id: string) {
  const parts = id.split('-').slice(1).map(Number)
  return /^lg-[0-9]-[0-5]-[0-6]-[0-2]$/.test(id) ? parts : [0, 0, 0, 0]
}
export const sky = (id?: string | null) => id ?? 'banner-moonrise'
const label = (id: string | null) => cosmetics.find((c) => c.id === id)?.name
export function Portrait({
  id,
  gear,
  bot = false,
  legacy = false,
}: {
  id: string
  gear?: Equipped
  bot?: boolean
  legacy?: boolean
}) {
  if (bot || !id.startsWith('lg-'))
    return <img className="avatar" alt="" src={bot ? '/bot.webp' : legacy ? '/ren.webp' : '/you.webp'} />
  const [face, hue, , ring] = parse(id)
  return (
    <span
      className={'portrait ring' + ring + ' ' + (gear?.frame ?? '')}
      style={{ '--hue': colors[hue!] } as CSSProperties}
    >
      <img alt="" src={'/' + faces[face!] + '.webp'} />
    </span>
  )
}
export function Title({ id, gear }: { id: string; gear?: Equipped }) {
  if (!id.startsWith('lg-')) return null
  const [, hue, title] = parse(id)
  const name =
    gear?.title && !/^title-\d$/.test(gear.title) ? label(gear.title) : title === 6 ? '' : titles[title!]
  return !name && !gear?.badge ? null : (
    <span className="alias" style={{ color: colors[hue!] }}>
      {gear?.badge && (
        <span title={label(gear.badge)} aria-label={label(gear.badge)}>
          <Emblem id={gear.badge} />
        </span>
      )}
      {name}
    </span>
  )
}
function GearInfo({ item }: { item?: Inventory['items'][number] }) {
  if (!item) return null
  const { rarity, requirement, progress, owned, unlock, name } = item
  return (
    <div className="gear-info" data-rarity={rarity} aria-live="polite" aria-atomic="true">
      <div className="gear-line">
        <strong>{rarity}</strong>
        {owned ? <Check size={13} aria-hidden /> : <LockKeyhole size={13} aria-hidden />}
        {owned ? 'Owned' : 'Preview only'}
      </div>
      {unlock.by !== 'starter' && (
        <div className="gear-goal">
          <span>{requirement}</span>
          <b>{progress.have} / {progress.goal}</b>
          <progress aria-label={name + ' unlock progress'} max={progress.goal} value={progress.have} />
        </div>
      )}
    </div>
  )
}

export function Identity({ done }: { done: () => void }) {
  const { user } = useLive()
  const [look, setLook] = useState(() => parse(user.avatarId)),
    [name, rename] = useState(user.name)
  const [profile, setProfile] = useState<Progress>()
  const [inventory, load] = useState<Inventory>(),
    [gear, equip] = useState<Equipped>(defaultLook),
    [message, say] = useState(''),
    [saving, busy] = useState(false)
  useEffect(() => {
    let off = false
    enterAgain()
      .then(() => {
        client
          .get<Progress>('/api/v1/me/progress')
          .then((p) => {
            if (!off) setProfile(p)
          })
          .catch(() => {})
        return client.get<Inventory>('/api/v1/me/inventory')
      })
      .then((i) => {
        if (!off) {
          load(i)
          equip(i.equipped)
        }
      })
      .catch(() => {
        if (!off) say('Inventory unavailable · basic styles only')
      })
    return () => {
      off = true
    }
  }, [])
  const update = (slot: number, value: number) => setLook((old) => old.map((v, i) => (i === slot ? value : v)))
  const id = code(look)
  const choose = (slot: Slot, value: string | null) => {
    equip((current) => ({ ...current, [slot]: value }))
    if (slot === 'title') update(2, value && /^title-\d$/.test(value) ? Number(value.slice(-1)) : 6)
    if (slot === 'frame') update(3, value && /^frame-\d$/.test(value) ? Number(value.slice(-1)) : 0)
  }
  const itemFor = (value: string | null) => inventory?.items.find((item) => item.id === value)
  const locked = inventory?.items.filter((c) => !c.owned && gear[c.slot] === c.id) ?? []
  async function commit() {
    if (!name.trim() || saving || locked.length || (!inventory && !message)) return
    busy(true)
    try {
      if (inventory) {
        const avatar = 'avatar-' + look[0]
        // Starter choices live in the look, so send those rather than whatever the server held before.
        const starter = {
          ...(!gear.title || /^title-\d$/.test(gear.title) ? { title: look[2] === 6 ? null : 'title-' + look[2] } : {}),
          ...(!gear.frame || /^frame-\d$/.test(gear.frame) ? { frame: 'frame-' + look[3] } : {}),
        }
        await client.post(
          '/api/v1/me/equipped',
          { ...gear, ...starter, ...(inventory.items.some((item) => item.id === avatar && item.owned) ? { avatar } : {}) },
          'PUT',
        )
        await keepPlayer()
      }
      save({ name: name.trim(), avatarId: id })
      done()
    } catch {
      say('Could not save your look. Try again.')
    } finally {
      busy(false)
    }
  }
  function picker(slot: Slot, caption: string, value: string) {
    return (
      <div>
        <label htmlFor={slot + '-picker'}>{caption}</label>
        <select id={slot + '-picker'} aria-label={caption} value={value} onChange={(e) => choose(slot, e.target.value || null)}>
          {(slot === 'title' || slot === 'badge') && <option value="">None</option>}
          {(
            inventory?.items ??
            cosmetics.filter((c) => c.unlock.by === 'starter').map((c) => ({ ...c, owned: true }))
          )
            .filter((c) => c.slot === slot)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {!c.owned ? ' · Preview' : ''}
              </option>
            ))}
        </select>
        <GearInfo item={itemFor(value)} />
      </div>
    )
  }
  const currentTitle =
    gear.title && !/^title-\d$/.test(gear.title) ? gear.title : look[2] === 6 ? '' : 'title-' + look[2]
  return (
    <form
      className="identity"
      aria-busy={saving}
      onSubmit={(e) => {
        e.preventDefault()
        void commit()
      }}
    >
      <div className={'player-card ' + sky(gear.banner)}>
        <Portrait id={id} gear={gear} />
        <div>
          {profile && (
            <small className="card-level">
              Lv. {profile.level.level} · {profile.level.xp} XP
            </small>
          )}
          <strong>{name.trim() || 'Your name'}</strong>
          <Title id={id} gear={gear} />
          {gear.badge && <small>{label(gear.badge)}</small>}
        </div>
      </div>
      <label>
        Player name
        <input
          aria-label="Player name"
          required
          value={name}
          maxLength={12}
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <fieldset className="faces">
        <legend>Portrait</legend>
        {faces.map((f, i) => (
          <button
            key={f}
            type="button"
            aria-label={names[i]}
            aria-pressed={look[0] === i}
            onClick={() => update(0, i)}
          >
            <img alt="" src={'/' + f + '.webp'} />
          </button>
        ))}
      </fieldset>
      <GearInfo item={itemFor('avatar-' + look[0])} />
      <fieldset>
        <legend>Accent</legend>
        {colors.map((h, i) => (
          <button
            key={h}
            aria-label={hues[i]}
            aria-pressed={look[1] === i}
            type="button"
            onClick={() => update(1, i)}
          >
            <span style={{ background: h }}>{look[1] === i && <Check size={16} />}</span>
          </button>
        ))}
      </fieldset>
      <fieldset>
        <legend>Starter frames</legend>
        {frames.map((x, i) => (
          <button
            type="button"
            key={x}
            aria-pressed={look[3] === i && (!gear.frame || /^frame-\d$/.test(gear.frame))}
            onClick={() => choose('frame', 'frame-' + i)}
          >
            {x}
          </button>
        ))}
      </fieldset>
      {inventory && (
        <>
          {picker(
            'frame',
            'All frames',
            gear.frame && /^frame-\d$/.test(gear.frame) ? 'frame-' + look[3] : (gear.frame ?? ''),
          )}
          {(['banner', 'badge'] as const).map((slot) => (
            <details key={slot} className="wardrobe">
              <summary>
                {slot === 'badge' ? 'Badge' : 'Banner'} <b>{label(gear[slot]) ?? 'None'}</b>
              </summary>
              <GearInfo item={itemFor(gear[slot])} />
              <div className={slot + '-grid'}>
                {slot === 'badge' && (
                  <button type="button" aria-pressed={!gear.badge} onClick={() => choose('badge', null)}>
                    None
                  </button>
                )}
                {inventory.items
                  .filter((c) => c.slot === slot)
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      title={c.name + ' · ' + c.rarity}
                      data-rarity={c.rarity}
                      aria-label={c.name + (c.owned ? '' : ' · Preview')}
                      className={slot === 'banner' ? sky(c.id) : ''}
                      aria-pressed={c.id === gear[slot]}
                      onClick={() => choose(slot, c.id)}
                    >
                      {slot === 'banner' ? c.name : <Emblem id={c.id} />}
                      {!c.owned && <LockKeyhole size={11} className="padlock" />}
                    </button>
                  ))}
              </div>
            </details>
          ))}
        </>
      )}
      {picker('title', 'Player title', currentTitle)}
      {locked.length > 0 && inventory && (
        <div className="gear-reset" role="status">
          <span>Unlock {locked.map((item) => item.name).join(', ')} before saving.</span>
          <button type="button" className="glass" onClick={() => {
            for (const item of locked) choose(item.slot, inventory.equipped[item.slot])
          }}>Clear locked previews</button>
        </div>
      )}
      {message && <span role="status">{message}</span>}
      <button
        className="primary"
        disabled={!name.trim() || !!locked.length || saving || (!inventory && !message)}
      >
        <Check />
        Save profile
      </button>
    </form>
  )
}
