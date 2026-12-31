import type { GameRevision } from '@src/lib/playground/agentProtocol'
import { openRemoteScene } from '@src/lib/playground/standalone/remoteScene'
import { worldViewport } from '@src/lib/playground/standalone/worldViewport'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@src/lib/playground/standalone/remoteScene', () => ({
  openRemoteScene: vi.fn(),
}))
const open = vi.mocked(openRemoteScene)
const revision = (version: number): GameRevision => ({
  version,
  summary: 'change',
  script: `code${version}`,
  style: '',
  history: [],
})
const events = {
  ready: vi.fn(),
  resume: vi.fn(),
  chat: vi.fn(),
  portal: vi.fn(),
  projectPortal: vi.fn(),
  fault: vi.fn(),
  activity: vi.fn(),
  looking: vi.fn(),
  location: vi.fn(),
  benchNearby: vi.fn(),
  portrait: vi.fn(),
}
function setup(initialView?: unknown) {
  open.mockImplementation(() => ({
    focus: vi.fn(),
    resumeLook: vi.fn(),
    visit: vi.fn(),
    close: vi.fn(),
    activate: vi.fn(),
    setChatOpen: vi.fn(),
    setAppearance: vi.fn(),
    bench: {
      inspect: vi.fn().mockReturnValue({ location: 'Forest' }),
      execute: vi.fn(),
      play: vi.fn(),
      choose: vi.fn(),
    },
    refresh: vi.fn().mockResolvedValue('ok'),
    syncView: vi.fn().mockResolvedValue('ok'),
    patch: vi.fn().mockResolvedValue(true),
  }))
  const container = document.createElement('div')
  Object.defineProperties(container, {
    clientWidth: { value: 800, configurable: true },
    clientHeight: { value: 600 },
  })
  const viewport = worldViewport(container, events, initialView)
  return { viewport, container }
}
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('shares appearance across active and pending worlds without replacing either', async () => {
  const { viewport } = setup()
  const initial = { hairColor: '#aa4422' }
  viewport.setAppearance(initial)
  await viewport.show(revision(1))
  const current = open.mock.results[0].value
  expect(current.setAppearance).toHaveBeenCalledExactlyOnceWith(initial)
  await open.mock.calls[0][3].ready()
  await viewport.show(revision(2))
  const next = open.mock.results[1].value
  expect(next.setAppearance).toHaveBeenCalledExactlyOnceWith(initial)
  const updated = { hairStyle: 'bob' } as const
  viewport.setAppearance(updated)
  expect(current.setAppearance).toHaveBeenLastCalledWith(updated)
  expect(next.setAppearance).toHaveBeenLastCalledWith(updated)
  open.mock.calls[1][3].portrait('new portrait')
  expect(events.portrait).not.toHaveBeenCalledWith('new portrait')
  await open.mock.calls[1][3].ready()
  expect(events.portrait).toHaveBeenLastCalledWith('new portrait')
  viewport.setAppearance({})
  expect(next.setAppearance).toHaveBeenLastCalledWith({})
  expect(current.setAppearance).toHaveBeenCalledTimes(2)
  expect(open).toHaveBeenCalledTimes(2)
  viewport.close()
})

it('publishes bench reach on activation and clears it for a game without a bench', async () => {
  const { viewport } = setup()
  await viewport.show(revision(1))
  const first = open.mock.calls[0][3]
  first.benchNearby?.(true)
  expect(events.benchNearby).not.toHaveBeenCalled()
  await first.ready()
  expect(events.benchNearby).toHaveBeenCalledExactlyOnceWith(true)
  first.benchNearby?.(false)
  first.benchNearby?.(true)
  await viewport.show(revision(2))
  await open.mock.calls[1][3].ready()
  first.benchNearby?.(true)
  expect(events.benchNearby.mock.calls).toEqual([
    [true],
    [false],
    [true],
    [false],
  ])
  viewport.close()
})

it.each([
  ['update', false, true, true],
  ['reload', false, true, true],
  ['restart', false, true, false],
  ['update', true, true, false],
  ['update', false, false, false],
] as const)(
  'restores mouse look for %s with chat=%s and focus=%s only when appropriate',
  async (mode, chat, focused, restore) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(focused)
    const { viewport } = setup()
    await viewport.show(revision(1))
    await open.mock.calls[0][3].ready()
    open.mock.calls[0][3].looking(true)
    viewport.setChatOpen(chat)
    await viewport.show(revision(2), mode)
    await open.mock.calls[1][3].ready()
    const game = open.mock.results[1].value
    expect(game.resumeLook).toHaveBeenCalledTimes(restore ? 1 : 0)
    if (chat) expect(game.focus).not.toHaveBeenCalled()
    viewport.close()
  }
)

