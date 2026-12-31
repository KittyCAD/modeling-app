import * as referenceImages from '@src/lib/playground/referenceImages'
import * as portraits from '@src/lib/playground/standalone/characterPreview'
import { type Game, installFrame } from '@src/lib/playground/standalone/frame'
import * as keeper from '@src/lib/playground/standalone/hubKeeper'
import type { Replacements } from '@src/lib/playground/standalone/liveLayers'
import type { BenchAction } from '@src/lib/playground/workshopProject'
import { Group, PerspectiveCamera, Scene } from 'three'
import { expect, it, onTestFinished, vi } from 'vitest'

function start(appearance?: unknown) {
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', {})
  vi.stubGlobal('__libraries', undefined)
  vi.stubGlobal('playground', undefined)
  vi.spyOn(document.head, 'appendChild').mockImplementation((node) => node)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:game')
  const listeners = vi.spyOn(window, 'addEventListener')
  const root = document.createElement('div')
  document.body.append(root)
  const { port1, port2 } = new MessageChannel()
  const send = vi.spyOn(port1, 'postMessage').mockImplementation(() => {})
  onTestFinished(() => {
    window.dispatchEvent(new Event('pagehide'))
    for (const [type, listener, options] of listeners.mock.calls) {
      window.removeEventListener(type, listener, options)
    }
    root.remove()
    port1.close()
    port2.close()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  installFrame(root)
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      ports: [port1],
      data: {
        type: 'start-world',
        projectName: 'Flight School',
        script: '',
        appearance,
      },
    })
  )
  const { playground, __libraries } = globalThis as unknown as {
    __libraries: {
      three: { Scene: typeof Scene }
      '@zoo/keeper': typeof keeper
    }
    playground: {
      projectName: string
      canvas: HTMLCanvasElement
      hud: HTMLElement
      attach: (game: Game) => void
      benchAction: (action: BenchAction) => void
      installLayers: (entries: Replacements) => void
      chat: (restore: boolean) => void
      ready: () => void
    }
  }
  function request(type: string, value?: unknown) {
    return port1.onmessage?.(
      new MessageEvent('message', { data: { type, value, id: 1 } })
    )
  }
  return { root, playground, request, send, libraries: __libraries }
}

it('binds hair to the built-in guide for the life of the frame and refreshes her portrait', async () => {
  const initial = { hairStyle: 'ponytail' }
  const { playground, libraries, request, send } = start(initial)
  const scene = new libraries.three.Scene()
  const setAppearance = vi.fn()
  const dispose = vi.fn()
  const create = vi
    .spyOn(keeper, 'createKeeper')
    .mockImplementation((scene) => {
      const root = new Group()
      root.name = 'Zookeeper'
      scene.add(root)
      return { root, setAppearance, dispose } as unknown as ReturnType<
        typeof keeper.createKeeper
      >
    })
  const portrait = vi
    .spyOn(portraits, 'characterPreview')
    .mockReturnValue(['before'])
  const worker = libraries['@zoo/keeper'].createKeeper(scene, 'workwear')
  expect(create).toHaveBeenCalledWith(scene, 'workwear', initial)
  expect(worker).not.toHaveProperty('setAppearance')
  expect(send).toHaveBeenCalledWith({ type: 'hasKeeper', value: true })
  playground.ready()
  vi.advanceTimersByTime(20)
  expect(send).toHaveBeenCalledWith({ type: 'portrait', value: 'before' })
  await request('setAppearance', { hairColor: '#ffee33', outfit: 'ranger' })
  expect(setAppearance).not.toHaveBeenCalled()
  portrait.mockReturnValue(['after'])
  const edit = { hairStyle: 'bob' }
  await request('setAppearance', edit)
  expect(setAppearance).toHaveBeenCalledExactlyOnceWith(edit)
  vi.advanceTimersByTime(20)
  expect(portrait).toHaveBeenLastCalledWith(scene, true)
  expect(send).toHaveBeenCalledWith({ type: 'portrait', value: 'after' })
  worker.dispose()
  expect(send).toHaveBeenCalledWith({ type: 'hasKeeper', value: false })
  await request('setAppearance', {})
  expect(setAppearance).toHaveBeenCalledOnce()
  const ranger = libraries['@zoo/keeper'].createKeeper(scene, 'ranger')
  expect(create).toHaveBeenLastCalledWith(scene, 'ranger', {})
  vi.advanceTimersByTime(20)
  expect(portrait).toHaveBeenCalledTimes(3)
  await request('setAppearance', edit)
  window.dispatchEvent(new Event('pagehide'))
  ranger.dispose()
  vi.advanceTimersByTime(20)
  expect(portrait).toHaveBeenCalledTimes(3)
  expect(dispose).toHaveBeenCalledTimes(2)
})

