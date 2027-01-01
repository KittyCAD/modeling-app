import { deferOperation } from '@src/lib/commands/operation'
import { selectionEntry } from '@src/lib/navigation/selection'
import { act, renderHook } from '@testing-library/react'
import { createContextualCommands } from '@src/lib/commands/contextual'
import { useComposerCompletions } from '@src/lib/zookeeper/components/ComposerCompletions'
import { factory, provide, Registry, slot } from 'plankton'
import { createActor, fromPromise, waitFor } from 'xstate'
import { afterEach, expect, it, vi } from 'vitest'
import type { Command } from '@src/lib/commandTypes'
import type { MachineManager } from '@src/lib/MachineManager'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createSettings } from '@src/lib/settings/initialSettings'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import { applicationInputs } from '@src/lib/zookeeper/registry/applicationInputs'
import { executeApplicationCommand } from '@src/lib/zookeeper/applicationCommands'
import { ClientCommandError } from '@src/lib/zookeeper/clientCommands'
import {
  commandSystemService,
  contextualCommandsService,
} from '@src/registry/contracts/commands'
import { routerService } from '@src/lib/navigation/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { signal } from '@preact/signals-core'
import { settingsMachine } from '@src/machines/settingsMachine'

let registry: Registry
afterEach(() => registry.dispose())

async function palette(
  command: Partial<Command> & { complete?: () => unknown } = {}
) {
  registry = new Registry()
  const submit = vi.fn(command.complete ?? (() => undefined))
  const actor = createActor(commandBarMachine, {
    input: {
      commands: [
        {
          name: 'New file',
          groupId: 'files',
          scopes: ['base'],
          needsReview: false,
          args: { name: { inputType: 'string', required: true } },
          ...command,
          operation: deferOperation(submit),
        },
      ],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
      machineManager: {} as MachineManager,
    },
  }).start()
  const navigate = vi.fn()
  const router = createNavigationService()
  router.commit({
    ...selectionEntry(router.selection.peek()),
    pathname: '/project/cloud-id',
    search: '?pool=existing',
  })
  router.connect(navigate)
  const settings = createSettings()
  const current = signal(settings)
  const settingsActor = createActor(
    settingsMachine.provide({
      actors: {
        loadUserSettings: fromPromise(async () => settings),
        persistSettings: fromPromise(async () => undefined),
      },
    }),
    {
      input: {
        ...settings,
        commandBarActor: actor,
        defaultProjectLibraries: [],
        projectLibrarySettingDefaultPolicies: [],
        extensionSettings: {},
        fileOperations: testFileOperations,
        wasmInstancePromise: actor.getSnapshot().context.wasmInstancePromise,
      },
    }
  ).start()
  await waitFor(settingsActor, (state) => state.matches('idle'))
  const contextual = createContextualCommands()
  const commandBar = slot([
    provide(commandSystemService, {
      actor,
      send: (event) => actor.send(event),
      useState: () => actor.getSnapshot(),
    }),
  ])
  await registry.configure([
    factory({
      create: () => ({
        items: [
          commandBar,
          provide(contextualCommandsService, contextual),
          provide(routerService, router),
          provide(settingsService, {
            actor: settingsActor,
            send: (event) => settingsActor.send(event),
            current,
            get: () => current.peek(),
            useSettings: () => current.peek(),
          }),
        ],
        dispose: () => {
          contextual.dispose()
          settingsActor.stop()
          actor.stop()
        },
      }),
    }),
  ])
  const activity =
    vi.fn<(label: string, undo?: () => boolean | Promise<boolean>) => void>()
  const cancelled = vi.fn()
  const isCurrent = vi.fn(() => true)
  const canUndo = vi.fn(() => true)
  const inputs = applicationInputs(registry)
  function ask(command_id: string, args: Record<string, unknown>) {
    return executeApplicationCommand(
      { command_id, arguments: args },
      { inputs, activity, cancelled, isCurrent, canUndo }
    )
  }
  const run = (args: Record<string, unknown> = {}) =>
    ask('application.run', {
      id: 'files:New file',
      intent: 'explicit',
      ...args,
    })
  return {
    actor,
    run,
    ask,
    submit,
    cancelled,
    activity,
    navigate,
    isCurrent,
    canUndo,
    settings,
    settingsActor,
    contextual,
    withdrawCommandBar: () => registry.replace(commandBar, []),
  }
}

