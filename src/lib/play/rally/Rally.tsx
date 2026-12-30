import { useEffect, useRef, useState } from 'react'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import {
  act,
  startGrid,
  step,
  type Action,
  type Track,
} from '@src/lib/play/rally/race'
import { createRoad, type loadCar } from '@src/lib/play/rally/road'
import styles from './Play.module.css'

type Car = Exclude<Awaited<ReturnType<typeof loadCar>>, Error>

const controls = new Map<string, Action>([
  ['ArrowLeft', 'left'],
  ['a', 'left'],
  ['ArrowRight', 'right'],
  ['d', 'right'],
  [' ', 'toggle'],
  ['r', 'restart'],
  ['Escape', 'pause'],
])
const labels = {
  ready: 'Start race',
  driving: 'Pause',
  paused: 'Resume',
  crashed: 'Try again',
  finished: 'Race again',
}

export default function Rally({ car, track }: { car: Car; track: Track }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const race = useRef(startGrid())
  const requestDraw = useRef<() => void>(() => {})
  const [hud, show] = useState(startGrid)
  const [error, setError] = useState('')
  function send(action: Action) {
    act(race.current, action)
    show({ ...race.current })
    requestDraw.current()
  }
  function drive(action: Action) {
    surface.current?.focus({ preventScroll: true })
    send(action)
  }
  useEffect(() => {
    const target = canvas.current
    if (!target) return
    let road: ReturnType<typeof createRoad>
    try {
      road = createRoad(target, car.car, track)
    } catch {
      setError('Play needs WebGL 2 to draw this course.')
      return
    }
    let id = 0
    let last = 0
    function schedule() {
      if (!id) id = requestAnimationFrame(frame)
    }
    function frame(now: number) {
      id = 0
      const r = race.current
      const dt = last ? Math.min(0.09, (now - last) / 1000) : 0
      const previous = r.phase
      const passed = r.passed
      const flash = !!(r.flash || r.bump)
      if (previous === 'driving') {
        step(r, track, dt)
        if (
          previous !== r.phase ||
          passed !== r.passed ||
          flash !== !!(r.flash || r.bump)
        )
          show({ ...r })
      }
      road.draw(r)
      last = r.phase === 'driving' ? now : 0
      if (last) schedule()
    }
    const pause = () => send('pause')
    window.addEventListener('blur', pause)
    document.addEventListener('visibilitychange', pause)
    requestDraw.current = schedule
    schedule()
    return () => {
      requestDraw.current = () => {}
      cancelAnimationFrame(id)
      window.removeEventListener('blur', pause)
      document.removeEventListener('visibilitychange', pause)
      road.dispose()
    }
  }, [car, track])
  if (error) return <p role="alert">{error}</p>
  const over = hud.phase === 'crashed' || hud.phase === 'finished'
  return (
    <>
      <AreaMenu>
        <button
          type="button"
          className={styles.restart}
          title="Restart race (R)"
          onClick={() => drive('restart')}
        >
          ↻ Restart
        </button>
      </AreaMenu>
      <div
        className={styles.game}
        tabIndex={-1}
        role="application"
        aria-label="Rally. Steer with left and right or A and D. Space to start or pause. R to restart."
        ref={surface}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) send('pause')
        }}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return
          const action = controls.get(e.key)
          if (
            !action ||
            (e.key === ' ' && e.target instanceof HTMLButtonElement)
          )
            return
          e.preventDefault()
          e.stopPropagation()
          if (!e.repeat) drive(action)
        }}
      >
        <div className={styles.world}>
          <div className={styles.sun} />
          <canvas
            ref={canvas}
            aria-label="Race track"
            onPointerDown={() => surface.current?.focus()}
          />
          <div className={styles.hud}>
            <div>
              <small>POCKET RALLY</small>
              <h2>{track.title}</h2>
            </div>
            <div className={styles.stats}>
              <div
                aria-label={hud.coins + ' of ' + track.rows.length + ' coins'}
              >
                <span className={styles.coin}>◆</span> {hud.coins}
                <b> / {track.rows.length}</b>
              </div>
              <div
                aria-label={hud.lives === 1 ? '1 life' : hud.lives + ' lives'}
                className={styles.hearts}
              >
                {'♥'.repeat(hud.lives)}
                <b>{'♡'.repeat(2 - hud.lives)}</b>
              </div>
            </div>
          </div>
          <div
            className={styles.progress}
            aria-label={'Row ' + hud.passed + ' of ' + track.rows.length}
            role="status"
          >
            {track.rows.map((_, i) => (
              <span key={i} data-passed={i < hud.passed} />
            ))}
          </div>
          {hud.phase === 'driving' && !!(hud.flash || hud.bump) && (
            <strong className={styles.pop} key={hud.passed}>
              {hud.bump ? '−1 ♥' : '+1 ◆'}
            </strong>
          )}
          {(over || hud.phase === 'paused') && (
            <div className={styles.end} role="status">
              <small>{track.title}</small>
              <strong>
                {hud.phase === 'crashed'
                  ? 'Crashed!'
                  : hud.phase === 'finished'
                    ? hud.coins === track.rows.length
                      ? 'Perfect run!'
                      : 'Finish line!'
                    : 'Paused'}
              </strong>
              <span>
                {hud.coins} of {track.rows.length} coins collected
              </span>
            </div>
          )}
          {hud.phase === 'ready' && (
            <div className={styles.hint}>
              Collect the gold. Dodge the barriers.
            </div>
          )}
        </div>
        <div className={styles.controls}>
          <button
            type="button"
            aria-label="Steer left"
            disabled={over || hud.phase === 'paused'}
            onClick={() => drive('left')}
          >
            ← <span>Left</span>
          </button>
          <button
            type="button"
            className={styles.go}
            onClick={() => drive('toggle')}
          >
            {labels[hud.phase]} <kbd>Space</kbd>
          </button>
          <button
            type="button"
            aria-label="Steer right"
            disabled={over || hud.phase === 'paused'}
            onClick={() => drive('right')}
          >
            <span>Right</span> →
          </button>
        </div>
      </div>
    </>
  )
}
