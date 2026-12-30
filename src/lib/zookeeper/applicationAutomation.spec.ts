import { setProactiveWorkspaceChanges } from '@src/lib/zookeeper/workspacePreferences'
import { signal } from '@preact/signals-core'
import docs from '@src/lib/docs/registry'
import { Registry, slot, contribute, type InputOf } from 'plankton'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createArrangement } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { connectApplication } from '@src/lib/zookeeper/applicationAutomation'
import { applicationInputs } from '@src/lib/zookeeper/registry/applicationInputs'
import {
  areaLookupsFacet,
  type ProjectClientCommands,
} from '@src/lib/zookeeper/registry/contract'

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

async function startChat() {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const projects = createProjectSessionService(testFileOperations)
  const opening = projects.openProject({
    contents: { name: 'Test', path: '/project', children: [] },
    metadata: { title: 'Test', readWriteAccess: true },
  })
  onTestFinished(() => projects.closeProject())
  const arrangement = createArrangement({
    id: 'modeling',
    label: 'Modeling',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: area('model', 'file', 'kcl.modeling'),
  })
  const tab = signal('original')
  const attached = signal(true)
  const loaded = signal(false)
  const action = {
    id: 'sketchToolbar',
    label: 'Started sketch',
    description: 'Start sketch',
    ready: vi.fn(() => loaded.value),
    run: vi.fn(() => undefined),
  }
  const activity = createApplicationActivity()
  const resume = vi.fn()
  const connect = vi.fn<ProjectClientCommands['connect']>(() => ({
    advertise: vi.fn(),
    handleRequest: vi.fn(),
  }))
  const transport = connectApplication(
    { connect },
    {
      inputs: {
        ...applicationInputs(registry),
        tabId: () => tab.value,
        arrangement: () => arrangement,
        areas: () => [
          {
            id: 'kcl.modeling',
            scope: 'file',
            label: 'Modeling',
            matches: '.kcl',
            bind: () => () => null,
            zookeeper: { actions: [action] },
          },
        ],
      },
      accountId: signal('test-account'),
      activity,
      opening,
      files: testFileOperations,
      projects,
      activeGroup: () => undefined,
      isCurrent: () => attached.value,
      isResponding: () => true,
      getApiToken: () => '',
      confirm: () => true,
      conversationId: () => 'chat',
      resume,
    }
  )
  const { automation } = connect.mock.calls[0][0]
  if (!transport.prepareTurn) throw new Error('Missing turn setup')
  await transport.prepareTurn('first', 'chat')
  const startSketch = (intent: 'explicit' | 'proactive' = 'explicit') => {
    if (!automation?.execute) throw new Error('Missing automation')
    return automation.execute(
      {
        command_id: 'application.area',
        arguments: {
          area_id: 'kcl.modeling',
          action: 'sketchToolbar',
          intent,
        },
      },
      vi.fn(),
      () => true
    )
  }
  return {
    registry,
    automation,
    startSketch,
    tab,
    attached,
    loaded,
    action,
    arrangement,
    activity,
    resume,
    transport,
  }
}

it.each([false, true])(
  'binds a follow-up to the tab that started collecting files (reattached: %s)',
  async (reattached) => {
    const { attached, tab, transport, automation } = await startChat()
    tab.value = 'part'
    const sendingTab = transport.currentTabId?.()
    attached.value = false
    tab.value = 'other project'
    expect(transport.currentTabId?.()).toBeUndefined()
    tab.value = 'original'
    attached.value = reattached
    transport.capturePromptOrigin?.('follow-up', 'chat', sendingTab)
    await transport.prepareTurn?.('follow-up', 'chat')
    attached.value = true
    expect(transport.originTabId?.()).toBe('part')
    expect(automation?.isCurrent()).toBe(false)
    tab.value = 'part'
    expect(automation?.isCurrent()).toBe(true)
  }
)

