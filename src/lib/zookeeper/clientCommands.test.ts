import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import {
  createClientCommands,
  type ClientCommand,
} from '@src/lib/zookeeper/clientCommands'
import { previewCommand } from '@src/lib/openCascade/previewCommand'

it('withdraws the command and cancels a pending preview on engine change', async () => {
  const terminate = vi.fn()
  class PendingWorker {
    terminate = terminate
    postMessage() {}
  }
  vi.stubGlobal('Worker', PendingWorker)
  try {
    const commands = signal<readonly ClientCommand[]>([
      previewCommand(() => ({})),
    ])
    const transport = createClientCommands(commands, () => 'token')
    const frames: unknown[] = []
    const socket = Object.assign(new EventTarget(), {
      readyState: WebSocket.OPEN,
      send: (text: string) => frames.push(JSON.parse(text)),
    }) as unknown as WebSocket
    transport.advertise(socket)
    const request = {
      client_command_request: {
        command_id: 'kcl.execute',
        arguments: { source: 'x = 1' },
        request_id: 'one',
        catalog_revision: 1,
      },
    }
    expect(frames[0]).toMatchObject({
      revision: 1,
      commands: [{ id: 'kcl.execute' }],
    })
    transport.handleRequest(socket, request)
    commands.value = []
    expect(frames[1]).toMatchObject({ revision: 2, commands: [] })
    await vi.waitFor(() =>
      expect(frames[2]).toMatchObject({
        request_id: 'one',
        status: 'cancelled',
      })
    )
    expect(terminate).toHaveBeenCalledOnce()
    transport.handleRequest(socket, request)
    expect(frames[3]).toMatchObject({
      status: 'rejected',
      error: 'The command catalog changed.',
    })
    socket.dispatchEvent(new Event('close'))
    commands.value = [previewCommand(() => ({}))]
    expect(frames).toHaveLength(4)
  } finally {
    vi.unstubAllGlobals()
  }
})
it('rejects filesystem arguments and oversized UTF-8 input before starting a preview', async () => {
  const command = previewCommand(() => ({}))
  for (const args of [
    { source: 'x = 1', path: '/secret.kcl' },
    { source: 'π'.repeat(25000) },
  ]) {
    await expect(
      command.execute(args, new AbortController().signal)
    ).rejects.toThrow('Supply valid KCL source')
  }
})