it('discovers a registered command and runs it with the requested values through the command bar', async () => {
  const { ask, run, submit } = await palette()
  expect(await ask('application.search', { query: 'new file' })).toMatchObject({
    commands: expect.arrayContaining([
      expect.objectContaining({ id: 'files:New file' }),
    ]),
  })
  await run({ arguments_json: '{"name":"bracket.kcl"}' })
  expect(submit).toHaveBeenCalledWith({ name: 'bracket.kcl' })
})

it('opens a partially filled form, then asks how to proceed on cancellation', async () => {
  const { run, actor, submit, cancelled } = await palette({
    args: {
      name: { inputType: 'string', required: true },
      folder: { inputType: 'string', required: true },
    },
  })
  const result = run({ arguments_json: '{"name":"bracket.kcl"}' })
  expect(actor.getSnapshot().context.argumentsToSubmit.name).toBe('bracket.kcl')
  expect(actor.getSnapshot().context.currentArgument?.name).toBe('folder')
  actor.send({ type: 'Close' })
  expect(await result).toMatchObject({ status: 'cancelled' })
  expect(cancelled).toHaveBeenCalledWith('New file')
  expect(submit).not.toHaveBeenCalled()
})

it.each([
  { needsReview: true, mode: 'submit' },
  { needsReview: false, mode: 'form' },
])(
  'keeps the review or requested form open for $mode',
  async ({ mode, needsReview }) => {
    const { run, actor, submit } = await palette({ needsReview })
    const result = run({ mode, arguments_json: '{"name":"bracket.kcl"}' })
    await vi.waitFor(() =>
      expect(
        actor
          .getSnapshot()
          .matches(needsReview ? 'Review' : 'Gathering arguments')
      ).toBe(true)
    )
    expect(submit).not.toHaveBeenCalled()
    actor.send({ type: 'Close' })
    await result
  }
)

it('never submits invalid input or an invocation left behind in another project', async () => {
  const { run, actor, submit, isCurrent } = await palette({
    args: {
      name: {
        inputType: 'string',
        required: true,
        validation: async ({ data }) => data.name === 'valid.kcl',
      },
    },
  })
  const result = run({ arguments_json: '{"name":"bad"}' })
  await vi.waitFor(() =>
    expect(actor.getSnapshot().matches('Gathering arguments')).toBe(true)
  )
  isCurrent.mockReturnValue(false)
  actor.send({ type: 'Submit argument', data: { name: 'valid.kcl' } })
  expect(await result).toBeInstanceOf(ClientCommandError)
  expect(submit).not.toHaveBeenCalled()
})

it.each([
  { intent: 'proactive' },
  { arguments_json: '{"unknown":1}' },
  { arguments_json: '{"name":{}}' },
  { arguments_json: '{"__proto__":{"name":"a"}}' },
])('rejects an unsafe invocation %j without opening a form', async (args) => {
  const { run, actor, submit } = await palette()
  expect(await run(args)).toBeInstanceOf(ClientCommandError)
  expect(actor.getSnapshot().matches('Closed')).toBe(true)
  expect(submit).not.toHaveBeenCalled()
})

it('opens settings at the relevant field without changing a restricted preference', async () => {
  const { run, submit, navigate } = await palette({
    name: 'app.machineApi',
    groupId: 'settings',
  })
  await run({ id: 'settings:app.machineApi', arguments_json: '{"value":true}' })
  expect(navigate.mock.calls[0]?.[0]).toBe(
    '/project/cloud-id?pool=existing&settings=user#machineApi'
  )
  expect(submit).not.toHaveBeenCalled()
})

it('does not let the command palette bypass Workspace controls', async () => {
  const { run, submit } = await palette({
    name: 'reset-layout',
    groupId: 'application',
    args: undefined,
  })
  expect(await run({ id: 'application:reset-layout' })).toBeInstanceOf(
    ClientCommandError
  )
  expect(submit).not.toHaveBeenCalled()
})

it('opens the instructions section within the active project', async () => {
  const { ask, navigate } = await palette()
  await ask('application.settings', { section: 'zookeeper' })
  expect(navigate.mock.calls[0]?.[0]).toBe(
    '/project/cloud-id?pool=existing&settings=user#zookeeperInstructions'
  )
})

