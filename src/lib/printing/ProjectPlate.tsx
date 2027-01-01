import { BodySelection } from '@src/lib/printing/BodySelection'
import { Icon } from '@src/lib/printing/icons'
import { printSize, validPlacement } from '@src/lib/printing/orientation'
import {
  Comparison,
  PlateReport,
  type ReferenceSlice,
} from '@src/lib/printing/PlateReport'
import {
  type Mode,
  Preview,
  PreviewMode,
  Stats,
} from '@src/lib/printing/Preview'
import type { Source } from '@src/lib/printing/part'
import { maxStlBytes } from '@src/lib/printing/print'
import { runSlice } from '@src/lib/printing/runSlice'
import { PrintSettings } from '@src/lib/printing/Settings'
import { saveFile } from '@src/lib/printing/samples'
import {
  arrangePlate,
  defaultSettings,
  fitScale,
  type Output,
  printerModel,
  type Settings,
} from '@src/lib/printing/slicing'
import { type Bodies, failure, useBodies } from '@src/lib/printing/useBodies'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

const ignoreReady = () => {}

type Job = { mesh: Bodies; settings: Settings } & (
  | { state: 'working'; stage: string }
  | { state: 'failed'; message: string }
  | { state: 'done'; output: Output }
)

export function ProjectPlate({
  source,
  switcher,
  showSamples,
}: {
  source?: Source
  switcher: ReactNode
  showSamples: () => void
}) {
  const { current, choose, retry } = useBodies(source)
  const mesh = current?.bodies
  const primary = current?.chosen[0]
  const multiple = !!mesh && mesh.length > 1
  const [settings, setSettings] = useState(() => defaultSettings('x1c'))
  const [reference, setReference] = useState<ReferenceSlice>()
  const [price, setPrice] = useState('')
  const [job, setJob] = useState<Job>()
  const [mode, setMode] = useState<Mode>('paths')
  const [noWebGL, setNoWebGL] = useState(false)
  const fallback = useCallback(() => setNoWebGL(true), [])
  const controller = useRef<AbortController | undefined>(undefined)
  const model = printerModel(settings.printer)
  const { frame, scale, copies, supports, brim, printer } = settings
  const plate = useMemo(() => {
    if (!mesh) return
    // Only rebuild the 3D plate when a placement input changes.
    const setup = {
      ...defaultSettings(printer),
      frame,
      scale,
      copies,
      supports,
      brim,
    }
    const valid = validPlacement(setup)
    const sizes = mesh.map((part) =>
      valid ? printSize(part.size, setup) : part.size
    )
    const oversized =
      mesh.reduce((sum, part) => sum + part.stl.byteLength, 0) * copies >
      maxStlBytes
    const layout = oversized
      ? new Error(
          'The copies exceed 50 MB of mesh data. Reduce copies or model detail.'
        )
      : arrangePlate(sizes, setup)
    const pieces = mesh.map((part, index) => ({
      stl: part.stl,
      size: sizes[index],
      placement: valid
        ? {
            frame,
            scale,
            positions:
              layout instanceof Error ? [{ x: 128, y: 128 }] : layout[index],
          }
        : undefined,
    }))
    const display = {
      ...pieces[0],
      additional: layout instanceof Error ? [] : pieces.slice(1),
    }
    const fit =
      layout instanceof Error && valid && !oversized
        ? fitScale(
            mesh.map((part) => part.size),
            setup
          )
        : undefined
    return { layout, display, sizes, fit }
  }, [mesh, frame, scale, copies, supports, brim, printer])
  const layout = plate?.layout
  const active =
    job?.mesh === mesh && job?.settings === settings ? job : undefined
  const output = active?.state === 'done' ? active.output : undefined
  const busy = active?.state === 'working'
  const error =
    layout instanceof Error
      ? layout.message
      : active?.state === 'failed'
        ? active.message
        : undefined
  const view = !output ? 'part' : noWebGL ? 'layer' : mode
  const paths = view === 'part' ? undefined : output?.paths

  useEffect(() => setReference(undefined), [mesh])
  useEffect(() => {
    setJob(undefined)
    return () => {
      controller.current?.abort()
    }
  }, [mesh, settings])

  async function slice() {
    if (!mesh || busy || layout instanceof Error || !source?.current()) return
    const run = new AbortController()
    controller.current = run
    const progress = (stage: string) => {
      if (!run.signal.aborted)
        setJob({ mesh, settings, state: 'working', stage })
    }
    progress('Starting OrcaSlicer…')
    try {
      const result = await runSlice(
        {
          stl: mesh[0].stl,
          label: mesh[0].label,
          settings,
          additional: mesh.slice(1).map(({ stl, label }) => ({ stl, label })),
        },
        run.signal,
        progress
      )
      if (run.signal.aborted || !source.current()) return
      setMode('paths')
      setJob({ mesh, settings, state: 'done', output: result })
    } catch (err) {
      if (!run.signal.aborted)
        setJob({ mesh, settings, state: 'failed', message: failure(err) })
    } finally {
      if (controller.current === run) controller.current = undefined
    }
  }

  function save(kind: 'stl' | 'gcode' | '3mf') {
    if (!mesh || !primary || !source?.current()) return
    const stem = source.name
      .replace(/\.kcl$/i, '')
      .replace(/[^a-z\d._ -]/gi, '_')
    const name =
      stem +
      '-' +
      (multiple ? 'plate' : primary.label.replace(/[^a-z\d._ -]/gi, '_'))
    if (kind === 'stl' && !multiple) {
      saveFile(
        name + '.stl',
        new Blob([new Uint8Array(mesh[0].stl)], { type: 'model/stl' })
      )
    } else if (output) {
      const bytes = kind === '3mf' ? output.project : output.gcode
      const file =
        name + '-' + settings.printer + '-' + settings.copies + 'x.' + kind
      saveFile(
        file,
        new Blob([new Uint8Array(bytes)], {
          type: kind === '3mf' ? 'model/3mf' : 'text/x-gcode',
        })
      )
    }
  }
  return (
    <>
      <div className="zp-body">
        <aside>
          {switcher}
          <fieldset className="zp-setup" disabled={busy}>
            <section>
              {source && (
                <div className="zp-project-name" title={source.name}>
                  {source.name}
                </div>
              )}
              <BodySelection
                parts={current?.parts}
                chosen={current?.chosen}
                choose={choose}
                dimensions={plate?.sizes}
              />
            </section>
            <PrintSettings
              sizes={mesh?.map((part) => part.size)}
              settings={settings}
              onChange={setSettings}
            />
          </fieldset>
          {output && !noWebGL && <PreviewMode mode={mode} onChange={setMode} />}
        </aside>
        <main className="zp-content">
          {plate && (!noWebGL || paths) ? (
            <Preview
              key={paths ? 'paths' : 'part'}
              model={model}
              mesh={plate.display}
              paths={paths}
              flat={view === 'layer'}
              fallback={fallback}
              ready={ignoreReady}
            />
          ) : (
            <div className="zp-project-empty" role="status">
              <Icon name="box" size={30} />
              {!source ? (
                <>
                  <p>
                    Open a KCL model in Modeling. When it finishes rendering,
                    choose a solid here.
                  </p>
                  <button type="button" onClick={showSamples}>
                    Explore sliced samples
                  </button>
                </>
              ) : current?.error ? (
                <>
                  <p>{current.error}</p>
                  <button type="button" onClick={retry}>
                    Try again
                  </button>
                </>
              ) : !current || (primary && !mesh) ? (
                <>
                  <i className="zp-loader" />
                  Loading solids…
                </>
              ) : mesh ? (
                <p>
                  WebGL 2 is unavailable. Slice this part to inspect the 2D
                  layers.
                </p>
              ) : (
                <p>Select a solid in Modeling or choose one from the list.</p>
              )}
            </div>
          )}
          {busy && (
            <div role="status" className="zp-overlay">
              <i className="zp-loader" />
              {active.stage}
            </div>
          )}
          {error && (
            <p role="alert" className="zp-slice-error">
              {error}
              {plate?.fit !== undefined && (
                <button
                  type="button"
                  title="Scale all pieces on this plate uniformly. Your model stays unchanged."
                  onClick={() =>
                    setSettings({ ...settings, scale: plate.fit ?? scale })
                  }
                >
                  <Icon name="fit" /> Fit at {plate.fit}%
                </button>
              )}
            </p>
          )}
          {output && <Stats estimate={output.estimate} />}
        </main>
      </div>
      {reference ? (
        <Comparison
          reference={reference}
          current={output?.estimate}
          clear={() => setReference(undefined)}
        />
      ) : output ? (
        <p className="zp-save-note">
          Editable 3MF · G-code from this slice · No printer connected
        </p>
      ) : null}
      <footer>
        <div className="zp-footnote">
          <Icon name="info" />
          {output ? 'Sliced locally' : 'OrcaSlicer · 0.4 mm nozzle'}
        </div>
        {busy ? (
          <button
            type="button"
            onClick={() => {
              controller.current?.abort()
              setJob(undefined)
            }}
          >
            Cancel slicing
          </button>
        ) : (
          <>
            {!output && !multiple && (
              <button
                type="button"
                disabled={!mesh}
                title="Download the original design at its original size and orientation"
                onClick={() => save('stl')}
              >
                <Icon name="save" /> Save STL
              </button>
            )}
            {output ? (
              <>
                <button type="button" onClick={() => save('3mf')}>
                  <Icon name="save" /> Save 3MF
                </button>
                <button type="button" onClick={() => save('gcode')}>
                  <Icon name="save" /> Save G-code
                </button>
                <PlateReport
                  label={mesh?.map((p) => p.label).join(' + ') ?? 'Solid'}
                  multiple={multiple}
                  output={output}
                  settings={settings}
                  price={price}
                  setPrice={setPrice}
                  reference={reference}
                  pin={setReference}
                  save={save}
                />
              </>
            ) : (
              <button
                type="button"
                disabled={!mesh || layout instanceof Error}
                className="zp-primary"
                onClick={() => void slice()}
              >
                <Icon name="layers" />{' '}
                {active?.state === 'failed' ? 'Retry slice' : 'Slice plate'}
              </button>
            )}
          </>
        )}
      </footer>
    </>
  )
}
