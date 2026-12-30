import { CustomIcon } from '@src/components/CustomIcon'
import type { SolidModel, SolidSource } from '@src/lib/kcl/scene/solidMeshes'
import { useSolidModel } from '@src/lib/kcl/scene/useSolidModel'
import { sample } from '@src/lib/laserNesting/example'
import {
  download,
  dxf,
  mm,
  pack,
  sheetName,
  svg,
  svgPath,
} from '@src/lib/laserNesting/export'
import type { Inventory } from '@src/lib/laserNesting/extract'
import {
  type Cut,
  measure,
  move,
  type Result,
  replaceCut,
  rotate,
  type Stock,
  standard,
} from '@src/lib/laserNesting/nest'
import type { Answer, Task } from '@src/lib/laserNesting/nest.worker'
import { PlanView, swatch } from '@src/lib/laserNesting/Sheet'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { useEffect, useMemo, useRef, useState } from 'react'
import '@src/lib/laserNesting/laser.css'

function run(task: Task, done: (answer: Answer) => void) {
  let worker: Worker
  try {
    worker = new Worker(new URL('./nest.worker.ts', import.meta.url), {
      type: 'module',
    })
  } catch {
    done({
      error:
        'Cannot start the sheet planner. Check that browser workers are enabled.',
    })
    return
  }
  function stop() {
    clearTimeout(timer)
    worker.terminate()
  }
  const timer = setTimeout(() => {
    stop()
    done({
      error:
        'This layout took over 45 seconds. Reduce the quantity or simplify the contours.',
    })
  }, 45000)
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    stop()
    done(data)
  }
  worker.onerror = () => {
    stop()
    done({
      error:
        'The sheet planner stopped. Simplify the part or reduce quantity and try again.',
    })
  }
  worker.postMessage(task)
  return stop
}

export default function Area({
  opening,
  source,
}: {
  opening?: OpenProjectSession
  source?: SolidSource
}) {
  const { model, progress, error, retry } = useSolidModel(source)
  const sampleParts = useMemo(
    () => (!opening ? { profiles: sample(), rejected: [] } : undefined),
    [opening]
  )
  const [loaded, setLoaded] = useState<{ model: SolidModel; answer: Answer }>()
  useEffect(() => {
    if (!model) {
      return
    }
    return run({ model }, (answer) => setLoaded({ model, answer }))
  }, [model])
  const answer = loaded && loaded.model === model ? loaded.answer : undefined
  const inventory =
    sampleParts ??
    (answer && 'inventory' in answer ? answer.inventory : undefined)
  const problem =
    error ?? (answer && 'error' in answer ? answer.error : undefined)
  if (!inventory?.profiles.length) {
    return (
      <div className="lsr-root">
        <div className="lsr-empty" aria-live="polite">
          <CustomIcon name="trimTool" aria-hidden="true" />
          <h2>
            {inventory
              ? 'No flat profiles'
              : (progress ??
                (model && !problem ? 'Extracting profiles…' : 'Laser cutting'))}
          </h2>
          <p>
            {problem ??
              (inventory
                ? 'Only flat sheet stock is supported.'
                : model || progress
                  ? 'Checking both faces and through-holes.'
                  : 'Open an executed model with visible flat solids. Resolve any modeling errors first.')}
          </p>
          {inventory?.rejected.map((r) => (
            <p key={r.label}>
              <strong>{r.label}</strong> · {r.reason}
            </p>
          ))}
          {problem && (
            <button type="button" onClick={retry}>
              Try again
            </button>
          )}
        </div>
      </div>
    )
  }
  return (
    <Layout
      inventory={inventory}
      name={model?.file ?? 'Sheet set'}
      example={!!sampleParts}
    />
  )
}

type Setup = { stock: Stock; quantities: number[] }
type History = { past: Result[]; current?: Result; future: Result[] }
const n = (value: number) => Number(value.toFixed(2))
const numericFields = [
  ['width', 'Width', 1, 10000],
  ['height', 'Height', 1, 10000],
  ['margin', 'Margin', 0, 5000],
  ['gap', 'Part gap', 0.05, 1000],
  ['kerf', 'Kerf', 0, 10],
] as const

