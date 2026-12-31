import {
  type KeeperAppearance,
  parseAppearance,
} from '@src/lib/playground/keeperAppearance'
import { isChatToggle } from '@src/lib/playground/lookControls'
import { captureWorld } from '@src/lib/playground/referenceImages'
import { characterPreview } from '@src/lib/playground/standalone/characterPreview'
import * as keeper from '@src/lib/playground/standalone/hubKeeper'
import * as humanoid from '@src/lib/playground/standalone/humanoid'
import {
  applyPatch,
  type LiveScene,
  liveLayers,
  type Replacements,
} from '@src/lib/playground/standalone/liveLayers'
import type { Activity, Bench } from '@src/lib/playground/workbench'
import type { PortalRequest } from '@src/lib/playground/standalone/remoteScene'
import type {
  BenchAction,
  BenchDisplay,
  BenchGeometry,
  BenchMenu,
} from '@src/lib/playground/workshopProject'
import * as react from 'react'
import * as client from 'react-dom/client'
import * as three from 'three'
import * as rounded from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import * as geometry from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import * as skeleton from 'three/examples/jsm/utils/SkeletonUtils.js'

// A project owns its render loop and input. These hooks are all opt-in.
export type Game = {
  close?: () => void
  capture?: () => HTMLCanvasElement
  view?: () => unknown
  syncView?: (view: unknown) => void
  execute?: (command: string) => string | Promise<string>
  visit?: (place: string) => void
  portalIds?: string[]
  setPortal?: (id: string, linked: boolean, name?: string) => void
  setWorkshop?: (display: BenchDisplay) => void
  setWorkshopGeometry?: (geometry: BenchGeometry | null) => void
  setBenchMenu?: (menu: BenchMenu | null) => void
  resumeLook?: () => void
  pause?: (paused: boolean) => void
  live?: LiveScene
  applyWorldChanges?: (json: Record<string, unknown>) => boolean
  bench?: Partial<Pick<Bench, 'inspect' | 'choose' | 'execute' | 'play'>>
}

// getContext() at shutdown would create a GPU context on an unused canvas.
// Observe allocations in this sandbox only, without keeping discarded renderers alive.
function trackGraphicsContexts() {
  type Context = WebGLRenderingContext | WebGL2RenderingContext
  const contexts = new Set<WeakRef<Context>>()
  const seen = new WeakSet<Context>()
  const prototype = HTMLCanvasElement.prototype
  // Keep the original unbound so the proxy can pass each caller's own canvas.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const original = prototype.getContext
  const tracked = new Proxy(original, {
    apply(target, canvas: HTMLCanvasElement, args: [string, ...unknown[]]) {
      const context = Reflect.apply(target, canvas, args)
      if (context && 'getExtension' in context && !seen.has(context)) {
        seen.add(context)
        contexts.add(new WeakRef(context))
      }
      return context
    },
  })
  prototype.getContext = tracked
  return () => {
    if (prototype.getContext === tracked) {
      prototype.getContext = original
    }
    for (const reference of contexts) {
      try {
        const gl = reference.deref()
        if (gl && !gl.isContextLost()) {
          gl.getExtension('WEBGL_lose_context')?.loseContext()
        }
      } catch (error) {
        console.warn('Graphics context cleanup failed', error)
      }
    }
    contexts.clear()
  }
}