it.each([false, true])(
  'keeps the sending tab when preparation finishes after switching away (reattached: %s)',
  async (reattached) => {
    const { attached, tab, transport, automation, startSketch, loaded } =
      await startChat()
    tab.value = 'part'
    transport.capturePromptOrigin?.('second', 'chat')
    attached.value = false
    transport.detach?.()
    tab.value = 'another project'
    expect(transport.originTabId?.()).toBe('part')
    if (reattached) {
      tab.value = 'original'
      attached.value = true
    }
    await transport.prepareTurn?.('second', 'chat')
    expect(transport.originTabId?.()).toBe('part')
    expect(automation?.isCurrent()).toBe(false)
    tab.value = 'part'
    attached.value = true
    loaded.value = true
    expect(await startSketch()).toEqual({ completed: true })
  }
)

it.each([false, true])(
  'keeps workspace commands on the sending tab when retrying an unsent prompt (attached: %s)',
  async (reattached) => {
    const { attached, tab, transport, automation } = await startChat()
    attached.value = reattached
    tab.value = 'other'
    transport.capturePromptOrigin?.('retry', 'chat', 'part')
    await transport.prepareTurn?.('retry', 'chat')
    expect(transport.originTabId?.()).toBe('part')
    expect(automation?.isCurrent()).toBe(false)
    attached.value = true
    tab.value = 'part'
    expect(automation?.isCurrent()).toBe(true)
  }
)

it('keeps workspace commands on the original tab when its reply reconnects in another project', async () => {
  const { attached, tab, transport, automation, startSketch, loaded, action } =
    await startChat()
  const inspect = vi.fn(async () => ({ active: 'modeling' }))
  const request = () =>
    automation?.execute?.(
      { command_id: 'workspaces.inspect', arguments: {} },
      inspect,
      () => true
    )
  attached.value = false
  transport.detach?.()
  tab.value = 'another'
  await transport.prepareTurn?.('first', 'chat')
  expect(transport.originTabId?.()).toBe('original')
  expect(await request()).toBeInstanceOf(Error)
  expect(inspect).not.toHaveBeenCalled()
  tab.value = 'original'
  attached.value = true
  expect(await request()).toMatchObject({ active: 'modeling' })
  expect(inspect).toHaveBeenCalledOnce()
  loaded.value = true
  expect(await startSketch()).toEqual({ completed: true })
  expect(action.run).toHaveBeenCalledOnce()
})

it('starts a sketch as soon as the model loads without polling while it waits', async () => {
  const { startSketch, loaded, action } = await startChat()
  vi.useFakeTimers()
  const request = startSketch()
  action.ready.mockClear()
  await vi.advanceTimersByTimeAsync(500)
  expect(action.ready).not.toHaveBeenCalled()
  expect(action.run).not.toHaveBeenCalled()
  loaded.value = true
  await vi.advanceTimersByTimeAsync(0)
  expect(action.run).toHaveBeenCalledOnce()
  expect(await request).toEqual({ completed: true })
  expect(vi.getTimerCount()).toBe(0)
})

