import type { OnClickCallbackArgs } from '@src/clientSideScene/sceneInfra'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scheduler from 'effect/Scheduler'
import * as Fiber from 'effect/Fiber'
import type {
  Listen,
  PickStage,
  SketchHost,
  SketchInput,
} from '@src/lib/kcl/sketch/workflow'

const accepted = {
  point: ['add point'],
  endpoint: ['add point', 'constrain draft segment'],
  preview: ['add point'],
  existingPoint: ['picked point'],
  move: ['pointer moved'],
  continue: ['finish line chain', 'start next draft line'],
  interaction: ['confirmed'],
  stroke: ['stroke'],
} as const satisfies Record<PickStage['kind'], readonly SketchInput['type'][]>

/** Escape backs out of a stage. Unequip lets the tool roll back its draft. */
type InputFor<K extends PickStage['kind']> = Extract<
  SketchInput,
  {
    type: (typeof accepted)[K][number] | 'escape' | 'unequip'
  }
>

function accepts<K extends PickStage['kind']>(
  kind: K,
  input: SketchInput
): input is InputFor<K> {
  return (
    input.type === 'escape' ||
    input.type === 'unequip' ||
    accepted[kind].some((type) => input.type === type)
  )
}

export interface SketchSession extends Omit<SketchHost, 'deleteDraft'> {
  readonly discardDraft: Effect.Effect<void>
  readonly signal: AbortSignal
  pick: <S extends PickStage>(stage: S) => Effect.Effect<InputFor<S['kind']>>
}

export const SketchSession =
  Context.GenericTag<SketchSession>('kcl/SketchSession')

/** The native model must stay alive until an in-flight edit settles. */
export function nativeEdit<A>(work: () => Promise<A>) {
  return Effect.uninterruptible(
    Effect.tryPromise({
      try: work,
      catch: (cause) =>
        cause instanceof Error
          ? cause
          : new Error('Sketch edit failed', { cause }),
    })
  )
}

export type SketchWorkflow = Effect.Effect<void, Error, SketchSession>

/** One fiber owns the scene until its last listener and native preview have drained. */
export function runInteraction(
  program: SketchWorkflow,
  host: SketchHost,
  listen: Listen,
  done: () => void
) {
  const lifetime = new AbortController()
  let waiting: ((input: SketchInput) => void) | undefined
  let closing = false
  // Wait for the new draft ID before snapping a quick second click.
  let pendingEndpoint:
    | {
        input?: OnClickCallbackArgs | 'escape'
        onClick: (click: OnClickCallbackArgs) => void
      }
    | undefined
  function bufferEndpoint() {
    function onClick(click: OnClickCallbackArgs) {
      if (
        pendingEndpoint?.onClick === onClick &&
        click.mouseEvent.which === 1 &&
        click.intersectionPoint?.twoD
      ) {
        pendingEndpoint.input ??= click
      }
    }
    pendingEndpoint = { onClick }
    host.sceneInfra.setCallbacks({ onClick })
    lifetime.signal.addEventListener('abort', stopBuffering, { once: true })
  }
  function stopBuffering() {
    if (!pendingEndpoint) return
    if (host.sceneInfra.onClickCallback === pendingEndpoint.onClick) {
      host.sceneInfra.setCallbacks({ onClick: () => {} })
    }
    lifetime.signal.removeEventListener('abort', stopBuffering)
    pendingEndpoint = undefined
  }
  const finished = Promise.withResolvers<undefined>()

  function pick<S extends PickStage>(stage: S) {
    return Effect.suspend(() => {
      const queued = pendingEndpoint?.input
      stopBuffering()
      if (closing) return Effect.succeed({ type: 'unequip' } as const)
      const controller = new AbortController()
      let release: ReturnType<Listen> | undefined
      // Detach synchronously so the same pointer dispatch cannot hit a stale listener.
      let pending: Promise<void> | void
      function detach() {
        waiting = undefined
        controller.abort()
        const remove = release
        release = undefined
        if (remove) pending = remove()
      }
      const input = Effect.async<InputFor<S['kind']>>((resume) => {
        const receive = (event: SketchInput) => {
          if (waiting !== receive || !accepts<S['kind']>(stage.kind, event))
            return
          detach()
          if (
            stage.kind === 'point' &&
            stage.queueEndpoint &&
            event.type === 'add point'
          ) {
            bufferEndpoint()
          }
          resume(Effect.succeed(event))
        }
        lifetime.signal.addEventListener('abort', detach, { once: true })
        waiting = receive
        release = listen(stage, receive, controller.signal)
        if (stage.kind === 'endpoint' && queued) {
          if (queued === 'escape') receive({ type: 'escape' })
          else void host.sceneInfra.onClickCallback(queued)
        }
      })
      return Effect.ensuring(
        input,
        Effect.suspend(() => {
          lifetime.signal.removeEventListener('abort', detach)
          detach()
          const drain = pending
          return drain ? Effect.promise(() => drain) : Effect.void
        })
      )
    })
  }
  let hasDraft = false
  const signal = lifetime.signal
  const session: SketchSession = {
    ...host,
    signal,
    pick,
    publish: (edit, commit) => {
      if (!signal.aborted) host.publish(edit, commit)
    },
    draft: (entities) => {
      if (signal.aborted) return
      hasDraft = true
      host.draft(entities)
    },
    clearDraft: () => {
      hasDraft = false
      if (!signal.aborted) host.clearDraft()
    },
    discardDraft: Effect.uninterruptible(
      Effect.promise(async () => {
        if (signal.aborted || !hasDraft) return
        hasDraft = false
        await host.deleteDraft()
      })
    ),
    report: (reason) => {
      if (!signal.aborted) host.report(reason)
    },
  }
  const fiber = Effect.runFork(
    // A workflow can restore confirmed geometry before it returns. Discard
    // whatever it still owns, including drafts left by a failed native edit.
    Effect.provideService(
      Effect.ensuring(program, session.discardDraft),
      SketchSession,
      session
    ),
    // Install the next pick before the next pointer event, even for stages
    // with no native edit between them (e.g. an angled rectangle's width).
    { scheduler: Scheduler.makeBatched(queueMicrotask) }
  )
  fiber.addObserver((exit) => {
    const cancelled = signal.aborted
    lifetime.abort()
    finished.resolve(undefined)
    if (cancelled) return
    if (Exit.isFailure(exit)) host.report(Cause.squash(exit.cause))
    done()
  })

  // Let the workflow settle its own draft. The next pick after a native edit
  // must see unequip before accepting any buffered input.
  function dispose() {
    if (!closing && !signal.aborted) {
      closing = true
      stopBuffering()
      waiting?.({ type: 'unequip' })
    }
    return finished.promise
  }

  return {
    send(input: SketchInput) {
      if (signal.aborted || closing) return
      if (pendingEndpoint && input.type === 'escape') {
        pendingEndpoint.input = 'escape'
        return
      }
      if (input.type === 'unequip' || (!waiting && input.type === 'escape')) {
        void dispose()
        return
      }
      waiting?.(input)
    },
    dispose,
    // When the view disappears or the document changes, its draft IDs
    // are no longer safe to use. Suppress all writes, including rollback.
    interrupt() {
      if (!signal.aborted) {
        lifetime.abort()
        void Effect.runPromise(Fiber.interrupt(fiber))
      }
      return finished.promise
    },
  }
}
