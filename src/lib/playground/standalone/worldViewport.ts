import type { GameRevision } from '@src/lib/playground/agentProtocol'
import type { KeeperAppearance } from '@src/lib/playground/keeperAppearance'
import { isReferenceImage } from '@src/lib/playground/referenceImages'
import {
  type Events,
  openRemoteScene,
  type PlayerScene,
} from '@src/lib/playground/standalone/remoteScene'
import { initialActivity } from '@src/lib/playground/workbench'

type Layer = {
  frame: HTMLIFrameElement
  game: ReturnType<typeof openRemoteScene>
  revision: GameRevision
  view: { current: unknown }
  looking: boolean
  dirty: boolean
}

type Fallback = {
  revision: GameRevision
  pose: unknown
  looking: boolean
  still: HTMLImageElement
}

function dispose(layer?: Layer) {
  layer?.game.close()
  layer?.frame.remove()
}

// A hidden Play area may suspend animation frames and IPC together. A probe
// that straddles a visibility change gets a fresh attempt in the same frame.
function watchValidation(
  container: HTMLElement,
  onVisibility?: (visible: boolean) => void
) {
  let visible: boolean | undefined
  let stopped = false
  let resumed = Promise.withResolvers<undefined>()
  const resize = new ResizeObserver(update)
  function update() {
    if (stopped) {
      return
    }
    const next =
      !document.hidden &&
      container.clientWidth > 0 &&
      container.clientHeight > 0
    if (next === visible) {
      return
    }
    visible = next
    if (visible) {
      resumed.resolve(undefined)
    } else {
      resumed = Promise.withResolvers<undefined>()
    }
    onVisibility?.(visible)
  }
  resize.observe(container)
  document.addEventListener('visibilitychange', update)
  update()
  return {
    stop() {
      if (stopped) {
        return
      }
      stopped = true
      resize.disconnect()
      document.removeEventListener('visibilitychange', update)
      resumed.resolve(undefined)
    },
    async whileVisible<T>(probe: () => Promise<T>) {
      while (!stopped) {
        update()
        if (!visible) {
          await resumed.promise
          continue
        }
        const attempt = resumed
        const result = await probe()
        update()
        if (resumed === attempt) {
          return result
        }
      }
    },
  }
}

// Never wait on a suspended RAF or an unreadable/DOM-only game. In that case
// keep the original frame visible until a replacement actually draws.
async function stillFrame(game: PlayerScene, mode?: 'player') {
  if (!game.capture || document.hidden) return
  let timer: ReturnType<typeof setTimeout> | undefined
  async function read() {
    const uri = await game.capture?.(mode)
    if (!uri || !isReferenceImage(uri)) return
    const scene = game.bench.inspect()
    const image = new Image()
    image.alt = ''
    image.src = uri
    await image.decode()
    return { image, scene }
  }
  try {
    return await Promise.race([
      read(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(
          () => resolve(undefined),
          mode === 'player' ? 1500 : 600
        )
      }),
    ])
  } catch {
    return
  } finally {
    clearTimeout(timer)
  }
}

