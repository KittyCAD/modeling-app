import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { makeDrawing } from '@src/lib/workInstructions/drawing'
import { gifWriter } from '@src/lib/workInstructions/gif'
import {
  defaults,
  type Motion,
  motionItems,
  motions,
  type Options,
  type View,
  views,
} from '@src/lib/workInstructions/motion'
import {
  boltedKcl,
  isBolted,
} from '@src/lib/workInstructions/operations/bolted'
import {
  type Approach,
  approaches,
  download,
  fileBase,
  type Plan,
  readable,
  type Step,
} from '@src/lib/workInstructions/sequence'
import { valveKcl } from '@src/lib/workInstructions/valve'
import { useEffect, useMemo, useRef, useState } from 'react'
import '@src/lib/workInstructions/animation.css'

const width = 1153,
  height = 625
const seconds: Record<Motion, number> = { Draw: 4, Explode: 6, Assemble: 9 }

type Display = NonNullable<ReturnType<typeof makeDrawing>>
export function Animation({
  model,
  plan,
  example,
  edit,
  onSelect,
}: {
  model: SolidModel
  plan: Plan
  example: boolean
  edit: (part: string, update: Partial<Step>) => void
  onSelect: (part: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const screen = useRef<Display | undefined>(undefined)
  const items = useMemo(() => motionItems(model, plan), [model, plan])
  const [config, configure] = useState<Options>(() =>
    example ? { ...defaults, motion: 'Draw' } : defaults
  )
  const [playing, play] = useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
  const [frame, seek] = useState(playing ? 0 : 0.6)
  const [speed, setSpeed] = useState(1)
  const [editing, setEditing] = useState(false)
  const [selected, choose] = useState(0)
  const [warning, report] = useState('')
  const [saving, save] = useState<number>()
  const abort = useRef<AbortController | undefined>(undefined)
  const drag = useRef<
    { x: number; y: number; yaw: number; pitch: number } | undefined
  >(undefined)
  const time = useRef(frame)
  const duration = seconds[config.motion] / speed
  const current = items[selected] ?? items[0]
  const busy = saving !== undefined
  const filename = `${fileBase(plan.title)}-${config.motion.toLowerCase()}`
  const update = (patch: Partial<Options>) =>
    configure((prev) => ({ ...prev, ...patch }))
  useEffect(() => {
    const element = canvas.current
    if (!element) {
      return
    }
    try {
      const display = makeDrawing(element, items, width, height)
      screen.current = display
      if (!display) {
        report('Cannot draw this view. Enable WebGL 2 and reopen Animation.')
      }
      return () => {
        abort.current?.abort()
        display?.dispose()
        screen.current = undefined
      }
    } catch {
      report('Animation requires WebGL 2. The work plan is still available.')
    }
  }, [items])
  useEffect(() => {
    if (busy) {
      return
    }
    const display = screen.current
    if (!display || display.items !== items) {
      return
    }
    let raf = 0
    const initial = time.current
    const start = performance.now()
    function render(now: number) {
      const t = playing
        ? (initial + Math.max(0, now - start) / 1000 / duration) % 1
        : time.current
      time.current = t
      display?.render(config, t)
      if (playing) {
        seek(t)
        raf = requestAnimationFrame(render)
      }
    }
    render(start)
    return () => cancelAnimationFrame(raf)
  }, [busy, config, playing, duration, items])
  function go(t: number) {
    play(false)
    time.current = t
    seek(t)
    screen.current?.render(config, t)
  }
  function pauseForEdit() {
    setEditing((v) => !v)
    if (!editing) {
      go(config.motion === 'Assemble' ? 0.105 : 0.5)
    }
  }
  function still() {
    go(time.current)
    const active = canvas.current
    active?.toBlob((blob) => {
      if (blob && canvas.current === active) {
        download(`${filename}.png`, blob)
      }
    })
  }
  async function exportLoop() {
    const display = screen.current
    if (!display || busy) {
      return
    }
    const op = new AbortController()
    abort.current = op
    play(false)
    report('')
    save(0)
    const large = config.motion === 'Draw'
    const w = large ? 1922 : width,
      h = large ? 1042 : height
    const writer = gifWriter(w, h, config.style === 'Blueprint')
    const count = Math.round(duration * (large ? 25 : 20))
    let exportView: Display | undefined
    try {
      exportView = large
        ? makeDrawing(document.createElement('canvas'), items, w, h)
        : display
      if (!exportView) {
        report('Unable to create the export camera.')
        return
      }
      for (let i = 0; i < count; i++) {
        if (op.signal.aborted) {
          return
        }
        const t = i / count
        exportView.render(config, t)
        const pixels = exportView.output.getImageData(0, 0, w, h)
        let hold = 1
        const end =
          config.motion === 'Draw' ? 1 : config.motion === 'Explode' ? 0.58 : 1
        const start =
          config.motion === 'Draw'
            ? 0.53
            : config.motion === 'Explode'
              ? 0.42
              : 0.9
        if (t >= start && t < end) {
          hold = Math.max(1, Math.floor((end - t) * count))
        }
        if (!writer.add(pixels, (large ? 4 : 5) * hold)) {
          report('The canvas changed size. Retry the GIF export.')
          return
        }
        i += hold - 1
        save(Math.round((100 * (i + 1)) / count))
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      if (!op.signal.aborted) {
        download(`${filename}.gif`, writer.finish())
      }
    } catch {
      if (!op.signal.aborted) {
        report('Export stopped. Try a shorter animation or hide some parts.')
      }
    } finally {
      if (exportView !== display) {
        exportView?.dispose()
      }
      if (screen.current === display) {
        save(undefined)
        display.render(config, time.current)
      }
    }
  }
  return (
    <section className="wi-film" aria-label="Assembly animation">
      <div className="wi-toolbar">
        <div>
          <select
            aria-label="Animation sequence"
            value={config.motion}
            disabled={busy}
            onChange={(e) => {
              update({ motion: e.target.value as Motion })
              go(0)
              play(true)
            }}
          >
            {motions.map((m) => (
              <option value={m} key={m}>
                {m}
              </option>
            ))}
          </select>
          <select
            aria-label="Drawing style"
            value={config.style}
            disabled={busy}
            onChange={(e) =>
              update({ style: e.target.value as Options['style'] })
            }
          >
            <option>Blueprint</option>
            <option>Shaded</option>
          </select>
          <select
            aria-label="Camera view"
            value={config.view}
            disabled={busy}
            onChange={(e) =>
              update({
                view: e.target.value as View,
                yaw: defaults.yaw,
                pitch: defaults.pitch,
              })
            }
          >
            {views.map((v) => (
              <option value={v} key={v}>
                {v}
              </option>
            ))}
          </select>
          <label>
            <input
              type="checkbox"
              checked={config.labels}
              disabled={busy}
              onChange={(e) => update({ labels: e.target.checked })}
            />{' '}
            Callouts
          </label>
        </div>
        <button
          type="button"
          disabled={busy}
          aria-pressed={editing}
          onClick={pauseForEdit}
        >
          Edit motion
        </button>
      </div>
      <div className="wi-stage" data-style={config.style}>
        <canvas
          ref={canvas}
          width={width}
          height={height}
          aria-label="Animated assembly"
          title="Drag to rotate the camera"
          onPointerDown={(e) => {
            if (busy) {
              return
            }
            drag.current = {
              x: e.clientX,
              y: e.clientY,
              yaw: config.yaw,
              pitch: config.pitch,
            }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerUp={() => {
            drag.current = undefined
          }}
          onPointerCancel={() => {
            drag.current = undefined
          }}
          onPointerMove={(e) => {
            const base = drag.current
            if (!base || busy) {
              return
            }
            update({
              view: 'Isometric',
              yaw: base.yaw + (e.clientX - base.x) * 0.42,
              pitch: Math.max(
                -86,
                Math.min(86, base.pitch + (e.clientY - base.y) * 0.35)
              ),
            })
          }}
          onDoubleClick={() => {
            if (!busy) {
              update({
                view: 'Isometric',
                pitch: defaults.pitch,
                yaw: defaults.yaw,
              })
            }
          }}
        />
        {warning && <p role="alert">{warning}</p>}
      </div>
      {editing && current && (
        <div className="wi-path">
          <label>
            Part
            <select
              aria-label="Moving part"
              disabled={busy}
              value={current.number - 1}
              onChange={(e) => choose(Number(e.target.value))}
            >
              {items.map((item, i) => (
                <option key={item.part.key} value={i}>
                  {item.number} · {readable(item.part.label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            From
            <select
              aria-label="Motion direction"
              disabled={busy}
              value={current.step.from}
              onChange={(e) =>
                edit(current.step.part, { from: e.target.value as Approach })
              }
            >
              {approaches.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label>
            Travel (mm)
            <input
              type="number"
              min={0}
              max={1000000}
              disabled={busy}
              aria-label="Travel in millimeters"
              value={current.step.travel ?? ''}
              placeholder={String(Number(current.travel.toFixed(1)))}
              onChange={(e) => {
                const n = e.target.valueAsNumber
                edit(current.step.part, {
                  travel: Number.isFinite(n)
                    ? Math.min(1_000_000, Math.max(0, n))
                    : undefined,
                })
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => edit(current.step.part, { travel: undefined })}
            disabled={busy}
          >
            Auto
          </button>
          <button
            type="button"
            onClick={() => onSelect(current.step.part)}
            disabled={busy}
          >
            Go to step
          </button>
        </div>
      )}
      <div className="wi-timeline">
        <button
          type="button"
          disabled={busy}
          className="wi-play"
          onClick={() => play(!playing)}
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <input
          type="range"
          aria-label="Animation position"
          value={Math.round(frame * 1000)}
          min={0}
          max={1000}
          disabled={busy}
          onChange={(e) => go(Number(e.target.value) / 1000)}
        />
        <span>
          {(frame * duration).toFixed(1)} / {duration.toFixed(1)} s
        </span>
        <select
          aria-label="Playback speed"
          value={speed}
          disabled={busy}
          onChange={(e) => setSpeed(Number(e.target.value))}
        >
          {[0.5, 1, 1.5, 2].map((s) => (
            <option value={s} key={s}>
              {s}×
            </option>
          ))}
        </select>
      </div>
      <div className="wi-toolbar wi-save">
        <label>
          Spacing{' '}
          <input
            type="range"
            min="35"
            max="200"
            aria-label="Exploded spacing"
            value={Math.round(100 * config.spread)}
            disabled={busy}
            onChange={(e) => update({ spread: Number(e.target.value) / 100 })}
          />{' '}
          {Math.round(100 * config.spread)}%
        </label>
        <div>
          {example && (
            <button
              type="button"
              onClick={() =>
                download(
                  isBolted(plan) ? 'bolted-ball-valve.kcl' : 'ball-valve.kcl',
                  new Blob([isBolted(plan) ? boltedKcl() : valveKcl()], {
                    type: 'text/plain',
                  })
                )
              }
            >
              Save KCL
            </button>
          )}
          <button type="button" disabled={busy} onClick={still}>
            Save PNG
          </button>
          {busy ? (
            <button type="button" onClick={() => abort.current?.abort()}>
              Cancel · {saving}%
            </button>
          ) : (
            <button
              type="button"
              className="wi-primary"
              onClick={() => void exportLoop()}
            >
              Export GIF
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
