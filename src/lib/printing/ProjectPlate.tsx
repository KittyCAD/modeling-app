import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { Icon } from '@src/lib/printing/icons'
import {
  exportPart,
  listParts,
  type Part,
  type Source,
} from '@src/lib/printing/part'
import { Preview } from '@src/lib/printing/Preview'
import { profiles, saveFile } from '@src/lib/printing/samples'
import { buildSize } from '@src/lib/printing/print'

type Mesh = Awaited<ReturnType<typeof exportPart>>
type PlateState = {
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

export function ProjectPlate({
  source,
  switcher,
  showSamples,
}: {
  source?: Source
  switcher: ReactNode
  showSamples: () => void
}) {
  const [result, setResult] = useState<PlateState>()
  const [attempt, setAttempt] = useState(0)
  const [profile, setProfile] = useState<keyof typeof profiles>('x1c')
  const [noWebGL, setNoWebGL] = useState(false)
  const fallback = useCallback(() => setNoWebGL(true), [])
  const preset = profiles[profile]
  const plate = result?.source === source ? result : undefined
  const id = plate?.id
  const mesh = plate?.mesh

  useEffect(() => {
    if (!source) return
    let live = true
    setResult(undefined)
    listParts(source)
      .then((parts) => {
        if (!live) return
        const selected = parts.filter((item) => item.selected)
        const body =
          selected.length === 1
            ? selected[0]
            : parts.length === 1
              ? parts[0]
              : undefined
        setResult({ source, parts, id: body?.id ?? '' })
      })
      .catch((error: unknown) => {
        if (live)
          setResult({ source, parts: [], id: '', error: failure(error) })
      })
    return () => {
      live = false
    }
  }, [source, attempt])

  useEffect(() => {
    if (!source || !id) return
    let live = true
    function update(patch: Pick<PlateState, 'mesh' | 'error'>) {
      if (live)
        setResult((state) =>
          state && state.source === source && state.id === id
            ? { ...state, ...patch }
            : state
        )
    }
    exportPart(source, id)
      .then((mesh) => update({ mesh }))
      .catch((error: unknown) => update({ error: failure(error) }))
    return () => {
      live = false
    }
  }, [source, id, attempt])

  const fits = mesh?.size.every((n) => n <= buildSize(preset.model))
  const body = plate?.parts.find((part) => part.id === id)
  function save() {
    if (!mesh || !body || !source?.current()) return
    const stem = source.name.replace(/\.kcl$/i, '')
    saveFile(
      stem + '-' + body.label + '.stl',
      new Blob([new Uint8Array(mesh.stl)], { type: 'model/stl' })
    )
  }
  return (
    <>
      <div className="zp-body">
        <aside>
          {switcher}
          <fieldset className="zp-setup">
            <section>
              {source && (
                <div className="zp-project-name" title={source.name}>
                  {source.name}
                </div>
              )}
              <label>
                Solid
                <select
                  disabled={!plate?.parts.length}
                  value={id ?? ''}
                  onChange={(event) => {
                    if (plate)
                      setResult({
                        source: plate.source,
                        parts: plate.parts,
                        id: event.target.value,
                      })
                  }}
                >
                  <option value="" disabled>
                    Choose a solid
                  </option>
                  {plate?.parts.map((part) => (
                    <option key={part.id} value={part.id}>
                      {part.label}
                      {part.selected ? ' (selected)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {mesh && (
                <p className="zp-detail">
                  <Icon name="box" size={14} />
                  {mesh.size.map((v) => Number(v.toFixed(2))).join(' × ')} mm
                </p>
              )}
            </section>
            <section>
              <label>
                Printer profile
                <select
                  value={profile}
                  onChange={(event) =>
                    setProfile(event.target.value === 'p1s' ? 'p1s' : 'x1c')
                  }
                >
                  {Object.entries(profiles).map(([key, item]) => (
                    <option value={key} key={key}>
                      Bambu Lab {item.model}
                    </option>
                  ))}
                </select>
              </label>
              <p className="zp-detail">256 × 256 × 256 mm build volume</p>
              {mesh && !fits && (
                <p role="alert">
                  This solid exceeds the build volume in its current
                  orientation.
                </p>
              )}
            </section>
            <section>
              <div className="zp-spec-title">
                <Icon name="layers" />
                Slice in OrcaSlicer
              </div>
              <p className="zp-help">
                Save this solid as an STL in millimeters. Open it in OrcaSlicer
                to choose a filament, arrange copies and slice.
              </p>
              <button type="button" onClick={showSamples}>
                Explore sliced samples
              </button>
            </section>
          </fieldset>
        </aside>
        <main className="zp-content">
          {mesh && !noWebGL ? (
            <Preview
              model={preset.model}
              mesh={mesh}
              flat={false}
              fallback={fallback}
              ready={ignoreReady}
            />
          ) : (
            <div className="zp-project-empty" role="status">
              <Icon name="box" size={30} />
              {!source ? (
                <p>
                  Open a KCL file in Modeling and select a solid to preview it
                  here.
                </p>
              ) : plate?.error ? (
                <>
                  <p>{plate.error}</p>
                  <button type="button" onClick={() => setAttempt(attempt + 1)}>
                    Try again
                  </button>
                </>
              ) : !plate || (id && !mesh) ? (
                <>
                  <i className="zp-loader" />
                  Loading solid…
                </>
              ) : mesh ? (
                <p>
                  Enable WebGL 2 to see this part in 3D. You can still save the
                  STL.
                </p>
              ) : (
                <p>Select one solid in Modeling or choose it from the list.</p>
              )}
            </div>
          )}
        </main>
      </div>
      <footer>
        <div className="zp-footnote">
          <Icon name="info" />
          Unsliced model · Millimeters
        </div>
        <button
          className="zp-primary"
          type="button"
          disabled={!mesh || !source?.current()}
          onClick={save}
        >
          <Icon name="save" />
          Save STL
        </button>
      </footer>
    </>
  )
}