export function worldViewport(
  container: HTMLElement,
  events: Omit<Events, 'ready' | 'portrait'> & {
    portrait: (url?: string) => void
    ready: (game: PlayerScene, revision: GameRevision) => void
    suspend?: () => void
  },
  initialView?: unknown
) {
  let current: Layer | undefined
  let pending: Layer | undefined
  let fallback: Fallback | undefined
  let generation = 0
  let chatOpen = false
  let appearance: KeeperAppearance = {}
  let stage:
    | {
        visibility: ReturnType<typeof watchValidation>
        finish: (error: string) => void
        promote?: (published: GameRevision) => void
      }
    | undefined

  function cancelPending() {
    generation++
    stage?.finish('Startup cancelled.')
    stage = undefined
    dispose(pending)
    pending = undefined
  }

  function restore(message?: string) {
    if (fallback) mount(fallback.revision, true, { message })
    else if (message) events.fault(message)
  }

  // Testing the draft and showing the committed game use the very same
  // sandbox. Until promotion its port cannot save objects or navigate.
  function prepare(
    revision: GameRevision,
    onVisibility?: (visible: boolean) => void
  ): Promise<string> {
    cancelPending()
    return new Promise((resolve) => {
      const visibility = watchValidation(container, onVisibility)
      function finish(error: string) {
        visibility.stop()
        resolve(error)
      }
      stage = { visibility, finish }
      void replace(revision, 'update').catch(() => {
        if (stage?.finish !== finish) return
        finish('Could not prepare the game.')
        discard()
      })
    })
  }

  function discard() {
    if (!stage) return
    cancelPending()
    restore()
  }

  async function show(
    revision: GameRevision,
    mode: 'update' | 'reload' | 'restart' = 'update'
  ) {
    if (
      mode === 'update' &&
      stage?.promote &&
      pending &&
      pending.revision.project?.id === revision.project?.id &&
      pending.revision.script === revision.script
    ) {
      stage.promote(revision)
      return
    }
    cancelPending()
    const token = generation
    const old = current
    if (
      old &&
      old.revision.project?.id === revision.project?.id &&
      !old.dirty &&
      mode === 'update'
    ) {
      if (old.revision.script === revision.script) {
        old.revision = revision
        events.ready(old.game, revision)
        return
      }
      if (revision.patch?.base === old.revision.version) {
        old.dirty = true
        const applied = await old.game.patch(revision.patch)
        if (token !== generation) return
        if (applied) {
          old.dirty = false
          old.revision = revision
          events.ready(old.game, revision)
          return
        }
      }
    }
    await replace(revision, mode)
  }

  async function replace(
    revision: GameRevision,
    mode: 'update' | 'reload' | 'restart'
  ) {
    const token = generation
    const previous = current ?? fallback
    const keepView =
      mode !== 'restart' &&
      previous?.revision.project?.id === revision.project?.id
    if (stage || current?.game.capture) {
      const capture = async () => {
        if (!current?.game.capture) {
          return
        }
        const [still] = await Promise.all([
          stillFrame(current.game),
          current.game.refresh(),
        ])
        return still?.image
      }
      const still = stage
        ? await stage.visibility.whileVisible(capture)
        : await capture()
      if (token !== generation) return
      if (still && current) {
        fallback = {
          still,
          pose: current.view.current,
          looking: current.looking,
          revision: current.revision,
        }
        container.append(still)
        events.suspend?.()
        const retired = current
        current = undefined
        dispose(retired)
      }
    }
    mount(revision, keepView)
  }

  function mount(
    revision: GameRevision,
    keepView: boolean,
    restoring?: { message?: string }
  ) {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts allow-pointer-lock')
    frame.inert = true
    frame.title = current || fallback ? 'Preparing game world' : 'Game world'
    frame.style.opacity = '0'
    container.append(frame)
    const view = {
      current:
        current || fallback
          ? keepView
            ? (current?.view.current ?? fallback?.pose)
            : undefined
          : initialView,
    }
    let portrait: string | undefined
    let location: string | undefined
    let benchNearby = false
    let activity: Parameters<Events['activity']>[0] | undefined
    let started = false
    function activate(published: GameRevision) {
      if (pending !== layer) return
      const focus =
        !chatOpen &&
        (document.activeElement === document.body ||
          document.activeElement === current?.frame)
      const replacing = !!(current || fallback)
      const restoreLook =
        keepView &&
        (current?.looking ?? fallback?.looking) &&
        document.hasFocus()
      const old = current
      current = layer
      pending = stage = undefined
      layer.revision = published
      game.setChatOpen(chatOpen)
      frame.inert = false
      frame.title = 'Game world'
      frame.style.opacity = '1'
      game.activate()
      dispose(old)
      fallback?.still.remove()
      fallback = undefined
      if (activity || replacing) events.activity(activity ?? initialActivity)
      if (location || replacing) events.location(location ?? '')
      events.benchNearby?.(benchNearby)
      events.portrait(portrait)
      events.looking(layer.looking)
      events.ready(game, published)
      if (restoring?.message) events.fault(restoring.message)
      if (focus) {
        if (restoreLook) game.resumeLook()
        else game.focus()
      }
    }

    function fail(message: string) {
      layer.dirty = true
      if (current === layer) events.fault(message)
      if (pending !== layer) return
      const testing = !!stage
      stage?.finish(message || 'Startup failed.')
      cancelPending()
      if (restoring) {
        // Keep the still available for a retry, never recurse on another failure.
        events.fault(message)
      } else restore(testing ? undefined : message)
    }

    const game = openRemoteScene(frame, revision, view, {
      portrait: (url) => {
        portrait = url
        if (current === layer) events.portrait(url)
      },
      location: (name) => {
        location = name
        if (current === layer) events.location(name)
      },
      activity: (state) => {
        activity = state
        if (current === layer) events.activity(state)
      },
      looking: (state) => {
        layer.looking = state
        if (current === layer) events.looking(state)
      },
      chat: (restore) => {
        if (current === layer) events.chat(restore)
      },
      inspectBench: (station) => {
        if (current === layer) events.inspectBench?.(station)
      },
      benchNearby: (nearby) => {
        benchNearby = nearby
        if (current === layer) {
          events.benchNearby?.(nearby)
        }
      },
      portal: (id, returnView) => {
        if (current === layer) events.portal?.(id, returnView)
      },
      projectPortal: events.projectPortal
        ? (request) => {
            if (current === layer) events.projectPortal?.(request)
          }
        : undefined,
      resume: () => {
        if (current === layer) events.resume()
      },
      fault: fail,
      ready: async () => {
        if (pending !== layer || started) return
        started = true
        if (keepView && (current || fallback)) {
          if (current) await current.game.refresh()
          if (pending !== layer) return
          const pose = current?.view.current ?? fallback?.pose
          if (pose) await game.syncView(pose)
          if (pending !== layer) return
        }
        if (!stage) return activate(revision)
        // Match the detached preflight: catch a failure just after first
        // paint and require an answer from the running game's message loop.
        const response = await stage.visibility.whileVisible(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100))
          if (pending !== layer) {
            return
          }
          return game.refresh()
        })
        if (pending !== layer || !stage) return
        if (response !== 'ok')
          return fail('The game stopped responding during startup.')
        stage.promote = activate
        stage.finish('')
      },
    })
    game.setAppearance(appearance)
    const layer: Layer = {
      frame,
      game,
      revision,
      view,
      looking: false,
      dirty: false,
    }
    pending = layer
  }

  return {
    show,
    prepare,
    discard,
    async captureView(projectId: string, version: number) {
      const layer = current
      const token = generation
      if (
        !layer ||
        layer.revision.project?.id !== projectId ||
        layer.revision.version !== version ||
        layer.dirty ||
        pending ||
        stage ||
        !container.clientWidth ||
        !container.clientHeight
      )
        return
      const frame = await stillFrame(layer.game, 'player')
      if (
        !frame ||
        token !== generation ||
        layer !== current ||
        document.hidden
      )
        return
      return { image: frame.image.src, scene: frame.scene }
    },
    setChatOpen(open: boolean) {
      chatOpen = open
      current?.game.setChatOpen(open)
    },
    setAppearance(next: KeeperAppearance) {
      appearance = { ...next }
      current?.game.setAppearance(appearance)
      pending?.game.setAppearance(appearance)
    },
    close() {
      cancelPending()
      dispose(current)
      current = undefined
      fallback?.still.remove()
      fallback = undefined
    },
  }
}