it('suppresses only opt-in prompts under chat and preserves game styling', async () => {
  const { playground, request } = start()
  const screen = document.createElement('div')
  const prompt = document.createElement('div')
  prompt.dataset.playPrompt = ''
  playground.hud.append(screen, prompt)
  playground.ready()
  await request('chatOpen', true)
  expect(getComputedStyle(prompt).display).toBe('none')
  expect(getComputedStyle(screen).display).not.toBe('none')
  await request('chatOpen', false)
  expect(getComputedStyle(prompt).display).not.toBe('none')
})

it('asks an idle game for a fresh drawing before capturing its view', async () => {
  const { playground, request, send } = start()
  const pixels = 'data:image/png;base64,AA=='
  vi.spyOn(referenceImages, 'captureWorld').mockReturnValue(pixels)
  const capture = vi.fn(() => playground.canvas)
  let yaw = 0
  playground.attach({ capture, view: () => ({ yaw }) })
  send.mockClear()
  await request('capture', 'player')
  yaw = 1.5
  vi.advanceTimersByTime(20)
  expect(capture).toHaveBeenCalledOnce()
  expect(referenceImages.captureWorld).toHaveBeenCalledWith(
    expect.any(HTMLElement),
    playground.canvas,
    true
  )
  expect(send.mock.calls).toEqual([
    [{ type: 'snapshot', value: expect.objectContaining({ view: { yaw } }) }],
    [{ type: 'result', id: 1, value: pixels }],
  ])
})

it('closes layers, the game and its existing contexts once, in order', () => {
  const cleanup: string[] = []
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  const gl = {
    isContextLost: () => false,
    getExtension: (name: string) =>
      name === 'WEBGL_lose_context' && {
        loseContext() {
          cleanup.push('graphics')
          playground.canvas.dispatchEvent(new Event('webglcontextlost'))
        },
      },
  }
  getContext.mockReturnValue(gl as unknown as WebGL2RenderingContext)
  const { playground, send } = start()
  playground.canvas.getContext('webgl2')
  playground.canvas.getContext('webgl2')
  const live = {
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    walls: [],
    changed: vi.fn(),
  }
  const view = vi.fn()
  playground.attach({ live, view, close: () => cleanup.push('game') })
  playground.installLayers(
    new Map([
      [
        'sky',
        () => ({ mount: () => ({ dispose: () => cleanup.push('layer') }) }),
      ],
    ])
  )
  playground.ready()
  send.mockClear()
  window.dispatchEvent(new Event('pagehide'))
  window.dispatchEvent(new Event('pagehide'))
  vi.advanceTimersByTime(1000)
  expect(view).toHaveBeenCalledOnce()
  expect(send).not.toHaveBeenCalled()
  expect(cleanup).toEqual(['layer', 'game', 'graphics'])
  expect(getContext).toHaveBeenCalledTimes(2)
  expect(HTMLCanvasElement.prototype).toHaveProperty('getContext', getContext)
})

it('releases additional canvases even when game cleanup fails', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const loseContext = vi.fn()
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  getContext.mockReturnValue({
    isContextLost: () => false,
    getExtension: () => ({ loseContext }),
  } as unknown as WebGLRenderingContext)
  const { playground } = start()
  document.createElement('canvas').getContext('webgl')
  playground.attach({
    close: () => {
      throw new Error('broken game')
    },
  })
  window.dispatchEvent(new Event('pagehide'))
  expect(warn).toHaveBeenCalledWith('Game cleanup failed', expect.any(Error))
  expect(loseContext).toHaveBeenCalledOnce()
  expect(getContext).toHaveBeenCalledOnce()
})

it('does not probe unused canvases or require a successful boot on teardown', () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  start()
  window.dispatchEvent(new Event('pagehide'))
  expect(getContext).not.toHaveBeenCalled()
})

it('keeps cached pages alive and ignores pending command results after teardown', async () => {
  const { playground, request, send } = start()
  const close = vi.fn()
  const execute = vi.fn(async () => 'done')
  playground.attach({ close, execute })
  window.dispatchEvent(
    Object.assign(new Event('pagehide'), { persisted: true })
  )
  expect(close).not.toHaveBeenCalled()
  const pending = request('execute', 'fly')
  expect(execute).toHaveBeenCalledWith('fly')
  send.mockClear()
  window.dispatchEvent(new Event('pagehide'))
  await pending
  expect(close).toHaveBeenCalledOnce()
  expect(send).not.toHaveBeenCalled()
})

it('signals a graphics failure if the canvas loses its WebGL context', () => {
  const { playground, send } = start()
  playground.canvas.dispatchEvent(new Event('webglcontextlost'))
  expect(send).toHaveBeenCalledWith({
    type: 'fault',
    value: expect.stringContaining('graphics context'),
  })
})