// This entry runs only in the opaque, sandboxed world frame. No Codex or Git requests
// are accepted over this port. Destroying the frame also tears down game listeners.
export function installFrame(root: HTMLElement) {
  window.addEventListener(
    'message',
    (event) => {
      if (
        event.source !== window.parent ||
        event.data?.type !== 'start-world' ||
        !event.ports[0]
      ) {
        return
      }
      const channel = event.ports[0]
      const lifetime = new AbortController()
      const { signal } = lifetime
      const send = (type: string, value?: unknown) => {
        if (!signal.aborted) {
          channel.postMessage({ type, value })
        }
      }
      const fail = (message: string) => send('fault', message.slice(0, 350))
      window.addEventListener('error', (e) => fail(e.message), { signal })
      window.addEventListener(
        'unhandledrejection',
        (e) => fail(String(e.reason)),
        { signal }
      )
      const projectName = event.data.projectName ?? 'Game world'
      let location = projectName
      const canvas = document.createElement('canvas')
      canvas.addEventListener(
        'webglcontextlost',
        () => {
          fail(
            'The game lost its graphics context. Retry to reload the saved version.'
          )
        },
        { signal }
      )
      canvas.id = 'world'
      canvas.tabIndex = 0
      canvas.setAttribute('aria-label', projectName)
      const hud = document.createElement('div')
      hud.id = 'hud'
      // Leave DOM-rendered games visible. Only transient prompts opt in.
      const style = document.createElement('style')
      style.textContent =
        '#hud[data-chat-open] [data-play-prompt] { display: none !important }'
      root.append(style, canvas, hud)
      canvas.addEventListener(
        'pointerdown',
        () => {
          canvas.focus({ preventScroll: true })
          send('resume')
        },
        { signal }
      )
      // Let games release controls and call chat themselves. A game may swallow
      // all key events, so schedule the fallback in capture, after dispatch.
      let pendingChat: number | undefined
      function chat(restore = false) {
        window.clearTimeout(pendingChat)
        send('chat', restore)
      }
      window.addEventListener(
        'keydown',
        (e) => {
          if (
            !isChatToggle(e) ||
            (e.target instanceof Element && e.target.closest('dialog[open]'))
          ) {
            return
          }
          e.preventDefault()
          if (e.repeat) {
            return
          }
          pendingChat = window.setTimeout(() => {
            const locked = !!document.pointerLockElement
            if (locked) {
              document.exitPointerLock()
            }
            chat(locked || canvas.dataset.playgroundLooking === 'true')
          }, 0)
        },
        { capture: true, signal }
      )
      const key = 'zoo.playground.v1:preview'
      const memory = new Map<string, string>([[key, event.data.saved]])
      // Standalone game code has no ambient access to the shell's browser storage.
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: (name: string) => memory.get(name) ?? null,
          setItem: (name: string, value: string) => {
            memory.set(name, value)
            if (name === key) {
              send('saved', value)
            }
          },
          removeItem: (name: string) => memory.delete(name),
        },
      })
      let layers: ReturnType<typeof liveLayers> | undefined
      let snapshots: number | undefined
      let attached: Game | undefined
      let menuOpen = false
      let gesture: KeyboardEvent | MouseEvent | undefined
      function rememberGesture(e: KeyboardEvent | MouseEvent) {
        gesture = menuOpen && e.isTrusted ? e : undefined
      }
      for (const type of ['keydown', 'click', 'pointerdown'] as const) {
        window.addEventListener(type, rememberGesture, {
          capture: true,
          signal,
        })
      }
      function benchAction(action: BenchAction) {
        const e = gesture
        gesture = undefined
        // A gesture is valid once, during its dispatch only.
        if (!e?.eventPhase || e.altKey || e.ctrlKey || e.metaKey) return
        if (e instanceof KeyboardEvent) {
          if (e.repeat || !['e', 'E', 'Enter', ' ', 'Escape'].includes(e.key))
            return
          if (e.key === 'Escape' && action !== 'close') return
        } else if (
          e.button !== 0 ||
          (e.type !== 'click' && action !== 'close')
        ) {
          return
        }
        send('benchAction', action)
      }
      const releaseGraphics = trackGraphicsContexts()
      const script = document.createElement('script')
      const preview = event.data.preview === true
      const portraits = !preview && !event.data.boot
      let scenes: three.Scene[] | undefined = []
      let appearance = parseAppearance(event.data.appearance) ?? {}
      const keepers = new Set<{
        scene: three.Scene
        setAppearance: (next: KeeperAppearance) => void
        dispose: () => void
      }>()
      // A hub chooses the uniform. Only the host supplies personal edits.
      function createKeeper(scene: three.Scene, outfit?: keeper.KeeperOutfit) {
        const { setAppearance, dispose, ...avatar } = keeper.createKeeper(
          scene,
          outfit,
          appearance
        )
        const binding = { scene, setAppearance, dispose }
        keepers.add(binding)
        if (keepers.size === 1) {
          send('hasKeeper', true)
          if (!scenes) refreshPortrait(scene)
        }
        return {
          ...avatar,
          dispose() {
            if (!keepers.delete(binding)) return
            if (!keepers.size) send('hasKeeper', false)
            dispose()
          },
        }
      }
      let portraitFrame: number | undefined
      function refreshPortrait(scene: three.Scene) {
        if (!portraits) return
        if (portraitFrame !== undefined) cancelAnimationFrame(portraitFrame)
        portraitFrame = requestAnimationFrame(() => {
          portraitFrame = undefined
          if (signal.aborted) return
          try {
            const [portrait] = characterPreview(scene, true)
            if (portrait) send('portrait', portrait)
          } catch {
            // Custom rigs may not support a portrait.
          }
        })
      }
      function detach(next?: Game) {
        menuOpen = false
        gesture = undefined
        window.clearInterval(snapshots)
        try {
          layers?.close()
        } catch (error) {
          console.warn('Live layers cleanup failed', error)
        }
        layers = undefined
        try {
          if (attached !== next) {
            attached?.close?.()
          }
        } catch (error) {
          console.warn('Game cleanup failed', error)
        }
        attached = next
      }
      // Removing an iframe ends its page even if startup failed before attach.
      // Give layers and the renderer a chance to dispose before releasing WebGL.
      window.addEventListener(
        'pagehide',
        (e) => {
          if (e.persisted) {
            return
          }
          lifetime.abort()
          window.clearTimeout(pendingChat)
          channel.onmessage = null
          channel.close()
          detach()
          if (portraitFrame !== undefined) cancelAnimationFrame(portraitFrame)
          for (const binding of keepers) {
            try {
              binding.dispose()
            } catch (error) {
              console.warn('Zookeeper cleanup failed', error)
            }
          }
          keepers.clear()
          releaseGraphics()
          URL.revokeObjectURL(script.src)
        },
        { signal }
      )
      function attach(game: Game = {}) {
        if (signal.aborted) {
          return
        }
        detach(game)
        if (game.live) {
          layers = liveLayers(game.live, canvas, hud)
        }
        function focus() {
          window.focus()
          canvas.focus({ preventScroll: true })
        }
        function snapshot() {
          if (attached !== game) {
            return
          }
          send('snapshot', {
            location,
            following: false,
            objects: [],
            results: {},
            testing: false,
            availableSpots: 0,
            ...game.bench?.inspect?.(),
            view: game.view?.() ?? {},
          })
        }
        channel.onmessage = async ({ data }) => {
          const { type, value, id } = data
          function reply(value: string) {
            if (!signal.aborted) {
              channel.postMessage({ type: 'result', id, value })
            }
          }
          if (type === 'chatOpen') {
            hud.toggleAttribute('data-chat-open', value === true)
            return
          }
          if (type === 'setAppearance') {
            const next = parseAppearance(value)
            if (!next) return
            appearance = next
            for (const binding of keepers) binding.setAppearance(next)
            const first = keepers.values().next().value
            if (!scenes && first) refreshPortrait(first.scene)
            return
          }
          if (type === 'snapshot') {
            snapshot()
            reply('ok')
            return
          }
          if (type === 'patch' || type === 'syncView') {
            let applied = false
            try {
              if (type === 'patch') {
                applied = await applyPatch(
                  value,
                  layers,
                  (json) => game.applyWorldChanges?.(json) === true
                )
              } else if (game.syncView) {
                game.syncView(value)
                applied = true
              }
            } catch {
              // The host can always start this revision from its compiled script.
            }
            if (!applied) {
              reply('')
              return
            }
            function acknowledge() {
              snapshot()
              reply('ok')
            }
            // A patch is committed before the next draw. Waiting for a new
            // lighting shader to compile can make the host time out and
            // reload a scene that already accepted the change.
            if (type === 'patch') {
              acknowledge()
            } else {
              requestAnimationFrame(acknowledge)
            }
            return
          }
          if (type === 'capture') {
            // Read WebGL after its next draw, before the drawing buffer clears.
            requestAnimationFrame(() => {
              if (attached !== game) {
                reply('')
                return
              }
              let image = ''
              try {
                image = captureWorld(root, game.capture?.(), value === 'player')
                // Deliver this draw's camera and game state before its pixels.
                if (image && value === 'player') snapshot()
              } catch {
                // A tainted canvas cannot be read. Let the composer show this.
              }
              reply(image)
            })
            return
          }
          if (type === 'focus') {
            focus()
          }
          if (type === 'look') {
            focus()
            game.resumeLook?.()
          }
          if (type === 'pause' && typeof value === 'boolean') {
            game.pause?.(value)
          }
          if (type === 'choose') {
            game.bench?.choose?.(value)
          }
          if (type === 'setWorkshop') game.setWorkshop?.(value)
          if (type === 'setWorkshopGeometry') game.setWorkshopGeometry?.(value)
          if (type === 'setBenchMenu') {
            gesture = undefined
            menuOpen = !!value
            game.setBenchMenu?.(value)
          }
          if (type === 'visit') {
            game.visit?.(value)
          }
          if (type === 'setPortal') {
            game.setPortal?.(value.id, value.linked, value.name)
          }
          if (type === 'play' || type === 'execute') {
            let result = 'This project does not support that command.'
            try {
              if (type === 'play') {
                if (game.bench?.play) {
                  result = await game.bench.play(value)
                }
              } else if (game.execute) {
                result = String((await game.execute(value)) ?? 'ok')
              } else if (game.bench?.execute) {
                result = await game.bench.execute(value)
              }
            } catch (error) {
              result = String(error)
            }
            reply(result)
          }
          snapshot()
        }
        send('capabilities', {
          pause: typeof game.pause === 'function',
          benchMenu: typeof game.setBenchMenu === 'function',
          portalIds: game.portalIds,
        })
        snapshot()
        if (game.view || game.bench?.inspect) {
          snapshots = window.setInterval(snapshot, 350)
        }
      }
      // Identify the avatar at first draw without retaining discarded scenes.
      class PreviewScene extends three.Scene {
        constructor() {
          super()
          scenes?.push(this)
        }
      }
      function ready() {
        if (signal.aborted) {
          return
        }
        if (!channel.onmessage) {
          attach()
        }
        // Give the compositor a painted canvas before the host swaps frames.
        if (preview) {
          send('ready')
        } else {
          requestAnimationFrame(() => send('ready'))
        }
        const scene = scenes?.find((s) => s.getObjectByName('Zookeeper'))
        scenes = undefined
        if (!preview) {
          if (scene) refreshPortrait(scene)
          return
        }
        const images = [captureWorld(root, attached?.capture?.())].filter(
          Boolean
        )
        if (scene) {
          images.push(...characterPreview(scene))
        }
        send('preview', images)
      }
      Object.assign(globalThis, {
        __libraries: {
          three: { ...three, Scene: PreviewScene },
          '@zoo/humanoid': humanoid,
          '@zoo/keeper': { ...keeper, createKeeper },
          'three/examples/jsm/utils/SkeletonUtils.js': skeleton,
          react,
          'react-dom/client': client,
          'three/examples/jsm/geometries/RoundedBoxGeometry.js': rounded,
          'three/examples/jsm/utils/BufferGeometryUtils.js': geometry,
        },
        playground: {
          projectName,
          canvas,
          hud,
          attach,
          installLayers: (entries: Replacements) => {
            if (!layers) {
              return fail('Live modules need a scene with game.live.')
            }
            const installed = layers.replace(entries)
            if (installed instanceof Error) fail(installed.message)
          },
          previousView: event.data.previousView,
          activity: (value: Activity) => send('activity', value),
          location: (value: string) => {
            location = value
            send('location', value)
          },
          chat,
          inspectBench: (station?: string) =>
            send('inspectBench', station ?? true),
          benchAction,
          benchNearby: (nearby: boolean) => send('benchNearby', nearby),
          portal: (id: string, returnView?: unknown) =>
            send('portal', { id, returnView }),
          projectPortal: event.data.projectPortals
            ? (request: PortalRequest) => send('projectPortal', request)
            : undefined,
          exitPortal: () => send('portal', { id: null }),
          looking: (value: boolean) => {
            canvas.dataset.playgroundLooking = String(value)
            send('looking', value)
          },
          ready,
        },
      })
      script.src = URL.createObjectURL(
        new Blob([event.data.script], { type: 'text/javascript' })
      )
      script.onload = () => URL.revokeObjectURL(script.src)
      script.onerror = () => {
        URL.revokeObjectURL(script.src)
        fail('Unable to load this version of the game.')
      }
      document.head.appendChild(script)
    },
    { once: true }
  )
}
