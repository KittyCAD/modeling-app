import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { ease } from '@src/lib/workInstructions/motion'
import {
  type Approach,
  approaches,
  dimension,
  download,
  fileBase,
  type Plan,
  readable,
  type Step,
} from '@src/lib/workInstructions/sequence'
import { exportWalkthrough } from '@src/lib/workInstructions/walkthrough/export'
import {
  hue,
  look,
  makeStage,
  type Viewpoint,
} from '@src/lib/workInstructions/walkthrough/stage'
import {
  at,
  type Cue,
  initial,
  stepCue,
  story,
} from '@src/lib/workInstructions/walkthrough/story'
import {
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import '@src/lib/workInstructions/walkthrough/walkthrough.css'

type Playback = 'all' | 'step' | 'turn'
const cap = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n))
const fmt = (n: number) => String(Number(n.toFixed(2)))
const clock = (n: number) =>
  `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`
const icon = (name: CustomIconName) => (
  <CustomIcon aria-hidden="true" name={name} />
)
function title(s: string) {
  const v = readable(s)
  return v.charAt(0).toUpperCase() + v.slice(1)
}

export default function Walkthrough({
  model,
  plan,
  change,
  exit,
  notes,
}: {
  model: SolidModel
  plan: Plan
  change: (index: number, patch: Partial<Step>) => void
  exit: (step: number, operator: boolean) => void
  notes: string[][]
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<ReturnType<typeof makeStage> | undefined>(undefined)
  const s = useMemo(() => story(model, plan), [model, plan])
  const [cue, set] = useState(initial)
  const [time, seek] = useState(0)
  const [timeline, show] = useState(false)
  const [playback, dispatch] = useState<{ kind: Playback }>()
  const playing = playback?.kind
  function play(kind: Playback | undefined) {
    dispatch(kind ? { kind } : undefined)
  }
  const [camera, adjust] = useState(look)
  const [search, query] = useState('')
  const [editing, edit] = useState(false)
  const [expanded, expand] = useState(false)
  const [right, details] = useState(true)
  const [viewport, resize] = useState({ width: 0, height: 0 })
  const [fault, report] = useState('')
  const [saving, save] = useState<number>()
  const [speed, rate] = useState(1)
  const abort = useRef<AbortController | undefined>(undefined)
  const pointer = useRef<
    | {
        x: number
        y: number
        view: Viewpoint
        panning: boolean
        dragged: boolean
      }
    | undefined
  >(undefined)
  const progress = useRef(0)
  const screen = useMemo(() => at(s, time), [s, time])
  const active = timeline ? screen.cue : cue
  const { mode, selected, step, focus, ghost, isolate, section, explode } =
    active
  const inStep = mode === 'Steps'
  const inCycle = mode === 'Cycle'
  const entry = s.steps[step]
  const moving = entry.step.kind === 'place'
  const start = s.chapters[step + 2].start
  const busy = saving !== undefined
  const parts = s.parts.filter((i) => selected.includes(i.part.key))
  const viewTitle = inCycle
    ? 'Quarter turn'
    : inStep
      ? entry.step.title
      : timeline
        ? screen.chapter.title
        : selected.length === 1 && parts.length
          ? title(parts[0].part.label)
          : plan.title
  function pause() {
    play(undefined)
    if (timeline) {
      set(active)
      adjust({ ...camera, yaw: camera.yaw + screen.orbit })
      show(false)
    }
  }
  function changeCue(patch: Partial<Cue>, reset = false) {
    pause()
    set({ ...active, ...patch })
    if (reset) {
      adjust(look)
    }
  }
  function jump(index: number, animate = false) {
    const next = cap(index, 0, s.steps.length - 1)
    const c = stepCue(s, next, animate ? 0 : 1)
    set({ ...c, path: editing && c.mode === 'Steps' })
    show(false)
    adjust(look)
    query('')
    seek(s.chapters[next + 2].start)
    play(animate && s.steps[next].step.kind === 'place' ? 'step' : undefined)
  }
  function modelView(keys: string[] = []) {
    seek(0)
    changeCue({ ...initial, step, selected: keys }, true)
    edit(false)
    query('')
  }
  function cycle() {
    changeCue(
      { ...initial, mode: 'Cycle', step: s.steps.length - 1, section: true },
      true
    )
    edit(false)
    query('')
    seek(s.duration - 12)
  }
  function select(key: string, add = false) {
    if (inStep) {
      const n = s.steps.findIndex(
        (e) => e.item.part.key === key && e.step.kind === 'place'
      )
      if (n >= 0) {
        jump(n, true)
      }
      return
    }
    const keys = add
      ? selected.includes(key)
        ? selected.filter((k) => k !== key)
        : [...selected, key]
      : [key]
    changeCue(
      {
        selected: keys,
        mode: 'Model',
        angle: 0,
        section: false,
        ghost: keys.length > 0 && ghost,
        isolate: keys.length > 0 && isolate,
        focus: keys.length > 0 && focus,
      },
      focus
    )
  }
  function startPlay(type: Playback) {
    if (playing === type) {
      play(undefined)
      return
    }
    if (type === 'all') {
      if (!timeline || time >= s.duration) {
        seek(0)
        progress.current = 0
      } else {
        progress.current = time
      }
      show(true)
      edit(false)
      query('')
      adjust(look)
    } else {
      pause()
      if (type === 'step') {
        set({ ...active, progress: 0 })
      } else {
        set({ ...active, angle: 0 })
      }
    }
    play(type)
  }
  function scrub(seconds: number) {
    play(undefined)
    show(true)
    seek(seconds)
    progress.current = seconds
    adjust(look)
    edit(false)
    query('')
  }
  useEffect(() => {
    const node = modal.current
    node?.showModal()
    return () => {
      abort.current?.abort()
      node?.close()
    }
  }, [])
  useLayoutEffect(() => {
    const element = canvas.current
    if (!element) {
      return
    }
    let viewer: ReturnType<typeof makeStage>
    try {
      viewer = makeStage(element, model)
    } catch {
      report(
        'WebGL 2 is unavailable. Close this view to continue editing instructions.'
      )
      return
    }
    stage.current = viewer
    const observer = new ResizeObserver(() =>
      resize({ width: element.clientWidth, height: element.clientHeight })
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
      viewer.dispose()
      stage.current = undefined
    }
  }, [model])
  const orbit = timeline ? screen.orbit : 0
  useLayoutEffect(() => {
    if (!stage.current || !viewport.width || !viewport.height) {
      return
    }
    const scale = Math.min(
      2,
      window.devicePixelRatio || 1,
      2180 / Math.max(viewport.width, 1)
    )
    stage.current.size(
      Math.round(viewport.width * scale),
      Math.round(viewport.height * scale)
    )
    stage.current.render(s, active, camera, orbit)
  }, [s, camera, active, orbit, viewport])
  useEffect(() => {
    const playing = playback?.kind
    if (!playing) {
      return
    }
    const start = performance.now()
    const offset = progress.current
    let id = 0
    const frame = (now: number) => {
      const elapsed = Math.max(0, ((now - start) / 1000) * speed)
      const t =
        playing === 'all' ? Math.min(s.duration, offset + elapsed) : elapsed
      const end = playing === 'all' ? s.duration : playing === 'step' ? 2.2 : 7
      if (playing === 'all') {
        seek(t)
        progress.current = t
      } else if (playing === 'step') {
        set((c) => ({ ...c, progress: ease((t - 0.18) / 1.72) }))
      } else {
        set((c) => ({
          ...c,
          angle: 90 * (ease((t - 0.3) / 2) - ease((t - 4) / 2)),
        }))
      }
      if (t < end) {
        id = requestAnimationFrame(frame)
      } else {
        dispatch(undefined)
      }
    }
    id = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(id)
  }, [playback, s.duration, speed])
  useEffect(() => {
    if (!timeline && !inStep) {
      return
    }
    modal.current
      ?.querySelector(`[data-stage-number="${step}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [step, timeline, inStep])
  function drag(e: PointerEvent<HTMLCanvasElement>) {
    const p = pointer.current
    if (!p) {
      return
    }
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y
    if (Math.abs(dx) + Math.abs(dy) < 3 && !p.dragged) {
      return
    }
    p.dragged = true
    const height = Math.max(e.currentTarget.clientHeight, 1)
    adjust(
      p.panning
        ? { ...p.view, h: p.view.h - dx / height, v: p.view.v + dy / height }
        : {
            ...p.view,
            yaw: p.view.yaw + dx * 0.39,
            pitch: cap(p.view.pitch + dy * 0.3, -113, 75),
          }
    )
  }
  function close(operator = false) {
    abort.current?.abort()
    exit(step, operator)
  }
  async function exportFile(type: 'mp4' | 'gif') {
    if (busy) {
      return
    }
    play(undefined)
    const op = new AbortController()
    abort.current = op
    save(0)
    report('')
    try {
      const file = await exportWalkthrough(s, plan, type, op.signal, save)
      if (!op.signal.aborted && file) {
        if (file instanceof Error) {
          report(file.message)
        } else {
          download(`${fileBase(plan.title)}-walkthrough.${type}`, file)
        }
      }
    } catch {
      if (!op.signal.aborted) {
        report('Export stopped. Use fewer parts or try another format.')
      }
    } finally {
      if (abort.current === op && modal.current) {
        save(undefined)
      }
    }
  }
  const match = (label: string) =>
    !search.trim() ||
    title(label).toLowerCase().includes(search.trim().toLowerCase())
  return createPortal(
    <dialog
      ref={modal}
      className="wi-review"
      aria-label="Assembly walkthrough"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="wr-screen">
        <header>
          <div className="wr-identity">
            {icon('clipboardCheckmark')}
            <strong>Work instructions</strong>
            <span>/</span>
            <b>{plan.title}</b>
            <small>Rev {plan.revision}</small>
          </div>
          <div className="wr-actions">
            {busy ? (
              <button type="button" onClick={() => abort.current?.abort()}>
                Cancel export · {saving}%
              </button>
            ) : (
              <>
                <button type="button" onClick={() => void exportFile('gif')}>
                  Export GIF
                </button>
                <button type="button" onClick={() => void exportFile('mp4')}>
                  Export MP4
                </button>
              </>
            )}
            <button
              type="button"
              className="wr-blue"
              disabled={busy}
              onClick={() => close(true)}
            >
              {icon('play')}Operator view
            </button>
            <button
              type="button"
              className="wr-close"
              onClick={() => close()}
              aria-label="Close walkthrough"
            >
              {icon('close')}
            </button>
          </div>
        </header>
        {fault && (
          <div className="wr-fault" role="alert">
            {fault}
            <button type="button" onClick={() => report('')}>
              Dismiss
            </button>
          </div>
        )}
        <div
          className="wr-content"
          inert={busy}
          data-wide={expanded}
          data-details={right}
        >
          {!expanded && (
            <aside className="wr-left">
              <div className="wr-tabs">
                <button
                  type="button"
                  aria-pressed={!inStep && !inCycle}
                  onClick={() => modelView()}
                >
                  Components
                </button>
                <button
                  type="button"
                  aria-pressed={inStep || inCycle}
                  onClick={() => jump(step)}
                >
                  Steps
                </button>
              </div>
              <div className="wr-find">
                <input
                  type="search"
                  placeholder={
                    inStep || inCycle ? 'Find a step' : 'Find a component'
                  }
                  aria-label="Search assembly"
                  value={search}
                  onChange={(e) => query(e.target.value)}
                />
              </div>
              <div className="wr-items">
                <div className="wr-label">
                  <span>{plan.title}</span>
                  <small>
                    {inStep || inCycle ? s.steps.length : s.parts.length}
                  </small>
                </div>
                {inStep || inCycle
                  ? s.steps.map(
                      ({ step: action }, i) =>
                        match(action.title) && (
                          <button
                            key={`${action.kind}:${action.part}:${String(i)}`}
                            type="button"
                            data-stage-number={i}
                            aria-pressed={step === i && inStep}
                            onClick={() => jump(i, true)}
                          >
                            <span>{String(i + 1).padStart(2, '0')}</span>
                            <b>{action.title || 'Untitled'}</b>
                            {notes[i]?.length > 0 && (
                              <i title={notes[i].join(' ')}>!</i>
                            )}
                          </button>
                        )
                    )
                  : s.parts.map(
                      ({ part, number }) =>
                        match(part.label) && (
                          <div
                            className="wr-choice"
                            key={part.key}
                            data-picked={selected.includes(part.key)}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Include ${title(part.label)}`}
                              checked={selected.includes(part.key)}
                              onChange={() => select(part.key, true)}
                            />
                            <button
                              type="button"
                              aria-pressed={selected.includes(part.key)}
                              onClick={(e) =>
                                select(
                                  part.key,
                                  e.shiftKey || e.metaKey || e.ctrlKey
                                )
                              }
                            >
                              <span
                                className="wr-swatch"
                                style={{
                                  background: `#${hue(
                                    part.label,
                                    number - 1,
                                    s.valve
                                  )
                                    .toString(16)
                                    .padStart(6, '0')}`,
                                }}
                              />
                              <b>{title(part.label)}</b>
                            </button>
                          </div>
                        )
                    )}
                {s.valve && (inStep || inCycle) && (
                  <button
                    type="button"
                    className="wr-test"
                    aria-pressed={inCycle}
                    onClick={cycle}
                  >
                    {icon('rotate')}Quarter turn
                  </button>
                )}
              </div>
              {!inStep && !inCycle && (
                <div className="wr-foot">
                  <small>{selected.length} selected</small>
                  <button
                    type="button"
                    disabled={!selected.length}
                    onClick={() => modelView()}
                  >
                    Clear selection
                  </button>
                </div>
              )}
              {s.valve && !inStep && !inCycle && (
                <button type="button" className="wr-test" onClick={cycle}>
                  {icon('rotate')}Quarter turn
                </button>
              )}
            </aside>
          )}
          <div className="wr-stage">
            <canvas
              ref={canvas}
              aria-label="Walkthrough model"
              onPointerDown={(e) => {
                if (e.button > 2) {
                  return
                }
                pause()
                pointer.current = {
                  x: e.clientX,
                  y: e.clientY,
                  view: { ...camera, yaw: camera.yaw + orbit },
                  panning: e.shiftKey || e.button !== 0,
                  dragged: false,
                }
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onContextMenu={(e) => e.preventDefault()}
              onPointerMove={drag}
              onPointerUp={(e) => {
                const start = pointer.current
                pointer.current = undefined
                if (!start || start.dragged || e.button !== 0 || inCycle) {
                  return
                }
                const key = stage.current?.pick(e.clientX, e.clientY)
                if (key) {
                  select(key, e.metaKey || e.ctrlKey || e.shiftKey)
                } else if (!inStep) {
                  modelView()
                }
              }}
              onPointerCancel={() => {
                pointer.current = undefined
              }}
              onDoubleClick={() => adjust(look)}
              onWheel={(e) => {
                pause()
                adjust((v) => ({
                  ...v,
                  zoom: cap(v.zoom * Math.exp(-e.deltaY * 0.0016), 0.22, 8),
                }))
              }}
            />
            <div className="wr-tools">
              <div>
                <button
                  type="button"
                  title="Hide side panels"
                  aria-label="Expand view"
                  aria-pressed={expanded}
                  onClick={() => expand(!expanded)}
                >
                  {icon('split')}
                </button>
                <button
                  type="button"
                  aria-label="Fit assembly"
                  title="Reset camera"
                  onClick={() => {
                    changeCue({ focus: false }, true)
                  }}
                >
                  {icon('viewFrame')}
                </button>
                <button
                  type="button"
                  aria-pressed={focus}
                  disabled={!selected.length || inCycle}
                  onClick={() => changeCue({ focus: !focus }, true)}
                >
                  Focus
                </button>
                {!inCycle && (
                  <button
                    type="button"
                    disabled={!inStep && !selected.length}
                    aria-pressed={ghost}
                    onClick={() =>
                      changeCue({
                        ghost: !ghost,
                        isolate: false,
                        section: false,
                      })
                    }
                  >
                    X-ray
                  </button>
                )}
                {!inCycle && (
                  <button
                    type="button"
                    disabled={!selected.length}
                    aria-pressed={isolate}
                    onClick={() =>
                      changeCue(
                        { isolate: !isolate, ghost: false, focus: !isolate },
                        true
                      )
                    }
                  >
                    Isolate
                  </button>
                )}
                {s.valve && (
                  <button
                    type="button"
                    aria-pressed={section}
                    onClick={() =>
                      changeCue({
                        section: !section,
                        ghost: false,
                        isolate: false,
                      })
                    }
                  >
                    Internals
                  </button>
                )}
              </div>
              {!expanded && (
                <button
                  type="button"
                  className="wr-show"
                  aria-label="Show details"
                  aria-pressed={right}
                  onClick={() => details(!right)}
                >
                  {icon('clipboard')}
                </button>
              )}
            </div>
            <div className="wr-title">
              <small>
                {inCycle
                  ? 'Motion check'
                  : inStep
                    ? `Step ${String(step + 1).padStart(2, '0')} / ${String(s.steps.length).padStart(2, '0')}`
                    : explode > 0
                      ? 'Exploded view'
                      : selected.length
                        ? `${selected.length} selected`
                        : 'Assembly'}
              </small>
              <strong>
                {inCycle
                  ? `${active.angle <= 1 ? 'Open' : active.angle >= 89 ? 'Closed' : 'Turning'} · ${Math.round(active.angle)}°`
                  : viewTitle}
              </strong>
              {inStep && <span>{entry.step.instruction}</span>}
              {inCycle && (
                <span>
                  Handle and bore rotate together. Arrows indicate the open
                  passage.
                </span>
              )}
            </div>
            <div className="wr-navigation">
              {inStep && (
                <>
                  <button
                    type="button"
                    disabled={step === 0}
                    aria-label="Previous operation"
                    onClick={() => jump(step - 1, true)}
                  >
                    {icon('arrowLeft')}
                  </button>
                  <button
                    type="button"
                    disabled={!moving}
                    onClick={() => startPlay('step')}
                  >
                    {playing === 'step' ? 'Pause motion' : 'Replay motion'}
                  </button>
                  <button
                    type="button"
                    disabled={step === s.steps.length - 1 && !s.valve}
                    aria-label="Next operation"
                    onClick={() =>
                      step === s.steps.length - 1
                        ? cycle()
                        : jump(step + 1, true)
                    }
                  >
                    {icon('arrowRight')}
                  </button>
                </>
              )}
              {inCycle && (
                <button type="button" onClick={() => startPlay('turn')}>
                  {playing === 'turn' ? 'Pause turn' : 'Cycle valve'}
                </button>
              )}
            </div>
          </div>
          {!expanded && right && (
            <aside className="wr-right">
              {inCycle ? (
                <div className="wr-inspector">
                  <h3>Motion check</h3>
                  <p>
                    Watch the handle, stem and ball rotate about the stem axis.
                  </p>
                  <label>
                    Handle angle · {Math.round(active.angle)}°
                    <input
                      type="range"
                      min={0}
                      max={90}
                      step={0.1}
                      aria-label="Handle angle"
                      value={active.angle}
                      onChange={(e) =>
                        changeCue({ angle: e.target.valueAsNumber })
                      }
                    />
                  </label>
                  <div className="wr-pair">
                    <button
                      type="button"
                      onClick={() => changeCue({ angle: 0 })}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => changeCue({ angle: 90 })}
                    >
                      Close valve
                    </button>
                  </div>
                  <h4>Visual check</h4>
                  <p>
                    The bore is parallel to the flanges’ shared axis when open.
                    At 90° it is perpendicular.
                  </p>
                  <small>
                    Illustrates rotation only. Validate the fit, sealing and
                    operating limits separately.
                  </small>
                </div>
              ) : inStep ? (
                <>
                  <div className="wr-tabs">
                    <button
                      type="button"
                      aria-pressed={!editing}
                      onClick={() => {
                        edit(false)
                        changeCue({ path: false })
                      }}
                    >
                      Instruction
                    </button>
                    <button
                      type="button"
                      aria-pressed={editing}
                      disabled={!moving}
                      onClick={() => {
                        edit(true)
                        changeCue({ path: true, progress: 0.28 }, true)
                      }}
                    >
                      Motion
                    </button>
                  </div>
                  <div className="wr-inspector">
                    <small>
                      Step {step + 1} · {title(entry.item.part.label)}
                    </small>
                    {editing && moving ? (
                      <>
                        <h3>Insertion path</h3>
                        <label>
                          Approach from
                          <select
                            value={entry.step.from}
                            onChange={(e) => {
                              pause()
                              change(step, { from: e.target.value as Approach })
                            }}
                          >
                            {approaches.map((v) => (
                              <option key={v}>{v}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Travel (mm)
                          <input
                            type="number"
                            min="0"
                            max="1000000"
                            step="any"
                            aria-label="Path length"
                            value={entry.step.travel ?? ''}
                            placeholder={fmt(entry.item.travel)}
                            onChange={(e) => {
                              pause()
                              const n = e.target.valueAsNumber
                              change(step, {
                                travel: Number.isFinite(n)
                                  ? cap(n, 0, 1000000)
                                  : undefined,
                              })
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            pause()
                            change(step, { travel: undefined })
                          }}
                        >
                          Auto distance
                        </button>
                        <label>
                          Placement · {Math.round(100 * active.progress)}%
                          <input
                            aria-label="Position on path"
                            type="range"
                            min={0}
                            max={1000}
                            value={Math.round(active.progress * 1000)}
                            onChange={(e) =>
                              changeCue({
                                progress: e.target.valueAsNumber / 1000,
                              })
                            }
                          />
                        </label>
                        <label className="wr-inline">
                          <input
                            type="checkbox"
                            checked={active.path}
                            onChange={(e) =>
                              changeCue({ path: e.target.checked })
                            }
                          />
                          Show path and axes
                        </label>
                        <div className="wr-axes">
                          <span>X</span>
                          <span>Y</span>
                          <span>Z</span>
                        </div>
                        <small>
                          The blue line points to the installed position.
                        </small>
                      </>
                    ) : (
                      <>
                        <h3>{entry.step.title}</h3>
                        <label>
                          Instruction
                          <textarea
                            rows={4}
                            maxLength={2000}
                            value={entry.step.instruction}
                            onChange={(e) => {
                              pause()
                              change(step, { instruction: e.target.value })
                            }}
                          />
                        </label>
                        <label>
                          Acceptance check
                          <textarea
                            rows={4}
                            maxLength={2000}
                            value={entry.step.check}
                            onChange={(e) => {
                              pause()
                              change(step, { check: e.target.value })
                            }}
                          />
                        </label>
                        {entry.step.tool && <p>{entry.step.tool}</p>}
                        <small>{dimension(entry.item.part)}</small>
                      </>
                    )}
                    {notes[step]?.map((note) => (
                      <p className="wr-alert" key={note}>
                        {note}
                      </p>
                    ))}
                  </div>
                </>
              ) : (
                <div className="wr-inspector">
                  <h3>{selected.length ? 'Selection' : 'Assembly'}</h3>
                  {parts.length === 0 ? (
                    <>
                      <p>
                        {s.parts.length} components · {s.steps.length} steps
                      </p>
                      <p>
                        Select parts in the model or the list. Shift-click to
                        add to a selection.
                      </p>
                    </>
                  ) : (
                    parts.map(({ part }) => (
                      <div className="wr-summary" key={part.key}>
                        <b>{title(part.label)}</b>
                        <small>{dimension(part)}</small>
                      </div>
                    ))
                  )}
                  {parts.length === 1 && (
                    <button
                      type="button"
                      className="wr-blue"
                      onClick={() => {
                        const n = s.steps.findIndex(
                          (e) => e.item === parts[0] && e.step.kind === 'place'
                        )
                        if (n >= 0) {
                          jump(n, true)
                        }
                      }}
                    >
                      Preview insertion
                    </button>
                  )}
                  <label>
                    Separate parts · {Math.round(100 * explode)}%
                    <input
                      type="range"
                      aria-label="Separate parts"
                      min={0}
                      max={1000}
                      step={1}
                      value={Math.round(1000 * explode)}
                      onChange={(e) =>
                        changeCue({
                          explode: e.target.valueAsNumber / 1000,
                          focus: false,
                        })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    aria-pressed={explode === 1}
                    onClick={() =>
                      changeCue(
                        { explode: explode === 1 ? 0 : 1, focus: false },
                        true
                      )
                    }
                  >
                    {explode === 1 ? 'Assemble' : 'Explode all'}
                  </button>
                  <h4>View controls</h4>
                  <small>
                    Drag to orbit, shift-drag to pan and scroll to zoom.
                    Double-click to reset.
                  </small>
                </div>
              )}
            </aside>
          )}
        </div>
        <footer>
          <button
            type="button"
            className="wr-blue"
            onClick={() => startPlay('all')}
          >
            {playing === 'all'
              ? 'Pause sequence'
              : timeline && time > 0 && time < s.duration
                ? 'Resume sequence'
                : 'Play sequence'}
          </button>
          <div className="wr-track">
            <input
              aria-label="Sequence time"
              type="range"
              min={0}
              max={s.duration}
              step="any"
              value={
                timeline
                  ? time
                  : inStep
                    ? start + active.progress * s.chapters[step + 2].duration
                    : time
              }
              onChange={(e) => scrub(e.target.valueAsNumber)}
            />
            {s.chapters.slice(1).map((ch) => (
              <i
                key={ch.start}
                style={{ left: `${(100 * ch.start) / s.duration}%` }}
              />
            ))}
          </div>
          <span>
            {clock(
              timeline
                ? time
                : inStep
                  ? start + active.progress * s.chapters[step + 2].duration
                  : time
            )}{' '}
            / {clock(s.duration)}
          </span>
          <select
            value={speed}
            aria-label="Sequence speed"
            onChange={(e) => rate(Number(e.target.value))}
          >
            {[0.5, 1, 1.5, 2].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        </footer>
      </div>
    </dialog>,
    document.body
  )
}
