import isEqual from 'react-fast-compare'
import { canAutomaticallyRecoverEngine } from '@src/lib/engineConnection/recovery'
import type { CameraViewState } from '@kittycad/lib'
import { SceneExecutionEvents } from '@src/lib/kcl/scene/execution'
import { SceneDisconnected } from '@src/lib/kcl/scene/recovery'
import { effect, signal } from '@preact/signals-core'
import type { ExecState } from '@src/lang/wasm'
import type {
  KclGeometryResource,
  KclSceneResource,
  OpenKclScene,
} from '@src/lib/kcl/scene/open'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { isErr, reportRejection } from '@src/lib/trap'
import type {
  ConnectionDisposition,
  SceneConnectionPolicy,
} from '@src/lib/kcl/scene/connectionHandoff'

const EXECUTION_INACTIVITY_MS = 60_000

type KclConnectionState =
  | { type: 'preparing' | 'connecting' | 'ready' | 'closed' | 'idle' }
  | { type: 'error'; error: Error }
/**
 * One attempt to obtain a `KclSceneResource` from `openKclScene`.
 * `replaceScene` replaces this object; `current` checks its identity before an async
 * callback can publish a resource or change the session's connection state.
 */
function opening<Resource>() {
  return {
    // Passed to `openKclScene`; aborting closes connection work and makes its
    // checks after WASM/SceneInfra startup reject late resources.
    lifetime: new AbortController(),
    // `execute` may arrive before a viewport attaches. `openAndAttachScene`
    // resolves this with the connection and runtime; `fail`/`dispose` resolve an `Error`.
    ready: Promise.withResolvers<Resource | Error>(),
    // Lets queued/running executions return an error immediately on connection
    // loss. The runtime's separate native queue still waits before freeing WASM.
    closed: Promise.withResolvers<Error>(),
    // Set after `execute` calls `frameModel` for the first successful streamed
    // model. Later edits/reattachments and recovered connections retain the user's camera.
    framed: false,
    initialCamera: undefined as CameraViewState | undefined,
    // `beginOpeningAttempt` installs the startup deadline; each `execute` has
    // its own run timer.
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  }
}

/**
 * Owns one editor view's engine connection and native runtime across reconnects.
 * `KclScene` attaches a Modeling viewport. Detaching it preserves the runtime
 * and camera by default. A layout can opt into releasing the transport on
 * detach. Drawings opens its geometry-only connection on the first execution.
 *
 * The first Modeling attachment with usable dimensions opens the scene. `execute`
 * can arrive earlier: it captures the current opening attempt and waits for that
 * attempt's `ready` promise. Execution and preference updates share a session
 * queue; the native runtime separately serializes access to its WASM memory.
 *
 * Recovery replaces the opening attempt and scene, while retaining the session
 * and saved camera. Callbacks check their captured attempt before publishing
 * results, so a retired connection cannot replace the current scene.
 */
export function createKclSession<
  Resource extends KclSceneResource | KclGeometryResource,