it('supports a canvas and HUD with no attached scene or controls', async () => {
  const { root, playground, request, send } = start()
  expect(playground.projectName).toBe('Flight School')
  expect(playground.canvas).toBe(root.querySelector('canvas'))
  expect(playground.hud).toBe(root.querySelector('#hud'))
  playground.ready()
  vi.advanceTimersByTime(20)
  expect(send).toHaveBeenCalledWith({ type: 'ready', value: undefined })
  expect(send).toHaveBeenCalledWith({
    type: 'capabilities',
    value: { pause: false, benchMenu: false },
  })
  expect(send).toHaveBeenCalledWith({
    type: 'snapshot',
    value: expect.objectContaining({ location: 'Flight School', view: {} }),
  })
  await request('look')
  expect(document.activeElement).toBe(playground.canvas)
  await request('execute', 'jump')
  expect(send).toHaveBeenCalledWith({
    type: 'result',
    id: 1,
    value: expect.stringContaining('does not support'),
  })
})

it('advertises pause before ready and forwards pause and resume to the project', async () => {
  const { playground, request, send } = start()
  const pause = vi.fn()
  playground.attach({ pause })
  expect(send).toHaveBeenCalledWith({
    type: 'capabilities',
    value: { pause: true, benchMenu: false },
  })
  playground.ready()
  await request('pause', true)
  await request('pause', 'false')
  await request('pause', false)
  expect(pause.mock.calls).toEqual([[true], [false]])
})

it('forwards the workbench menu and rejects scripted actions and synthetic gestures', async () => {
  const { playground, request, send } = start()
  const setBenchMenu = vi.fn()
  playground.attach({ setBenchMenu })
  expect(send).toHaveBeenCalledWith({
    type: 'capabilities',
    value: { pause: false, benchMenu: true },
  })
  const menu = { title: 'Gear', canChoose: true, busy: false, issue: '' }
  await request('setBenchMenu', menu)
  playground.benchAction('open')
  playground.hud.addEventListener('click', () =>
    playground.benchAction('choose')
  )
  playground.hud.addEventListener('keydown', () =>
    playground.benchAction('open')
  )
  playground.hud.click()
  playground.hud.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
  )
  await request('setBenchMenu', null)
  expect(setBenchMenu.mock.calls).toEqual([[menu], [null]])
  expect(send).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'benchAction' })
  )
})

it('publishes custom state and answers commands without a bench', async () => {
  const { playground, request, send } = start()
  let score = 0
  playground.attach({
    view: () => ({ score }),
    execute: (command) => {
      if (command === 'fly') {
        score++
      }
      return 'Liftoff'
    },
  })
  playground.ready()
  await request('execute', 'fly')
  expect(send).toHaveBeenCalledWith({ type: 'result', id: 1, value: 'Liftoff' })
  expect(send).toHaveBeenCalledWith({
    type: 'snapshot',
    value: expect.objectContaining({ view: { score: 1 } }),
  })
})

it('preserves existing game commands and restores the latest view during a swap', async () => {
  const { playground, request, send } = start()
  let view: unknown = {}
  playground.attach({
    view: () => view,
    syncView: (saved) => {
      view = saved
    },
    bench: { execute: async (text) => `Playing ${text}` },
  })
  playground.ready()
  await request('execute', 'moon')
  expect(send).toHaveBeenCalledWith({
    type: 'result',
    id: 1,
    value: 'Playing moon',
  })
  await request('syncView', { moon: { x: 8 } })
  vi.advanceTimersByTime(20)
  expect(send).toHaveBeenCalledWith({
    type: 'snapshot',
    value: expect.objectContaining({ view: { moon: { x: 8 } } }),
  })
  expect(send).toHaveBeenCalledWith({ type: 'result', id: 1, value: 'ok' })
})

it('leaves Tab available for navigating a world dialog', () => {
  const { playground, send } = start()
  const dialog = document.createElement('dialog')
  const notes = document.createElement('textarea')
  dialog.open = true
  dialog.append(notes)
  playground.hud.append(dialog)
  const tab = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
  })
  notes.dispatchEvent(tab)
  vi.runOnlyPendingTimers()
  expect(tab.defaultPrevented).toBe(false)
  expect(send).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'chat' })
  )
})

it('honors a game chat handler once and reserves Tab even when the game swallows keys', () => {
  const { playground, send } = start()
  const { canvas } = playground
  playground.ready()
  canvas.addEventListener('keydown', (e) => e.stopPropagation())
  function tab(options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Tab',
      ...options,
    })
    canvas.dispatchEvent(event)
    vi.advanceTimersByTime(1)
    return event.defaultPrevented
  }
  expect(tab({ shiftKey: true })).toBe(false)
  expect(tab({ repeat: true })).toBe(true)
  expect(tab()).toBe(true)
  canvas.addEventListener('keydown', () => playground.chat(true))
  expect(tab()).toBe(true)
  expect(
    send.mock.calls.map(([data]) => data).filter((data) => data.type === 'chat')
  ).toEqual([
    { type: 'chat', value: false },
    { type: 'chat', value: true },
  ])
})
