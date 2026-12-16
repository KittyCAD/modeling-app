import { useEffect, useMemo, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import {
  initialDirection,
  type PlanarFace,
  type FacingSettings,
} from '@src/lib/cam/facing'
import type { CamExecutor } from '@src/lib/cam/executor'
import type { mountModel } from '@src/lib/cam/model'
import styles from './viewer.module.css'

type Model = Exclude<ReturnType<typeof mountModel>, Error>
type Selection = PlanarFace | Error

export function FacingTool({
  model,
  cam,
  authored,
  selection,
  select,
}: {
  model: Model
  cam: CamExecutor
  authored: Selection[]
  selection?: Selection
  select: (value: Selection | undefined) => void
}) {
  useSignals()
  const file = useRef<HTMLInputElement>(null)
  const planner = cam.planner.value
  const face = selection instanceof Error ? undefined : selection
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
  const [axis, setAxis] = useState<string[]>()
  const [time, setTime] = useState(0)
  const direction =
    axis ?? (face ? initialDirection(face) : [0, 1, 0]).map(String)
  const path = useMemo(() => {
    if (!face || !planner || planner instanceof Error) return undefined
    const direction: FacingSettings['direction'] = axis
      ? [Number(axis[0]), Number(axis[1]), Number(axis[2])]
      : initialDirection(face)
    return cam.execute(
      face,
      {
        direction,
        diameter: Number(diameter),
        stepover: Number(stepover) / 100,
      },
      planner
    )
  }, [axis, cam, diameter, face, planner, stepover])
  const error = [selection, planner, path].find(
    (value) => value instanceof Error
  )
  const preview = path instanceof Error ? undefined : path
  useEffect(() => {
    model.show(face, preview)
    return () => model.show()
  }, [model, face, preview])
  useEffect(() => {
    model.seek(time)
  }, [model, preview, time])
  return (
    <>
      <section className={styles.panel} aria-label="Facing settings">
        <div className={styles.row}>
          <strong>Facing</strong>
          <span>S-curve</span>
        </div>
        {authored.length > 0 && (
          <label>
            Source
            <select
              value={selection ? authored.indexOf(selection) : -1}
              onChange={(e) => select(authored[Number(e.target.value)])}
            >
              <option value={-1}>Pick a face</option>
              {authored.map((_, i) => (
                <option key={i} value={i}>
                  KCL facing {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        <p role="status">
          {face
            ? 'Face ' + (face.identity.id + 1) + ' · Rectangular passes'
            : 'Select a flat face on the model.'}
        </p>
        <label>
          Diameter (mm)
          <input
            type="number"
            min="0.01"
            step="any"
            value={diameter}
            onChange={(e) => setDiameter(e.target.value)}
          />
        </label>
        <label>
          Stepover (%)
          <input
            type="number"
            min="1"
            max="100"
            value={stepover}
            onChange={(e) => setStepover(e.target.value)}
          />
        </label>
        <div className={styles.row}>
          Direction
          <button type="button" onClick={() => setAxis(undefined)}>
            Auto
          </button>
        </div>
        <div className={styles.axes}>
          {['X', 'Y', 'Z'].map((name, i) => (
            <label key={name}>
              {name}
              <input
                type="number"
                step="any"
                value={direction[i]}
                onChange={(event) =>
                  setAxis(
                    direction.map((v, j) => (j === i ? event.target.value : v))
                  )
                }
              />
            </label>
          ))}
        </div>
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
        <button type="button" onClick={() => file.current?.click()}>
          {planner && !(planner instanceof Error)
            ? 'Replace planner'
            : 'Load planner (.wasm)'}
        </button>
        {error instanceof Error && <p role="alert">{error.message}</p>}
      </section>
      {preview && (
        <label className={styles.timeline}>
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
            onChange={(event) => setTime(event.target.valueAsNumber)}
          />
          <output>{Math.round(time * 100)}%</output>
        </label>
      )}
    </>
  )
}