it('keeps chat over the running version on failure and on retry', async () => {
  const { viewport, container } = setup()
  await viewport.show(revision(1))
  await open.mock.calls[0][3].ready()
  const original = container.firstChild
  viewport.setChatOpen(true)
  await viewport.show(revision(2))
  open.mock.calls[1][3].fault('startup failed')
  expect(events.ready).toHaveBeenCalledOnce()
  expect(container.firstChild).toBe(original)
  expect(open.mock.results[0].value.setChatOpen).toHaveBeenLastCalledWith(true)
  await viewport.show(revision(2), 'reload')
  await open.mock.calls[2][3].ready()
  const current = open.mock.results[2].value
  expect(events.ready).toHaveBeenLastCalledWith(current, revision(2))
  expect(current.setChatOpen).toHaveBeenLastCalledWith(true)
  viewport.setChatOpen(false)
  expect(current.setChatOpen).toHaveBeenLastCalledWith(false)
  viewport.close()
})

it('reloads the same version with its view and restarts without it', async () => {
  const pose = { score: 8 }
  const { viewport } = setup(pose)
  await viewport.show(revision(1))
  await open.mock.calls[0][3].ready()
  await viewport.show(revision(1), 'reload')
  expect(open.mock.calls[1][2].current).toEqual(pose)
  await open.mock.calls[1][3].ready()
  expect(open.mock.results[1].value.syncView).toHaveBeenCalledWith(pose)
  await viewport.show(revision(1), 'restart')
  expect(open.mock.calls[2][2].current).toBeUndefined()
  await open.mock.calls[2][3].ready()
  expect(open.mock.results[2].value.syncView).not.toHaveBeenCalled()
  viewport.close()
})

it('only travels from the active frame and never reuses a different project’s game or view', async () => {
  const pose = { x: 2, yaw: 1 }
  const { viewport } = setup(pose)
  await viewport.show({
    ...revision(1),
    project: { id: 'first', name: 'Lake' },
  })
  const [, , view, first] = open.mock.calls[0]
  const request = {
    id: 't01',
    name: 'Welding',
    defaultName: 'Portal 1',
    enter: true,
  }
  expect(view.current).toBe(pose)
  first.projectPortal?.(request)
  expect(events.projectPortal).not.toHaveBeenCalled()
  first.portal?.('moonvale', pose)
  expect(events.portal).not.toHaveBeenCalled()
  await first.ready()
  first.projectPortal?.(request)
  expect(events.projectPortal).toHaveBeenCalledExactlyOnceWith(request)
  first.portal?.('moonvale', pose)
  expect(events.portal).toHaveBeenCalledWith('moonvale', pose)
  await viewport.show({
    ...revision(1),
    project: { id: 'second', name: 'Moonvale' },
  })
  const [, , otherView, second] = open.mock.calls[1]
  expect(otherView.current).toBeUndefined()
  await second.ready()
  expect(open.mock.results[1].value.syncView).not.toHaveBeenCalled()
  first.portal?.('other')
  first.projectPortal?.(request)
  expect(events.projectPortal).toHaveBeenCalledOnce()
  expect(events.portal).toHaveBeenCalledOnce()
  second.portal?.(null)
  expect(events.portal).toHaveBeenLastCalledWith(null, undefined)
  viewport.close()
  second.portal?.(null)
  expect(events.portal).toHaveBeenCalledTimes(2)
})

it('keeps chat focused and leaves the same world mounted for data and shell CSS', async () => {
  const { viewport, container } = setup()
  const chat = document.createElement('input')
  document.body.append(chat)
  chat.focus()
  await viewport.show(revision(1))
  await open.mock.calls[0][3].ready()
  const first = container.firstElementChild
  const game = open.mock.results[0].value
  const patch = { base: 1, json: { 'map.json': [2, 4] } }
  await viewport.show({ ...revision(2), patch })
  expect(game.patch).toHaveBeenCalledWith(patch)
  await viewport.show({ ...revision(2), version: 3, style: '.hud{color:blue}' })
  expect(open).toHaveBeenCalledTimes(1)
  expect(container.firstElementChild).toBe(first)
  expect(game.focus).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(chat)
  viewport.close()
  expect(game.close).toHaveBeenCalledOnce()
})

it('prepares a separate scene, ignores stale events and retains the last good frame on failure', async () => {
  const { viewport, container } = setup()
  await viewport.show(revision(1))
  const [original, , view, first] = open.mock.calls[0]
  await first.ready()
  await viewport.show({ ...revision(3), patch: { base: 2, json: {} } })
  const [draft, , , candidate] = open.mock.calls[1]
  expect(original.style.opacity).toBe('1')
  expect(draft.style.opacity).toBe('0')
  candidate.location('Mountains')
  expect(events.location).not.toHaveBeenCalled()
  await viewport.show(revision(4))
  await candidate.ready()
  expect(container.contains(draft)).toBe(false)
  open.mock.calls[2][3].fault('Failed to load')
  expect(events.fault).toHaveBeenCalledWith('Failed to load')
  expect(container.firstElementChild).toBe(original)
  expect(container.childElementCount).toBe(1)
  await viewport.show(revision(5))
  view.current = { x: 2, yaw: 1 }
  await open.mock.calls[3][3].ready()
  expect(open.mock.results[3].value.syncView).toHaveBeenCalledWith(view.current)
  expect(container.contains(original)).toBe(false)
  expect(container.childElementCount).toBe(1)
  viewport.close()
})

