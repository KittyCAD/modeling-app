import type { ReactNode } from 'react'
import type { ConstraintToolActor } from '@src/machines/sketchSolve/tools/constraintToolMachine'
import { useSelector } from '@xstate/react'

export function SketchToolPrompt({
  message,
  children,
}: {
  message: string
  children?: ReactNode
}) {
  return (
    <div className="mt-2 py-1 px-2 bg-2 text-1 border b-4 rounded shadow-lg">
      <p className="text-xs" role="status">
        {message}
      </p>
      {children}
    </div>
  )
}

export function SketchSelectionToolPrompt({
  actor,
  tool,
  selectionCount,
  children,
}: {
  actor: ConstraintToolActor
  tool: 'mirror' | 'pattern'
  selectionCount: number
  children?: ReactNode
}) {
  const shiftHeld = useSelector(actor, (snapshot) => snapshot.context.shiftHeld)
  const applying = useSelector(actor, (snapshot) =>
    snapshot.matches('applying')
  )
  const selectingObjects = shiftHeld || selectionCount === 0
  const message = applying
    ? tool === 'mirror'
      ? 'Creating mirror...'
      : 'Creating pattern...'
    : selectingObjects
      ? tool === 'mirror'
        ? 'Select elements to mirror. Hold Shift to select multiple elements, then release Shift to choose an axis line.'
        : 'Select objects to repeat. Hold Shift to select multiple objects, then release Shift to choose a guide.'
      : tool === 'mirror'
        ? 'Select a mirror axis. Hold Shift to add more elements.'
        : 'Select a guide line, arc, or circle. Hold Shift to add more objects.'
  return <SketchToolPrompt message={message}>{children}</SketchToolPrompt>
}
