import { effect, type ReadonlySignal } from '@preact/signals-core'
import type { ExecState } from '@src/lang/wasm'
import {
  type Inputs,
  inspectBody,
  inspectScene,
  type KclGeometryService,
} from '@src/lib/kcl/execution/inspectGeometry'
import {
  sameSource,
  type KclSourceSnapshot,
} from '@src/lib/kcl/execution/sources'
import type { KclSession } from '@src/lib/kcl/modeling/session'
import type {
  KclGeometryResource,
  KclSceneResource,
} from '@src/lib/kcl/scene/open'

type Mode = 'interactive' | 'live'
type GeometryAccess = Pick<KclSceneResource['runtime'], 'ast' | 'exportModel'>
export type BindGeometry = (
  session: Session,
  mode: Mode
) => ReturnType<typeof geometrySession>
type Session = Pick<KclSession, 'execute' | 'dispose'> & {
  resource: ReadonlySignal<KclGeometryResource | KclSceneResource | undefined>
}

interface Evaluation {
  sources: KclSourceSnapshot
  result: ExecState
  scene: KclGeometryResource | KclSceneResource
  current: () => boolean
}

/** A Modeling session always builds its own editable scene. Read-only consumers
 * may borrow the evaluated variables or inspect that exact scene while live. */
export function createGeometryExecution(inputs: Inputs, lifetime: AbortSignal) {
  const live = new Map<Session, Evaluation>()
  const pending = new Map<
    Session,
    { sources: KclSourceSnapshot; done: Promise<undefined> }
  >()
  // A read-only consumer may join a running scene, but never wait on an
  // interactive view that has not acquired a viewport yet.
  async function waitForExecution(
    sources: KclSourceSnapshot,
    signal: AbortSignal
  ) {
    for (const work of pending.values()) {
      if (!sameSource(work.sources, sources)) {
        continue
      }
      const cancelled = Promise.withResolvers<undefined>()
      const abort = () => cancelled.resolve(undefined)
      signal.throwIfAborted()
      signal.addEventListener('abort', abort, { once: true })
      try {
        await Promise.race([work.done, cancelled.promise])
      } finally {
        signal.removeEventListener('abort', abort)
      }
      break
    }
    signal.throwIfAborted()
  }
  // A successful scene can leave data behind without retaining its session.
  // Only inspection can establish the separate cached single-solid verdict.
  let recent: Pick<Evaluation, 'sources' | 'result'> | undefined
  let saved: { sources: KclSourceSnapshot; result: ExecState } | undefined
  function matching(sources: KclSourceSnapshot) {
    for (const evaluation of live.values()) {
      if (evaluation.current() && sameSource(evaluation.sources, sources)) {
        return evaluation
      }
    }
  }
  const inspect: KclGeometryService['inspect'] = async (snapshot, signal) => {
    const run = AbortSignal.any([lifetime, signal])
    run.throwIfAborted()
    if (saved && sameSource(saved.sources, snapshot)) {
      return 'solid'
    }
    const captured = {
      src: snapshot.src,
      files: new Map(
        [...snapshot.files].map(([path, bytes]) => [path, bytes.slice()])
      ),
    }
    await waitForExecution(captured, run)
    const evaluation = matching(captured)
    if (evaluation) {
      const { scene } = evaluation
      const send =
        scene.presentation === 'geometry-only'
          ? scene.send
          : scene.commands.sendSceneCommand
      if (send) {
        const summary = await inspectScene(
          { send, isConnected: evaluation.current },
          run
        ).catch(() => undefined)
        run.throwIfAborted()
        if (summary && evaluation.current()) {
          return summary
        }
      }
    }
    const result = await inspectBody(inputs, captured, run, (result) => {
      if (!run.aborted) {
        saved = { sources: captured, result }
      }
    })
    run.throwIfAborted()
    return result ?? 'unknown'
  }
  return {
    inspect,
    detached(sources: KclSourceSnapshot) {
      if (lifetime.aborted) return
      if (recent && sameSource(recent.sources, sources)) return recent.result
      if (saved && sameSource(saved.sources, sources)) return saved.result
    },
    // A cached result alone cannot export solids. Only the runtime that
    // produced these entity IDs can supply the corresponding mesh and AST.
    runtimeFor(result: ExecState): GeometryAccess | undefined {
      for (const entry of live.values()) {
        if (entry.result === result && entry.current()) {
          return entry.scene.runtime
        }
      }
    },
    release(session: Session) {
      live.delete(session)
    },
    async execute(
      session: Session,
      mode: Mode,
      sources: KclSourceSnapshot,
      signal: AbortSignal,
      configuration?: object
    ) {
      if (mode !== 'interactive') {
        // Let active Modeling subscribers start the same executor capture first.
        await Promise.resolve()
        signal.throwIfAborted()
        if (pending.size) {
          await waitForExecution(sources, AbortSignal.any([lifetime, signal]))
        }
        if (lifetime.aborted) {
          return new Error('KCL settings changed during execution')
        }
        const reusable = matching(sources)
        if (reusable) {
          return { result: reusable.result }
        }
      }
      live.delete(session)
      const completed = Promise.withResolvers<undefined>()
      const work = { sources, done: completed.promise }
      if (mode !== 'interactive' || session.resource.peek()) {
        pending.set(session, work)
      }
      try {
        const outcome = await session.execute(sources, signal, configuration)
        const scene = session.resource.peek()
        if (
          outcome instanceof Error ||
          !scene ||
          signal.aborted ||
          lifetime.aborted
        ) {
          return outcome
        }
        const { runtime } = scene
        const revision = runtime.executionRevision.peek()
        const current = () =>
          session.resource.value === scene &&
          scene.isConnected() &&
          (scene.presentation === 'geometry-only' ||
            !scene.machineInput?.isDraft?.()) &&
          !runtime.executing.value &&
          !runtime.failed.value &&
          runtime.state.value === outcome.result &&
          runtime.executionRevision.value === revision
        if (current()) {
          recent = { sources, result: outcome.result }
          live.set(session, { scene, current, sources, result: outcome.result })
        }
        return outcome
      } finally {
        if (pending.get(session) === work) {
          pending.delete(session)
        }
        completed.resolve(undefined)
      }
    },
  }
}

/** Sessions outlive changes to the execution settings. Bind each run to the
 * geometry service active when its source capture is consumed. */
export function geometrySession(
  read: () => ReturnType<typeof createGeometryExecution> | undefined,
  session: Session,
  mode: Mode
): Pick<KclSession, 'execute' | 'dispose'> & {
  runtimeFor: (result: ExecState) => GeometryAccess | undefined
} {
  const stop = effect(() => {
    if (!session.resource.value) {
      read()?.release(session)
    }
  })
  return {
    runtimeFor: (result) => read()?.runtimeFor(result),
    execute: (sources, signal, configuration) => {
      const execution = read()
      return execution
        ? execution.execute(session, mode, sources, signal, configuration)
        : session.execute(sources, signal, configuration)
    },
    dispose: () => {
      stop()
      read()?.release(session)
      session.dispose()
    },
  }
}
