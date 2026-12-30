import { deferOperation, runCommand } from '@src/lib/commands/operation'
import { EditorView } from '@codemirror/view'
import CommandArgOptionInput from '@src/components/CommandBar/CommandArgOptionInput'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { computed, signal } from '@preact/signals-core'
import type { Command } from '@src/lib/commandTypes'
import type {
  EditorAreaGroup,
  EditorAreaState,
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

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    commands: { useState: () => ({ context: { argumentsToSubmit: {} } }) },
  }),
}))

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
const disposers: (() => Promise<void>)[] = []
afterEach(async () => {
  cleanup()
  for (const dispose of disposers.splice(0)) await dispose()
  vi.restoreAllMocks()
})

async function chooseMenuCommand(button: HTMLElement) {
  fireEvent.click(button)
  // Command focus moves on the first frame after menu dismissal.
  await act(async () => {
    await new Promise(requestAnimationFrame)
  })
}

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
  const views = signal<readonly EditorAreaGroup[]>([])
  const owners = new Map<EditorAreaGroup, AbortSignal>()
  const editors: Pick<
    EditorsService,
    | 'areaGroups'
    | 'currentProjectAreaGroups'
    | 'areaGroupsForProject'
    | 'areaState'
  > = {
    areaGroups: views,
    currentProjectAreaGroups: computed(() =>
      views.value.filter((view) => owners.get(view) === session.signal)
    ),
    areaState: () =>
      signal<EditorAreaState>({
        available: [],
        selected: {
          scope: 'file',
          id: 'kcl.modeling',
          label: 'Modeling',
          matches: () => true,
          bind: () => () => null,
        },
        binding: { type: 'unbound' as const },
      }),
    areaGroupsForProject: (opening) =>
      views.value.filter((view) => owners.get(view) === opening.signal),
  }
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
    provide(editorsService, editors as EditorsService),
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
    const element = document.createElement('button')
    document.body.append(element)
    disposers.push(async () => element.remove())
    const instance = {
      id: Symbol(),
      editor: { src: path } as EditorAreaGroup['editor'],
      element: signal(element),
      codeView: signal(undefined),
    } satisfies EditorAreaGroup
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
        operation: deferOperation(action === 'Export' ? exportModel : makePart),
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
    })
    const sourceHandle = contextual.register({
      view: instance,
      commands: signal([]),
      scopes: signal(['mode-modeling']),
    })
    views.value = [...views.peek(), instance]
    return {
      instance,
      path,
      ready,
      exportModel,
      makePart,
      prepare,
      focus: () => {
        element.focus()
        sourceHandle.activate()
      },
      blur: sourceHandle.deactivate,
      offerInPalette: sourceHandle.offerInPalette,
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
    nativeExport: () => {
      const item = registry
        .get(projectMenuItemsFacet)
        .find((item) => item.native?.label === 'File.Export current part')
      if (!item?.native) throw new Error('Missing native Export action')
      return item.native.run(session)
    },
    close,
    addView,
    show,
    contextual,
    commands,
    machineApi: settings.current.value.app.machineApi,
  }
}

it('resolves native Export against the available Modeling views when invoked', async () => {
  const { nativeExport, addView, commands } = await setup()
  expect(nativeExport()).toBe('Open a Modeling view in this project.')
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  expect(nativeExport()).toBeUndefined()
  expect(commands.getSnapshot().context.currentArgument?.name).toBe('view')
  expect(first.prepare).not.toHaveBeenCalled()
  expect(second.prepare).not.toHaveBeenCalled()
})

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
  previous.focus()
  addView('/part/loading.kcl').ready.value = false
  show()
  await chooseMenuCommand(
    screen.getByRole('button', { name: 'Export 3D model' })
  )
  expect(matching.prepare).toHaveBeenCalledWith('Export')
  expect(previous.prepare).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it('exports the chosen view without changing which same-file view has command focus', async () => {
  const { addView, show, contextual, commands } = await setup()
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  const prior = contextual.active.peek()
  show()
  const button = screen.getByRole('button', { name: 'Export 3D model' })
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  await chooseMenuCommand(button)
  expect(commands.getSnapshot().context.currentArgument?.name).toBe('view')
  const codeView = new EditorView()
  disposers.push(async () => codeView.destroy())
  Object.assign(first.instance, { codeView: signal(codeView) })
  const arg = commands.getSnapshot().context.currentArgument
  if (arg?.inputType !== 'options') throw new Error('Expected a view picker')
  await act(async () => {
    render(
      <CommandArgOptionInput
        arg={arg}
        argName="Modeling view"
        stepBack={vi.fn()}
        onSubmit={(view) =>
          commands.send({ type: 'Submit argument', data: { view } })
        }
      />
    )
  })
  const option = screen.getByRole('option', { name: 'main.kcl (view 2)' })
  fireEvent.mouseDown(option)
  fireEvent.click(option)
  await vi.waitFor(() => expect(second.prepare).toHaveBeenCalledWith('Export'))
  expect(contextual.active.peek()).toBe(prior)
  await runCommand(commands.getSnapshot().context.selectedCommand!, {
    format: 'step',
  })
  expect(second.exportModel).toHaveBeenCalledWith({ format: 'step' })
  expect(first.exportModel).not.toHaveBeenCalled()
})

