import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useId,
  type ReactNode,
} from 'react'
import './printing.css'
import './example.css'
import { ProjectPlate } from '@src/lib/printing/ProjectPlate'
import type { Source } from '@src/lib/printing/part'
import { Icon } from '@src/lib/printing/icons'
import { duration, Preview, Stats } from '@src/lib/printing/Preview'
import {
  download,
  loadPlate,
  type Plate,
  parts,
  profiles,
  type Selection,
} from '@src/lib/printing/samples'

const initial: Selection = { part: 'mount', profile: 'x1c', copies: 1 }

interface PrintingProps {
  source?: Source
  project?: boolean
}

export default function PrintingArea({ source, project }: PrintingProps) {
  const [selection, setSelection] = useState(initial)
  const [design, setDesign] = useState<boolean>()
  const [simulating, setSimulating] = useState(false)
  const showDesign = design ?? Boolean(source?.selected.length)
  const { part, profile, copies } = selection
  const key = [part, profile, copies].join('-')
  const switcher = project && (
    <div role="group" aria-label="Part source" className="zp-source">
      <button
        type="button"
        disabled={simulating}
        aria-pressed={showDesign}
        onClick={() => setDesign(true)}
      >
        Current design
      </button>
      <button
        type="button"
        disabled={simulating}
        aria-pressed={!showDesign}
        onClick={() => setDesign(false)}
      >
        Sample plates
      </button>
    </div>
  )
  return (
    <div className="zp-area">
      <div className="zoo-print zp-example">
        {showDesign && project ? (
          <ProjectPlate
            source={source}
            switcher={switcher}
            showSamples={() => setDesign(false)}
          />
        ) : (
          <ExamplePlate
            key={key}
            selection={selection}
            update={setSelection}
            switcher={switcher}
            onSimulating={setSimulating}
          />
        )}
      </div>
    </div>
  )
}

