import { CustomIcon } from '@src/components/CustomIcon'
import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { assemblyView, type Drawing } from '@src/lib/workInstructions/viewer'
import { useEffect, useRef, useState } from 'react'

export function Preview({
  model,
  steps,
  index,
  onSelect,
  run,
}: {
  model: SolidModel
  steps: Drawing['steps']
  index: number
  onSelect: (part: string) => void
  run: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<ReturnType<typeof assemblyView> | undefined>(undefined)
  const select = useRef(onSelect)
  const [error, setError] = useState(false)
  const [context, setContext] = useState(true)
  const [exploded, setExploded] = useState(false)
  const step = steps[index]
  useEffect(() => {
    select.current = onSelect
  }, [onSelect])
  useEffect(() => {
    if (!canvas.current) {
      return
    }
    try {
      const active = assemblyView(canvas.current, model, (key) =>
        select.current(key)
      )
      view.current = active
      return () => {
        active.dispose()
        view.current = undefined
      }
    } catch {
      setError(true)
    }
  }, [model])
  useEffect(() => {
    view.current?.show({ steps, index, exploded, context: context && !run })
  }, [steps, index, exploded, context, run])
  const part = model.parts.find((p) => p.key === step.part)
  return (
    <div className="wi-viewport">
      <canvas ref={canvas} aria-label="Assembly step in 3D" />
      {error ? (
        <p role="alert">
          The assembly viewer requires WebGL 2. Text instructions and plan files
          are still available.
        </p>
      ) : (
        <>
          <div className="wi-viewport-tools">
            <button
              type="button"
              onClick={() => view.current?.fit()}
              aria-label="Fit assembly"
              title="Fit assembly"
            >
              <CustomIcon aria-hidden="true" name="viewFrame" />
            </button>
            <button
              type="button"
              aria-pressed={exploded}
              onClick={() => setExploded(!exploded)}
            >
              <CustomIcon aria-hidden="true" name="split" /> Explode
            </button>
            {!run && (
              <button
                type="button"
                aria-pressed={context}
                onClick={() => setContext(!context)}
                title="Show upcoming parts"
              >
                Ghost
              </button>
            )}
          </div>
          <div className="wi-viewport-legend">
            <span>
              <i />
              {part?.label}
            </span>
            {step.kind === 'place' && (
              <button
                type="button"
                onClick={() =>
                  view.current?.show(
                    { steps, index, exploded, context: context && !run },
                    true
                  )
                }
              >
                <CustomIcon aria-hidden="true" name="play" /> Motion
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
