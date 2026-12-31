import {
  type GameRevision,
  isPortalId,
  type SceneSummary,
  type WorldPatch,
} from '@src/lib/playground/agentProtocol'
import type { PlaygroundWorld } from '@src/lib/playground/bridge'
import {
  type KeeperAppearance,
  parseAppearance,
} from '@src/lib/playground/keeperAppearance'
import type { Activity, Bench } from '@src/lib/playground/workbench'
import type {
  BenchAction,
  BenchDisplay,
  BenchGeometry,
  BenchMenu,
} from '@src/lib/playground/workshopProject'
import { isArray, isRecord } from '@src/lib/utils'

export type PortalRequest = {
  id: string
  name: string
  defaultName: string
  destination?: string
  enter: boolean
}

export type PlayerScene = {
  readonly hasKeeper?: boolean
  setAppearance?: (appearance: KeeperAppearance) => void
  visit: (place: string) => void
  readonly portalIds?: string[]
  setPortal?: (id: string, linked: boolean, name?: string) => void
  setWorkshop?: (display: BenchDisplay) => void
  setWorkshopGeometry?: (geometry: BenchGeometry | null) => void
  setBenchMenu?: (
    menu: BenchMenu | null,
    action?: (value: BenchAction) => void
  ) => void
  resumeLook: () => void
  close: () => void
  bench: PlaygroundWorld & Pick<Bench, 'play' | 'choose'>
  focus: () => void
  pause?: (paused: boolean) => void
  capture?: (mode?: 'player') => Promise<string>
}
export type Events = {
  portrait: (image: string) => void
  activity: (value: Activity) => void
  location: (value: string) => void
  chat: (restore: boolean) => void
  inspectBench?: (station?: string) => void
  benchNearby?: (nearby: boolean) => void
  portal?: (id: string | null, returnView?: unknown) => void
  projectPortal?: (request: PortalRequest) => void
  looking: (value: boolean) => void
  ready: () => void | Promise<void>
  resume: () => void
  fault: (error: string) => void
}
const legacyKey = 'zoo.playground.v1:preview'

// A background tab or collapsed Play area can suspend the game's first draw.
// Count only the time in which it has a visible viewport to render into.
function watchStartup(frame: HTMLIFrameElement, fault: Events['fault']) {
  let remaining = 45000
  let started = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const resize = new ResizeObserver(update)
  function stop() {
    clearTimeout(timer)
    resize.disconnect()
    document.removeEventListener('visibilitychange', update)
  }
  function update() {
    if (timer !== undefined) {
      clearTimeout(timer)
      remaining -= performance.now() - started
      timer = undefined
    }
    if (document.hidden || !frame.clientWidth || !frame.clientHeight) return
    started = performance.now()
    timer = setTimeout(() => {
      stop()
      fault('The game took too long to start.')
    }, remaining)
  }
  document.addEventListener('visibilitychange', update)
  resize.observe(frame)
  update()
  return stop
}