it('only changes approved preferences by request and restores the prior override', async () => {
  const { run, activity, settings, settingsActor, isCurrent } = await palette()
  const preference = {
    id: 'settings:app.reduceMotion',
    arguments_json: '{"value":"On"}',
  }
  expect(await run({ ...preference, intent: 'proactive' })).toBeInstanceOf(
    ClientCommandError
  )
  expect(settings.app.reduceMotion.user).toBeUndefined()
  expect(await run(preference)).toMatchObject({ status: 'submitted' })
  expect(settings.app.reduceMotion.user).toBe(true)
  await waitFor(settingsActor, (state) => state.matches('idle'))
  isCurrent.mockReturnValue(false)
  expect(await activity.mock.calls[0]?.[1]?.()).toBe(true)
  isCurrent.mockReturnValue(true)
  await waitFor(settingsActor, (state) => state.matches('idle'))
  expect(settings.app.reduceMotion.user).toBeUndefined()
  await run(preference)
  await waitFor(settingsActor, (state) => state.matches('idle'))
  settings.app.reduceMotion.user = false
  expect(await activity.mock.calls[1]?.[1]?.()).toBe(false)
  expect(settings.app.reduceMotion.user).toBe(false)
})

it('can show a view proactively but cannot run a scoped command that has become unavailable', async () => {
  const { run, submit, actor } = await palette({
    name: 'Top view',
    groupId: 'standardViews',
    args: undefined,
  })
  const view = { id: 'standardViews:Top view', intent: 'proactive' }
  await run(view)
  expect(submit).toHaveBeenCalledOnce()
  actor.send({
    type: 'Remove commands',
    data: { commands: actor.getSnapshot().context.commands },
  })
  expect(await run(view)).toBeInstanceOf(ClientCommandError)
  expect(submit).toHaveBeenCalledOnce()
})

it.each([
  ['Export', 'type'],
  ['Make', 'machine'],
])('describes %s inputs without running it', async (name, field) => {
  const options = vi.fn(() => [])
  const submit = vi.fn()
  const prepared: Command = {
    name,
    groupId: 'modeling',
    scopes: ['base'],
    needsReview: true,
    args: { [field]: { inputType: 'options', required: true, options } },
    operation: deferOperation(submit),
  }
  const { ask, actor, activity } = await palette({
    ...prepared,
    args: undefined,
    prepare: () => prepared,
  })

  const id = `modeling:${name}`
  expect(await ask('application.search', { query: id })).toMatchObject({
    commands: [
      {
        id,
        permission: 'explicit',
        review: true,
        args: [{ name: field, type: 'options', required: true }],
      },
    ],
  })
  expect(options).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
  expect(actor.getSnapshot().matches('Closed')).toBe(true)
  expect(activity).not.toHaveBeenCalled()
})

it('prefills modeling choices and leaves the dialog open for review', async () => {
  const { run, actor, submit } = await palette({
    name: 'Extrude',
    groupId: 'modeling',
    useModelingDialog: true,
    args: {
      symmetric: { inputType: 'boolean', required: false },
      bodyType: {
        inputType: 'options',
        required: false,
        options: [{ name: 'Solid', value: 'SOLID' }],
      },
    },
  })
  const result = run({
    id: 'modeling:Extrude',
    arguments_json: '{"symmetric":false,"bodyType":"Solid"}',
  })
  await vi.waitFor(() =>
    expect(actor.getSnapshot().matches('Review')).toBe(true)
  )
  expect(actor.getSnapshot().context.argumentsToSubmit).toMatchObject({
    symmetric: false,
    bodyType: 'SOLID',
  })
  actor.send({ type: 'Close' })
  expect(await result).toMatchObject({ status: 'cancelled' })
  expect(submit).not.toHaveBeenCalled()
})

