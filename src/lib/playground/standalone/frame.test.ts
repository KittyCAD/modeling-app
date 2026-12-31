import * as referenceImages from '@src/lib/playground/referenceImages'
import { type Game, installFrame } from '@src/lib/playground/standalone/frame'
import type { Replacements } from '@src/lib/playground/standalone/liveLayers'
import { PerspectiveCamera, Scene } from 'three'
import { expect, it, onTestFinished, vi } from 'vitest'

function start() {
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
      data: { type: 'start-world', projectName: 'Flight School', script: '' },
    })
  )
  const { playground } = globalThis as unknown as {
    playground: {
      projectName: string
      canvas: HTMLCanvasElement
      hud: HTMLElement
      attach: (game: Game) => void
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
  return { root, playground, request, send }
}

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
    value: { pause: false },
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
    value: { pause: true },
  })
  playground.ready()
  await request('pause', true)
  await request('pause', 'false')
  await request('pause', false)
  expect(pause.mock.calls).toEqual([[true], [false]])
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
