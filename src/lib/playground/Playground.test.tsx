import { signal } from '@preact/signals-core'
import type {
  GameRevision,
  WrappedRequest,
} from '@src/lib/playground/agentProtocol'
import type { ZooAgent } from '@src/lib/playground/bridge'
import { temporaryProfile } from '@src/lib/playground/keeperAppearance'
import Playground from '@src/lib/playground/Playground'
import type { PlayerScene } from '@src/lib/playground/standalone/remoteScene'
import type { worldViewport } from '@src/lib/playground/standalone/worldViewport'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

let portal: Parameters<typeof worldViewport>[1]['portal']
const setWorkshop = vi.fn()
const setAppearance = vi.fn()
let setBenchMenu: PlayerScene['setBenchMenu']
let gameEvents: Parameters<typeof worldViewport>[1]
vi.mock('@src/lib/playground/standalone/worldViewport', () => ({
  worldViewport: (
    _: HTMLElement,
    events: Parameters<typeof worldViewport>[1]
  ) => {
    portal = events.portal
    gameEvents = events
    return {
      show: (revision: GameRevision) =>
        events.ready(
          {
            hasKeeper: true,
            visit: vi.fn(),
            setBenchMenu,
            setWorkshop,
            setWorkshopGeometry: vi.fn(),
            resumeLook: vi.fn(),
            close: vi.fn(),
            focus: vi.fn(),
            bench: {
              inspect: vi.fn(),
              execute: vi.fn(),
              play: vi.fn(),
              choose: vi.fn(),
            },
          },
          revision
        ),
      setChatOpen: vi.fn(),
      setAppearance,
      close: vi.fn(),
    }
  },
}))

afterEach(() => {
  setBenchMenu = undefined
  setWorkshop.mockClear()
  setAppearance.mockClear()
  vi.unstubAllGlobals()
})

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))

