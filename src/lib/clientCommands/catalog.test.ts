import { it, vi, expect } from 'vitest'
import { catalog } from '@src/lib/clientCommands/catalog'
import { createClientCommands } from '@src/lib/clientCommands/transport'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { docsCommand } from '@src/lib/docs/command'

it('rejects stale lookups and requires approval before changing a Workspace', async () => {
  const send = vi.fn()
  const socket = { readyState: WebSocket.OPEN, send } as unknown as WebSocket
  const context = {
    opening: {} as OpenProjectSession,
    confirm: vi.fn(() => false),
    getApiToken: () => 'token',
    isCurrent: vi.fn(() => true),
  }
  const change = vi.fn(async () => ({ ok: true }))
  const lookup = vi.fn(async () => ({
    result: { title: 'Text' },
    display: { area_id: 'docs', action: 'search', value: 'test' },
  }))
  const commands = catalog(
    context,
    {
      connect: ({ automation }) =>
        createClientCommands(
          [],
          change,
          context.getApiToken,
          'Failed',
          automation
        ),
    },
    [{ command: docsCommand, instructions: '', lookup }],
    'id'
  )
  commands.advertise(socket)
  expect(JSON.parse(send.mock.calls[0][0]).commands[0].id).toBe('docs.search')
  function request(id: string) {
    commands.handleRequest(socket, {
      client_command_request: {
        request_id: crypto.randomUUID(),
        catalog_revision: 1,
        command_id: id,
        arguments: { intent: 'explicit' },
      },
    })
  }
  request('docs.search')
  context.isCurrent.mockReturnValue(false)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  expect(JSON.parse(send.mock.calls[1][0]).status).toBe('rejected')
  context.isCurrent.mockReturnValue(true)
  request('workspaces.open')
  expect(context.confirm).toHaveBeenCalledOnce()
  expect(change).not.toHaveBeenCalled()
  context.confirm.mockReturnValue(true)
  request('workspaces.open')
  expect(change).toHaveBeenCalledOnce()
})

it('does not credit a late Workspace change to a subsequent turn', () => {
  let capture: () => ((action: { label: string }) => void) | undefined = () =>
    undefined
  const catalogInstance = catalog(
    {
      opening: {} as OpenProjectSession,
      confirm: () => true,
      getApiToken: () => 'token',
      isCurrent: () => true,
    },
    {
      connect({ automation }) {
        capture = () => automation?.record.bind(automation)
        return {
          advertise() {},
          handleRequest() {
            return false
          },
        }
      },
    },
    [],
    'chat'
  )
  const first = vi.fn()
  const next = vi.fn()
  catalogInstance.beginTurn('project', first)
  const record = capture()
  record?.({ label: 'First' })
  catalogInstance.endTurn()
  catalogInstance.beginTurn('project', next)
  record?.({ label: 'Late' })
  capture()?.({ label: 'Next' })
  expect(first.mock.calls).toEqual([[{ label: 'First' }]])
  expect(next.mock.calls).toEqual([[{ label: 'Next' }]])
})