export function openRemoteScene(
  frame: HTMLIFrameElement,
  revision: GameRevision,
  view: { current: unknown },
  events: Events
): PlayerScene & {
  refresh: () => Promise<string>
  patch: (patch: WorldPatch) => Promise<boolean>
  syncView: (pose: unknown) => Promise<string>
  activate: () => void
  setChatOpen: (open: boolean) => void
  setAppearance: (appearance: KeeperAppearance) => void
} {
  const { port1, port2 } = new MessageChannel()
  const key = revision.project
    ? `zoo.playground.v1:${revision.project.id}`
    : undefined
  const waiting = new Map<number, (value: string) => void>()
  let serial = 0
  let active = false
  let closed = false
  let launched = false
  let hasKeeper = false
  let appearance: KeeperAppearance = {}
  let pause: PlayerScene['pause']
  let hasBenchMenu = false
  let portalIds: string[] = []
  let benchAction: ((value: BenchAction) => void) | undefined
  let snapshot: SceneSummary = {
    location: revision.project?.name ?? 'Game world',
    following: true,
    objects: [],
    results: {},
    testing: false,
    availableSpots: 8,
  }
  function send(type: string, value?: unknown) {
    if (closed) return
    port1.postMessage({ type, value })
  }
  function setBenchMenu(
    menu: BenchMenu | null,
    action?: (value: BenchAction) => void
  ) {
    if (!active || !hasBenchMenu) return
    benchAction =
      menu && action
        ? (value) => {
            if (menu.busy && value !== 'close') return
            if (value === 'choose' && !menu.canChoose) return
            action(value)
          }
        : undefined
    send('setBenchMenu', menu)
  }
  function execute(type: string, value?: unknown) {
    if (closed) return Promise.resolve('')
    const id = ++serial
    return new Promise<string>((resolve) => {
      if (
        type === 'capture' ||
        type === 'snapshot' ||
        type === 'syncView' ||
        type === 'patch'
      ) {
        const timeout = setTimeout(
          () => {
            waiting.delete(id)
            resolve('')
          },
          type === 'capture' ? 10000 : type === 'patch' ? 2500 : 500
        )
        waiting.set(id, (image) => {
          clearTimeout(timeout)
          resolve(image)
        })
      } else {
        waiting.set(id, resolve)
      }
      port1.postMessage({ type, value, id })
    })
  }
  const stopWatching = watchStartup(frame, events.fault)
  port1.onmessage = ({ data }) => {
    if (!isRecord(data)) {
      return
    }
    const { type, value, id } = data
    switch (type) {
      case 'hasKeeper':
        hasKeeper = value === true
        break
      case 'portrait':
        if (
          typeof value === 'string' &&
          value.length <= 128 * 1024 &&
          /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value)
        ) {
          events.portrait(value)
        }
        break
      case 'result':
        if (typeof id === 'number' && typeof value === 'string') {
          waiting.get(id)?.(value)
          waiting.delete(id)
        }
        break
      case 'capabilities':
        hasBenchMenu = isRecord(value) && value.benchMenu === true
        portalIds =
          events.projectPortal && isRecord(value) && isArray(value.portalIds)
            ? value.portalIds.slice(0, 64).filter(isPortalId)
            : []
        benchAction = undefined
        pause =
          isRecord(value) && value.pause === true
            ? (paused) => send('pause', paused)
            : undefined
        break
      case 'ready':
        stopWatching()
        void events.ready()
        break
      case 'fault':
        stopWatching()
        if (typeof value === 'string') {
          events.fault(value)
        }
        break
      case 'location':
        if (typeof value === 'string') {
          events.location(value)
        }
        break
      case 'activity':
        if (
          isRecord(value) &&
          isArray(value.items) &&
          value.items.every((item) => typeof item === 'string') &&
          typeof value.message === 'string' &&
          typeof value.selected === 'number'
        ) {
          events.activity({
            items: [...value.items],
            selected: value.selected,
            message: value.message,
            saving: !!value.saving,
            playing: !!value.playing,
          })
        }
        break
      case 'looking':
        events.looking(!!value)
        break
      case 'resume':
        events.resume()
        break
      case 'chat':
        events.chat(!!value)
        break
      case 'benchNearby':
        if (typeof value === 'boolean') {
          events.benchNearby?.(value)
        }
        break
      case 'inspectBench':
        if (active) {
          if (isPortalId(value)) events.inspectBench?.(value)
          else events.inspectBench?.()
        }
        break
      case 'benchAction':
        if (!active || !benchAction) break
        if (value === 'open' || value === 'choose') {
          if (
            document.activeElement === frame &&
            navigator.userActivation?.isActive
          )
            benchAction(value)
        } else if (value === 'inspect' || value === 'close') {
          benchAction(value)
        }
        break
      case 'projectPortal':
        // The game can request a dialog. Only the host can pick or open a folder.
        if (
          active &&
          isRecord(value) &&
          isPortalId(value.id) &&
          portalIds.includes(value.id) &&
          typeof value.name === 'string' &&
          value.name.length <= 64 &&
          typeof value.defaultName === 'string' &&
          value.defaultName.length <= 64 &&
          typeof value.enter === 'boolean' &&
          (value.destination === undefined || isPortalId(value.destination))
        ) {
          events.projectPortal?.({
            id: value.id,
            name: value.name,
            defaultName: value.defaultName,
            destination: value.destination,
            enter: value.enter,
          })
        }
        break
      case 'portal':
        if (active && isRecord(value)) {
          if (value.id === null) {
            events.portal?.(null)
          } else if (isPortalId(value.id)) {
            events.portal?.(value.id, value.returnView)
          }
        }
        break
      case 'saved':
        if (active && key && typeof value === 'string' && value.length < 8000) {
          try {
            localStorage.setItem(key, value)
          } catch {
            events.fault('Local playtest objects could not be saved.')
          }
        }
        break
      case 'snapshot':
        if (isRecord(value) && isRecord(value.view)) {
          view.current = value.view
          snapshot = value as SceneSummary
        }
        break
    }
  }
  function launch() {
    launched = true
    let saved = '[]'
    try {
      if (key) {
        saved =
          localStorage.getItem(key) ??
          (revision.project?.legacy ? localStorage.getItem(legacyKey) : null) ??
          '[]'
      }
    } catch {
      /* Game storage is optional. */
    }
    frame.contentWindow?.postMessage(
      {
        type: 'start-world',
        projectName: revision.project?.name,
        projectPortals: !!events.projectPortal,
        script: revision.script,
        previousView: view.current,
        appearance,
        saved,
      },
      '*',
      [port2]
    )
  }
  frame.addEventListener('load', launch, { once: true })
  frame.src = 'world.html'
  return {
    activate: () => {
      active = true
    },
    refresh: () => execute('snapshot'),
    patch: async (patch) => (await execute('patch', patch)) === 'ok',
    syncView: (pose) => execute('syncView', pose),
    focus: () => send('focus'),
    setChatOpen: (open) => send('chatOpen', open),
    get hasKeeper() {
      return hasKeeper
    },
    setAppearance(next) {
      appearance = parseAppearance(next) ?? {}
      if (launched) send('setAppearance', appearance)
    },
    get pause() {
      return pause
    },
    get setBenchMenu() {
      return hasBenchMenu ? setBenchMenu : undefined
    },
    capture: (mode) => execute('capture', mode),
    resumeLook: () => send('look'),
    visit: (place) => send('visit', place),
    get portalIds() {
      return portalIds
    },
    setPortal(id, linked, name) {
      if (active && portalIds.includes(id))
        send('setPortal', { id, linked, name })
    },
    setWorkshop: (display) => send('setWorkshop', display),
    setWorkshopGeometry(value) {
      if (closed) return
      if (!value) return send('setWorkshopGeometry', null)
      port1.postMessage({ type: 'setWorkshopGeometry', value }, [
        value.positions.buffer,
        value.normals.buffer,
        value.colors.buffer,
      ])
    },
    bench: {
      inspect: () => snapshot,
      choose: (index) => send('choose', index),
      execute: (text) => execute('execute', text),
      play: (power) => execute('play', power),
    },
    close() {
      closed = true
      active = false
      hasKeeper = false
      benchAction = undefined
      port1.onmessage = null
      stopWatching()
      frame.removeEventListener('load', launch)
      for (const resolve of waiting.values()) {
        resolve('')
      }
      waiting.clear()
      port1.close()
      port2.close()
    },
  }
}