function setup(
  signedIn = true,
  firstVersion = false,
  profile = signal(temporaryProfile())
) {
  const workshop = {
    load: vi.fn(async () => ({
      title: 'DIY Macro Keyboard',
      file: 'main.kcl',
      keyboard: true,
      watch: vi.fn(() => vi.fn()),
      open: vi.fn(),
    })),
    choose: vi.fn(async () => ({
      title: 'Canoe',
      file: 'hull.kcl',
      keyboard: false,
      watch: vi.fn(() => vi.fn()),
      open: vi.fn(),
    })),
  }
  const agent = { current: () => true, run: vi.fn<ZooAgent['run']>() }
  const loadDemo = vi.fn()
  const bridge = {
    projectId: 'lake',
    projectRoot: '/lake',
    attach: () => vi.fn(),
    isCurrent: () => true,
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
  vi.stubGlobal('electron', {
    playgroundCodex: async (envelope: WrappedRequest) => {
      const request =
        envelope.request.type === 'destination'
          ? envelope.request.request
          : envelope.request
      if (request.type === 'world')
        return {
          ok: true,
          type: 'world',
          revision: {
            version: firstVersion ? 1 : 40,
            project: { id: 'lake', name: 'Pinewater' },
            history: [],
          },
        }
      if (request.type === 'status')
        return { ok: true, type: 'status', signedIn: true }
      if (request.type === 'chat') return { ok: true, type: 'chat', chats: [] }
      if (request.type === 'source')
        return { ok: true, type: 'source', files: { 'game.ts': 'start()' } }
      throw new Error('Unexpected request ' + request.type)
    },
  })
  const view = (account?: ZooAgent) => (
    <Playground
      profile={profile}
      studio
      loadDemo={loadDemo}
      bridge={bridge}
      workshop={workshop}
      zoo={{ agent: account, openBilling: vi.fn() }}
    />
  )
  const { rerender } = render(view(signedIn ? agent : undefined))
  expect(loadDemo).not.toHaveBeenCalled()
  if (!firstVersion) click('Open Zookeeper chat')
  return {
    agent,
    profile,
    workshop,
    changeAccount: (next?: ZooAgent) => rerender(view(next)),
  }
}

it('leaves the demo unmounted when its area closes while loading the rig', async () => {
  const openScene = vi.fn()
  const loadDemo = vi.fn(async () => ({ openScene }))
  const area = render(<Playground loadDemo={loadDemo} />)
  expect(loadDemo).toHaveBeenCalledTimes(1)
  area.unmount()
  await act(async () => {
    await loadDemo.mock.results[0].value
  })
  expect(openScene).not.toHaveBeenCalled()
})

it('loads a new project directly and leaves Zookeeper idle until prompted', async () => {
  const { agent } = setup(true, true)
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Restart' })).toBeEnabled()
  )
  expect(screen.queryByRole('region', { name: 'Play examples' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Examples' })).toBeNull()
  click('Open Zookeeper chat')
  expect(screen.getByLabelText('Ask Zookeeper with Zoo')).toBeVisible()
  expect(agent.run).not.toHaveBeenCalled()
})

it('shows the game’s menu in range and keeps project operations in Play', async () => {
  const present = vi.fn<NonNullable<PlayerScene['setBenchMenu']>>()
  setBenchMenu = present
  const { workshop } = setup()
  await waitFor(() =>
    expect(screen.getByLabelText('Ask Zookeeper with Zoo')).not.toHaveAttribute(
      'readonly'
    )
  )
  click('Close Zookeeper chat')
  act(() => {
    gameEvents.location('KCL Workshop')
    gameEvents.inspectBench?.()
  })
  await waitFor(() => expect(workshop.load).toHaveBeenCalledOnce())
  expect(present).not.toHaveBeenCalled()
  act(() => {
    gameEvents.benchNearby?.(true)
    gameEvents.inspectBench?.()
  })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(present).toHaveBeenLastCalledWith(
    { title: 'DIY Macro Keyboard', canChoose: true, issue: '', busy: false },
    expect.any(Function)
  )
  act(() => present.mock.lastCall?.[1]?.('choose'))
  await screen.findByText('hull.kcl')
  expect(present).toHaveBeenLastCalledWith(null)
  click('E Workbench actions')
  expect(present.mock.lastCall?.[0]?.title).toBe('Canoe')
  const project = await workshop.choose.mock.results[0].value
  await act(async () => present.mock.lastCall?.[1]?.('open'))
  expect(project.open).toHaveBeenCalledOnce()
  act(() => gameEvents.benchNearby?.(false))
  expect(present).toHaveBeenLastCalledWith(null)
  act(() => gameEvents.benchNearby?.(true))
  expect(screen.getByText('Use workbench')).toBeVisible()
})

it('changes the single bench project without opening a tab or replacing the chat draft', async () => {
  const { agent, workshop } = setup()
  const input = screen.getByLabelText('Ask Zookeeper with Zoo')
  await waitFor(() => expect(input).not.toHaveAttribute('readonly'))
  fireEvent.change(input, { target: { value: 'Make a paddle' } })
  click('Close Zookeeper chat')
  expect(workshop.load).not.toHaveBeenCalled()
  act(() => {
    gameEvents.location('KCL Workshop')
    gameEvents.inspectBench?.()
  })
  await screen.findByText('DIY Macro Keyboard')
  const menu = screen.getByRole('menu', { name: 'Workbench actions' })
  expect(menu).toHaveFocus()
  const active = () => screen.getByRole('menuitem', { current: true })
  expect(active()).toHaveAccessibleName('Inspect')
  fireEvent.wheel(menu, { deltaY: -100 })
  expect(active()).toHaveAccessibleName('Open a different project')
  expect(workshop.choose).not.toHaveBeenCalled()
  fireEvent.keyDown(menu, { key: 'e', code: 'KeyE' })
  await screen.findByText('hull.kcl')
  expect(screen.queryByText('DIY Macro Keyboard')).toBeNull()
  const project = await workshop.choose.mock.results[0].value
  expect(project.open).not.toHaveBeenCalled()
  click('E Workbench actions')
  const wheel = screen.getByRole('menu')
  fireEvent.wheel(wheel, { deltaY: 100 })
  expect(active()).toHaveAccessibleName('Open in Modeling')
  fireEvent.keyDown(wheel, { key: 'Enter' })
  expect(project.open).toHaveBeenCalledOnce()
  await waitFor(() => expect(wheel).toHaveAttribute('aria-busy', 'false'))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Inspect' }))
  expect(project.watch).toHaveBeenCalledOnce()
  click('Adapt tools with Zookeeper')
  expect(screen.getByLabelText('Ask Zookeeper with Zoo')).toHaveValue(
    'Make a paddle'
  )
  expect(agent.run).not.toHaveBeenCalled()
})

it('offers the wheel within reach and enters the inspection camera only on selection', async () => {
  const { workshop } = setup()
  await waitFor(() =>
    expect(screen.getByLabelText('Ask Zookeeper with Zoo')).not.toHaveAttribute(
      'readonly'
    )
  )
  click('Close Zookeeper chat')
  act(() => gameEvents.location('KCL Workshop'))
  await waitFor(() => expect(workshop.load).toHaveBeenCalledOnce())
  expect(screen.queryByText('Use workbench')).toBeNull()
  act(() => gameEvents.benchNearby?.(true))
  click('E Use workbench')
  const menu = screen.getByRole('menu')
  expect(screen.getAllByRole('menuitem')).toHaveLength(3)
  expect(setWorkshop).toHaveBeenLastCalledWith(
    expect.objectContaining({ focused: false })
  )
  fireEvent.keyDown(menu, { key: 'ArrowRight' })
  fireEvent.keyDown(menu, { key: 'ArrowLeft' })
  fireEvent.keyDown(menu, { key: 'e', code: 'KeyE', repeat: true })
  expect(menu).toBeVisible()
  fireEvent.keyDown(menu, { key: 'Enter' })
  expect(setWorkshop).toHaveBeenLastCalledWith(
    expect.objectContaining({ focused: true })
  )
  fireEvent.keyDown(screen.getByRole('button', { name: 'Close workbench' }), {
    key: 'e',
    code: 'KeyE',
  })
  expect(setWorkshop).toHaveBeenLastCalledWith(
    expect.objectContaining({ focused: false })
  )
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(workshop.choose).not.toHaveBeenCalled()
  act(() => gameEvents.benchNearby?.(false))
  expect(screen.queryByText('Use workbench')).toBeNull()
})

it('applies personal hair edits in place, refreshes after travel and leaves project history alone', async () => {
  const { agent, profile } = setup()
  const input = screen.getByLabelText('Ask Zookeeper with Zoo')
  await waitFor(() => expect(input).not.toHaveAttribute('readonly'))
  fireEvent.change(input, {
    target: { value: 'ZK, put your hair in a ponytail.' },
  })
  click('Send to Zookeeper')
  await screen.findByText(/I changed my hair/)
  expect(agent.run).not.toHaveBeenCalled()
  expect(setAppearance).toHaveBeenLastCalledWith({ hairStyle: 'ponytail' })
  expect(profile.peek().appearance.peek()).toEqual({ hairStyle: 'ponytail' })
  expect(screen.getByText('v40')).toBeVisible()
  setAppearance.mockClear()
  await act(async () => portal?.('moonvale'))
  expect(setAppearance).toHaveBeenCalledExactlyOnceWith({
    hairStyle: 'ponytail',
  })
  act(() => {
    profile.value = temporaryProfile()
  })
  expect(setAppearance).toHaveBeenLastCalledWith({})
})

it('applies a requested dye through the host, keeping the haircut and ignoring agent claims about saving', async () => {
  const { agent, profile } = setup()
  await profile.peek().update({ hairStyle: 'bob' })
  agent.run.mockResolvedValue({
    say: 'I made a new game revision.',
    changes: {},
    summary: '',
    command: 'zk.hair #c77640',
  })
  const input = screen.getByLabelText('Ask Zookeeper with Zoo')
  await waitFor(() => expect(input).not.toHaveAttribute('readonly'))
  fireEvent.change(input, {
    target: { value: 'Could you go for copper hair this time?' },
  })
  click('Send to Zookeeper')
  await screen.findByText(/I changed my hair/)
  expect(screen.queryByText(/new game revision/)).toBeNull()
  expect(setAppearance).toHaveBeenLastCalledWith({
    hairStyle: 'bob',
    hairColor: '#c77640',
  })
  expect(screen.getByText('v40')).toBeVisible()
})

it('uses the same personal look for agent requests and rejects a late change for another profile', async () => {
  const { agent, profile } = setup()
  const original = profile.peek()
  await original.update({ hairStyle: 'bob' })
  const proposal = Promise.withResolvers<Awaited<ReturnType<ZooAgent['run']>>>()
  agent.run.mockReturnValue(proposal.promise)
  const input = screen.getByLabelText('Ask Zookeeper with Zoo')
  await waitFor(() => expect(input).not.toHaveAttribute('readonly'))
  fireEvent.change(input, {
    target: { value: 'Could you go for copper hair this time?' },
  })
  click('Send to Zookeeper')
  await waitFor(() => expect(agent.run).toHaveBeenCalledOnce())
  expect(agent.run.mock.calls[0][0].sharedKeeper).toEqual({ hairStyle: 'bob' })
  act(() => {
    profile.value = temporaryProfile()
  })
  await act(async () => {
    proposal.resolve({
      say: 'Done',
      changes: {},
      summary: '',
      command: 'zk.hair #c77640',
    })
  })
  expect(await screen.findByText(/couldn’t change my hair/)).toBeVisible()
  expect(original.appearance.peek()).toEqual({ hairStyle: 'bob' })
  expect(profile.peek().appearance.peek()).toEqual({})
})

it('sends the first game prompt through the signed-in Zoo account by default', async () => {
  const { agent } = setup()
  agent.run.mockResolvedValue({ say: 'From Zoo', summary: '', changes: {} })
  const input = screen.getByLabelText('Ask Zookeeper with Zoo')
  expect(screen.getByText(/may use Zoo credits/)).toBeVisible()
  await waitFor(() => expect(input).not.toHaveAttribute('readonly'))
  fireEvent.change(input, { target: { value: 'What is here?' } })
  click('Send to Zookeeper')
  expect(await screen.findByText('From Zoo')).toBeVisible()
  expect(agent.run).toHaveBeenCalledOnce()
})

async function startHostedTurn() {
  const { agent } = setup()
  const proposal = Promise.withResolvers<Awaited<ReturnType<ZooAgent['run']>>>()
  agent.run.mockReturnValueOnce(proposal.promise)
  const input = screen.getByLabelText('Ask Zookeeper with Zoo')
  await waitFor(() => expect(input).not.toHaveAttribute('readonly'))
  fireEvent.change(input, { target: { value: 'Build a bridge' } })
  click('Send to Zookeeper')
  await waitFor(() => expect(agent.run).toHaveBeenCalledOnce())
  const controls = agent.run.mock.calls[0][5]
  const steer = vi.fn((_prompt: string) => {
    controls.setSteer(undefined)
    return true
  })
  return {
    agent,
    input,
    steer,
    enableSteering: () => act(() => controls.setSteer(steer)),
    finish: () =>
      act(async () => {
        controls.setSteer(undefined)
        proposal.resolve({ say: 'Bridge ready', summary: '', changes: {} })
      }),
  }
}

it('steers the active Zoo turn by button and Ctrl+Enter without losing a pending correction', async () => {
  const { agent, input, steer, enableSteering, finish } =
    await startHostedTurn()
  const button = screen.getByRole('button', { name: 'Steer' })
  fireEvent.change(input, { target: { value: 'Use wood' } })
  expect(button).toBeDisabled()
  enableSteering()
  fireEvent.click(button)
  expect(steer).toHaveBeenCalledExactlyOnceWith('Use wood')
  expect(input).toHaveValue('')

  fireEvent.change(input, { target: { value: 'Add railings' } })
  expect(button).toBeDisabled()
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
  expect(input).toHaveValue('Add railings')
  expect(steer).toHaveBeenCalledOnce()
  enableSteering()
  steer.mockReturnValueOnce(false)
  fireEvent.click(button)
  expect(input).toHaveValue('Add railings')
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
  expect(steer).toHaveBeenNthCalledWith(3, 'Add railings')
  expect(input).toHaveValue('')
  await finish()
  expect(await screen.findByText('Bridge ready')).toBeVisible()
  expect(agent.run).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: 'Steer' })).toBeNull()
})

