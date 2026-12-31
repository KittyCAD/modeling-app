import { EventEmitter } from 'node:events'
import type {
  AgentResponse,
  PlayExample,
} from '@src/lib/playground/agentProtocol'
import { createPlaygroundDesktop } from '@src/lib/playground/desktop'
import type { IpcMainInvokeEvent } from 'electron'
import { describe, expect, it, vi } from 'vitest'

const entry = 'file:///app/index.html'
const status = { type: 'status' }
const reply = { ok: true, type: 'status', signedIn: true }
const example = { type: 'createExample', example: 'warehouse' }
const installed = {
  ok: true,
  type: 'example',
  path: '/Zoo/Warehouse 01',
} as const

function renderer(url = entry) {
  const mainFrame = { url: url + '#/local/project', send: vi.fn() }
  const sender = Object.assign(new EventEmitter(), {
    mainFrame,
    isDestroyed: () => false,
  })
  const event = {
    sender,
    senderFrame: mainFrame,
  } as unknown as IpcMainInvokeEvent
  return { sender, event, mainFrame }
}

function setup() {
  const createHost = vi.fn(() => ({
    request: vi.fn().mockResolvedValue(reply),
    close: vi.fn(),
  }))
  const createProjectHost = vi.fn((_root: string) => ({
    request: vi.fn().mockResolvedValue(reply),
    close: vi.fn(),
  }))
  const createExample = vi
    .fn<(id: PlayExample, current: () => boolean) => Promise<AgentResponse>>()
    .mockResolvedValue(installed)
  const desktop = createPlaygroundDesktop(
    createHost,
    createProjectHost,
    createExample
  )
  const view = renderer()
  desktop.attach(view.event.sender, entry)
  return { ...view, desktop, createHost, createProjectHost, createExample }
}

