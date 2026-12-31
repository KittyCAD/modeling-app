import type { GameRevision } from '@src/lib/playground/agentProtocol'
import { openRemoteScene } from '@src/lib/playground/standalone/remoteScene'
import { expect, it, onTestFinished, vi } from 'vitest'

function frameGame(project: GameRevision['project']) {
  const frame = document.createElement('iframe')
  Object.defineProperties(frame, {
    clientWidth: { value: 800 },
    clientHeight: { value: 600 },
  })
  const start = vi.fn()
  Object.defineProperty(frame, 'contentWindow', {
    value: { postMessage: start },
  })
  const events = {
    inspectBench: vi.fn(),
    benchNearby: vi.fn(),
    portal: vi.fn(),
    location: vi.fn(),
    ready: vi.fn(),
    resume: vi.fn(),
    chat: vi.fn(),
    fault: vi.fn(),
    activity: vi.fn(),
    looking: vi.fn(),
    portrait: vi.fn(),
  }
  const game = openRemoteScene(
    frame,
    {
      project,
      script: '',
      style: '',
      version: 1,
      summary: '',
      history: [],
    },
    { current: undefined },
    events
  )
  onTestFinished(() => game.close())
  frame.dispatchEvent(new Event('load'))
  const [launch, , [port]] = start.mock.calls[0]
  return {
    game,
    events,
    launch,
    port: port as MessagePort,
    send: (type: string, value: unknown) => port.postMessage({ type, value }),
    flush: async () => {
      events.location.mockClear()
      port.postMessage({ type: 'location', value: 'Arrived' })
      await vi.waitFor(() => expect(events.location).toHaveBeenCalledOnce())
    },
  }
}

it('only counts time spent in a visible Play window toward startup timeout', () => {
  vi.useFakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  onTestFinished(() => {
    hidden.mockRestore()
    vi.useRealTimers()
  })
  const { events } = frameGame(undefined)
  vi.advanceTimersByTime(10000)
  hidden.mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(90000)
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(34999)
  expect(events.fault).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(events.fault).toHaveBeenCalledOnce()
})

it('exposes pause at ready only when the game supplies a hook', async () => {
  const { game, events, port, send, flush } = frameGame({
    id: 'abc',
    name: 'One',
  })
  expect(game.pause).toBeUndefined()
  const commands = vi.fn()
  port.onmessage = ({ data }) => commands(data)
  events.ready.mockImplementation(() => {
    game.pause?.(true)
    game.pause?.(false)
  })
  send('capabilities', { pause: true })
  send('ready', undefined)
  await vi.waitFor(() =>
    expect(commands.mock.calls).toEqual([
      [{ type: 'pause', value: true }],
      [{ type: 'pause', value: false }],
    ])
  )
  send('capabilities', { pause: false })
  await flush()
  expect(game.pause).toBeUndefined()
})

it('accepts boolean bench reach reports before and after game activation', async () => {
  const { game, events, send, flush } = frameGame(undefined)
  send('benchNearby', true)
  send('benchNearby', 'false')
  await flush()
  expect(events.benchNearby).toHaveBeenCalledExactlyOnceWith(true)
  game.activate()
  send('benchNearby', false)
  await flush()
  expect(events.benchNearby).toHaveBeenLastCalledWith(false)
})

it('only lets the active game request the bench and ignores any supplied path', async () => {
  const { game, events, send, flush } = frameGame(undefined)
  send('inspectBench', true)
  await flush()
  expect(events.inspectBench).not.toHaveBeenCalled()
  game.activate()
  send('inspectBench', '../design.kcl')
  await flush()
  expect(events.inspectBench).toHaveBeenCalledExactlyOnceWith()
  send('inspectBench', 'm03')
  await flush()
  expect(events.inspectBench).toHaveBeenLastCalledWith('m03')
})

it('only forwards portable destination slugs and exit from the active game', async () => {
  const { game, events, send, flush } = frameGame({ id: 'abc', name: 'One' })
  send('portal', { id: 'moonvale' })
  await flush()
  expect(events.portal).not.toHaveBeenCalled()
  game.activate()
  for (const id of [
    '..',
    'foo/bar',
    'COM1',
    'nul',
    'con',
    'A',
    'a'.repeat(49),
    [],
    undefined,
    false,
  ]) {
    send('portal', { id })
  }
  const returnView = { x: 42 }
  send('portal', { id: 'moonvale-2', returnView })
  send('portal', { id: null, returnView })
  await flush()
  expect(events.portal.mock.calls).toEqual([['moonvale-2', returnView], [null]])
})

it('keeps saved objects scoped and only reads old saves for the default world', async () => {
  const store = new Map([['zoo.playground.v1:preview', '[1]']])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, data: string) => store.set(key, data),
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const root = { id: 'root', name: 'Lake', legacy: true } as const
  const moon = { id: 'moon', name: 'Moonvale' }
  expect(frameGame(root).launch.saved).toBe('[1]')
  const { launch, game, send, flush } = frameGame(moon)
  expect(launch).toMatchObject({ saved: '[]', projectName: 'Moonvale' })
  send('saved', '[0]')
  await flush()
  expect(frameGame(moon).launch.saved).toBe('[]')
  game.activate()
  send('saved', '[2]')
  await flush()
  expect(frameGame(moon).launch.saved).toBe('[2]')
  expect(frameGame(root).launch.saved).toBe('[1]')
  expect(frameGame({ id: 'other', name: 'Lake' }).launch.saved).toBe('[]')
})

it('transfers just the model buffers once, independently of the orbit controls', async () => {
  const { game, port } = frameGame(undefined)
  const messages: MessageEvent['data'][] = []
  port.onmessage = ({ data }) => messages.push(data)
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  game.setWorkshopGeometry?.({
    positions,
    normals: new Float32Array(9),
    colors: new Float32Array(9),
  })
  game.setWorkshop?.({
    title: 'Test',
    file: 'part.kcl',
    keyboard: false,
    focused: true,
  })
  game.setWorkshopGeometry?.(null)
  await vi.waitFor(() => expect(messages).toHaveLength(3))
  expect(positions.byteLength).toBe(0)
  expect(messages[0].value.positions.length).toBe(9)
  expect(Object.keys(messages[0].value)).toEqual([
    'positions',
    'normals',
    'colors',
  ])
  expect(messages[1].value).not.toHaveProperty('positions')
  expect(messages[2]).toEqual({ type: 'setWorkshopGeometry', value: null })
})
