import type {
  GameRevision,
  WrappedRequest,
} from '@src/lib/playground/agentProtocol'
import type { ZooAgent } from '@src/lib/playground/bridge'
import Playground from '@src/lib/playground/Playground'
import type { worldViewport } from '@src/lib/playground/standalone/worldViewport'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

let portal: Parameters<typeof worldViewport>[1]['portal']
const setWorkshop = vi.fn()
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
            visit: vi.fn(),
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
      close: vi.fn(),
    }
  },
}))

afterEach(() => {
  setWorkshop.mockClear()
  vi.unstubAllGlobals()
})

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))

function setup(signedIn = true, starter = false) {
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
  const bridge = {
    openExample: vi.fn(async () => new Error('Could not create the example.')),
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
            version: starter ? 1 : 40,
            starter,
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
      studio
      bridge={bridge}
      workshop={workshop}
      zoo={{ agent: account, openBilling: vi.fn() }}
    />
  )
  const { rerender } = render(view(signedIn ? agent : undefined))
  if (!starter) click('Open Zookeeper chat')
  return {
    bridge,
    agent,
    workshop,
    changeAccount: (next?: ZooAgent) => rerender(view(next)),
  }
}

it('offers both examples on a blank game, handles failures and lets the author start here', async () => {
  const { bridge, agent } = setup(true, true)
  await screen.findByRole('button', { name: 'Warehouse 01' })
  click('Warehouse 01')
  expect(bridge.openExample).toHaveBeenCalledWith('warehouse')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not create the example.'
  )
  click('Pinewater Lake')
  expect(bridge.openExample).toHaveBeenCalledWith('pinewater')
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Create a game in this project' })
    ).toBeEnabled()
  )
  click('Create a game in this project')
  expect(screen.getByLabelText('Ask Zookeeper with Zoo')).toBeVisible()
  expect(agent.run).not.toHaveBeenCalled()
  click('Close Zookeeper chat')
  expect(screen.queryByRole('region', { name: 'Play examples' })).toBeNull()
  click('Examples')
  expect(screen.getByRole('region', { name: 'Play examples' })).toBeVisible()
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
