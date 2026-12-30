import { signal } from '@preact/signals-core'
import { act, render, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { expect, it, vi } from 'vitest'
import { ProjectZookeeperConnection } from '@src/lib/zookeeper/components/ProjectZookeeper'
import { ProjectWriteLocks } from '@src/lib/zookeeper/projectWriteLocks'
import { createProjectConnections } from '@src/lib/zookeeper/registry/projectConnections'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'

const { send, dispose } = vi.hoisted(() => ({
  send: vi.fn(),
  dispose: vi.fn(),
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry: { optional: () => undefined } }),
}))
vi.mock('@src/lib/zookeeper/registry/controller', () => ({
  createZookeeperSessionController: () => {
    let closed = false
    return {
      currentConversationId: signal('saved'),
      conversationIds: signal(['saved']),
      hasPendingWork: signal(false),
      sendOrQueue: (text: string) => {
        if (closed) return false
        send(text)
        return true
      },
      dispose: async () => {
        closed = true
        dispose()
      },
    }
  },
}))

it('replaces a closed connection while the same project chat stays mounted', async () => {
  const connections = createProjectConnections(new ProjectWriteLocks())
  const output = signal<ZookeeperSessionController>()
  const opening = {
    project: signal({
      contents: { path: '/project', name: 'project', children: [] },
      metadata: { title: 'project', readWriteAccess: true },
    }),
    signal: new AbortController().signal,
  }
  const inputs = {
    connections: signal(connections),
    projects: signal({
      currentSession: signal(opening),
      listFiles: () => [],
      retain: () => () => {},
    }),
    auth: signal({
      isLoggedIn: signal(true),
      user: signal({ id: 'local' }),
      token: signal(''),
    }),
    editors: signal({ editors: signal([]) }),
    settings: signal({
      current: signal({ meta: { id: { current: 'project' } } }),
    }),
    files: signal({}),
    projectOperations: signal({}),
    billing: signal({}),
    saving: signal({}),
    storage: signal([]),
  }
  const props = {
    activeGroup: signal(),
    opening,
    inputs,
    output,
  } as unknown as ComponentProps<typeof ProjectZookeeperConnection>
  const view = render(<ProjectZookeeperConnection {...props} />)
  try {
    await waitFor(() => expect(output.value).toBeDefined())
    const original = output.value
    act(() => connections.clear())
    expect(dispose).toHaveBeenCalledOnce()
    await waitFor(() => {
      expect(output.value).toBeDefined()
      expect(output.value).not.toBe(original)
    })
    expect(output.value).toBe(connections.forPath('/project'))
    expect(send).not.toHaveBeenCalled()
    expect(output.value?.sendOrQueue('local test', undefined, [])).toBe(true)
    expect(send).toHaveBeenCalledExactlyOnceWith('local test')
  } finally {
    view.unmount()
    await connections.dispose()
  }
})
