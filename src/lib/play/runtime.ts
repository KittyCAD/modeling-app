import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSHandle,
  type QuickJSContext,
} from 'quickjs-emscripten-core'
import { readScene, type SceneSpec } from '@src/lib/play/scene'

export function controls() {
  const held = new Set<string>()
  const pressed = new Set<string>()
  const pointer = { x: 50, y: 50, down: false, pressed: false }
  return {
    pointer,
    down(key: string) {
      if (!held.has(key)) pressed.add(key)
      held.add(key)
    },
    up(key: string) {
      held.delete(key)
    },
    clear() {
      held.clear()
      pressed.clear()
      pointer.down = pointer.pressed = false
    },
    sample(aspect: number) {
      const flags = (keys: Set<string>) =>
        Object.fromEntries([...keys].map((key) => [key, true]))
      const input = {
        held: flags(held),
        pressed: flags(pressed),
        pointer: { ...pointer },
        aspect,
      }
      pressed.clear()
      pointer.pressed = false
      return input
    },
  }
}

export interface Game {
  frame: (
    dt: number,
    input: ReturnType<ReturnType<typeof controls>['sample']>
  ) => SceneSpec | Error
  dispose: () => void
}

// No host objects or callbacks cross the VM boundary. Project code sees only
// the clock and input sample. Even the returned scene is untrusted data.
export async function createGame(source: string): Promise<Game | Error> {
  if (source.length > 128000) return new Error('Game script exceeds 128 KB.')
  const module = await newQuickJSWASMModuleFromVariant(variant)
  const vm = module.newContext()
  let deadline = performance.now() + 200
  vm.runtime.setMemoryLimit(12 * 1024 * 1024)
  vm.runtime.setMaxStackSize(256 * 1024)
  vm.runtime.setInterruptHandler(() => performance.now() > deadline)
  let render: QuickJSHandle | undefined
  function dispose() {
    render?.dispose()
    render = undefined
    if (vm.alive) vm.dispose()
  }
  function message(result: ReturnType<QuickJSContext['evalCode']>) {
    if (!result.error) return result.value
    const detail = vm.getProp(result.error, 'message')
    const reason =
      vm.typeof(detail) === 'string'
        ? vm.getString(detail).slice(0, 320)
        : 'Script execution failed'
    detail.dispose()
    result.error.dispose()
    return new Error('game.js: ' + reason)
  }
  const callback = message(
    vm.evalCode(
      '(function(){\n' +
        source +
        '\n;if(typeof frame!=="function") throw Error("Define frame(dt, input)");\nreturn (sample) => {const [dt,input] = JSON.parse(sample); return JSON.stringify(frame(dt,input))};\n})()',
      'game.js'
    )
  )
  if (callback instanceof Error) {
    dispose()
    return callback
  }
  render = callback
  return {
    frame(dt, input) {
      if (!render) return new Error('This game has stopped.')
      deadline = performance.now() + 45
      const sample = vm.newString(
        JSON.stringify([Math.max(0, Math.min(dt, 0.05)), input])
      )
      const result = message(vm.callFunction(render, vm.undefined, sample))
      sample.dispose()
      if (result instanceof Error) return result
      const data = vm.typeof(result) === 'string' ? vm.getString(result) : ''
      result.dispose()
      if (data.length > 256000) return new Error('Scene exceeds 256 KB.')
      try {
        return readScene(JSON.parse(data))
      } catch {
        return new Error('frame(dt, input) must return a scene object.')
      }
    },
    dispose,
  }
}
