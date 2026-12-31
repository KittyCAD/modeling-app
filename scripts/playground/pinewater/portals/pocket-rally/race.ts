export const levels = ['Easy', 'Normal', 'Hard'] as const
export type Level = typeof levels[number]
export type Track = { title: string; rows: string[]; level?: Level }

const settings = {
  Easy:   { pace: 1.25, stay: .42, walls: [0,0,0,0,0,1,1,1,1,1,1] },
  Normal: { pace: 1,    stay: .22, walls: [0,1,1,1,1,1,1,1,2,2,2] },
  Hard:   { pace: .78,  stay: .08, walls: [1,1,1,2,2,2,2,2,2,2,2] },
}

export function generateRows(level: Level, previous: string[]) {
  const { stay, walls } = settings[level]
  const pool = [...walls]
  const rows = ['.*.']
  let lane = 1
  let held = false
  while (pool.length) {
    // Even on Hard the ideal line never needs a two-lane jump.
    held = !held && Math.random() < stay
    if (!held) lane = lane === 1 ? (Math.random() < .5 ? 0 : 2) : 1
    const count = pool.splice(Math.floor(Math.random() * pool.length), 1)[0]
    const row = ['.', '.', '.']
    row[lane] = '*'
    const side = Math.random() < .5 ? 1 : 2
    if (count) row[(lane + side) % 3] = 'X'
    if (count === 2) row[(lane + 3 - side) % 3] = 'X'
    rows.push(row.join(''))
  }
  if (rows.join('/') === previous.join('/')) return rows.map(row => row.split('').reverse().join(''))
  return rows
}

export function readTrack(data: unknown): Track | Error {
  if (
    !data ||
    typeof data !== 'object' ||
    !('title' in data) ||
    typeof data.title !== 'string' ||
    !data.title.trim() ||
    !('rows' in data) ||
    !Array.isArray(data.rows) ||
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
  crossingLane: number
  coins: number
  lives: number
  flash: number
  bump: number
  turbo: boolean
  boosted: boolean
  streak: number
  score: number
  award: number
  steer: number
}

export function startGrid(): Race {
  return {
    phase: 'ready',
    lane: 1,
    position: 1,
    distance: 0,
    passed: 0,
    crossingLane: -1,
    coins: 0,
    lives: 2,
    flash: 0,
    bump: 0,
    turbo: false,
    boosted: false,
    streak: 0,
    score: 0,
    award: 0,
    steer: 0,
  }
}

export type Action = 'left' | 'right' | 'restart' | 'toggle' | 'pause' | 'turbo'

export function act(race: Race, action: Action) {
  if (action === 'turbo') {
    if (race.phase === 'ready' || race.phase === 'driving') {
      race.turbo = !race.turbo
      if (!race.turbo || race.distance === race.passed) race.boosted = race.turbo
    }
    return
  }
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

// Check contacts at the exact crossing, including
// when a frame ends partway through a lane change.
export function step(race: Race, track: Track, seconds: number) {
  while (race.phase === 'driving' && seconds > 0) {
    const next = race.passed + 1
    const duration = (1.65 - 0.045 * Math.min(11, race.passed)) * settings[track.level ?? 'Normal'].pace * (race.turbo ? 0.62 : 1)
    const dt = Math.min(seconds, (next - race.distance) * duration)
    seconds -= dt
    race.distance = Math.min(next, race.distance + dt / duration)
    const delta = race.lane - race.position
    race.steer += (Math.max(-1, Math.min(1, delta * 3)) - race.steer) * (1 - Math.exp(-18 * dt))
    const linear = Math.max(0, (Math.abs(delta) - 0.4) / 6)
    race.position += Math.sign(delta) * 6 * Math.min(dt, linear)
    if (dt > linear) race.position += (race.lane - race.position) * (1 - Math.exp(-15 * (dt - linear)))
    race.flash = Math.max(0, race.flash - dt)
    race.bump = Math.max(0, race.bump - dt)
    if (race.distance < next) return
    if (race.passed === track.rows.length) {
      race.phase = 'finished'
      return
    }
    race.crossingLane = Math.round(race.position)
    const contact = track.rows[race.passed][race.crossingLane]
    race.passed++
    race.award = 0
    if (contact !== '*') race.streak = 0
    if (contact === '*') {
      race.coins++
      race.streak++
      race.award = 100 * Math.min(5, race.streak) * (race.boosted ? 2 : 1)
      race.score += race.award
      race.flash = 0.52
    } else if (contact === 'X') {
      race.lives--
      race.bump = 0.55
      if (race.lives === 0) race.phase = 'crashed'
    }
    race.boosted = race.turbo
  }
}
