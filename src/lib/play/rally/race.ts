import { isArray } from '@src/lib/utils'
export type Track = { title: string; rows: string[] }

export function readTrack(data: unknown): Track | Error {
  if (
    !data ||
    typeof data !== 'object' ||
    !('title' in data) ||
    typeof data.title !== 'string' ||
    !data.title.trim() ||
    !('rows' in data) ||
    !isArray(data.rows) ||
    !data.rows.length ||
    data.rows.length > 64
  ) {
    return new Error('Give the course a title and 1 to 64 rows in game.json.')
  }
  const rows: string[] = []
  for (const row of data.rows) {
    if (
      typeof row !== 'string' ||
      !/^[.X*]{3}$/.test(row) ||
      row.split('*').length !== 2
    )
      return new Error(
        'Check row ' +
          (rows.length + 1) +
          '. Use three lanes with one * coin, X barriers and . for open road.'
      )
    rows.push(row)
  }
  return { title: data.title.trim().slice(0, 42), rows }
}

export type Phase = 'ready' | 'driving' | 'paused' | 'finished' | 'crashed'
export type Race = {
  phase: Phase
  lane: number
  position: number
  distance: number
  passed: number
  coins: number
  lives: number
  flash: number
  bump: number
}

export function startGrid(): Race {
  return {
    phase: 'ready',
    lane: 1,
    position: 1,
    distance: 0,
    passed: 0,
    coins: 0,
    lives: 2,
    flash: 0,
    bump: 0,
  }
}

export type Action = 'left' | 'right' | 'restart' | 'toggle' | 'pause'

export function act(race: Race, action: Action) {
  if (action === 'restart') {
    Object.assign(race, startGrid())
    return
  }
  if (action === 'pause') {
    if (race.phase === 'driving') race.phase = 'paused'
    return
  }
  if (action === 'toggle') {
    if (race.phase === 'finished' || race.phase === 'crashed')
      Object.assign(race, startGrid())
    race.phase = race.phase === 'driving' ? 'paused' : 'driving'
    return
  }
  if (race.phase === 'ready') race.phase = 'driving'
  if (race.phase !== 'driving') return
  race.lane = Math.min(2, Math.max(0, race.lane + (action === 'left' ? -1 : 1)))
}

// One row per two seconds. Check contacts at the exact crossing, including
// when a frame ends partway through a lane change.
export function step(race: Race, track: Track, seconds: number) {
  while (race.phase === 'driving' && seconds > 0) {
    const next = race.passed + 1
    const dt = Math.min(seconds, (next - race.distance) * 2)
    seconds -= dt
    race.distance = Math.min(next, race.distance + dt / 2)
    race.position += Math.max(
      -dt * 5,
      Math.min(dt * 5, race.lane - race.position)
    )
    race.flash = Math.max(0, race.flash - dt)
    race.bump = Math.max(0, race.bump - dt)
    if (race.distance < next) return
    if (race.passed === track.rows.length) {
      race.phase = 'finished'
      return
    }
    const contact = track.rows[race.passed][Math.round(race.position)]
    race.passed++
    if (contact === '*') {
      race.coins++
      race.flash = 0.52
    } else if (contact === 'X') {
      race.lives--
      race.bump = 0.55
      if (race.lives === 0) race.phase = 'crashed'
    }
  }
}
