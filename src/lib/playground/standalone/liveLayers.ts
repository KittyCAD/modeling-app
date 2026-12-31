import type { WorldPatch } from '@src/lib/playground/agentProtocol'
import { isArray } from '@src/lib/utils'
import * as T from 'three'

type Wall = { minX: number; maxX: number; minZ: number; maxZ: number }
type Tick = (dt: number, time: number) => void
export type LiveScene = {
  scene: T.Scene
  camera: T.Camera
  walls: Wall[]
  changed: () => void
  tick?: Tick
}
type LayerContext = {
  root: T.Group
  hud: HTMLDivElement
  walls: Wall[]
  canvas: HTMLCanvasElement
  camera: T.Camera
  state: Record<string, unknown>
  signal: AbortSignal
}
type Effects = { tick?: Tick; dispose?: () => void }
type Factory = (
  styles: Map<string, string>,
  data: Map<string, string>
) => { mount: (ctx: LayerContext) => Effects | undefined }
export type Replacements = Map<string, Factory | null>
type Instance = {
  context: LayerContext
  controller: AbortController
  effects: Effects
}

// Mount code runs inside the same opaque frame as the world. Each mount owns
// its group, private DOM, materials and colliders. The camera is borrowed.
function release(layer: Instance) {
  const { root, hud } = layer.context
  layer.controller.abort()
  hud.remove()
  root.removeFromParent()
  const resources = new Set<{ dispose(): void }>()
  root.traverse((node) => {
    if (node instanceof T.InstancedMesh || node instanceof T.Light) {
      resources.add(node)
    }
    if (
      node instanceof T.Mesh ||
      node instanceof T.Line ||
      node instanceof T.Points ||
      node instanceof T.Sprite
    ) {
      if (!(node instanceof T.Sprite)) {
        resources.add(node.geometry)
      }
      const list = isArray(node.material) ? node.material : [node.material]
      for (const material of list) {
        resources.add(material)
        for (const value of Object.values(material)) {
          if (value instanceof T.Texture) {
            resources.add(value)
          }
        }
      }
    }
  })
  try {
    layer.effects.dispose?.()
  } catch (error) {
    console.warn('Layer cleanup failed', error)
  }
  for (const resource of resources) {
    try {
      resource.dispose()
    } catch (error) {
      console.warn('Resource cleanup failed', error)
    }
  }
}

// Read the saved values, even if a module mutates its imports at runtime.
// A game can supply more relevant hints for a large or procedural dataset.
function editHints(data: Map<string, string>) {
  const hints: { file: string; path: (string | number)[]; before: unknown }[] =
    []
  for (const [file, text] of data) {
    const value: unknown = JSON.parse(text)
    if (value && typeof value === 'object') {
      for (const [key, before] of Object.entries(value)) {
        hints.push({
          file,
          path: [isArray(value) ? Number(key) : key],
          before,
        })
        if (hints.length === 64) {
          return hints
        }
      }
    } else {
      hints.push({ file, path: [], before: value })
    }
    if (hints.length >= 64) {
      break
    }
  }
  return hints
}

export function liveLayers(
  live: LiveScene,
  canvas: HTMLCanvasElement,
  hud: HTMLElement
) {
  const mounted = new Map<string, Instance>()
  let time = 0
  let closed = false
  live.tick = (dt, now) => {
    time = now
    for (const instance of mounted.values()) {
      instance.effects.tick?.(dt, now)
    }
  }

  function remove(name: string) {
    const old = mounted.get(name)
    if (!old) {
      return
    }
    mounted.delete(name)
    for (const wall of old.context.walls) {
      const index = live.walls.indexOf(wall)
      if (index >= 0) {
        live.walls.splice(index, 1)
      }
    }
    release(old)
  }

  // Build detached replacements and copy saved gameplay state before touching
  // the active scene. Commit every changed entry in a single JS turn.
  function replace(
    entries: Replacements,
    applyData: () => boolean = () => true
  ) {
    if (closed) {
      return false
    }
    const staged = new Map<string, Instance>()
    try {
      for (const [name, factory] of entries) {
        if (factory === null) {
          continue
        }
        const controller = new AbortController()
        const previous = mounted.get(name)
        const context: LayerContext = {
          root: new T.Group(),
          hud: document.createElement('div'),
          walls: [],
          camera: live.camera,
          canvas,
          signal: controller.signal,
          state: previous ? structuredClone(previous.context.state) : {},
        }
        context.hud.dataset.layer = name
        context.hud.style.display = 'contents'
        const instance: Instance = { controller, context, effects: {} }
        staged.set(name, instance)
        const styles = new Map<string, string>()
        const data = new Map<string, string>()
        const { mount } = factory(styles, data)
        if (typeof mount !== 'function') {
          return new Error(`${name} must export mount().`)
        }
        const effects = mount(context)
        if (effects && (typeof effects !== 'object' || 'then' in effects)) {
          return new Error(`${name} must mount synchronously.`)
        }
        instance.effects = effects ?? {}
        context.root.userData.edits ??= editHints(data)
        for (const text of styles.values()) {
          const style = document.createElement('style')
          style.textContent = text
          context.hud.append(style)
        }
        instance.effects.tick?.(0, time)
        for (const { minX, minZ, maxX, maxZ } of context.walls) {
          if (
            ![minX, minZ, maxX, maxZ].every(Number.isFinite) ||
            minX > maxX ||
            minZ > maxZ
          ) {
            return new Error(`${name} supplied an invalid collision box.`)
          }
        }
      }
      if (!applyData()) {
        return false
      }
      for (const name of entries.keys()) {
        remove(name)
      }
      for (const [name, instance] of staged) {
        const { root, hud: panel, walls } = instance.context
        mounted.set(name, instance)
        live.scene.add(root)
        hud.append(panel)
        for (const wall of walls) {
          live.walls.push(wall)
        }
      }
      staged.clear()
      if (entries.size) {
        live.changed()
      }
      return true
    } finally {
      for (const instance of staged.values()) {
        release(instance)
      }
    }
  }

  function close() {
    closed = true
    live.tick = undefined
    for (const name of mounted.keys()) {
      remove(name)
    }
  }
  return { replace, close }
}

// Only this frame loads executable patches. Keep the same script-src policy
// as cold boot, and revoke even when a module cannot be loaded.
export async function applyPatch(
  patch: WorldPatch,
  layers: ReturnType<typeof liveLayers> | undefined,
  applyData?: (data: Record<string, unknown>) => boolean
) {
  const styles = new Map<HTMLStyleElement, string>()
  if (patch.styles) {
    const existing = [
      ...document.querySelectorAll<HTMLStyleElement>('style[data-world-file]'),
    ]
    for (const [name, text] of Object.entries(patch.styles)) {
      const element = existing.find((el) => el.dataset.worldFile === name)
      if (!element) {
        return false
      }
      styles.set(element, text)
    }
  }
  const commitData = () =>
    !Object.keys(patch.json).length || applyData?.(patch.json) === true
  if (patch.layers) {
    if (!layers) {
      return false
    }
    const url = URL.createObjectURL(
      new Blob([patch.layers], { type: 'text/javascript' })
    )
    try {
      const module = await import(/* @vite-ignore */ url)
      if (layers.replace(module.default, commitData) !== true) {
        return false
      }
    } finally {
      URL.revokeObjectURL(url)
    }
  } else if (!commitData()) {
    return false
  }
  for (const [element, text] of styles) {
    element.textContent = text
  }
  return true
}