it.each(['Export', 'Make'] as const)(
  'remembers a pane click for %s after focus leaves the viewport',
  async (action) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron')
    const { addView, commands, contextual, show } = await setup()
    const first = addView('/part/main.kcl')
    const second = addView('/part/main.kcl')
    fireEvent.pointerDown(first.instance.element.peek())
    fireEvent.pointerDown(second.instance.element.peek())
    expect(contextual.active.peek()).toBeUndefined()
    show(action.toLowerCase())
    const button = screen.getByRole('button', {
      name: action === 'Export' ? 'Export 3D model' : 'Make current part',
    })
    button.focus()
    await chooseMenuCommand(button)
    expect(
      commands.getSnapshot().context.selectedCommand?.args
    ).not.toHaveProperty('view')
    await runCommand(commands.getSnapshot().context.selectedCommand!, {
      format: 'step',
    })
    expect(second.prepare).toHaveBeenCalledWith(action)
    expect(first.prepare).not.toHaveBeenCalled()
  }
)

it.each(['shortcut', 'palette', 'project menu'] as const)(
  'keeps the view selected by the %s when focus later changes',
  async (entry) => {
    const { addView, commands, show } = await setup()
    const first = addView('/part/main.kcl')
    const second = addView('/part/main.kcl')
    first.focus()
    if (entry === 'project menu') {
      show()
      await chooseMenuCommand(
        screen.getByRole('button', { name: 'Export 3D model' })
      )
      expect(
        commands.getSnapshot().context.selectedCommand?.args
      ).not.toHaveProperty('view')
    } else if (entry === 'shortcut') {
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
    await runCommand(commands.getSnapshot().context.selectedCommand!, {
      format: 'step',
    })
    expect(first.exportModel).toHaveBeenCalledWith({ format: 'step' })
    expect(second.exportModel).not.toHaveBeenCalled()
  }
)

it('exports the docked model when the palette opens outside the viewport', async () => {
  const { addView, commands } = await setup()
  const model = addView('/part/main.kcl')
  const withdraw = model.offerInPalette()
  const exportCommand = () =>
    commands
      .getSnapshot()
      .context.commands.find(
        (command) => command.groupId === 'modeling' && command.name === 'Export'
      )
  expect(exportCommand()).toBeUndefined()
  commands.send({ type: 'Open' })
  const command = exportCommand()
  expect(command?.displayName).toBe('Export 3D model')
  expect(command?.disabled).toBe(false)
  command?.prepare?.()
  expect(model.prepare).toHaveBeenCalledWith('Export')
  withdraw()
  expect(exportCommand()).toBeUndefined()
})

it('offers one Export and Make for the focused view and leaves the legacy route its own commands', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron')
  const { addView, commands, machineApi } = await setup()
  const legacyCommands: Command[] = ['Export', 'Make'].map((name) => ({
    name,
    groupId: 'modeling',
    scopes: [MODE_MODELING_COMMAND_SCOPE],
    needsReview: false,
    operation: deferOperation(vi.fn()),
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
  await runCommand(commands.getSnapshot().context.selectedCommand!, {
    format: 'step',
  })
  expect(second.makePart).toHaveBeenCalledWith({ format: 'step' })
  expect(first.makePart).not.toHaveBeenCalled()

  second.dispose()
  first.dispose()
  expect(modelCommands()).toEqual([])
  commands.send({ type: 'Add commands', data: { commands: legacyCommands } })
  expect(modelCommands()).toEqual(legacyCommands)
})

it('keeps a closed view from redirecting Export to a different model', async () => {
  const { addView, show, commands } = await setup()
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  show()
  await chooseMenuCommand(
    screen.getByRole('button', { name: 'Export 3D model' })
  )
  act(() => second.dispose())
  commands.send({ type: 'Submit argument', data: { view: 1 } })
  await vi.waitFor(() =>
    expect(
      commands
        .getSnapshot()
        .matches({ 'Gathering arguments': 'Awaiting input' })
    ).toBe(true)
  )
  expect(first.prepare).not.toHaveBeenCalled()
  expect(second.prepare).not.toHaveBeenCalled()
})

it('labels same-file views separately and preserves the chosen Make target', async () => {
  const { addView, show, commands, close } = await setup()
  const first = addView('/part/main.kcl')
  const second = addView('/part/main.kcl')
  show('make')
  await chooseMenuCommand(
    screen.getByRole('button', { name: 'Make current part' })
  )
  expect(close).toHaveBeenCalledOnce()
  const context = commands.getSnapshot().context
  const arg = context.currentArgument
  if (arg?.inputType !== 'options' || typeof arg.options !== 'function')
    throw new Error('Expected a Modeling view argument')
  expect(arg.options(context).map((option) => option.name)).toEqual([
    'main.kcl (view 1)',
    'main.kcl (view 2)',
  ])
  commands.send({ type: 'Submit argument', data: { view: 1 } })
  await vi.waitFor(() => expect(second.prepare).toHaveBeenCalledWith('Make'))
  await runCommand(commands.getSnapshot().context.selectedCommand!, {
    machine: 'printer',
  })
  expect(second.makePart).toHaveBeenCalledWith({ machine: 'printer' })
  expect(first.makePart).not.toHaveBeenCalled()
})

it('explains why the project action is disabled until a view is ready', async () => {
  const { addView, show } = await setup()
  const view = addView('/part/main.kcl')
  view.ready.value = false
  show('make')
  expect(
    screen.getByRole('group', { name: 'Make current part' })
  ).toHaveAccessibleDescription('Wait for the model to finish running.')
  act(() => {
    view.ready.value = true
  })
  expect(
    screen.getByRole('button', { name: 'Make current part' })
  ).toBeEnabled()
})
