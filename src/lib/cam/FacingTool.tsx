import type { KclValueView } from '@src/lang/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { KclRuntime } from '@src/lib/kcl/execution/runtime'
import { openFacingExpressions, facingSettings } from '@src/lib/cam/expressions'
import { isKclCommandValue } from '@src/lib/commandUtils'
import { reportRejection } from '@src/lib/trap'
import { signal } from '@preact/signals-core'
import {
  ModelingDialogView,
  ModelingDialogFields,
} from '@src/components/ModelingDialog/ModelingDialogView'
import { ModelingArgumentFields } from '@src/components/ModelingDialog/ModelingArgumentFields'
import { DialogSelectionListView } from '@src/components/ModelingDialog/DialogSelectionListView'
import type { DialogField } from '@src/components/ModelingDialog/arguments'
import type { SceneSelection } from '@src/lib/kcl/scene/selection'
import type {
  EnginePrimitiveSelection,
  Selections,
} from '@src/machines/modelingSharedTypes'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { initialDirection, type PlanarFace } from '@src/lib/cam/facing'
import type { CamExecutor } from '@src/lib/cam/executor'
import type { mountModel } from '@src/lib/cam/model'
import { ToolpathInspector } from '@src/lib/cam/ToolpathInspector'
import {
  compareMoves,
  type CamControls,
  type CamAction,
} from '@src/lib/cam/debug'
import styles from './viewer.module.css'

type Model = Pick<
  ReturnType<typeof mountModel>,
  'selection' | 'resolveFace' | 'focus' | 'show' | 'seek'
>
type Selection = PlanarFace | Error

const emptyGraphSelections: Selections['graphSelections'] = []
const fields: DialogField[] = [
  {
    name: 'face',
    required: true,
    arg: {
      inputType: 'selection',
      required: true,
      multiple: false,
      selectionTypes: ['enginePrimitiveFace'],
      selectionFilter: ['face'],
      description: 'Select a flat face in the viewport.',
    },
  },
  {
    name: 'direction',
    required: true,
    arg: {
      inputType: 'vector3d',
      required: true,
      documentation:
        'Enter [X, Y, Z]. The pass direction is projected onto the selected face.',
    },
  },
  {
    name: 'diameter',
    required: true,
    arg: {
      inputType: 'kcl',
      createVariable: 'disallow',
      displayName: 'Diameter',
      required: true,
      documentation:
        'Enter a length such as 6mm or 0.25in. Bare numbers use millimetres.',
    },
  },
  {
    name: 'stepover',
    required: true,
    arg: {
      inputType: 'kcl',
      createVariable: 'disallow',
      displayName: 'Stepover (%)',
      required: true,
      documentation:
        'Spacing between passes as a percentage of the cutter diameter.',
    },
  },
]

type Evaluation = { text: string; value?: KclValueView }
type Expressions = Awaited<ReturnType<typeof openFacingExpressions>>