it('falls back to the compiled revision when the game declines a patch', async () => {
  const { viewport } = setup()
  await viewport.show(revision(1))
  await open.mock.calls[0][3].ready()
  const game = open.mock.results[0].value
  game.patch.mockResolvedValueOnce(false)
  await viewport.show({
    ...revision(2),
    patch: { base: 1, json: { 'level.json': 42 } },
  })
  expect(game.close).not.toHaveBeenCalled()
  expect(open.mock.calls[1][1].script).toBe('code2')
  await open.mock.calls[1][3].ready()
  expect(game.close).toHaveBeenCalledOnce()
  viewport.close()
})

async function runningCanvas(project?: GameRevision['project']) {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined)
  const { container, viewport } = setup()
  await viewport.show({ ...revision(1), project })
  const [frame, , view, first] = open.mock.calls[0]
  const original = open.mock.results[0].value
  view.current = { x: 4, z: 9, yaw: 1.2 }
  original.capture = vi.fn().mockResolvedValue('data:image/png;base64,AA==')
  await first.ready()
  return { container, viewport, frame, view, original }
}

it('captures only the visible, current game at the requested revision', async () => {
  const { viewport, original } = await runningCanvas({
    id: 'forest',
    name: 'Forest',
  })
  const show = visibilityControl()
  expect(await viewport.captureView('lake', 1)).toBeUndefined()
  expect(await viewport.captureView('forest', 2)).toBeUndefined()
  show(false)
  expect(await viewport.captureView('forest', 1)).toBeUndefined()
  expect(original.capture).not.toHaveBeenCalled()
  show(true)
  expect(await viewport.captureView('forest', 1)).toEqual({
    image: 'data:image/png;base64,AA==',
    scene: { location: 'Forest' },
  })
  vi.mocked(original.capture).mockResolvedValueOnce(
    'https://example.invalid/pixels'
  )
  expect(await viewport.captureView('forest', 1)).toBeUndefined()
  const late = viewport.captureView('forest', 1)
  viewport.close()
  expect(await late).toBeUndefined()
})

function visibilityControl() {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  return (visible: boolean) => {
    hidden.mockReturnValue(!visible)
    document.dispatchEvent(new Event('visibilitychange'))
  }
}

it('keeps the original game until Play is both visible and expanded', async () => {
  let resize: () => void = vi.fn()
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe = vi.fn()
      disconnect = disconnect
    }
  )
  const show = visibilityControl()
  const { viewport, container, original } = await runningCanvas()
  show(false)
  const visibility = vi.fn()
  const draft = revision(2)
  const checked = viewport.prepare(draft, visibility)
  Object.defineProperty(container, 'clientWidth', { value: 0 })
  show(true)
  expect(visibility.mock.calls).toEqual([[false]])
  expect(original.capture).not.toHaveBeenCalled()
  expect(original.close).not.toHaveBeenCalled()
  Object.defineProperty(container, 'clientWidth', { value: 800 })
  resize()
  resize()
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
  expect(original.close).toHaveBeenCalledOnce()
  expect(open.mock.calls[1][1]).toBe(draft)
  await open.mock.calls[1][3].ready()
  expect(await checked).toBe('')
  show(false)
  expect(disconnect).toHaveBeenCalledOnce()
  expect(visibility.mock.calls).toEqual([[false], [true]])
  viewport.close()
})

it('rechecks an interrupted startup ping in the same sandbox before promotion', async () => {
  const show = visibilityControl()
  const { viewport, container } = await runningCanvas()
  const visibility = vi.fn()
  const checked = viewport.prepare(revision(2), visibility)
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
  const probe = Promise.withResolvers<string>()
  const game = open.mock.results[1].value
  game.refresh.mockReturnValueOnce(probe.promise)
  const ready = open.mock.calls[1][3].ready()
  await vi.waitFor(() => expect(game.refresh).toHaveBeenCalledOnce())
  show(false)
  show(true)
  probe.resolve('')
  await ready
  expect(await checked).toBe('')
  expect(visibility.mock.calls).toEqual([[true], [false], [true]])
  expect(game.refresh).toHaveBeenCalledTimes(2)
  expect(game.activate).not.toHaveBeenCalled()
  expect(container.querySelectorAll('iframe')).toHaveLength(1)
  await viewport.show(revision(2))
  expect(open).toHaveBeenCalledTimes(2)
  expect(game.activate).toHaveBeenCalledOnce()
  viewport.close()
})

