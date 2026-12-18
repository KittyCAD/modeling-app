import { effect, signal, type ReadonlySignal } from '@preact/signals-core'
import type { SketchActivity } from '@src/lib/kcl/machine/sketchActivity'
import type { ActivityTurn } from '@src/lib/zookeeper/applicationActivity'
import {
  ClientCommandError,
  type ClientCommandDefinition,
} from '@src/lib/zookeeper/clientCommands'

export function guideEvent(target: unknown) {
  if (target === 'kcl.modeling.startSketch') return 'entered'
  if (target === 'kcl.modeling.exitSketch') return 'exited'
}

export const guideCommand: ClientCommandDefinition = {
  id: 'application.guide',
  title: 'Show a control for a hands-on lesson',
  description:
    'Before telling a learner to click Start Sketch or Exit Sketch, send the instruction here. Reveals Modeling for Start Sketch, checks and highlights the button, then continues after sketch entry or exit. If armed, end your reply. If rejected, address the blocker without repeating the instruction.',
  input_schema: {
    type: 'object',
    properties: {
      target: {
        type: 'string',
        pattern: '^kcl[.]modeling[.](startSketch|exitSketch)$',
      },
      instruction: { type: 'string' },
    },
    required: ['target', 'instruction'],
    additionalProperties: false,
  },
}

export const sketchGuidanceCommand: ClientCommandDefinition = {
  id: 'application.waitForSketch',
  title: 'Guide the next manual sketch step',
  description:
    'For hands-on lessons, wait for one drawing with event drew and the observed sketch revision as after. Prefer application.guide for Start Sketch and Exit Sketch. On armed, end your reply immediately.',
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

export function validSketchInstruction(text: unknown): text is string {
  return typeof text === 'string' && !!text.trim() && text.length <= 500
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
    control,
    isCurrent,
    resume,
  }: {
    minimumRevision: number
    control?: HTMLButtonElement
    isCurrent: () => boolean
    resume: (description: string) => void
  }
) {
  if (turn.sketchStep.peek() || turn.pending.peek())
    return new ClientCommandError('A step is already pending. End this reply.')
  if (
    (event !== 'entered' && event !== 'drew' && event !== 'exited') ||
    !validSketchInstruction(instruction) ||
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
    if (!observed && control) {
      control.setAttribute('data-guided', '')
      return () => control.removeAttribute('data-guided')
    }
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