function ExamplePlate({
  selection,
  update,
  switcher,
  onSimulating,
}: {
  switcher: ReactNode
  onSimulating: (busy: boolean) => void
  selection: Selection
  update: (value: Selection) => void
}) {
  const { part, profile, copies } = selection
  const model = parts[part]
  const preset = profiles[profile]
  const [plate, setPlate] = useState<Plate>()
  const [failure, setFailure] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<'part' | 'paths' | 'layer'>('paths')
  const [noWebGL, setNoWebGL] = useState(false)
  const fallback = useCallback(() => {
    setNoWebGL(true)
    setMode('layer')
  }, [])
  const [progress, setProgress] = useState<number>()
  const review = useRef<HTMLDialogElement>(null)
  const reviewTitle = useId()
  const printing = progress !== undefined && progress < 100

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    loadPlate({ part, profile, copies }, signal)
      .then((result) => {
        if (!signal.aborted) setPlate(result)
      })
      .catch(() => {
        if (!signal.aborted) setFailure(true)
      })
    return () => controller.abort()
  }, [part, profile, copies, attempt])
  useEffect(() => {
    onSimulating(printing)
    return () => onSimulating(false)
  }, [printing, onSimulating])
  useEffect(() => {
    if (!printing) return
    const timer = window.setInterval(() => {
      setProgress((value) => Math.min((value ?? 0) + 2, 100))
    }, 200)
    return () => window.clearInterval(timer)
  }, [printing])

  return (
    <>
      <div className="zp-body">
        <aside>
          {switcher}
          <fieldset className="zp-setup" disabled={printing}>
            <section>
              <div className="zp-fields">
                <label>
                  Sample part
                  <select
                    value={part}
                    onChange={(event) =>
                      update({
                        ...selection,
                        part:
                          event.target.value === 'block' ? 'block' : 'mount',
                      })
                    }
                  >
                    {Object.entries(parts).map(([id, item]) => (
                      <option value={id} key={id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="zp-copies">
                  Copies
                  <div>
                    <button
                      type="button"
                      aria-label="Remove copy"
                      disabled={copies === 1}
                      onClick={() =>
                        update({ ...selection, copies: copies === 3 ? 2 : 1 })
                      }
                    >
                      <Icon name="minus" />
                    </button>
                    <output aria-label="Copies">{copies}</output>
                    <button
                      type="button"
                      aria-label="Add copy"
                      disabled={copies === 3}
                      onClick={() =>
                        update({ ...selection, copies: copies === 1 ? 2 : 3 })
                      }
                    >
                      <Icon name="plus" />
                    </button>
                  </div>
                </div>
              </div>
              <p className="zp-detail">
                <Icon name="box" size={14} />
                {model.size.join(' × ')} mm
              </p>
            </section>
            <section>
              <label>
                Printer profile
                <select
                  value={profile}
                  onChange={(event) =>
                    update({
                      ...selection,
                      profile: event.target.value === 'p1s' ? 'p1s' : 'x1c',
                    })
                  }
                >
                  {Object.entries(profiles).map(([id, choice]) => (
                    <option value={id} key={id}>
                      Bambu Lab {choice.model}
                    </option>
                  ))}
                </select>
              </label>
              <p className="zp-detail">
                <i className="zp-idle" />
                Simulated · 0.4 mm nozzle · 256 mm bed
              </p>
              <div className="zp-material">
                <i style={{ background: preset.color }} />
                {preset.filament}
                <small>AMS {preset.slot}</small>
              </div>
            </section>
            <section>
              <div className="zp-spec-title">
                <Icon name="settings" />
                Print settings
              </div>
              <dl>
                <dt>Build plate</dt>
                <dd>{preset.plate}</dd>
                <dt>Layer height</dt>
                <dd>{preset.layer}</dd>
                <dt>Infill</dt>
                <dd>{preset.infill}</dd>
                <dt>Supports</dt>
                <dd>{model.supports}</dd>
              </dl>
              <p className="zp-help">
                These settings come from the selected OrcaSlicer profile. Choose
                another profile to compare plates.
              </p>
            </section>
          </fieldset>
          {noWebGL ? (
            <p className="zp-compat">
              Viewing one layer at a time. Enable WebGL 2 for 3D views.
            </p>
          ) : (
            <div className="zp-switch" role="group" aria-label="Preview mode">
              {(
                [
                  ['part', 'Part', 'box'],
                  ['paths', 'Toolpaths', 'layers'],
                  ['layer', '2D', 'top'],
                ] as const
              ).map(([view, label, icon]) => (
                <button
                  type="button"
                  key={view}
                  aria-pressed={mode === view}
                  onClick={() => {
                    if (mode === view) return
                    setReady(false)
                    setMode(view)
                  }}
                >
                  <Icon name={icon} />
                  {label}
                </button>
              ))}
            </div>
          )}
        </aside>
        <main className="zp-content">
          {plate ? (
            <>
              <Preview
                key={mode}
                flat={mode === 'layer'}
                fallback={fallback}
                model={preset.model}
                mesh={plate.mesh}
                paths={mode === 'part' ? undefined : plate.paths}
                ready={setReady}
              />
              <Stats estimate={plate.estimate} />
            </>
          ) : failure ? (
            <div className="zp-empty" role="alert">
              <p>Couldn’t load this example plate.</p>
              <button
                type="button"
                onClick={() => {
                  setFailure(false)
                  setAttempt(attempt + 1)
                }}
              >
                Try again
              </button>
            </div>
          ) : (
            <div className="zp-empty" role="status">
              <i className="zp-loader" />
              Loading OrcaSlicer toolpaths…
            </div>
          )}
        </main>
      </div>
      {progress === undefined ? (
        <footer>
          <div className="zp-footnote">
            <Icon name="info" />
            Sliced in OrcaSlicer 2.5.4 · Simulated printer
          </div>
          <button
            type="button"
            disabled={!plate}
            onClick={() => plate && download(plate)}
          >
            <Icon name="save" />
            Save 3MF
          </button>
          <button
            type="button"
            className="zp-primary"
            disabled={!ready || !plate}
            onClick={() => review.current?.showModal()}
          >
            <Icon name="printer" />
            Review &amp; print
          </button>
        </footer>
      ) : (
        <footer className="zp-monitor">
          <div>
            <strong role="status">
              {printing ? 'Simulating print' : 'Simulation complete'} ·{' '}
              {progress}%
            </strong>
            <progress
              aria-label="Simulated print progress"
              value={progress}
              max="100"
            />
          </div>
          <button type="button" onClick={() => setProgress(undefined)}>
            {printing ? 'Stop simulation' : 'Done'}
          </button>
        </footer>
      )}
      {plate && (
        <dialog
          ref={review}
          aria-labelledby={reviewTitle}
          className="zp-review"
        >
          <h2 id={reviewTitle}>Simulate this print?</h2>
          <p>
            This ten-second preview runs in your browser. No data goes to a
            printer.
          </p>
          <dl>
            <dt>Part</dt>
            <dd>
              {model.name} × {copies}
            </dd>
            <dt>Printer</dt>
            <dd>Bambu Lab {preset.model}</dd>
            <dt>Filament</dt>
            <dd>
              {preset.filament} · {preset.slot}
            </dd>
            <dt>Estimate</dt>
            <dd>
              {duration(plate.estimate.seconds)} ·{' '}
              {plate.estimate.grams.toFixed(2)} g
            </dd>
          </dl>
          <div>
            <button type="button" onClick={() => review.current?.close()}>
              Cancel
            </button>
            <button
              type="button"
              className="zp-primary"
              onClick={() => {
                review.current?.close()
                setProgress(0)
              }}
            >
              Simulate print
            </button>
          </div>
        </dialog>
      )}
    </>
  )
}