it.each(['discard', 'close'] as const)(
  'does not resume a hidden draft after %s',
  async (operation) => {
    const show = visibilityControl()
    const { viewport, original } = await runningCanvas()
    const visibility = vi.fn()
    show(false)
    const checked = viewport.prepare(revision(2), visibility)
    viewport[operation]()
    show(true)
    expect(await checked).toBeTruthy()
    expect(visibility.mock.calls).toEqual([[false]])
    expect(original.capture).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledOnce()
    viewport.close()
  }
)

it('releases a canvas before starting the draft, then promotes exactly that sandbox after publication', async () => {
  const { viewport, frame, container, view, original } = await runningCanvas()
  viewport.setChatOpen(true)
  const checked = viewport.prepare(revision(2))
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
  expect(original.close).toHaveBeenCalledOnce()
  expect(container.contains(frame)).toBe(false)
  expect(container.querySelectorAll('iframe')).toHaveLength(1)
  expect(container.querySelector('img')).not.toBeNull()
  const [draft, , , candidate] = open.mock.calls[1]
  const game = open.mock.results[1].value
  await candidate.ready()
  expect(await checked).toBe('')
  expect(game.syncView).toHaveBeenCalledWith(view.current)
  expect(game.refresh).toHaveBeenCalledOnce()
  expect(draft.inert).toBe(true)
  expect(game.activate).not.toHaveBeenCalled()
  candidate.portal?.('pocket-rally')
  expect(events.portal).not.toHaveBeenCalled()
  const saved = { ...revision(2), summary: 'Saved in Git' }
  await viewport.show(saved)
  expect(open).toHaveBeenCalledTimes(2)
  expect(game.activate).toHaveBeenCalledOnce()
  expect(game.setChatOpen).toHaveBeenCalledWith(true)
  expect(game.focus).not.toHaveBeenCalled()
  expect(events.ready).toHaveBeenLastCalledWith(game, saved)
  expect(container.childElementCount).toBe(1)
  expect(draft.inert).toBe(false)
  viewport.close()
})

it.each(['fault', 'discard', 'timeout'])(
  'restores the previous game after %s during startup validation',
  async (cause) => {
    const { viewport, container, view } = await runningCanvas()
    const checked = viewport.prepare(revision(2))
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
    const candidate = open.mock.calls[1][3]
    viewport.setAppearance({ hairStyle: 'ponytail' })
    if (cause === 'discard') viewport.discard()
    else if (cause === 'fault') candidate.fault('Bad draft')
    else {
      open.mock.results[1].value.refresh.mockResolvedValueOnce('')
      await candidate.ready()
    }
    expect(await checked).toBeTruthy()
    await candidate.ready()
    expect(container.querySelectorAll('iframe')).toHaveLength(1)
    expect(open.mock.calls[2][1]).toEqual(revision(1))
    expect(open.mock.calls[2][2].current).toEqual(view.current)
    expect(open.mock.results[2].value.setAppearance).toHaveBeenCalledWith({
      hairStyle: 'ponytail',
    })
    await open.mock.calls[2][3].ready()
    expect(container.childElementCount).toBe(1)
    expect(events.fault).not.toHaveBeenCalled()
    viewport.close()
  }
)

it('never promotes superseded code and only attempts recovery once', async () => {
  const { viewport, container } = await runningCanvas()
  const checked = viewport.prepare(revision(2))
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
  await open.mock.calls[1][3].ready()
  expect(await checked).toBe('')
  await viewport.show(revision(3))
  expect(open.mock.results[1].value.activate).not.toHaveBeenCalled()
  expect(container.querySelectorAll('iframe')).toHaveLength(1)
  open.mock.calls[2][3].fault('New game failed')
  open.mock.calls[3][3].fault('Restore failed')
  expect(events.fault).toHaveBeenCalledWith('Restore failed')
  expect(open).toHaveBeenCalledTimes(4)
  viewport.close()
  expect(container.childElementCount).toBe(0)
})

it('leaves the current game in place if capture is cancelled or unsafe', async () => {
  const { viewport, original, container, frame } = await runningCanvas()
  const checked = viewport.prepare(revision(2))
  viewport.discard()
  expect(await checked).toBeTruthy()
  vi.mocked(original.capture).mockResolvedValueOnce(
    'https://example.invalid/track'
  )
  await viewport.show(revision(3))
  expect(container.querySelector('img')).toBeNull()
  expect(container.contains(frame)).toBe(true)
  expect(open).toHaveBeenCalledTimes(2)
  viewport.close()
})