it('does not expose personal choices or local files in command discovery', async () => {
  const { ask, run, submit } = await palette({
    args: {
      files: { inputType: 'path', required: true, filters: [] },
      project: {
        inputType: 'options',
        required: true,
        options: [{ name: 'Private customer project', value: '/local/path' }],
      },
      internal: {
        inputType: 'string',
        required: false,
        hidden: true,
        defaultValue: 'private',
      },
    },
  })
  const result = await ask('application.search', { query: 'files:New file' })
  expect(JSON.stringify(result)).not.toMatch(
    /Private customer project|\/local\/path|internal/
  )
  expect(
    await run({ arguments_json: '{"files":"/local/path"}' })
  ).toBeInstanceOf(ClientCommandError)
  expect(
    await run({ arguments_json: '{"internal":"override"}' })
  ).toBeInstanceOf(ClientCommandError)
  expect(submit).not.toHaveBeenCalled()
})

it('does not bypass custom option validation when all arguments are prefilled', async () => {
  const { run, actor, submit } = await palette({
    args: {
      destination: {
        inputType: 'options',
        required: true,
        options: [{ name: 'Folder', value: 'folder' }],
        validation: async () => false,
      },
    },
  })
  const result = run({ arguments_json: '{"destination":"Folder"}' })
  await vi.waitFor(() =>
    expect(actor.getSnapshot().matches('Gathering arguments')).toBe(true)
  )
  actor.send({ type: 'Close' })
  await result
  expect(submit).not.toHaveBeenCalled()
})

it('waits for the native destructive confirmation before submitting and then waits for completion', async () => {
  const deletion = Promise.withResolvers<undefined>()
  const { run, actor, submit } = await palette({
    name: 'Delete project',
    groupId: 'projects',
    needsReview: true,
    args: {
      name: {
        inputType: 'options',
        required: true,
        options: [{ name: 'Bracket', value: 'project-1' }],
      },
    },
    complete: () => deletion.promise,
  })
  const request = run({
    id: 'projects:Delete project',
    arguments_json: '{"name":"Bracket"}',
  })
  await waitFor(actor, (state) => state.matches('Review'))
  expect(submit).not.toHaveBeenCalled()
  actor.send({
    type: 'Submit command',
    output: {
      argumentsToSubmit: actor.getSnapshot().context.argumentsToSubmit,
    },
  })
  expect(submit).toHaveBeenCalledWith({ name: 'project-1' })
  deletion.resolve(undefined)
  expect(await request).toMatchObject({ status: 'submitted' })
})

it('allows a native tab command only when requested', async () => {
  const { run, submit } = await palette({
    id: 'workspaces.newTab',
    name: 'newTab',
    groupId: 'workspaces',
    args: undefined,
  })
  expect(
    await run({ id: 'workspaces.newTab', intent: 'proactive' })
  ).toBeInstanceOf(ClientCommandError)
  expect(submit).not.toHaveBeenCalled()
  expect(await run({ id: 'workspaces.newTab' })).toMatchObject({
    status: 'submitted',
  })
  expect(submit).toHaveBeenCalledOnce()
})

it('rejects an open form if its command provider is withdrawn before submission', async () => {
  const { run, actor, submit, withdrawCommandBar } = await palette()
  const result = run()
  await waitFor(actor, (state) => state.matches('Gathering arguments'))
  await withdrawCommandBar()
  actor.send({ type: 'Submit argument', data: { name: 'bracket.kcl' } })
  expect(await result).toBeInstanceOf(ClientCommandError)
  expect(submit).not.toHaveBeenCalled()
})

it('offers the same view commands in the composer and automation when focus leaves the canvas', async () => {
  const { ask, contextual } = await palette()
  const view = contextual.register({
    scopes: signal(['model']),
    commands: signal<Command[]>([
      {
        name: 'Extrude',
        groupId: 'modeling',
        scopes: ['model'],
        needsReview: false,
        operation: deferOperation(vi.fn()),
      },
    ]),
  })
  view.offerInPalette()
  expect(await ask('application.search', { query: 'extrude' })).toMatchObject({
    commands: [{ id: 'modeling:Extrude' }],
  })
  const { result, unmount } = renderHook(() =>
    useComposerCompletions(
      registry,
      registry.required(commandSystemService),
      true,
      'extrude',
      { current: null }
    )
  )
  try {
    act(() => result.current.focus())
    expect(result.current.options.map((command) => command.name)).toContain(
      'Extrude'
    )
    act(() => view.dispose())
    expect(result.current.options).toEqual([])
  } finally {
    unmount()
  }
})