it('queues with Enter and Queue, then steers only the selected follow-up into the active Zoo turn', async () => {
  const { agent, input, steer, enableSteering, finish } =
    await startHostedTurn()
  enableSteering()
  fireEvent.change(input, { target: { value: 'Add a path' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  const queue = screen.getByRole('region', { name: 'Follow-up messages' })
  expect(within(queue).getByText('Add a path')).toBeVisible()
  fireEvent.change(input, { target: { value: 'Make it wider' } })
  click('Queue follow-up')
  expect(within(queue).getByText('2 queued')).toBeVisible()
  expect(steer).not.toHaveBeenCalled()
  expect(agent.run).toHaveBeenCalledOnce()

  fireEvent.click(within(queue).getAllByRole('button', { name: 'Steer' })[1])
  expect(steer).toHaveBeenCalledExactlyOnceWith('Make it wider')
  expect(within(queue).queryByText('Make it wider')).toBeNull()
  expect(within(queue).getByText('Add a path')).toBeVisible()
  expect(within(queue).getByRole('button', { name: 'Steer' })).toBeDisabled()
  agent.run.mockResolvedValueOnce({
    say: 'Path ready',
    summary: '',
    changes: {},
  })
  await finish()
  expect(await screen.findByText('Path ready')).toBeVisible()
  expect(agent.run).toHaveBeenCalledTimes(2)
  expect(agent.run.mock.calls[1][0].prompt).toBe('Add a path')
})

it('accepts late sign-in and pins the account once a draft has started', async () => {
  const { agent, changeAccount } = setup(false)
  await screen.findByLabelText('Ask Zookeeper with Codex')
  changeAccount(agent)
  changeAccount({ ...agent })
  const input = screen.getByLabelText('Ask Zookeeper with Zoo')
  expect(screen.queryByText(/Zoo account changed/)).toBeNull()
  fireEvent.change(input, { target: { value: 'Keep this draft' } })
  changeAccount({ current: () => true, run: vi.fn() })
  expect(screen.getByText(/Zoo account changed/)).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Send to Zookeeper' })
  ).toBeDisabled()
  expect(input).toHaveValue('Keep this draft')
})

it('does not transfer an existing Codex draft to Zoo on late sign-in', async () => {
  const { agent, changeAccount } = setup(false)
  const input = await screen.findByLabelText('Ask Zookeeper with Codex')
  fireEvent.change(input, { target: { value: 'Codex draft' } })
  changeAccount(agent)
  expect(screen.getByLabelText('Ask Zookeeper with Codex')).toHaveValue(
    'Codex draft'
  )
})

it.each([
  ['Use Codex · ChatGPT', 'Ask Zookeeper with Codex'],
  ['Use local commands', 'Playground local command'],
])('respects %s across portal visits', async (option, label) => {
  const { agent, changeAccount } = setup()
  click('Zookeeper connection')
  const choice = await screen.findByRole('button', { name: option })
  await waitFor(() => expect(choice).toBeEnabled())
  fireEvent.click(choice)
  changeAccount({ ...agent })
  await act(async () => portal?.('moonvale'))
  click('Open Zookeeper chat')
  expect(await screen.findByLabelText(label)).toBeVisible()
  await screen.findByText('v40')
  await act(async () => portal?.(null))
  click('Open Zookeeper chat')
  expect(await screen.findByLabelText(label)).toBeVisible()
})