it('cancels a waiting sketch as soon as its tab changes, even if the user switches back', async () => {
  const { startSketch, tab, loaded, action } = await startChat()
  vi.useFakeTimers()
  const finished = vi.fn()
  void startSketch().then(finished)
  tab.value = 'another'
  tab.value = 'original'
  loaded.value = true
  await vi.advanceTimersByTimeAsync(0)
  expect(finished).toHaveBeenCalledWith(
    expect.objectContaining({
      message: expect.stringContaining('view changed'),
    })
  )
  expect(action.run).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('stops waiting after 15 seconds and ignores a late model', async () => {
  const { startSketch, loaded, action } = await startChat()
  vi.useFakeTimers()
  const finished = vi.fn()
  void startSketch().then(finished)
  await vi.advanceTimersByTimeAsync(14_999)
  expect(finished).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(finished).toHaveBeenCalledWith(
    expect.objectContaining({
      message: expect.stringContaining('still loading'),
    })
  )
  action.ready.mockClear()
  loaded.value = true
  expect(action.ready).not.toHaveBeenCalled()
  expect(action.run).not.toHaveBeenCalled()
})

it('rejects a paused action superseded by a new prompt in the same chat and tab', async () => {
  const { startSketch, arrangement, activity, resume, transport } =
    await startChat()
  arrangement.begin()
  await startSketch()
  const first = activity.lookup('chat', 'first')
  const pending = first?.pending.peek()
  expect(pending?.tool).toBe('Arrange')
  arrangement.cancel()
  await transport.prepareTurn?.('second', 'chat')
  expect(pending?.check()).toContain('no longer active')
  expect(first?.pending.peek()).toBeUndefined()
  first?.continue()
  expect(resume).not.toHaveBeenCalled()
})

it('respects an opt-out on an already visible Area without blocking explicit requests', async () => {
  const { startSketch, loaded, action } = await startChat()
  loaded.value = true
  setProactiveWorkspaceChanges('test-account', false)
  expect(await startSketch('proactive')).toMatchObject({
    message: expect.stringContaining('disabled'),
  })
  expect(action.run).not.toHaveBeenCalled()
  expect(await startSketch()).toEqual({ completed: true })
  expect(action.run).toHaveBeenCalledOnce()
})

it('rechecks permission after waiting for an Area to load', async () => {
  const { startSketch, loaded, action } = await startChat()
  const waiting = startSketch('proactive')
  setProactiveWorkspaceChanges('test-account', false)
  loaded.value = true
  expect(await waiting).toMatchObject({
    message: expect.stringContaining('disabled'),
  })
  expect(action.run).not.toHaveBeenCalled()
})

it('advertises and executes the installed lookup on an existing chat and withdraws its guidance on removal', async () => {
  const { registry, automation, transport, arrangement } = await startChat()
  const features = slot([docs])
  await registry.configure([features])
  expect(automation?.commands?.map((command) => command.id)).toContain(
    'docs.search'
  )
  expect(
    (await transport.prepareTurn?.('second', 'chat'))?.instructions
  ).toContain('docs.search')
  arrangement.begin()
  const request = {
    command_id: 'docs.search',
    arguments: { query: 'extrude solid' },
  }
  const fallback = vi.fn(async () => 'unavailable')
  expect(
    await automation?.execute?.(request, fallback, () => true)
  ).toMatchObject({
    displayed: false,
    results: expect.arrayContaining([
      expect.objectContaining({ title: 'Extrude Solid' }),
    ]),
  })
  expect(fallback).not.toHaveBeenCalled()
  arrangement.cancel()
  await registry.replace(features, [])
  expect(automation?.commands?.map((command) => command.id)).not.toContain(
    'docs.search'
  )
  expect(
    (await transport.prepareTurn?.('third', 'chat'))?.instructions
  ).not.toContain('docs.search')
  expect(await automation?.execute?.(request, fallback, () => true)).toBe(
    'unavailable'
  )
})

it('discards results when a lookup is removed before it finishes', async () => {
  const { registry, automation, action, loaded } = await startChat()
  loaded.value = true
  const waiting = Promise.withResolvers<undefined>()
  const lookup: InputOf<typeof areaLookupsFacet> = {
    command: {
      id: 'example.search',
      title: 'Example',
      description: 'Example',
      input_schema: {
        type: 'object',
        properties: {},
        required: [],
        additionalProperties: false,
      },
    },
    instructions: 'Example',
    async lookup() {
      await waiting.promise
      return {
        result: {},
        display: {
          area_id: 'kcl.modeling',
          action: 'sketchToolbar',
          value: '',
        },
      }
    },
  }
  const features = slot([contribute(areaLookupsFacet, () => lookup)])
  await registry.configure([features])
  const result = automation?.execute?.(
    { command_id: 'example.search', arguments: {} },
    vi.fn(),
    () => true
  )
  await registry.replace(features, [])
  waiting.resolve(undefined)
  expect(await result).toBeInstanceOf(Error)
  expect(action.run).not.toHaveBeenCalled()
})
