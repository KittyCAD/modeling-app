import { Icon } from '@src/lib/printing/icons'
import { materials } from '@src/lib/printing/materials'
import { duration } from '@src/lib/printing/Preview'
import type { Estimate } from '@src/lib/printing/print'
import { profiles } from '@src/lib/printing/samples'
import type { Output, Settings } from '@src/lib/printing/slicing'
import { features } from '@src/lib/printing/toolpaths'
import { useId, useRef } from 'react'

export type ReferenceSlice = { settings: Settings; estimate: Estimate }

const grams = (n: number) => n.toFixed(2) + ' g'
function difference(n: number, unit: 'time' | 'mass') {
  const magnitude = Math.abs(n)
  if (magnitude < (unit === 'time' ? 1 : 0.005)) return 'No change'
  const label =
    unit === 'mass'
      ? grams(magnitude)
      : magnitude < 60
        ? Math.round(magnitude) + 's'
        : duration(magnitude)
  return (n > 0 ? '+' : '−') + label
}

export function Comparison({
  reference,
  current,
  clear,
}: {
  reference: ReferenceSlice
  current?: Estimate
  clear: () => void
}) {
  const { settings: s, estimate: e } = reference
  return (
    <div className="zp-compare" role="status">
      <div>
        <strong>Pinned</strong> {s.copies}× {profiles[s.printer].model}{' '}
        {materials[s.material].type} · {s.layerHeight.toFixed(2)} mm ·{' '}
        {s.infill}% · {duration(e.seconds)} · {grams(e.grams)}
      </div>
      {current && current !== e && (
        <b>
          {difference(current.seconds - e.seconds, 'time')} ·{' '}
          {difference(current.grams - e.grams, 'mass')}
        </b>
      )}
      <button
        type="button"
        aria-label="Clear comparison"
        onClick={clear}
        className="zp-icon"
      >
        <Icon name="close" />
      </button>
    </div>
  )
}

export function PlateReport({
  label,
  multiple,
  settings,
  output,
  reference,
  pin,
  save,
  price,
  setPrice,
}: {
  price: string
  setPrice: (value: string) => void
  label: string
  multiple: boolean
  settings: Settings
  output: Output
  reference?: ReferenceSlice
  pin: (result: ReferenceSlice) => void
  save: (file: '3mf' | 'gcode') => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const { estimate: e, paths } = output
  const preset = profiles[settings.printer]
  const total = paths.lengths.reduce((sum, n) => sum + n, 0)
  const cost = (Number(price) * e.grams) / 1000
  const prev = reference?.estimate
  return (
    <>
      <button
        type="button"
        className="zp-primary"
        onClick={() => dialog.current?.showModal()}
      >
        <Icon name="layers" /> Review plate
      </button>
      <dialog ref={dialog} className="zp-report" aria-labelledby={title}>
        <div className="zp-report-heading">
          <h2 id={title}>Plate review</h2>
          <button
            type="button"
            className="zp-icon"
            aria-label="Close review"
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        <p className="zp-part-name">
          {settings.copies} × {multiple ? '(' + label + ')' : label} ·{' '}
          {settings.scale}% scale
        </p>
        <div className="zp-report-grid">
          <dl>
            <dt>Profile</dt>
            <dd>
              {preset.model} · {materials[settings.material].label}
            </dd>
            <dt>Build plate</dt>
            <dd>{settings.plate === 'smooth' ? 'Smooth' : 'Textured'} PEI</dd>
            <dt>Layers</dt>
            <dd>
              {e.layers} · {settings.layerHeight.toFixed(2)} mm
            </dd>
            <dt>Print time</dt>
            <dd>{duration(e.seconds)}</dd>
            <dt>Total filament</dt>
            <dd>
              {grams(e.grams)} · {(e.length / 1000).toFixed(2)} m
            </dd>
            <dt>{multiple ? 'Per set' : 'Per copy'}</dt>
            <dd>{grams(e.grams / settings.copies)}</dd>
          </dl>
          <div className="zp-report-price">
            <label>
              Filament price ($/kg)
              <input
                type="number"
                min={0}
                max={10000}
                step="any"
                placeholder="Enter price"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            <span>Material cost</span>
            <strong>
              {price && Number(price) >= 0 && Number(price) <= 10000
                ? '$' + cost.toFixed(2)
                : '—'}
            </strong>
          </div>
        </div>
        <h3>Deposited filament</h3>
        <div className="zp-bar">
          {paths.features.map((i) => (
            <i
              key={i}
              style={{
                width: (100 * paths.lengths[i]) / total + '%',
                background: features[i].color,
              }}
            />
          ))}
        </div>
        <div className="zp-breakdown">
          {paths.features.map((i) => (
            <div key={i}>
              <i style={{ background: features[i].color }} />
              {features[i].name}
              <span>{(paths.lengths[i] / 1000).toFixed(2)} m</span>
            </div>
          ))}
        </div>
        <p>
          Breakdown excludes priming and other machine routines. Totals include
          them.
        </p>
        {prev && prev !== e && (
          <p className="zp-result-diff">
            Compared with the pinned plate ·{' '}
            {difference(e.seconds - prev.seconds, 'time')} ·{' '}
            {difference(e.grams - prev.grams, 'mass')}
          </p>
        )}
        <div className="zp-report-pin">
          <button
            type="button"
            disabled={prev === e}
            onClick={() => {
              pin({ settings, estimate: e })
              dialog.current?.close()
            }}
          >
            {prev === e
              ? 'Pinned'
              : prev
                ? 'Replace comparison'
                : 'Pin for comparison'}
          </button>
          <span>
            Compare estimates after changing settings and slicing again.
          </span>
        </div>
        <h3>Print from OrcaSlicer</h3>
        <p>
          This browser has no printer connection. Open the editable 3MF in
          OrcaSlicer, verify the machine, plate and filament, then slice and
          send from there. G-code is the output from this exact slice.
        </p>
        <div className="zp-report-actions">
          <button type="button" onClick={() => save('gcode')}>
            Download G-code
          </button>
          <button
            type="button"
            className="zp-primary"
            onClick={() => save('3mf')}
          >
            Download 3MF
          </button>
        </div>
      </dialog>
    </>
  )
}
