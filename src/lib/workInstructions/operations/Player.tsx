import { CustomIcon } from '@src/components/CustomIcon'
import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import {
  duration,
  frames,
  loopAt,
} from '@src/lib/workInstructions/operations/motion'
import {
  operationStage,
  originalView,
  type Setup,
  type View,
} from '@src/lib/workInstructions/operations/scene'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n))

export function Player({
  model,
  setup,
  dark,
  view,
  changeView,
  disabled,
}: {
  model: SolidModel
  setup: Setup
  dark: boolean
  view: View
  changeView: (v: View) => void
  disabled: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<ReturnType<typeof operationStage> | undefined>(undefined)
  const [error, fail] = useState(false)
  const [playing, play] = useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
  const [time, setTime] = useState(playing ? 0 : duration)
  const clock = useRef(time)
  const [speed, setSpeed] = useState(1)
  const drag = useRef<
    { id: number; x: number; y: number; view: View } | undefined
  >(undefined)
  const [size, resize] = useState([1, 1])
  const cue = loopAt(time)
  const inspecting = setup.op.step.kind === 'inspect'
  const positioned = setup.travel === 0 || cue.distance <= 0
  const seek = useCallback((seconds: number) => {
    clock.current = seconds
    setTime(seconds)
  }, [])
  useLayoutEffect(() => {
    const target = canvas.current
    if (!target) {
      return
    }
    try {
      stage.current = operationStage(target, model)
    } catch {
      fail(true)
      return
    }
    const watch = new ResizeObserver(() => {
      const ratio = Math.min(
        2,
        window.devicePixelRatio,
        2400 / Math.max(1, target.clientWidth, target.clientHeight)
      )
      resize([
        Math.round(target.clientWidth * ratio),
        Math.round(target.clientHeight * ratio),
      ])
    })
    watch.observe(target)
    const lost = () => fail(true)
    target.addEventListener('webglcontextlost', lost)
    return () => {
      target.removeEventListener('webglcontextlost', lost)
      watch.disconnect()
      stage.current?.dispose()
      stage.current = undefined
    }
  }, [model])
  useEffect(() => {
    if (!playing || disabled || error) {
      return
    }
    let animation = 0
    const from = clock.current
    const start = performance.now()
    function tick(now: number) {
      seek((from + (Math.max(0, now - start) * speed) / 1000) % duration)
      animation = requestAnimationFrame(tick)
    }
    animation = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(animation)
  }, [playing, speed, disabled, error, seek])
  useLayoutEffect(() => {
    if (!stage.current || error || !size[0] || !size[1]) {
      return
    }
    try {
      stage.current.size(size[0], size[1])
      stage.current.render(setup, time, view, dark)
    } catch {
      fail(true)
    }
  }, [size, setup, time, view, dark, error])
  const freeze = () => {
    play(false)
    return view
  }
  function zoom(scale: number) {
    changeView({ ...view, zoom: clamp(view.zoom * scale, 0.45, 5) })
  }
  const last = frames * 2
  return (
    <div className="wo-player">
      <div className="wo-view">
        <canvas
          ref={canvas}
          aria-label="Operation view"
          className="wo-canvas"
          onPointerDown={(event) => {
            if (event.button !== 0 || disabled) {
              return
            }
            drag.current = {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              view: freeze(),
            }
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => {
            const p = drag.current
            if (!p || p.id !== event.pointerId) {
              return
            }
            changeView({
              ...p.view,
              yaw: p.view.yaw - (event.clientX - p.x) * 0.42,
              pitch: clamp(
                p.view.pitch + (event.clientY - p.y) * 0.36,
                -104,
                77
              ),
            })
          }}
          onLostPointerCapture={() => {
            drag.current = undefined
          }}
          onWheel={(e) => {
            if (!disabled) {
              zoom(e.deltaY > 0 ? 0.9 : 1.11)
            }
          }}
          onDoubleClick={() => changeView(originalView)}
        />
        {error ? (
          <p className="wo-error" role="alert">
            3D preview unavailable. Check WebGL and reopen this operation.
          </p>
        ) : (
          <>
            <div className="wo-chip">
              <span style={{ background: setup.op.moving }} />
              {inspecting
                ? 'Inspect'
                : setup.travel === 0
                  ? 'In position'
                  : positioned
                    ? 'Seated'
                    : 'Approach'}
            </div>
            <div className="wo-tools">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => zoom(1 / 1.2)}
              >
                −
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => zoom(1.2)}
              >
                +
              </button>
              <button
                type="button"
                aria-label="Fit operation"
                title="Fit operation"
                onClick={() => changeView(originalView)}
              >
                <CustomIcon name="viewFrame" aria-hidden="true" />
              </button>
            </div>
            <div className="wo-legend">
              <span>
                <i style={{ background: setup.op.moving }} />
                {inspecting ? 'Inspect' : 'Moving'} · {setup.active.size}
              </span>
              {setup.fixed.size > 0 && (
                <span>
                  <i style={{ background: setup.op.fixed }} />
                  Mating · {setup.fixed.size}
                </span>
              )}
            </div>
          </>
        )}
      </div>
      <div className="wo-timeline">
        <button
          type="button"
          className="wi-primary"
          disabled={disabled || error}
          aria-label={playing ? 'Pause motion' : 'Play motion'}
          onClick={() => play(!playing)}
        >
          {playing ? (
            <span className="wo-pause" />
          ) : (
            <CustomIcon name="play" aria-hidden="true" />
          )}
        </button>
        <span className="wo-counter">
          {time.toFixed(2)} / {duration.toFixed(2)} s
        </span>
        <input
          type="range"
          aria-label="Motion position"
          aria-valuetext={`${time.toFixed(2)} seconds`}
          min={0}
          max={last}
          step="1"
          value={Math.round((time * last) / duration)}
          onChange={(e) => {
            play(false)
            seek((Number(e.target.value) * duration) / last)
          }}
        />
        <select
          aria-label="Playback speed"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
        >
          {[0.25, 0.5, 1, 1.5, 2].map((x) => (
            <option value={x} key={x}>
              {x}×
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={view.orbit}
          onClick={() => {
            const sign = view.orbit ? 1 : -1
            changeView({
              ...view,
              orbit: !view.orbit,
              yaw: view.yaw + sign * (cue.yaw + 146),
              pitch: view.pitch + sign * (cue.pitch - 16),
            })
          }}
        >
          <CustomIcon name="rotate" aria-hidden="true" />
          Orbit
        </button>
      </div>
    </div>
  )
}
