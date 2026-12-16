import { useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { hotkeyDisplay } from '@src/lib/hotkeys'
import usePlatform from '@src/hooks/usePlatform'
import type { Toolpath } from '@src/lib/cam/facing'
import type { CamControls, CamAction } from '@src/lib/cam/debug'
import styles from './viewer.module.css'

const kind = { rapid: 'Start', line: 'Line', cw: 'CW arc', ccw: 'CCW arc' }
const mm = (value: number) => Number(value.toFixed(3))

export function ToolpathInspector({
  comparison,
  path,
  controls,
  shortcuts,
}: {
  comparison?: string
  path: Toolpath
  controls: CamControls
  shortcuts: Partial<Record<CamAction, readonly string[]>>
}) {
  useSignals()
  const platform = usePlatform()
  const hint = (action: CamAction) => hotkeyDisplay(shortcuts[action], platform)
  const { input, moves, fractions, elapsedMs } = path.trace
  const time = controls.cursor.value.fraction
  const index = controls.moveIndex(fractions)
  const move = moves[index]
  const [copy, setCopy] = useState<{ path: Toolpath; message: string }>()
  async function copyCase() {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          { planner: 'facing_v1', units: 'mm', input, moves },
          null,
          2
        )
      )
      setCopy({ path, message: 'Copied' })
    } catch {
      setCopy({ path, message: 'Copy failed' })
    }
  }
  return (
    <section className={styles.inspector} aria-label="Toolpath inspector">
      <div>
        <button
          type="button"
          title={hint('previous')}
          disabled={!controls.available('previous')}
          onClick={() => controls.run('previous')}
          aria-label="Previous move"
        >
          ←
        </button>
        <strong>
          Move {index + 1} / {moves.length}
        </strong>
        <button
          type="button"
          title={hint('next')}
          disabled={!controls.available('next')}
          onClick={() => controls.run('next')}
          aria-label="Next move"
        >
          →
        </button>
        <span className="font-mono">
          {kind[move.kind]} → X {mm(move.x)} · Y {mm(move.y)} mm
        </span>
        <span className="ml-auto">
          {mm(path.length * time)} / {mm(path.length)} mm
        </span>
      </div>
      <div>
        <span title="Projected width × height in the face frame">
          Bounds {mm(input.width)} × {mm(input.height)} mm
        </span>
        <span>
          Ø {mm(input.diameter)} mm · {mm(input.stepover * 100)}%
        </span>
        <span
          className="ml-auto"
          title="Time inside the planner adapter, excluding rendering"
        >
          Planner {elapsedMs < 0.01 ? '<0.01' : elapsedMs.toFixed(2)} ms
        </span>
      </div>
      <div>
        <label title={hint('bounds')}>
          <input
            type="checkbox"
            checked={controls.bounds.value}
            onChange={() => controls.run('bounds')}
          />
          Bounds
        </label>
        <label title={hint('endpoints')}>
          <input
            type="checkbox"
            checked={controls.endpoints.value}
            onChange={() => controls.run('endpoints')}
          />
          Endpoints
        </label>
        <label>
          <input
            type="checkbox"
            checked={controls.cutter.value}
            onChange={() => {
              controls.cutter.value = !controls.cutter.value
            }}
          />
          Cutter
        </label>
        <span role="status" className="ml-auto">
          {comparison}
        </span>
        <button
          type="button"
          title={hint('rerun') ?? 'Compare another run with these moves'}
          onClick={() => controls.run('rerun')}
        >
          Run again
        </button>
        <button
          type="button"
          title="Copy planner inputs and raw moves as JSON"
          onClick={() => void copyCase()}
        >
          {copy?.path === path ? copy.message : 'Copy case'}
        </button>
      </div>
    </section>
  )
}