describe('Playground desktop agent', () => {
  it('installs a bundled example from Home without opening an agent or a project', async () => {
    const {
      desktop,
      event,
      mainFrame,
      createHost,
      createProjectHost,
      createExample,
    } = setup()
    mainFrame.url = entry + '#/home'
    desktop.setEnabled(event, true)
    expect(await desktop.request(event, example)).toBe(installed)
    expect(createExample).toHaveBeenCalledExactlyOnceWith(
      'warehouse',
      expect.any(Function)
    )
    expect(createHost).not.toHaveBeenCalled()
    expect(createProjectHost).not.toHaveBeenCalled()
  })

  it('accepts the Pinewater Lake sample ID only as a string', async () => {
    const { desktop, event, createExample } = setup()
    desktop.setEnabled(event, true)
    const request = { ...example, example: 'pinewater' }
    const invalid = { ...request, example: ['pinewater'] }
    expect((await desktop.request(event, invalid)).ok).toBe(false)
    expect(await desktop.request(event, request)).toBe(installed)
    expect(createExample).toHaveBeenCalledExactlyOnceWith(
      'pinewater',
      expect.any(Function)
    )
  })

  it('probes only the active local project through the project host', async () => {
    const { desktop, event, createHost, createProjectHost } = setup()
    desktop.setEnabled(event, true)
    const request = { type: 'hasWorld' }
    expect((await desktop.request(event, request)).ok).toBe(false)
    const input = { type: 'project', projectRoot: 'other', request }
    expect((await desktop.request(event, input)).ok).toBe(false)
    expect(createHost).not.toHaveBeenCalled()
    expect(createProjectHost).not.toHaveBeenCalled()
    await desktop.request(event, { ...input, projectRoot: 'project' })
    expect(createProjectHost).toHaveBeenCalledExactlyOnceWith('project')
    expect(
      createProjectHost.mock.results[0].value.request
    ).toHaveBeenCalledExactlyOnceWith(request)
  })

  it('keeps the existing game host active during example creation', async () => {
    const { desktop, event, createHost, createProjectHost, createExample } =
      setup()
    desktop.setEnabled(event, true)
    const input = { type: 'project', projectRoot: 'project', request: status }
    await desktop.request(event, input)
    const host = createProjectHost.mock.results[0].value
    await desktop.request(event, { ...example, example: 'pinewater' })
    expect(createExample).toHaveBeenCalledExactlyOnceWith(
      'pinewater',
      expect.any(Function)
    )
    expect(await desktop.request(event, input)).toBe(reply)
    expect(createProjectHost).toHaveBeenCalledOnce()
    expect(host.request).toHaveBeenCalledTimes(2)
    expect(host.close).not.toHaveBeenCalled()
    expect(createHost).not.toHaveBeenCalled()
  })

  it('rejects untrusted windows, arbitrary example names, paths and project-wrapped requests', async () => {
    const {
      desktop,
      event,
      mainFrame,
      createHost,
      createProjectHost,
      createExample,
    } = setup()
    expect((await desktop.request(event, example)).ok).toBe(false)
    desktop.setEnabled(event, true)
    const child = { ...event, senderFrame: renderer().event.senderFrame }
    expect((await desktop.request(child, example)).ok).toBe(false)
    for (const input of [
      { type: 'createExample' },
      { ...example, example: '../warehouse' },
      { ...example, example: '__proto__' },
      { ...example, directory: '/other' },
      { type: 'project', projectRoot: 'project', request: example },
    ]) {
      expect((await desktop.request(event, input)).ok).toBe(false)
    }
    mainFrame.url = 'file:///app/other.html'
    expect((await desktop.request(event, example)).ok).toBe(false)
    expect(createExample).not.toHaveBeenCalled()
    expect(createHost).not.toHaveBeenCalled()
    expect(createProjectHost).not.toHaveBeenCalled()
  })

  it.each(['navigation', 'deactivation', 'destruction', 'untrusted frame'])(
    'revokes a pending example on %s',
    async (change) => {
      const { desktop, event, sender, mainFrame, createExample } = setup()
      desktop.setEnabled(event, true)
      const finish = Promise.withResolvers<AgentResponse>()
      createExample.mockReturnValueOnce(finish.promise)
      const pending = desktop.request(event, example)
      const current = createExample.mock.calls[0][1]
      expect(current()).toBe(true)
      expect((await desktop.request(event, example)).ok).toBe(false)
      expect(current()).toBe(true)
      if (change === 'navigation') {
        sender.emit('did-start-navigation', {
          isMainFrame: true,
          isSameDocument: true,
          url: entry + '#/home',
        })
      } else if (change === 'deactivation') {
        desktop.setEnabled(event, false)
        desktop.setEnabled(event, true)
      } else if (change === 'destruction') {
        sender.emit('destroyed')
      } else {
        mainFrame.url = 'file:///app/other.html'
      }
      expect(current()).toBe(false)
      finish.resolve(installed)
      expect((await pending).ok).toBe(false)
    }
  )

  it.each(['design', 'apply'])(
    'only reports %s progress in its originating project',
    async (type) => {
      const { desktop, event, mainFrame, createProjectHost } = setup()
      desktop.setEnabled(event, true)
      const input = { type: 'project', projectRoot: 'project', request: status }
      await desktop.request(event, input)
      const host = createProjectHost.mock.results[0].value
      const update = { id: 'turn', status: 'Checking the game…' }
      host.request.mockImplementationOnce(
        async (_: unknown, report: (event: typeof update) => void) => {
          report({ ...update, id: 'another-turn' })
          report(update)
          mainFrame.url = entry + '#/local/another'
          report(update)
          return reply
        }
      )
      await desktop.request(event, {
        ...input,
        request: {
          type: 'destination',
          path: ['moon'],
          request: { type, id: 'turn' },
        },
      })
      expect(mainFrame.send).toHaveBeenCalledExactlyOnceWith(
        'plugin:playground:progress',
        update
      )
    }
  )

  it('rejects project writes outside the active top-level local route', async () => {
    const { desktop, event, mainFrame, createHost, createProjectHost } = setup()
    const input = { type: 'project', projectRoot: '/lake', request: status }
    mainFrame.url = entry + '#/local/%2Flake'
    expect((await desktop.request(event, input)).ok).toBe(false)
    desktop.setEnabled(event, true)
    const child = { ...event, senderFrame: renderer().event.senderFrame }
    expect((await desktop.request(child, input)).ok).toBe(false)
    for (const route of [
      '#/local/%2Fother',
      '#/project/%2Flake',
      '#/local/%2Flake/extra',
      '#/local/%2Flake%',
      '#/other#/local/%2Flake',
    ]) {
      mainFrame.url = entry + route
      expect((await desktop.request(event, input)).ok).toBe(false)
    }
    expect(createProjectHost).not.toHaveBeenCalled()
    expect(createHost).not.toHaveBeenCalled()
  })

  it('scopes game and chat requests to one project across workspace changes', async () => {
    const { desktop, event, mainFrame, sender, createProjectHost } = setup()
    const projectRoot = 'C:\\Projects\\Lake #1 (50%)'
    const url = entry + '#/local/' + encodeURIComponent(projectRoot)
    const request = {
      type: 'destination',
      path: ['moon'],
      request: { type: 'chat' },
    }
    const input = { type: 'project', projectRoot, request }
    mainFrame.url = url + '?workspace=playground'
    desktop.setEnabled(event, true)
    expect(await desktop.request(event, input)).toBe(reply)
    const host = createProjectHost.mock.results[0].value
    expect(host.request).toHaveBeenCalledExactlyOnceWith(request)
    mainFrame.url = url + '?file=main.kcl&settings=user#workspaces'
    sender.emit('did-start-navigation', {
      isMainFrame: true,
      isSameDocument: true,
      url: mainFrame.url,
    })
    const pending = desktop.request(event, input)
    expect(createProjectHost).toHaveBeenCalledExactlyOnceWith(projectRoot)
    mainFrame.url = entry + '#/local/%2Fnew'
    sender.emit('did-start-navigation', {
      isMainFrame: true,
      isSameDocument: true,
      url: mainFrame.url,
    })
    expect((await pending).ok).toBe(false)
    expect(host.close).toHaveBeenCalledOnce()
    expect(
      await desktop.request(event, { ...input, projectRoot: '/new' })
    ).toBe(reply)
    expect(createProjectHost).toHaveBeenLastCalledWith('/new')
  })

  it('requires activation by a registered top-level ZDS renderer', async () => {
    const { desktop, event, mainFrame, createHost } = setup()
    const child = { ...event, senderFrame: renderer().event.senderFrame }
    desktop.setEnabled(child, true)
    await desktop.request(event, status)
    desktop.setEnabled(event, true)
    await desktop.request(child, status)
    const other = renderer().event
    desktop.setEnabled(other, true)
    await desktop.request(other, status)
    mainFrame.url = 'file:///app/other.html'
    await desktop.request(event, status)
    mainFrame.url = 'https://example.org/'
    await desktop.request(event, status)
    expect(createHost).not.toHaveBeenCalled()
  })

  it('isolates windows and closes only the disabled plugin', async () => {
    const { desktop, event, createHost } = setup()
    const dev = 'http://localhost:5173/'
    const other = renderer(dev).event
    desktop.attach(other.sender, dev)
    desktop.setEnabled(event, true)
    desktop.setEnabled(other, true)
    expect(await desktop.request(event, status)).toBe(reply)
    await desktop.request(other, status)
    desktop.setEnabled(event, false)
    expect(desktop.isEnabled(event)).toBe(false)
    expect(desktop.isEnabled(other)).toBe(true)
    await desktop.request(event, status)
    await desktop.request(other, status)
    expect(createHost).toHaveBeenCalledTimes(2)
    const [first, second] = createHost.mock.results
    expect(first.value.request).toHaveBeenCalledExactlyOnceWith(status)
    expect(first.value.close).toHaveBeenCalledOnce()
    expect(second.value.request).toHaveBeenCalledTimes(2)
    expect(second.value.close).not.toHaveBeenCalled()
  })

  it.each(['did-start-navigation', 'render-process-gone', 'destroyed'])(
    'releases the host and drops a late answer on %s',
    async (name) => {
      const { desktop, event, sender, createHost } = setup()
      desktop.setEnabled(event, true)
      const pending = desktop.request(event, status)
      const host = createHost.mock.results[0].value
      sender.emit('did-start-navigation', { isMainFrame: false })
      expect(host.close).not.toHaveBeenCalled()
      sender.emit(name, { isMainFrame: true, isSameDocument: false })
      expect(await pending).toMatchObject({ ok: false })
      await desktop.request(event, status)
      expect(createHost).toHaveBeenCalledOnce()
      expect(host.close).toHaveBeenCalledOnce()
    }
  )

  it('starts a fresh host across project routes without disabling the plugin', async () => {
    const { desktop, event, sender, createHost } = setup()
    desktop.setEnabled(event, true)
    await desktop.request(event, status)
    sender.emit('did-start-navigation', {
      isMainFrame: true,
      isSameDocument: true,
    })
    expect(desktop.isEnabled(event)).toBe(true)
    expect(createHost.mock.results[0].value.close).toHaveBeenCalledOnce()
    expect(await desktop.request(event, status)).toBe(reply)
    expect(createHost).toHaveBeenCalledTimes(2)
  })
})
