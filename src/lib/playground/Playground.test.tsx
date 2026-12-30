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
vi.mock('@src/lib/playground/standalone/worldViewport', () => ({
  worldViewport: (
    _: HTMLElement,
    events: Parameters<typeof worldViewport>[1]
  ) => {
    portal = events.portal
    return {
      show: (revision: GameRevision) =>
        events.ready(
          {
            visit: vi.fn(),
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
  vi.unstubAllGlobals()
})

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))

function setup(signedIn = true) {
  const agent = { current: () => true, run: vi.fn<ZooAgent['run']>() }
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
            version: 40,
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
      zoo={{ agent: account, openBilling: vi.fn() }}
    />
  )
  const { rerender } = render(view(signedIn ? agent : undefined))
  click('Open Zookeeper chat')
  return { agent, changeAccount: (next?: ZooAgent) => rerender(view(next)) }
}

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