>(
  open: OpenKclScene<Resource>,
  onSceneReplaced: () => void = () => {},
  isBusy: () => boolean = () => false,
  sizeWithoutViewport?: { width: number; height: number }
) {
  const element = document.createElement('div')
  Object.assign(element.style, {
    width: '100%',
    height: '100%',
    position: 'relative',
  })
  const state = signal<KclConnectionState>({ type: 'preparing' })
  const resource = signal<Resource | undefined>(undefined)
  let attempt = opening<Resource>()
  const observers = new Set<ResizeObserver>()
  const detachments = new Set<() => void>()
  let started = false
  let disposed = false
  let queue: Promise<unknown> = Promise.resolve()
  let retired: Promise<void> | undefined
  let connectionPolicy: SceneConnectionPolicy | undefined
  let parked = false
  let handoffPending = false
  let stopSettings: (() => void) | undefined
  // Renderer swaps preserve the full camera. Recovery continues to honor a
  // projection preference changed while the connection was unavailable.
  let savedCamera:
    | { view: CameraViewState; projection: 'snapshot' | 'settings' }
    | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let retryCount = 0
  let lastInput = Date.now()
  const cancelRetry = () => {
    clearTimeout(retryTimer)
    retryTimer = undefined
  }
  const rememberCamera = (projection: 'snapshot' | 'settings' = 'settings') => {
    const active = resource.peek()
    if (
      active &&
      active.presentation !== 'geometry-only' &&
      (attempt.framed || (active.presentation === 'local' && !savedCamera))
    ) {
      const view = active.snapshotCamera()
      // This scene is retiring. Restoring its untouched default camera would
      // consume the next scene's first fit before a model loads.
      if (
        active.presentation === 'local' &&
        isEqual(view, attempt.initialCamera) &&
        active.localHost?.claimInitialCameraFrame?.()
      )
        return
      savedCamera = { view, projection }
    }
  }
  const retry = (consumeBudget = true) => {
    cancelRetry()
    if (
      disposed ||
      !canAutomaticallyRecoverEngine(retryCount + 1) ||
      navigator.onLine === false
    )
      return
    const container = element.parentElement
    if (
      (!container && !sizeWithoutViewport) ||
      document.visibilityState === 'hidden'
    )
      return
    retryTimer = setTimeout(
      () => {
        recover(container)
        if (consumeBudget) retryCount += 1
      },
      500 * (retryCount + 1)
    )
  }
  const current = (owner: typeof attempt) =>
    !disposed &&
    attempt === owner &&
    !owner.lifetime.signal.aborted &&
    state.peek().type !== 'error'
  // Orders session-level execution and preference application. Native execution,
  // exports, and freeing memory are serialized separately by `createKclRuntime`.
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work)
    queue = result.catch(() => undefined)
    return result
  }
  // Hide the failed resource immediately, but retain its disposal promise so
  // opening a replacement waits for pending native work to finish.
  const retire = (disposition: ConnectionDisposition = 'drop') => {
    stopSettings?.()
    stopSettings = undefined
    const active = resource.peek()
    resource.value = undefined
    retired = Promise.all([
      retired,
      active?.presentation === 'geometry-only'
        ? active.dispose()
        : active?.dispose(disposition),
    ])
      .then(() => undefined)
      .catch(reportRejection)
  }
  const fail = (error: Error, owner = attempt) => {
    if (!current(owner)) return
    clearTimeout(owner.timer)
    const requested =
      error instanceof SceneDisconnected &&
      error.details.reconnectRequested === true
    if (requested) retryCount = 0
    rememberCamera()
    state.value = { type: 'error', error }
    owner.lifetime.abort()
    owner.ready.resolve(error)
    owner.closed.resolve(error)
    retire()
    if (
      (error instanceof SceneDisconnected && error.retryable) ||
      (retryCount > 0 &&
        !(error instanceof SceneDisconnected && !error.retryable))
    )
      retry(!requested)
  }
  // Wait for the previous runtime to release its native resources before opening
  // a replacement. A result that arrives after cancellation still needs disposal.
  const openAndAttachScene = async (
    size: { width: number; height: number },
    owner: typeof attempt
  ) => {
    try {
      if (retired) await retired
      if (!current(owner)) return
      // A handoff can rebuild the viewport without opening a connection.
      // Only the policy's cold path should show connection progress.
      const policy = connectionPolicy
      const connecting = () => {
        if (current(owner) && state.peek().type === 'preparing')
          state.value = { type: 'connecting' }
      }
      if (!policy) connecting()
      const opened = await open(
        size,
        owner.lifetime.signal,
        (error) => fail(error, owner),
        policy && observeConnectionOpening(policy, connecting)
      )
      if (opened instanceof Error) {
        fail(opened, owner)
        return
      }
      if (!current(owner)) {
        await opened.dispose()
        return
      }
      clearTimeout(owner.timer)
      if (opened.presentation === 'local')
        owner.initialCamera = opened.snapshotCamera()
      if (opened.presentation !== 'geometry-only')
        element.appendChild(opened.element)
      resource.value = opened
      state.value = { type: 'ready' }
      lastInput = Date.now()
      owner.ready.resolve(opened)
      if (opened.presentation === 'geometry-only') return
      stopSettings = effect(() => {
        void opened.preferences.camera.value
        void opened.preferences.appearance.value
        void enqueue(async () => {
          if (current(owner)) await opened.applySettings()
        }).catch((cause) =>
          fail(
            isErr(cause)
              ? cause
              : new Error('Unable to apply scene settings', { cause }),
            owner
          )
        )
      })
      await opened.resize(size)
      if (current(owner)) opened.resume()
    } catch (cause) {
      fail(
        isErr(cause) ? cause : new Error('Unable to open the scene', { cause }),
        owner
      )
    }
  }
  // Arm the deadline before asynchronous opening, including any wait for the
  // previous scene's disposal. `started` prevents resize events from launching
  // the initial attempt repeatedly; `recover` explicitly creates later attempts.
  const beginOpeningAttempt = (size: { width: number; height: number }) => {
    const owner = attempt
    started = true
    owner.timer = setTimeout(
      () => fail(new Error('Opening the KCL scene timed out'), owner),
      60_000
    )
    void openAndAttachScene(size, owner)
  }
  const resetAttempt = (disposition: ConnectionDisposition) => {
    const previous = attempt
    clearTimeout(previous.timer)
    previous.lifetime.abort()
    const error = new Error(
      disposition === 'handoff'
        ? 'The Modeling view was detached'
        : 'The scene connection was replaced'
    )
    previous.ready.resolve(error)
    previous.closed.resolve(error)
    retire(disposition)
    attempt = opening<Resource>()
    started = false
    state.value = { type: parked ? 'preparing' : 'connecting' }
  }
  const finishHandoff = () => {
    if (!handoffPending || disposed) return
    handoffPending = false
    rememberCamera('snapshot')
    parked = true
    resetAttempt('handoff')
    retryCount = 0
  }
  // A renderer change needs a new connection even when the old one is healthy.
  // Keep the session and camera, and settle calls waiting on the retired attempt.
  const replaceScene = (
    projection: 'snapshot' | 'settings' = 'settings',
    replayRetainedModel = true
  ) => {
    if (disposed) return
    finishHandoff()
    cancelRetry()
    rememberCamera(projection)
    resetAttempt('drop')
    const container = element.parentElement
    if (container && container.clientWidth >= 4 && container.clientHeight >= 4)
      beginOpeningAttempt({
        width: container.clientWidth,
        height: container.clientHeight,
      })
    else if (sizeWithoutViewport) beginOpeningAttempt(sizeWithoutViewport)
    if (replayRetainedModel && !parked) onSceneReplaced()
  }
  // Modeling recovers from an attached viewport; Drawings uses its fixed opening size.
  const recover = (container: HTMLElement | null) => {
    if (
      disposed ||
      (!sizeWithoutViewport &&
        (!container ||
          element.parentElement !== container ||
          container.clientWidth < 4 ||
          container.clientHeight < 4))
    )
      return
    if (!canAutomaticallyRecoverEngine(retryCount + 1)) return
    const failed = state.peek()
    if (
      failed.type === 'error' &&
      failed.error instanceof SceneDisconnected &&
      !failed.error.retryable
    )
      return
    const stale = resource.peek()?.isConnected?.() === false
    if (failed.type !== 'error' && failed.type !== 'idle' && !stale) return
    if (stale) fail(new Error('The scene connection expired'))
    replaceScene()
  }
  const recoverWithoutViewport = () => {
    if (document.visibilityState !== 'hidden') recover(null)
  }
  const onlineWithoutViewport = () => {
    retryCount = 0
    recoverWithoutViewport()
  }
  if (sizeWithoutViewport) {
    window.addEventListener('online', onlineWithoutViewport)
    document.addEventListener('visibilitychange', recoverWithoutViewport)
  }
  const restoreSavedCamera = async (
    scene: KclSceneResource,
    owner: typeof attempt
  ) => {
    const camera = savedCamera
    if (!camera) return false
    await scene.restoreCamera({
      ...camera.view,
      is_ortho:
        camera.projection === 'snapshot'
          ? camera.view.is_ortho
          : scene.preferences.camera.peek().cameraProjection === 'orthographic',
    })
    if (
      scene.presentation === 'local' &&
      current(owner) &&
      savedCamera === camera
    )
      savedCamera = undefined
    return true
  }
  const idle = setInterval(() => {
    const active = resource.peek()
    if (active?.presentation !== 'streamed') return
    const timeout = active.preferences.idleTimeout.peek()
    if (!timeout || state.peek().type !== 'ready') return
    if (active.runtime.executing.peek() || isBusy()) {
      lastInput = Date.now()
      return
    }
    if (Date.now() - lastInput < timeout) return
    retryCount = 0
    rememberCamera()
    state.value = { type: 'idle' }
    attempt.lifetime.abort()
    attempt.closed.resolve(new Error('The scene is idle'))
    retire()
  }, 1000)
  return {
    state,
    resource,
    element,
    isParked: () => parked,
    // Closing a tool dialog can leave focus on the body. Give shortcuts back
    // to this viewport unless the user has already focused something else.
    restoreViewportFocus() {
      const doc = element.ownerDocument
      if (element.isConnected && doc.activeElement === doc.body)
        element
          .closest<HTMLElement>('[data-modeling-viewport]')
          ?.focus({ preventScroll: true })
    },
    /** Replace renderer-bound resources while retaining this view's camera and executor input. */
    replaceScene: () => {
      retryCount = 0
      replaceScene('snapshot')
    },
    /** Retry an active view's failed or stale engine connection. */
    reconnect: () => {
      const container = element.parentElement
      retryCount = 0
      const failed = state.peek()
      if (failed.type === 'error' && failed.error instanceof SceneDisconnected)
        state.value = { type: 'error', error: new Error(failed.error.message) }
      recover(container)
    },
    /** Attach the viewport and its listeners, optionally lending its transport back on detach. */
    attach: (container: HTMLElement, policy?: SceneConnectionPolicy) => {
      if (policy !== connectionPolicy) finishHandoff()
      handoffPending = false
      connectionPolicy = policy
      container.appendChild(element)
      const active = resource.peek()
      if (active && active.presentation !== 'geometry-only') active.resume()
      const resized = () => {
        if (disposed || element.parentElement !== container) return
        const size = {
          width: container.clientWidth,
          height: container.clientHeight,
        }
        if (size.width < 4 || size.height < 4) return
        recover(container)
        if (!started) beginOpeningAttempt(size)
        else if (state.peek().type === 'ready') {
          const owner = attempt
          const scene = resource.peek()
          if (scene && scene.presentation !== 'geometry-only')
            void scene
              .resize(size)
              .catch((cause) =>
                fail(
                  isErr(cause)
                    ? cause
                    : new Error('Unable to resize scene', { cause }),
                  owner
                )
              )
        }
      }
      const focus = () => {
        if (document.visibilityState !== 'hidden') recover(container)
      }
      const online = () => {
        retryCount = 0
        recover(container)
      }
      const offline = () => {
        if (state.peek().type === 'ready')
          fail(new SceneDisconnected('The network is offline.'))
      }
      const input = () => {
        lastInput = Date.now()
        if (state.peek().type === 'idle') recover(container)
      }
      const inputEvents = [
        'pointerdown',
        'pointermove',
        'keydown',
        'wheel',
        'touchstart',
      ]
      // The paused overlay is a sibling of the canvas container.
      const viewport =
        container.closest('[data-modeling-viewport]') ?? container
      for (const event of inputEvents) viewport.addEventListener(event, input)
      window.addEventListener('online', online)
      window.addEventListener('offline', offline)
      window.addEventListener('focus', focus)
      document.addEventListener('visibilitychange', focus)
      const observer = new ResizeObserver(resized)
      observers.add(observer)
      observer.observe(container)
      resized()
      if (parked) {
        parked = false
        onSceneReplaced()
      }
      const detach = () => {
        detachments.delete(detach)
        cancelRetry()
        for (const event of inputEvents)
          viewport.removeEventListener(event, input)
        window.removeEventListener('online', online)
        window.removeEventListener('offline', offline)
        window.removeEventListener('focus', focus)
        document.removeEventListener('visibilitychange', focus)
        observer.disconnect()
        observers.delete(observer)
        if (element.parentElement !== container) return
        element.remove()
        if (!policy || disposed || !started) return
        // React can reattach this session under the same policy in one commit.
        // Keep the native scene in that case instead of clearing and replaying it.
        handoffPending = true
        queueMicrotask(finishHandoff)
      }
      detachments.add(detach)
      return detach
    },
    /** Run against the captured connection attempt; a reconnect cannot redirect queued old source into its replacement. */
    execute: (
      sources: KclSourceSnapshot,
      signal: AbortSignal,
      configuration?: object
    ): Promise<{ result: ExecState } | Error> => {
      // A Render command can arrive from Code while this viewport is idle.
      // This call supplies its requested model, so waking must not also replay
      // the previous model through `onSceneReplaced`.
      if (!signal.aborted && state.peek().type === 'idle')
        replaceScene('settings', false)
      if (!disposed && !signal.aborted && !started && sizeWithoutViewport)
        beginOpeningAttempt(sizeWithoutViewport)
      const owner = attempt
      lastInput = Date.now()
      return enqueue(async () => {
        const scene = await owner.ready.promise
        if (scene instanceof Error) return scene
        if (!current(owner) || signal.aborted)
          return new Error('KCL execution was cancelled')
        // A remote project sends one reply and has its own command timeout.
        // Views can share a connection, so a different request cannot extend
        // the wait. Only a modeling reply starts a fresh inactivity window.
        let executing = true
        const timeout = (waitingFor?: Promise<unknown>) => {
          const project = Object.values(
            scene.commands?.pendingCommands ?? {}
          ).find(({ command }) => command.type === 'exec_kcl_project')?.promise
          if (
            executing &&
            project &&
            (!waitingFor || waitingFor === project) &&
            !signal.aborted &&
            scene.isConnected()
          ) {
            timer = setTimeout(timeout, EXECUTION_INACTIVITY_MS, project)
          } else {
            fail(
              new Error(
                'KCL execution timed out. Return to this view to reconnect.'
              ),
              owner
            )
          }
        }
        let timer = setTimeout(timeout, EXECUTION_INACTIVITY_MS)
        const onResponse = () => {
          if (!executing || signal.aborted) {
            return
          }
          clearTimeout(timer)
          timer = setTimeout(timeout, EXECUTION_INACTIVITY_MS)
        }
        scene.runtime.events.addEventListener(
          SceneExecutionEvents.ModelingResponse,
          onResponse
        )
        try {
          const work = async () => {
            const result = await scene.runtime.execute(sources, configuration)
            executing = false
            if (!current(owner) || signal.aborted)
              return new Error('KCL execution was cancelled')
            if (scene.presentation !== 'geometry-only')
              await scene.applySettings()
            if (!owner.framed && scene.presentation === 'streamed') {
              if (!(await restoreSavedCamera(scene, owner)))
                await scene.frameModel()
              owner.framed = true
            }
            if (!current(owner) || signal.aborted)
              return new Error('KCL execution was cancelled')
            if (scene.presentation === 'local')
              await restoreSavedCamera(scene, owner)
            if (!current(owner) || signal.aborted)
              return new Error('KCL execution was cancelled')
            lastInput = Date.now()
            return { result }
          }
          // Report a closed connection without waiting for a hung native call.
          // `retire` still waits for `runtime.dispose` before native memory is freed.
          return await Promise.race([work(), owner.closed.promise])
        } catch (cause) {
          return isErr(cause)
            ? cause
            : new Error('KCL execution failed', { cause })
        } finally {
          scene.runtime.events.removeEventListener(
            SceneExecutionEvents.ModelingResponse,
            onResponse
          )
          clearTimeout(timer)
        }
      })
    },
    /** Close waiting calls/listeners synchronously and initiate resource disposal through `retire`. */
    dispose: () => {
      if (disposed) return
      disposed = true
      savedCamera = undefined
      cancelRetry()
      clearInterval(idle)
      clearTimeout(attempt.timer)
      if (sizeWithoutViewport) {
        window.removeEventListener('online', onlineWithoutViewport)
        document.removeEventListener('visibilitychange', recoverWithoutViewport)
      }
      for (const detach of [...detachments]) detach()
      for (const observer of observers) observer.disconnect()
      observers.clear()
      attempt.lifetime.abort()
      const error = new Error('The executor closed')
      attempt.ready.resolve(error)
      attempt.closed.resolve(error)
      // Deleting the editor can close this session before React detaches the
      // viewport. The presentation still owns the connection across files.
      retire(connectionPolicy ? 'handoff' : 'drop')
      state.value = { type: 'closed' }
      element.remove()
    },
  }
}
export type KclSession = ReturnType<typeof createKclSession<KclSceneResource>>

function observeConnectionOpening(
  policy: SceneConnectionPolicy,
  onOpen: () => void
): SceneConnectionPolicy {
  return {
    acquire: ({ open, ...request }) =>
      policy.acquire({
        ...request,
        open: (signal) => {
          onOpen()
          return open(signal)
        },
      }),
  }
}