function Layout({
  inventory,
  name,
  example,
}: {
  inventory: Inventory
  name: string
  example: boolean
}) {
  const { profiles, rejected } = inventory
  const [choice, setChoice] = useState<Setup>(() => ({
    stock: { ...standard },
    quantities: profiles.map(() => (example ? 4 : 1)),
  }))
  const [request, setRequest] = useState<Setup | undefined>(choice)
  const [applied, apply] = useState<Setup>()
  const [jobs, setJobs] = useState<History>({ past: [], future: [] })
  const [message, say] = useState('')
  const [index, pick] = useState(0)
  const [selected, select] = useState('')
  const [saving, setSaving] = useState(false)
  const live = useRef(true)
  const [collapsed, collapse] = useState(false)
  const [excluded, setExcluded] = useState(rejected.length > 0)
  const { stock, quantities } = choice
  const { past, current: result, future } = jobs
  const sheet = result?.sheets[index]
  const counts = quantities.reduce(
    (a, b) => (Number.isFinite(b) ? a + b : a),
    0
  )
  const metrics = sheet && result ? measure(sheet, result.stock) : undefined
  const active = sheet?.cuts.find((c) => c.id === selected) ?? sheet?.cuts[0]
  const dirty = applied !== choice
  const locked = dirty || !!request || saving
  const title = sheet ? sheetName(sheet, index) : 'sheet'
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  useEffect(() => {
    if (!request) {
      return
    }
    const orders = profiles.map((profile, i) => ({
      profile,
      quantity: request.quantities[i],
    }))
    return run({ orders, stock: request.stock }, (answer) => {
      setRequest(undefined)
      if ('error' in answer) {
        say(answer.error)
        return
      }
      if (!('result' in answer)) {
        return
      }
      setJobs({ past: [], current: answer.result, future: [] })
      pick(0)
      select(answer.result.sheets[0].cuts[0].id)
      apply(request)
      say('')
    })
  }, [request, profiles])

  function stockChange(patch: Partial<Stock>) {
    setChoice({ ...choice, stock: { ...stock, ...patch } })
    setRequest(undefined)
    say('')
  }
  function changeQuantity(i: number, value: number) {
    setChoice({
      ...choice,
      quantities: quantities.map((q, j) => (j === i ? value : q)),
    })
    setRequest(undefined)
    say('')
  }
  function commit(c: Cut) {
    if (!result || locked) {
      return
    }
    const next = replaceCut(result, index, c)
    if (next instanceof Error) {
      say(next.message)
      return
    }
    setJobs({ past: [...past.slice(-29), result], current: next, future: [] })
    say('')
  }
  function undo() {
    if (!past.length || !result) {
      return
    }
    setJobs({
      past: past.slice(0, -1),
      current: past[past.length - 1],
      future: [result, ...future],
    })
    say('')
  }
  function redo() {
    if (!future.length || !result) {
      return
    }
    setJobs({
      past: [...past, result],
      current: future[0],
      future: future.slice(1),
    })
    say('')
  }
  async function all() {
    if (!result || locked) {
      return
    }
    setSaving(true)
    try {
      const blob = await pack(result)
      if (live.current) {
        download('laser-layout.zip', blob)
      }
    } catch {
      if (live.current) {
        say(
          'Could not package these sheets. Export a single sheet or reduce quantity.'
        )
      }
    } finally {
      if (live.current) {
        setSaving(false)
      }
    }
  }

  return (
    <>
      <AreaMenu>
        <div className="lsr-menu">
          <button
            type="button"
            aria-pressed={!collapsed}
            onClick={() => collapse(!collapsed)}
          >
            Setup
          </button>
          <button
            type="button"
            disabled={locked || !past.length}
            onClick={undo}
            aria-label="Undo placement"
            title="Undo placement"
          >
            Undo
          </button>
          <button
            type="button"
            disabled={locked || !future.length}
            onClick={redo}
            aria-label="Redo placement"
            title="Redo placement"
          >
            Redo
          </button>
        </div>
      </AreaMenu>
      <section className="lsr-root" aria-label="Sheet nesting">
        <div className="lsr-header">
          <div>
            <span>{example ? 'Example' : name}</span> {profiles.length}{' '}
            {profiles.length === 1 ? 'profile' : 'profiles'} · {counts}{' '}
            requested
          </div>
          {rejected.length > 0 && (
            <button
              type="button"
              aria-expanded={excluded}
              onClick={() => setExcluded(!excluded)}
            >
              {rejected.length} excluded
            </button>
          )}
          <small>Millimeters</small>
        </div>
        {excluded && (
          <div className="lsr-rejected">
            {rejected.map((r) => (
              <p key={r.label}>
                {r.label} · {r.reason}
              </p>
            ))}
          </div>
        )}
        <div className="lsr-body">
          {!collapsed && (
            <form
              className="lsr-form"
              onSubmit={(e) => {
                e.preventDefault()
                say('')
                setRequest(choice)
              }}
            >
              <div className="lsr-scroll">
                <fieldset disabled={saving} className="lsr-params">
                  <legend>Sheet stock</legend>
                  <label>
                    Material
                    <select
                      value={stock.material}
                      onChange={(e) =>
                        stockChange({ material: e.target.value })
                      }
                    >
                      {[
                        'Mild steel',
                        'Stainless steel',
                        'Aluminum',
                        'Brass',
                        'Other',
                      ].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <div className="lsr-numbers">
                    {numericFields.map(([key, label, min, max]) => (
                      <label key={key}>
                        {label}
                        <input
                          aria-label={label}
                          type="number"
                          step="any"
                          required
                          min={min}
                          max={max}
                          value={Number.isFinite(stock[key]) ? stock[key] : ''}
                          onChange={(e) =>
                            stockChange({ [key]: e.target.valueAsNumber })
                          }
                        />
                      </label>
                    ))}
                    <label>
                      Rotation
                      <select
                        aria-label="Rotation"
                        value={stock.rotation}
                        onChange={(e) =>
                          stockChange({
                            rotation: e.target.value as Stock['rotation'],
                          })
                        }
                      >
                        <option value="Free">90° steps</option>
                        <option value="Grain locked">180° only</option>
                        <option value="Fixed">Fixed</option>
                      </select>
                    </label>
                  </div>
                  <label className="lsr-inline">
                    <input
                      type="checkbox"
                      checked={stock.inside}
                      onChange={(e) =>
                        stockChange({ inside: e.target.checked })
                      }
                    />{' '}
                    Nest in cutouts
                  </label>
                  <p>
                    {stock.kerf > 0
                      ? `Tool centerlines offset by ${mm(stock.kerf / 2)} mm. Turn off CAM compensation.`
                      : 'Nominal contours. Set compensation in CAM.'}
                  </p>
                </fieldset>
                <fieldset disabled={saving} className="lsr-parts">
                  <legend>
                    Parts <small>Qty</small>
                  </legend>
                  {profiles.map((p, i) => (
                    <div className="lsr-part" key={p.key}>
                      <svg
                        aria-hidden="true"
                        viewBox={`0 0 ${p.width} ${p.height}`}
                      >
                        <path
                          transform={`translate(0 ${p.height}) scale(1 -1)`}
                          d={svgPath(p.loops)}
                          fillRule="evenodd"
                          fill={swatch(i)}
                          stroke={swatch(i)}
                          fillOpacity={0.28}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                      <div>
                        <b title={p.label}>{p.label}</b>
                        <small>
                          {n(p.width)} × {n(p.height)} × {n(p.thickness)}
                        </small>
                        <small>
                          {p.loops.length - 1} through{' '}
                          {p.loops.length === 2 ? 'hole' : 'holes'}
                        </small>
                      </div>
                      <input
                        aria-label={`Quantity of ${p.label}`}
                        type="number"
                        required
                        min={0}
                        max={250}
                        step="1"
                        value={
                          Number.isFinite(quantities[i]) ? quantities[i] : ''
                        }
                        onChange={(e) =>
                          changeQuantity(i, e.target.valueAsNumber)
                        }
                      />
                    </div>
                  ))}
                </fieldset>
              </div>
              <div className="lsr-submit">
                {request ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRequest(undefined)
                      say('Layout canceled.')
                    }}
                  >
                    Cancel layout
                  </button>
                ) : (
                  <button
                    className="lsr-primary"
                    type="submit"
                    disabled={saving}
                  >
                    {dirty ? 'Nest parts' : 'Repack sheets'}
                  </button>
                )}
              </div>
            </form>
          )}
          <div className="lsr-results">
            {message && (
              <div role="alert" className="lsr-warning">
                <span>{message}</span>
                <button type="button" onClick={() => say('')}>
                  Dismiss
                </button>
              </div>
            )}
            {request ? (
              <div className="lsr-empty" aria-live="polite">
                Nesting {counts} parts…
              </div>
            ) : result && sheet && active && metrics ? (
              <>
                {dirty && (
                  <div className="lsr-warning">
                    Settings changed. Nest parts to update the layout.
                  </div>
                )}
                <div className="lsr-tabs">
                  {result.sheets.map((s, i) => (
                    <button
                      type="button"
                      key={s.cuts[0].id}
                      aria-pressed={index === i}
                      onClick={() => {
                        pick(i)
                        select(s.cuts[0].id)
                        say('')
                      }}
                    >
                      Sheet {i + 1} · {n(s.thickness)} mm
                    </button>
                  ))}
                </div>
                <PlanView
                  key={title}
                  sheet={sheet}
                  stock={result.stock}
                  selected={active.id}
                  select={select}
                  place={commit}
                  disabled={locked}
                />
                <form
                  key={`${active.id}:${active.x}:${active.y}`}
                  className="lsr-selection"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const fields = new FormData(e.currentTarget)
                    // A rejected move keeps the same form mounted.
                    const inputs = e.currentTarget.querySelectorAll('input')
                    for (const input of inputs) {
                      input.value = input.defaultValue
                    }
                    commit(
                      move(
                        active,
                        Number(fields.get('x')),
                        Number(fields.get('y'))
                      )
                    )
                  }}
                >
                  <select
                    aria-label="Selected piece"
                    value={active.id}
                    disabled={locked}
                    onChange={(e) => select(e.target.value)}
                  >
                    {sheet.cuts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id} · {c.label} · {c.rotation}°
                      </option>
                    ))}
                  </select>
                  <label>
                    X{' '}
                    <input
                      type="number"
                      aria-label="Position X"
                      name="x"
                      step="any"
                      required
                      defaultValue={mm(active.x)}
                      disabled={locked}
                    />
                  </label>
                  <label>
                    Y{' '}
                    <input
                      type="number"
                      aria-label="Position Y"
                      name="y"
                      step="any"
                      required
                      defaultValue={mm(active.y)}
                      disabled={locked}
                    />
                  </label>
                  <button type="submit" disabled={locked}>
                    Move
                  </button>
                  <button
                    type="button"
                    disabled={locked || stock.rotation === 'Fixed'}
                    onClick={() => commit(rotate(active, result.stock))}
                  >
                    Rotate
                  </button>
                </form>
                <div className="lsr-metrics">
                  <div>
                    <small>Stock used</small>
                    <b>{(metrics.utilization * 100).toFixed(1)}%</b>
                  </div>
                  <div>
                    <small>Cut length</small>
                    <b>{n(metrics.length / 1000)} m</b>
                  </div>
                  <div>
                    <small>Pierces</small>
                    <b>{metrics.pierces}</b>
                  </div>
                  <div>
                    <small>Parts on sheet</small>
                    <b>{sheet.cuts.length}</b>
                  </div>
                </div>
                <footer className="lsr-actions">
                  <small>Polygonal contours · verify in CAM</small>
                  <div>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() =>
                        download(
                          `${title}.svg`,
                          svg(sheet, result.stock),
                          'image/svg+xml'
                        )
                      }
                    >
                      Save SVG
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() =>
                        download(`${title}.dxf`, dxf(sheet), 'application/dxf')
                      }
                    >
                      Save DXF
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      className="lsr-primary"
                      onClick={() => void all()}
                    >
                      {saving ? 'Packing…' : 'Export all'}
                    </button>
                  </div>
                </footer>
              </>
            ) : (
              <div className="lsr-empty">
                Adjust the stock or quantities, then select Nest parts.
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  )
}