export function FacingTool({
  settings,
  wasmPromise,
  runtime,
  model,
  cam,
  authored,
  controls,
  shortcuts,
  onClose,
}: {
  settings: SettingsRegistryService
  wasmPromise?: Promise<ModuleType>
  runtime?: KclRuntime
  model: Model
  cam: CamExecutor
  authored: Selection[]
  controls: CamControls
  shortcuts: Partial<Record<CamAction, readonly string[]>>
  onClose: () => void
}) {
  useSignals()
  const container = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const planner = cam.planner.value
  const [inputs, setInputs] = useState<Expressions | Error>()
  useEffect(() => {
    if (!wasmPromise) {
      setInputs(new Error('KCL is unavailable.'))
      return
    }
    let closed = false
    const opened = openFacingExpressions(wasmPromise, settings, runtime)
    void opened.then(
      (result) => {
        if (!closed) setInputs(result)
      },
      () => {
        if (!closed)
          setInputs(new Error('Could not initialize KCL expressions.'))
      }
    )
    return () => {
      closed = true
      void opened
        .then(
          (result) => result.dispose(),
          () => {}
        )
        .catch(reportRejection)
    }
  }, [runtime, settings, wasmPromise])
  const [results, setResults] = useState<Record<string, Evaluation>>({})

  const [editing, setEditing] = useState(true)
  const [picked] = useState(() =>
    signal<readonly SceneSelection[]>(model.selection.selected.peek().slice(-1))
  )
  const [source, setSource] = useState(() => (picked.peek().length ? -1 : 0))
  const [pickError, setPickError] = useState<Error>()
  useEffect(() => {
    const session = model.selection.beginPicking({
      arguments: [
        {
          id: 'face',
          filter: ['face'],
          multiple: false,
          value: picked,
          accepts: (ref) => ref.type === 'face',
          setValue: (values) => {
            picked.value = values
            setSource(-1)
            setEditing(true)
          },
        },
      ],
    })
    if (session instanceof Error) {
      setPickError(session)
      return
    }
    session.activate('face')
    return session.close
  }, [model, picked])
  const reference = picked.value[0]?.reference
  const selection = useMemo(
    () =>
      reference?.type === 'face'
        ? model.resolveFace(Number(reference.face_id))
        : authored[source],
    [model, reference, source, authored]
  )
  const face = selection instanceof Error ? undefined : selection
  const identity =
    face?.identity ??
    (reference?.type === 'face'
      ? { id: Number(reference.face_id), uuid: null }
      : undefined)
  const primitive: EnginePrimitiveSelection | undefined = identity
    ? {
        type: 'enginePrimitive',
        primitiveType: 'face',
        entityId: identity.uuid ?? String(identity.id),
        primitiveIndex: identity.id,
      }
    : undefined
  const ranges: Selections = {
    graphSelections: emptyGraphSelections,
    otherSelections: primitive ? [primitive] : [],
  }
  const chooseSource = (index: number) => {
    picked.value = []
    setSource(index)
  }
  const [chosenDiameter, setDiameter] = useState<string>()
  const diameter = useMemo(() => {
    if (chosenDiameter !== undefined) return chosenDiameter
    if (!face) return '6'
    const span = face.vertices.reduce(
      (max, p) => Math.max(max, p.distanceTo(face.vertices[0])),
      0
    )
    return String(Number((span / 12).toPrecision(2)))
  }, [chosenDiameter, face])
  const [stepover, setStepover] = useState('50')
  const [axis, setAxis] = useState<string>()
  const time = controls.cursor.value.fraction
  const baseline = controls.baseline.value
  const bounds = controls.bounds.value
  const endpoints = controls.endpoints.value
  const cutter = controls.cutter.value
  const direction =
    axis ?? '[' + (face ? initialDirection(face) : [0, 1, 0]).join(', ') + ']'
  const path = useMemo(() => {
    if (!face || !planner || planner instanceof Error) return
    const current = (name: string, text: string) =>
      results[name]?.text === text.trim() ? results[name].value : undefined
    const vector = current('direction', direction),
      width = current('diameter', diameter),
      percent = current('stepover', stepover)
    if (!vector || !width || !percent) return
    const args = facingSettings(vector, width, percent)
    if (args instanceof Error) return args
    const result = cam.execute(face, args, planner)
    if (result instanceof Error) return result
    return { ...result, comparison: compareMoves(baseline, result.trace) }
  }, [cam, diameter, direction, face, planner, stepover, results, baseline])
  const error = [pickError, selection, path, planner].find(
    (value) => value instanceof Error
  )
  const dialogFields: DialogField[] = authored.length
    ? [
        {
          name: 'source',
          required: true,
          arg: {
            inputType: 'options',
            required: true,
            options: [
              { name: 'Pick a face', value: -1 },
              ...authored.map((_, i) => ({
                name: 'KCL facing ' + (i + 1),
                value: i,
              })),
            ],
          },
        },
        ...fields,
      ]
    : fields
  const preview = path instanceof Error ? undefined : path
  useEffect(() => {
    controls.path.value = preview
    return () => {
      controls.path.value = undefined
    }
  }, [controls, preview])
  useEffect(
    () => () => {
      controls.cursor.value = { fraction: 0 }
      controls.baseline.value = undefined
    },
    [controls]
  )
  useEffect(() => {
    model.show(face, preview)
    return () => model.show()
  }, [model, face, preview])
  useEffect(() => {
    model.seek(time, { bounds, endpoints, cutter })
  }, [model, preview, time, bounds, endpoints, cutter])
  if (!inputs) return <p role="status">Preparing KCL inputs…</p>
  if (inputs instanceof Error) return <p role="alert">{inputs.message}</p>
  return (
    <>
      {(editing || !preview) && (
        <div ref={container} className={styles.dialog}>
          <ModelingDialogView
            containerRef={container}
            command={{
              name: 'Facing',
              icon: 'plane',
              description:
                'Preview S-curve passes across the rectangular bounds of a flat face. The preview updates as you edit.',
            }}
            canSubmit={!!preview}
            submitLabel="Done"
            error={error?.message}
            onCancel={onClose}
            onSubmit={(event) => {
              event.preventDefault()
              if (preview) setEditing(false)
            }}
            footerAccessory={
              <div className="flex items-center gap-2">
                <input
                  hidden
                  ref={file}
                  type="file"
                  accept=".wasm"
                  onChange={(e) => {
                    const selected = e.target.files?.[0]
                    if (selected) void cam.load(selected)
                    e.target.value = ''
                  }}
                />
                <button
                  className="m-0 rounded-sm border border-3 px-2 py-1"
                  type="button"
                  onClick={() => file.current?.click()}
                >
                  {planner && !(planner instanceof Error)
                    ? 'Replace planner'
                    : 'Load planner (.wasm)'}
                </button>
              </div>
            }
          >
            <ModelingDialogFields
              fields={dialogFields}
              renderFields={(visible) => (
                <ModelingArgumentFields
                  model={inputs.context}
                  settings={settings}
                  wasmPromise={inputs.context.rustContext.wasmInstancePromise}
                  uniqueInputIds
                  fields={visible}
                  firstFieldName="face"
                  context={{
                    selectedCommand: undefined,
                    argumentsToSubmit: {
                      source,
                      face: ranges,
                      direction,
                      diameter,
                      stepover,
                    },
                  }}
                  submittedValues={{}}
                  save={(name, value, origin, evaluated) => {
                    if (origin === 'calculation') {
                      const text = isKclCommandValue(value)
                        ? value.valueText
                        : typeof value === 'string'
                          ? value
                          : ''
                      setResults((previous) => ({
                        ...previous,
                        [name]: { text: text.trim(), value: evaluated },
                      }))
                      return
                    }
                    if (name === 'source' && typeof value === 'number')
                      chooseSource(value)
                    if (typeof value !== 'string') return
                    if (name === 'direction') setAxis(value)
                    if (name === 'diameter') setDiameter(value)
                    if (name === 'stepover') setStepover(value)
                  }}
                  selection={{
                    activeName: 'face',
                    selectionRanges: ranges,
                    select: model.focus,
                    update: () => chooseSource(-1),
                  }}
                  renderSelectionList={(selectionRanges, onChange) => (
                    <DialogSelectionListView
                      selectionRanges={selectionRanges}
                      onChange={onChange}
                      state={{
                        status: 'ready',
                        references: primitive
                          ? [
                              {
                                id: primitive.entityId,
                                label: 'Face ' + (primitive.primitiveIndex + 1),
                                code:
                                  face?.identity.uuid ??
                                  'STEP face ' + (primitive.primitiveIndex + 1),
                                enginePrimitiveSelection: primitive,
                              },
                            ]
                          : [],
                      }}
                    />
                  )}
                />
              )}
            />
            <button
              className="mx-3 mb-2 self-start border-none bg-transparent p-0 text-primary"
              type="button"
              onClick={() => {
                setAxis(undefined)
                setDiameter(undefined)
                setStepover('50')
              }}
            >
              Reset to defaults
            </button>
          </ModelingDialogView>
        </div>
      )}
      {preview && (
        <div className={styles.dock}>
          <div className={styles.timeline}>
            {!editing && (
              <button type="button" onClick={() => setEditing(true)}>
                Edit facing
              </button>
            )}
            Time
            <input
              aria-label="Toolpath progress"
              aria-valuetext={
                Math.round(time * 100) + '% of travel at constant speed'
              }
              type="range"
              min="0"
              max="1"
              step="0.001"
              value={time}
              onChange={(event) => {
                controls.cursor.value = { fraction: event.target.valueAsNumber }
              }}
            />
            <output>{Math.round(time * 100)}%</output>
          </div>
          {controls.inspect.value && (
            <ToolpathInspector
              comparison={preview.comparison}
              path={preview}
              controls={controls}
              shortcuts={shortcuts}
            />
          )}
        </div>
      )}
    </>
  )
}
