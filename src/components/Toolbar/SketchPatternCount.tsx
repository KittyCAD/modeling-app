import { SketchSelectionToolPrompt } from '@src/components/Toolbar/SketchToolPrompt'
import { isValidPatternCount } from '@src/machines/sketchSolve/tools/constraintToolHelpers'
import type { ConstraintToolActor } from '@src/machines/sketchSolve/tools/constraintToolMachine'
import { useSelector } from '@xstate/react'
import { useState } from 'react'

export function PatternCountInput({
  value,
  disabled,
  onChange,
  onCancel,
  onCommit,
}: {
  value: string
  disabled: boolean
  onChange: (value: string) => void
  onCancel: () => void
  onCommit?: (count: number) => void
}) {
  const valid = isValidPatternCount(Number(value))
  return (
    <label className="inline-flex items-center gap-2 text-xs text-1">
      Instances
      <input
        aria-label="Pattern count"
        aria-invalid={!valid}
        title={
          onCommit
            ? 'Press Enter to apply. Escape cancels.'
            : 'Choose 2 to 100 instances, including the original.'
        }
        type="number"
        min="2"
        max="100"
        step="1"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && onCommit && !disabled) {
            event.preventDefault()
            event.stopPropagation()
            if (valid) onCommit(Number(value))
          }
          if (event.key === 'Escape' && !disabled) {
            event.preventDefault()
            event.stopPropagation()
            onCancel()
          }
        }}
        className="w-16 rounded border b-4 bg-1 p-1 text-1"
      />
    </label>
  )
}

export function SelectedPatternCount({
  count,
  disabled,
  onCommit,
}: {
  count: number
  disabled: boolean
  onCommit: (count: number) => void
}) {
  const [value, setValue] = useState(String(count))
  return (
    <PatternCountInput
      value={value}
      disabled={disabled}
      onChange={setValue}
      onCancel={() => setValue(String(count))}
      onCommit={(next) => {
        if (next !== count) onCommit(next)
      }}
    />
  )
}

export function SketchPatternCount({
  actor,
  selectionCount,
  onCancel,
}: {
  actor: ConstraintToolActor
  selectionCount: number
  onCancel: () => void
}) {
  const value = useSelector(actor, (snapshot) => snapshot.context.patternCount)
  const disabled = useSelector(actor, (snapshot) =>
    snapshot.matches('applying')
  )
  return (
    <SketchSelectionToolPrompt
      actor={actor}
      tool="pattern"
      selectionCount={selectionCount}
    >
      <div className="mt-1">
        <PatternCountInput
          value={value}
          disabled={disabled}
          onChange={(value) => actor.send({ type: 'set pattern count', value })}
          onCancel={onCancel}
        />
      </div>
    </SketchSelectionToolPrompt>
  )
}
