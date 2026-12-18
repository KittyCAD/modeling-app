import { effect, signal, type ReadonlySignal } from '@preact/signals-core'
import type { SketchActivity } from '@src/lib/kcl/machine/sketchActivity'
import type { ActivityTurn } from '@src/lib/zookeeper/applicationActivity'
import {
  ClientCommandError,
  type ClientCommandDefinition,
} from '@src/lib/zookeeper/clientCommands'

export const sketchGuidanceCommand: ClientCommandDefinition = {
  id: 'application.waitForSketch',
  title: 'Guide the next manual sketch step',
  description:
    'Only for a requested walkthrough. Display a short instruction and automatically continue once the user enters a sketch, finishes drawing one shape, or exits. Pass the sketch revision observed before the instruction as after. On armed, end your reply immediately. The app will send the next step.',
  input_schema: {
    type: 'object',
    properties: {
      event: { type: 'string', pattern: '^(entered|drew|exited)$' },
      after: { type: 'integer', minimum: 0 },
      instruction: { type: 'string' },
    },
    required: ['event', 'after', 'instruction'],
    additionalProperties: false,
  },
}

function describe(step: SketchActivity['recent'][number]) {
  if (step.event === 'drew')
    return step.shape === 'arc' ? 'Drew an arc' : 'Drew a ' + step.shape
  return step.event === 'entered' ? 'Entered sketch mode' : 'Exited sketch mode'
}

// Let the current response finish so time spent drawing is outside the billed turn.
export function armSketchStep(
  { event, after, instruction }: Record<string, unknown>,
  view: ReadonlySignal<SketchActivity>,
  turn: ActivityTurn,
  {
    minimumRevision,
    isCurrent,
    resume,
  }: {
    minimumRevision: number
    isCurrent: () => boolean
    resume: (description: string) => void
  }
) {
  if (turn.sketchStep.peek() || turn.pending.peek())
    return new ClientCommandError('A step is already pending. End this reply.')
  if (
    (event !== 'entered' && event !== 'drew' && event !== 'exited') ||
    typeof instruction !== 'string' ||
    !instruction.trim() ||
    instruction.length > 500 ||
    typeof after !== 'number' ||
    !Number.isSafeInteger(after) ||
    after < minimumRevision ||
    after > view.peek().revision
  )
    return new ClientCommandError(
      'Inspect Modeling and supply its current sketch revision, a valid event and a short instruction.'
    )

  const finished = signal(false)
  const step = {
    instruction: instruction.trim(),
    finish: () => {
      finished.value = true
    },
    cancel: () => {
      if (turn.sketchStep.peek() === step) turn.sketchStep.value = undefined
    },
  }
  turn.sketchStep.value = step
  let observed: SketchActivity['recent'][number] | undefined
  const stop = effect(() => {
    if (turn.sketchStep.value !== step || !isCurrent()) {
      step.cancel()
      queueMicrotask(() => stop())
      return
    }
    // Keep a fast user's step even if newer events displace it from history.
    observed ??= view.value.recent.find(
      (item) =>
        item.revision > after &&
        (item.event === event || (event === 'drew' && item.event === 'exited'))
    )
    if (!finished.value || !observed) return
    const match = observed
    queueMicrotask(() => {
      if (turn.sketchStep.peek() !== step) return
      step.cancel()
      if (isCurrent()) resume(describe(match))
    })
  })
  return { armed: true, event }
}
