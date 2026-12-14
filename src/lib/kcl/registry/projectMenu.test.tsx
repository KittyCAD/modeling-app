import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { signal } from '@preact/signals-core'
import type { Command } from '@src/lib/commandTypes'
import type {
  EditorViewInstance,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { modelingViewActions } from '@src/lib/kcl/registry/projectMenu'
import type { ModelingBehaviorPresentation } from '@src/lib/kcl/modeling/behavior'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import {
  commandSystemService,
  contextualCommandsService,
  MODE_MODELING_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import { MachineManager } from '@src/lib/MachineManager'
import { settingsService } from '@src/registry/contracts/settings'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { createCommandsExtension } from '@src/registry/extensions/commands'
import { provide, Registry, factory } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
const disposers: (() => Promise<void>)[] = []
afterEach(async () => {
  cleanup()
  for (const dispose of disposers.splice(0)) await dispose()
  vi.restoreAllMocks()
})

async function setup() {
  const projects = createProjectSessionService({
    readFile: async () => new Uint8Array(),
    writeFile: async () => {},
  })
  const session = projects.openProject({
    contents: { name: 'part', path: '/part', children: [] },
    metadata: { title: 'Part', readWriteAccess: true },
  })
  const settings = createTestSettings()
  const close = vi.fn()
  const views = signal<readonly EditorViewInstance[]>([])
  const owners = new Map<EditorViewInstance, AbortSignal>()
  const captureActions = vi.fn()
  const registry = new Registry()
  disposers.push(() => registry.dispose())
  await registry.configure([
    createCommandsExtension(
      factory({
        create: () => ({ exports: { manager: new MachineManager() } }),
      })
    ),
    provideWasmPromise(() => new Promise<ModuleType>(() => {})),
    provide(editorsService, {
      views,
      viewsForProject: (opening = session): readonly EditorViewInstance[] =>
        views.value.filter((view) => owners.get(view) === opening.signal),
    } as EditorsService),
    provide(settingsService, settings),
    factory({
      dependencies: { actions: modelingViewActions },
      create: ({ actions }) => {
        captureActions(actions)
        return {}
      },
    }),
  ])
  const actions = captureActions.mock.lastCall?.[0] as ReturnType<
    typeof modelingViewActions.create
  >['exports']
  if (!actions) throw new Error('Missing model actions')
  const commands = registry.required(commandSystemService).actor
  const contextual = registry.required(contextualCommandsService)
  function addView(source: string | undefined, lifetime = session.signal) {
    const path = signal(source)
    const instance = {
      id: Symbol(),
      editor: { src: path },
    } as EditorViewInstance
    const ready = signal(true)
    const exportModel = vi.fn()
    const makePart = vi.fn()
    const prepare = vi.fn(
      (action: 'Export' | 'Make'): Command => ({
        name: action,
        groupId: 'modeling',
        scopes: ['mode-modeling'],
        needsReview: false,
        args: { format: { inputType: 'string', required: true } },
        onSubmit: action === 'Export' ? exportModel : makePart,
      })
    )
    owners.set(instance, lifetime)
    const detach = actions.attach(instance, {
      presentation: signal({
        Component: () => null,
        pickingEnabled: signal(false),
        attachCommands: () => () => {},
        modelExportActions: {
          disabledReason: () =>
            ready.value ? undefined : 'Wait for the model to finish running.',
          prepare,
        },
      } satisfies ModelingBehaviorPresentation),
      error: signal(undefined),
      closeDialog: () => {},
      dispose: async () => {},
    })
    const sourceHandle = contextual.register({
      view: instance,
      commands: signal([]),
      scopes: signal(['mode-modeling']),
    })
    views.value = [...views.peek(), instance]
    return {
      path,
      ready,
      exportModel,
      makePart,
      prepare,
      focus: sourceHandle.activate,
      dispose() {
        detach()
        sourceHandle.dispose()
        views.value = views.peek().filter((view) => view !== instance)
      },
    }
  }
  function show(action = 'export') {
    const Component = registry
      .get(projectMenuItemsFacet)
      .find(({ id }) => id === `kcl.${action}`)?.Component
    if (!Component) throw new Error('Missing model action menu item')
    return render(
      <ul>
        <Component session={session} className="" close={close} />
      </ul>
    )
  }
  return {
    session,
    projects,
    close,
    addView,
    show,
    contextual,
    commands,
    machineApi: settings.current.value.app.machineApi,
  }
}

function chooseSecond(action = 'Export') {
  fireEvent.change(
    screen.getByRole('combobox', { name: `${action} Modeling view` }),
    {
      target: { value: '1' },
    }
  )
}

it('explains how to enable Export when no Modeling view is open', async () => {
  const { show, close } = await setup()
  show()
  const group = screen.getByRole('group', { name: 'Export 3D model' })
  group.focus()
  expect(group).toHaveFocus()
  expect(group).toHaveAccessibleDescription(
    'Open a Modeling view in this project.'
  )
  expect(screen.getByRole('button', { name: 'Export 3D model' })).toBeDisabled()
  fireEvent.click(group)
  expect(close).not.toHaveBeenCalled()
})

it('uses the current project opening even when an earlier opening has the same path', async () => {
  const { addView, show, close } = await setup()
  const matching = addView('/part/main.kcl')
  const previous = addView('/part/main.kcl', new AbortController().signal)
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Export 3D model' }))
  expect(matching.prepare).toHaveBeenCalledWith('Export')
  expect(previous.prepare).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it('exports the chosen view without changing which same-file view has command focus', async () => {
  const { addView, show, contextual, commands } = await setup()
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  first.focus()
  const prior = contextual.active.peek()
  show()
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(button).toBeDisabled()
  expect(
    screen.getByRole('group', { name: 'Export 3D model' })
  ).toHaveAccessibleDescription('Choose a Modeling view above.')
  chooseSecond()
  fireEvent.click(button)
  expect(contextual.active.peek()).toBe(prior)
  commands.getSnapshot().context.selectedCommand?.onSubmit({ format: 'step' })
  expect(second.exportModel).toHaveBeenCalledWith({ format: 'step' })
  expect(first.exportModel).not.toHaveBeenCalled()
})

it.each(['shortcut', 'palette'] as const)(
  'keeps the view selected by the %s when focus later changes',
  async (entry) => {
    const { addView, commands } = await setup()
    const first = addView('/part/main.kcl')
    const second = addView('/part/main.kcl')
    first.focus()
    if (entry === 'shortcut') {
      commands.send({
        type: 'Find and select command',
        data: { name: 'Export', groupId: 'modeling' },
      })
    } else {
      const command = commands
        .getSnapshot()
        .context.commands.find((item) => item.name === 'Export')
      if (!command) throw new Error('Missing Export command')
      commands.send({ type: 'Open' })
      commands.send({ type: 'Select command', data: { command } })
    }
    second.focus()
    commands.getSnapshot().context.selectedCommand?.onSubmit({ format: 'step' })
    expect(first.exportModel).toHaveBeenCalledWith({ format: 'step' })
    expect(second.exportModel).not.toHaveBeenCalled()
  }
)

it('offers one Export and Make for the focused view and leaves the legacy route its own commands', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron')
  const { addView, commands, machineApi } = await setup()
  const legacyCommands: Command[] = ['Export', 'Make'].map((name) => ({
    name,
    groupId: 'modeling',
    scopes: [MODE_MODELING_COMMAND_SCOPE],
    needsReview: false,
    onSubmit: vi.fn(),
  }))
  function modelCommands() {
    return commands
      .getSnapshot()
      .context.commands.filter(
        ({ name, groupId }) =>
          groupId === 'modeling' && (name === 'Export' || name === 'Make')
      )
  }

  const unrelated = addView('/part/main.kcl', new AbortController().signal)
  unrelated.focus()
  commands.send({ type: 'Add commands', data: { commands: legacyCommands } })
  expect(modelCommands()).toEqual(legacyCommands)
  commands.send({
    type: 'Remove commands',
    data: { commands: legacyCommands },
  })

  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  machineApi.user = false
  first.focus()
  expect(modelCommands().map(({ name }) => name)).toEqual(['Export'])
  machineApi.user = true
  expect(modelCommands().map(({ name }) => name)).toEqual(['Export', 'Make'])
  second.focus()
  expect(modelCommands().map(({ name }) => name)).toEqual(['Export', 'Make'])
  commands.send({
    type: 'Find and select command',
    data: { groupId: 'modeling', name: 'Make' },
  })
  commands.getSnapshot().context.selectedCommand?.onSubmit({ format: 'step' })
  expect(second.makePart).toHaveBeenCalledWith({ format: 'step' })
  expect(first.makePart).not.toHaveBeenCalled()

  second.dispose()
  first.dispose()
  expect(modelCommands()).toEqual([])
  commands.send({ type: 'Add commands', data: { commands: legacyCommands } })
  expect(modelCommands()).toEqual(legacyCommands)
})

it('does not fall back to another view when the chosen destination closes', async () => {
  const { addView, show } = await setup()
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  show()
  chooseSecond()
  act(() => second.dispose())
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(button).toBeDisabled()
  expect(
    screen.getByRole('group', { name: 'Export 3D model' })
  ).toHaveAccessibleDescription(/selected view closed/i)
  fireEvent.click(button)
  expect(first.prepare).not.toHaveBeenCalled()
})

it('uses live source labels and keeps the chosen view after a rename', async () => {
  const { addView, show } = await setup()
  addView(undefined)
  const second = addView('/part/second.kcl')
  show()
  expect(
    screen.getByRole('option', { name: 'Untitled (view 1)' })
  ).toBeInTheDocument()
  chooseSecond()
  act(() => {
    second.path.value = '/part/renamed.kcl'
  })
  expect(
    screen.getByRole('option', { name: 'renamed.kcl (view 2)' })
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Export 3D model' }))
  expect(second.prepare).toHaveBeenCalledWith('Export')
})

it('uses the chosen view for Make when it can act', async () => {
  const { addView, show, commands } = await setup()
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  second.ready.value = false
  show('make')
  chooseSecond('Make')
  const button = screen.getByRole('button', { name: 'Make current part' })
  expect(button).toBeDisabled()
  expect(
    screen.getByRole('group', { name: 'Make current part' })
  ).toHaveAccessibleDescription('Wait for the model to finish running.')
  act(() => {
    second.ready.value = true
  })
  fireEvent.click(button)
  commands
    .getSnapshot()
    .context.selectedCommand?.onSubmit({ machine: 'printer' })
  expect(second.makePart).toHaveBeenCalledWith({ machine: 'printer' })
  expect(first.makePart).not.toHaveBeenCalled()
})
