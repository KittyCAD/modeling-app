import type { GameRevision } from '@src/lib/playground/agentProtocol'
import type { KeeperAppearance } from '@src/lib/playground/keeperAppearance'
import { openRemoteScene } from '@src/lib/playground/standalone/remoteScene'
import { expect, it, onTestFinished, vi } from 'vitest'

function frameGame(
  project: GameRevision['project'],
  appearance?: KeeperAppearance
) {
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
    projectPortal: vi.fn(),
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
  if (appearance) game.setAppearance(appearance)
  frame.dispatchEvent(new Event('load'))
  const [launch, , [port]] = start.mock.calls[0]
  return {
    frame,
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

it('keeps shared appearance separate from project saves and sends only hair edits to the sandbox', async () => {
  const initial = { hairStyle: 'ponytail' } as const
  const { game, launch, send, flush, port } = frameGame(undefined, initial)
  expect(launch.appearance).toEqual(initial)
  expect(launch.saved).toBe('[]')
  const commands = vi.fn()
  port.onmessage = ({ data }) => commands(data)
  send('hasKeeper', 'yes')
  send('setAppearance', { hairStyle: 'bob' })
  await flush()
  expect(game.hasKeeper).toBe(false)
  expect(commands).not.toHaveBeenCalled()
  send('hasKeeper', true)
  await flush()
  expect(game.hasKeeper).toBe(true)
  const edit = { hairColor: '#d15239' }
  game.setAppearance(edit)
  game.setAppearance({})
  await vi.waitFor(() =>
    expect(commands.mock.calls).toEqual([
      [{ type: 'setAppearance', value: edit }],
      [{ type: 'setAppearance', value: {} }],
    ])
  )
  send('hasKeeper', false)
  await flush()
  expect(game.hasKeeper).toBe(false)
  const extra = { ...initial, accountId: 'private' }
  expect(frameGame(undefined, extra).launch.appearance).toEqual({})
})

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

it('routes only supported actions from the active workbench menu and keeps its callback in the host', async () => {
  const { game, port, send, flush } = frameGame(undefined)
  const command = vi.fn()
  const action = vi.fn()
  const menu = { title: 'Gear', canChoose: true, busy: false, issue: '' }
  port.onmessage = ({ data }) => command(data)
  expect(game.setBenchMenu).toBeUndefined()
  send('capabilities', { benchMenu: true })
  await flush()
  game.setBenchMenu?.(menu, action)
  send('benchAction', 'inspect')
  await flush()
  expect(action).not.toHaveBeenCalled()
  expect(command).not.toHaveBeenCalled()
  game.activate()
  game.setBenchMenu?.(menu, action)
  send('benchAction', { type: 'open', file: 'main.kcl' })
  send('benchAction', 'unknown')
  send('benchAction', 'inspect')
  await flush()
  expect(command).toHaveBeenCalledExactlyOnceWith({
    type: 'setBenchMenu',
    value: menu,
  })
  game.setBenchMenu?.({ ...menu, busy: true }, action)
  send('benchAction', 'inspect')
  send('benchAction', 'close')
  await flush()
  game.setBenchMenu?.(null)
  send('benchAction', 'inspect')
  await flush()
  expect(command).toHaveBeenLastCalledWith({
    type: 'setBenchMenu',
    value: null,
  })
  expect(action.mock.calls).toEqual([['inspect'], ['close']])
  send('capabilities', { benchMenu: false })
  await flush()
  expect(game.setBenchMenu).toBeUndefined()
})

it('requires focus and current user activation before requesting a project or opening Modeling', async () => {
  const { game, frame, send, flush } = frameGame(undefined)
  const userActivation = { isActive: false }
  vi.stubGlobal('navigator', { userActivation })
  const focus = vi
    .spyOn(document, 'activeElement', 'get')
    .mockReturnValue(frame)
  onTestFinished(() => {
    focus.mockRestore()
    vi.unstubAllGlobals()
  })
  const action = vi.fn()
  const menu = { title: 'Gear', canChoose: false, busy: false, issue: '' }
  send('capabilities', { benchMenu: true })
  await flush()
  game.activate()
  game.setBenchMenu?.(menu, action)
  send('benchAction', 'open')
  await flush()
  userActivation.isActive = true
  send('benchAction', 'choose')
  await flush()
  focus.mockReturnValue(document.body)
  game.setBenchMenu?.({ ...menu, canChoose: true }, action)
  send('benchAction', 'choose')
  await flush()
  expect(action).not.toHaveBeenCalled()
  focus.mockReturnValue(frame)
  send('benchAction', 'open')
  send('benchAction', 'choose')
  await flush()
  expect(action.mock.calls).toEqual([['open'], ['choose']])
})

it('allows only declared project dialogs from an active scene and returns no project details', async () => {
  const { game, events, send, flush, port } = frameGame({
    id: 'hub',
    name: 'Warehouse',
  })
  const input = {
    id: 't01',
    name: 'Welding',
    defaultName: 'Portal 1',
    enter: false,
  }
  const received = vi.fn()
  port.onmessage = ({ data }) => received(data)
  send('capabilities', { portalIds: ['t01', '../other', 3] })
  send('projectPortal', input)
  await flush()
  expect(game.portalIds).toEqual(['t01'])
  expect(events.projectPortal).not.toHaveBeenCalled()
  game.activate()
  for (const change of [
    { id: 't02' },
    { id: '../other' },
    { destination: '../other' },
    { name: 4 },
    { enter: 'open' },
  ])
    send('projectPortal', { ...input, ...change })
  send('projectPortal', {
    ...input,
    path: 'some-file',
    project: { title: 'wrong' },
  })
  await flush()
  expect(events.projectPortal).toHaveBeenCalledExactlyOnceWith(input)
  game.setPortal?.('t02', true)
  game.setPortal?.('t01', true, 'Welding')
  await vi.waitFor(() =>
    expect(received).toHaveBeenCalledExactlyOnceWith({
      type: 'setPortal',
      value: { id: 't01', linked: true, name: 'Welding' },
    })
  )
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
