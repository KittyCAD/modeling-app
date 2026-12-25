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
import {
  exportPart,
  listParts,
  type Part,
  type Source,
} from '@src/lib/printing/part'
import { maxStlBytes } from '@src/lib/printing/print'
import { runSlice } from '@src/lib/printing/runSlice'
import { PrintSettings } from '@src/lib/printing/Settings'
import { saveFile } from '@src/lib/printing/samples'
import {
  arrange,
  defaultSettings,
  type Output,
  printerModel,
  type Settings,
} from '@src/lib/printing/slicing'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

type Mesh = Awaited<ReturnType<typeof exportPart>>
type Selection = {
  source: Source
  parts: Part[]
  id: string
  mesh?: Mesh
  error?: string
}

function failure(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Could not load the solid. Try again.'
}
const ignoreReady = () => {}

// A source represents one Studio model revision and selection. Never carry
// geometry or completed toolpaths across a changed revision or file.
function useSolid(source?: Source) {
  const [selection, setSelection] = useState<Selection>()
  const [attempt, setAttempt] = useState(0)
  const current = selection?.source === source ? selection : undefined
  const id = current?.id
  useEffect(() => {
    if (!source) return
    let live = true
    listParts(source)
      .then((parts) => {
        if (!live) return
        const selected = parts.filter((p) => p.selected)
        const body =
          selected.length === 1
            ? selected[0]
            : parts.length === 1
              ? parts[0]
              : undefined
        setSelection({ source, parts, id: body?.id ?? '' })
      })
      .catch((error: unknown) => {
        if (live)
          setSelection({ source, parts: [], id: '', error: failure(error) })
      })
    return () => {
      live = false
    }
  }, [source, attempt])
  useEffect(() => {
    if (!source || !id) return
    let live = true
    function update(patch: Pick<Selection, 'mesh' | 'error'>) {
      if (live)
        setSelection((s) =>
          s && s.source === source && s.id === id ? { ...s, ...patch } : s
        )
    }
    exportPart(source, id)
      .then((mesh) => update({ mesh }))
      .catch((error: unknown) => update({ error: failure(error) }))
    return () => {
      live = false
    }
  }, [source, id])
  function choose(id: string) {
    if (current)
      setSelection({ source: current.source, parts: current.parts, id })
  }
  function retry() {
    setSelection(undefined)
    setAttempt((n) => n + 1)
  }
  return { current, choose, retry }
}

type Job = { mesh: Mesh; settings: Settings } & (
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
  const { current, choose, retry } = useSolid(source)
  const mesh = current?.mesh
  const body = current?.parts.find((part) => part.id === current.id)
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
    const size = valid ? printSize(mesh.size, setup) : mesh.size
    const layout =
      mesh.stl.byteLength * copies > maxStlBytes
        ? new Error(
            'The copies exceed 50 MB of mesh data. Reduce copies or model detail.'
          )
        : arrange(size, setup)
    const display = {
      stl: mesh.stl,
      size,
      placement: valid
        ? {
            frame,
            scale,
            positions: layout instanceof Error ? [{ x: 128, y: 128 }] : layout,
          }
        : undefined,
    }
    return { layout, display }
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
        { stl: mesh.stl, settings },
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
    if (!mesh || !body || !source?.current()) return
    const stem = source.name
      .replace(/\.kcl$/i, '')
      .replace(/[^a-z\d._ -]/gi, '_')
    const name = stem + '-' + body.label
    if (kind === 'stl') {
      saveFile(
        name + '.stl',
        new Blob([new Uint8Array(mesh.stl)], { type: 'model/stl' })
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
              <label>
                Solid
                <select
                  disabled={!current?.parts.length}
                  value={current?.id ?? ''}
                  onChange={(event) => choose(event.target.value)}
                >
                  <option value="" disabled>
                    Choose a solid
                  </option>
                  {current?.parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                      {p.selected ? ' (selected)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {plate && (
                <p className="zp-detail">
                  <Icon name="box" size={15} />
                  {plate.display.size
                    .map((n) => Number(n.toFixed(2)))
                    .join(' × ')}{' '}
                  mm
                </p>
              )}
            </section>
            <PrintSettings
              size={mesh?.size}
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
              ) : !current || (current.id && !mesh) ? (
                <>
                  <i className="zp-loader" />
                  Loading solid…
                </>
              ) : mesh ? (
                <p>
                  WebGL 2 is unavailable. Slice this part to inspect the 2D
                  layers.
                </p>
              ) : (
                <p>Select one solid in Modeling or choose it from the list.</p>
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
            {!output && (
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
                  label={body?.label ?? 'Solid'}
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
