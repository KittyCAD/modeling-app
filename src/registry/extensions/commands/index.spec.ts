import { signal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import type { Command } from '@src/lib/commandTypes'
import { MachineManager } from '@src/lib/MachineManager'
import type { ZDSProject } from '@src/lib/projectSession'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { UserFeaturesService } from '@src/machines/userFeaturesMachine'
import {
  COMMAND_PALETTE_OPEN_COMMAND_SCOPE,
  commandScopeService,
  contextualCommandsService,
  commandSystemService,
  commandsFacet,
  FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
  FILE_COMMAND_SCOPES,
  GLOBAL_COMMAND_SCOPES,
  HOME_COMMAND_SCOPE,
  MODE_MODELING_COMMAND_SCOPE,
  MODE_SKETCH_SOLVE_COMMAND_SCOPE,
  provideCommand,
  SETTINGS_COMMAND_SCOPE,
  SKETCH_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { getKeymapItemWhen } from '@src/registry/contracts/keymap'
import { machineManagerService } from '@src/registry/contracts/machineManager'
import { projectSession } from '@src/registry/contracts/projectSession'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { defaultKeymap } from '@src/registry/extensions/keymap/defaultKeymap'
import projectSessionRegistryItem from '@src/lib/projectSession/registry/legacy'
import { factory as defineFactory, provide, Registry, slot } from 'plankton'
import { describe, expect, it, vi } from 'vitest'
import { createCommandsExtension, toolbarCommandsItem } from '.'
import { APP_COMMAND_IDS, createAppCommands } from './appCommands'
import { createToolbarCommands, TOOLBAR_COMMAND_IDS } from './toolbarCommands'

function commandsForTest(manager = new MachineManager()) {
  return createCommandsExtension(
    defineFactory({
      create: () => ({ exports: { manager } }),
    })
  )
}

const appCommands = createAppCommands(() => undefined)
const toolbarCommands = createToolbarCommands(() => undefined)

function commandIds(
  groups: Readonly<Record<string, Readonly<Record<string, string>>>>
) {
  return Object.values(groups).flatMap((group) => Object.values(group))
}

describe('commands extension', () => {
  it('resolves the executing editor at invocation and releases it when the project closes', async () => {
    const registry = new Registry()
    await registry.configure([projectSessionRegistryItem, toolbarCommandsItem])
    const undoFirst = vi.fn()
    const undoSecond = vi.fn()
    const first = { undo: undoFirst } as unknown as KclManager
    const second = { undo: undoSecond } as unknown as KclManager
    const executingEditor = signal<KclManager | null>(first)
    const project = { executingEditor } as unknown as ZDSProject
    try {
      const undo = registry
        .get(commandsFacet)
        .find((command) => command.id === APP_COMMAND_IDS.editor.undo)
      expect(undo).toBeDefined()
      undo?.onSubmit({})
      expect(undoFirst).not.toHaveBeenCalled()
      registry.required(projectSession).setProject(project)
      undo?.onSubmit({})
      expect(undoFirst).toHaveBeenCalledTimes(1)
      executingEditor.value = second
      undo?.onSubmit({})
      expect(undoSecond).toHaveBeenCalledTimes(1)
      registry.required(projectSession).clearProject()
      undo?.onSubmit({})
      expect(undoFirst).toHaveBeenCalledTimes(1)
      expect(undoSecond).toHaveBeenCalledTimes(1)
    } finally {
      await registry.dispose()
    }
  })
  it('blocks sketch tool shortcuts while the executing editor is locked', async () => {
    const registry = new Registry()
    await registry.configure([projectSessionRegistryItem, toolbarCommandsItem])
    const sendModelingEvent = vi.fn()
    const isProjectEditingLocked = vi.fn().mockReturnValue(true)
    const editor = {
      isProjectEditingLocked,
      modelingState: {
        matches: (state: unknown) => state === 'sketchSolveMode',
        context: { sketchSolveToolName: null },
      },
      sendModelingEvent,
    } as unknown as KclManager
    registry.required(projectSession).setProject({
      executingEditor: signal(editor),
    } as unknown as ZDSProject)
    try {
      const line = registry
        .get(commandsFacet)
        .find((command) => command.id === TOOLBAR_COMMAND_IDS.sketchSolve.line)
      expect(line).toBeDefined()
      line?.onSubmit({})
      expect(sendModelingEvent).not.toHaveBeenCalled()

      isProjectEditingLocked.mockReturnValue(false)
      line?.onSubmit({})
      expect(sendModelingEvent).toHaveBeenCalledExactlyOnceWith({
        type: 'equip tool',
        data: { tool: 'lineTool' },
      })
    } finally {
      await registry.dispose()
    }
  })

  it('constructs its actor with the injected machine manager', async () => {
    const registry = new Registry()
    const injected = new MachineManager()
    const published = new MachineManager()
    await registry.configure([
      provideWasmPromise(() => Promise.resolve({} as ModuleType)),
      provide(machineManagerService, { manager: published }),
      commandsForTest(injected),
    ])
    try {
      expect(
        registry.required(commandSystemService).actor.getSnapshot().context
          .machineManager
      ).toBe(injected)
      expect(registry.required(machineManagerService).manager).toBe(published)
    } finally {
      await registry.dispose()
    }
  })
  it('syncs registry command contributions into the command system service', async () => {
    const commandsSlot = slot([], Symbol())
    const command: Command = {
      scopes: GLOBAL_COMMAND_SCOPES,
      groupId: 'test',
      name: 'test-command',
      needsReview: false,
      onSubmit: vi.fn(),
    }
    const commandItem = [provideCommand(command)]
    const registry = new Registry()
    await registry.configure([
      [provideWasmPromise(() => Promise.resolve({} as ModuleType))],
      commandsForTest(),
      defineFactory({
        ...commandsSlot,
        create: () => ({
          items: [commandItem],
        }),
      }),
    ])
    const commandSystem = registry.required(commandSystemService)
    expect(commandSystem.actor.getSnapshot().context.commands).toEqual([
      command,
    ])
    await registry.replace(commandsSlot, [])
    expect(commandSystem.actor.getSnapshot().context.commands).toEqual([])
    await registry.dispose()
  })
  it('runs a command selection sent before that command is registered', async () => {
    const commandsSlot = slot([], Symbol())
    const onSubmit = vi.fn()
    const command: Command = {
      groupId: 'test',
      name: 'late-command',
      scopes: GLOBAL_COMMAND_SCOPES,
      needsReview: false,
      onSubmit,
    }
    const commandItem = [provideCommand(command)]
    const registry = new Registry()
    await registry.configure([
      [provideWasmPromise(() => Promise.resolve({} as ModuleType))],
      commandsForTest(),
      defineFactory({
        ...commandsSlot,
        create: () => ({
          items: [],
        }),
      }),
    ])
    const commandSystem = registry.required(commandSystemService)
    commandSystem.send({
      type: 'Find and select command',
      data: {
        groupId: command.groupId,
        name: String(command.name),
      },
    })
    commandSystem.send({
      type: 'Find and select command',
      data: {
        groupId: command.groupId,
        name: String(command.name),
      },
    })

    expect(onSubmit).not.toHaveBeenCalled()
    await registry.replace(commandsSlot, [commandItem])
    expect(onSubmit).toHaveBeenCalledOnce()
    await registry.dispose()
  })
  it('routes shared commands to the active view and restores registry defaults when that view retires', async () => {
    const registry = new Registry()
    const submitted: string[] = []
    const command = (target: string): Command => ({
      groupId: 'test',
      name: 'Run',
      scopes: GLOBAL_COMMAND_SCOPES,
      needsReview: false,
      onSubmit: () => {
        submitted.push(target)
      },
    })
    const activeScopes = signal<readonly string[]>([])
    await registry.configure([
      createCommandsExtension(
        defineFactory({
          create: () => ({ exports: { manager: new MachineManager() } }),
        })
      ),
      provideWasmPromise(() => Promise.resolve({} as ModuleType)),
      provideCommand(command('default')),
      provide(commandScopeService, {
        activeScopes,
        applyScope: (scope) => {
          activeScopes.value = [...activeScopes.value, scope]
        },
        removeScope: (scope) => {
          activeScopes.value = activeScopes.value.filter(
            (value) => value !== scope
          )
        },
        getCurrentScopes: () => activeScopes.value,
        focusScope: () => ({ onFocus: () => {}, onBlur: () => {} }),
      }),
    ])
    const service = registry.required(commandSystemService)
    const contextual = registry.required(contextualCommandsService)
    const firstCommands = signal([command('first')])
    const firstScopes = signal(['mode-modeling'])
    const first = contextual.register({
      commands: firstCommands,
      scopes: firstScopes,
    })
    const second = contextual.register({
      commands: signal([command('second')]),
      scopes: signal(['mode-sketchSolve']),
    })
    const invoke = () =>
      service.send({
        type: 'Find and select command',
        data: { name: 'Run', groupId: 'test' },
      })
    try {
      invoke()
      first.activate()
      invoke()
      activeScopes.value = [...activeScopes.peek(), 'unrelated']
      firstCommands.value = [command('updated first')]
      invoke()
      second.activate()
      first.dispose()
      invoke()
      expect(activeScopes.peek()).toEqual(['unrelated', 'mode-sketchSolve'])
      second.dispose()
      invoke()
      expect(activeScopes.peek()).toEqual(['unrelated'])
      expect(submitted).toEqual([
        'default',
        'first',
        'updated first',
        'second',
        'default',
      ])
      expect(service.actor.getSnapshot().status).toBe('active')
    } finally {
      await registry.dispose()
    }
  })

  it('syncs the command palette scope with command machine state', async () => {
    const activeScopes = signal<readonly string[]>([])
    const applyScope = (scope: string) => {
      if (!activeScopes.value.includes(scope)) {
        activeScopes.value = [...activeScopes.value, scope]
      }
    }
    const removeScope = (scope: string) => {
      activeScopes.value = activeScopes.value.filter(
        (activeScope) => activeScope !== scope
      )
    }
    const registry = new Registry()
    await registry.configure([
      [provideWasmPromise(() => Promise.resolve({} as ModuleType))],
      [
        provide(commandScopeService, {
          activeScopes,
          applyScope,
          removeScope,
          getCurrentScopes: () => activeScopes.value,
          focusScope: (scope) => ({
            onFocus: () => applyScope(scope),
            onBlur: () => removeScope(scope),
          }),
        }),
      ],
      commandsForTest(),
      [
        provideCommand({
          scopes: GLOBAL_COMMAND_SCOPES,
          groupId: 'test',
          name: 'test-command',
          needsReview: false,
          onSubmit: vi.fn(),
        }),
      ],
    ])
    const commandSystem = registry.required(commandSystemService)
    expect(activeScopes.value).not.toContain(COMMAND_PALETTE_OPEN_COMMAND_SCOPE)

    commandSystem.send({ type: 'Open' })
    expect(activeScopes.value).toContain(COMMAND_PALETTE_OPEN_COMMAND_SCOPE)

    commandSystem.send({ type: 'Close' })
    expect(activeScopes.value).not.toContain(COMMAND_PALETTE_OPEN_COMMAND_SCOPE)

    commandSystem.send({ type: 'Open' })
    await registry.dispose()
    expect(activeScopes.value).not.toContain(COMMAND_PALETTE_OPEN_COMMAND_SCOPE)
  })

  it('provides a toolbar command for every toolbar command id', () => {
    expect(toolbarCommands.map((command) => command.id).toSorted()).toEqual(
      commandIds(TOOLBAR_COMMAND_IDS).toSorted()
    )
  })

  it('provides an app command for every app command id', () => {
    expect(appCommands.map((command) => command.id).toSorted()).toEqual(
      commandIds(APP_COMMAND_IDS).toSorted()
    )
  })

  it('gives every static command a non-empty scope list', () => {
    for (const command of [...appCommands, ...toolbarCommands]) {
      expect(command.scopes.length, command.id).toBeGreaterThan(0)
    }
  })

  it.each([
    [APP_COMMAND_IDS.editor.undo, FILE_AND_CODE_EDITOR_COMMAND_SCOPES],
    [APP_COMMAND_IDS.editor.redo, FILE_AND_CODE_EDITOR_COMMAND_SCOPES],
    [APP_COMMAND_IDS.editor.format, FILE_AND_CODE_EDITOR_COMMAND_SCOPES],
    [
      APP_COMMAND_IDS.editor.convertToVariable,
      FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    ],
    [APP_COMMAND_IDS.editor.render, FILE_AND_CODE_EDITOR_COMMAND_SCOPES],
    [APP_COMMAND_IDS.modeling.deleteSelection, FILE_COMMAND_SCOPES],
    [APP_COMMAND_IDS.modeling.toggleSnapToGrid, FILE_COMMAND_SCOPES],
    [APP_COMMAND_IDS.modeling.selectAllInCurrentSketch, SKETCH_COMMAND_SCOPES],
    [APP_COMMAND_IDS.search.focusProjects, [HOME_COMMAND_SCOPE]],
    [APP_COMMAND_IDS.search.focusSettings, [SETTINGS_COMMAND_SCOPE]],
  ] as const)('scopes representative app command %s', (commandId, scopes) => {
    expect(
      appCommands.find((command) => command.id === commandId)?.scopes
    ).toEqual(scopes)
  })

  it('scopes toolbar command families to their owning mode', () => {
    expect(
      toolbarCommands.find(
        (command) => command.id === TOOLBAR_COMMAND_IDS.modeling.sketch
      )?.scopes
    ).toEqual([MODE_MODELING_COMMAND_SCOPE])
    expect(
      toolbarCommands
        .filter((command) => command.id?.startsWith('zds.toolbar.sketch.'))
        .every(
          (command) =>
            command.scopes.length === 1 &&
            command.scopes[0] === MODE_SKETCH_SOLVE_COMMAND_SCOPE
        )
    ).toBe(true)
  })

  it('allows reset view across files while keeping its mnemonic modeling-only', () => {
    expect(
      appCommands.find((command) => command.id === APP_COMMAND_IDS.view.reset)
        ?.scopes
    ).toEqual(FILE_COMMAND_SCOPES)
    expect(
      getKeymapItemWhen(
        defaultKeymap.bindings.find((binding) => binding.id === 'view.reset')!
      )
    ).toEqual([MODE_MODELING_COMMAND_SCOPE])
    expect(
      getKeymapItemWhen(
        defaultKeymap.bindings.find(
          (binding) => binding.id === 'view.reset-with-modifier'
        )!
      )
    ).toEqual(FILE_COMMAND_SCOPES)
  })

  it('exposes view commands with command palette metadata', () => {
    const searchableAppCommands = appCommands.filter(
      (command) => command.hideFromSearch !== true
    )

    expect(searchableAppCommands).toHaveLength(2)
    expect(searchableAppCommands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: APP_COMMAND_IDS.modeling.centerCameraOnSelection,
          displayName: 'Center camera on selection',
          description: 'Center the camera on the current selection.',
          icon: 'camera',
          scopes: FILE_COMMAND_SCOPES,
        }),
        expect.objectContaining({
          id: APP_COMMAND_IDS.view.reset,
          displayName: 'Reset view',
          description: 'Restore the default camera position and view.',
          icon: 'refresh',
          scopes: FILE_COMMAND_SCOPES,
        }),
      ])
    )
  })

  it('runs toolbar commands against the resolved executing editor', () => {
    const sentEvents: unknown[] = []
    const kclManager = {
      modelingState: {
        matches: (state: unknown) => state === 'sketchSolveMode',
        context: { sketchSolveToolName: null },
      },
      sendModelingEvent: (event: unknown) => {
        sentEvents.push(event)
        return true
      },
    } as unknown as KclManager

    const command = createToolbarCommands(() => kclManager).find(
      (candidate) => candidate.id === TOOLBAR_COMMAND_IDS.sketchSolve.line
    )

    expect(command?.onSubmit({})).toBe(true)
    expect(sentEvents).toEqual([
      { type: 'equip tool', data: { tool: 'lineTool' } },
    ])
  })

  it('runs the hovered sketch tool picker command', () => {
    const sentEvents: unknown[] = []
    const kclManager = {
      modelingState: {
        matches: (state: unknown) => state === 'sketchSolveMode',
        context: { sketchSolveToolName: null },
      },
      sendModelingEvent: (event: unknown) => {
        sentEvents.push(event)
        return true
      },
    } as unknown as KclManager

    const command = createToolbarCommands(() => kclManager).find(
      (candidate) => candidate.id === TOOLBAR_COMMAND_IDS.sketchSolve.toolPicker
    )

    expect(command?.onSubmit({})).toBe(true)
    expect(sentEvents).toEqual([{ type: 'pick hovered tool' }])
  })

  it('does not run experimental toolbar commands without the user feature flag', () => {
    const sentEvents: unknown[] = []
    const kclManager = {
      modelingState: {
        matches: (state: unknown) => state === 'sketchSolveMode',
        context: { sketchSolveToolName: null },
      },
      sendModelingEvent: (event: unknown) => {
        sentEvents.push(event)
        return true
      },
    } as unknown as KclManager

    const command = createToolbarCommands(() => kclManager).find(
      (candidate) => candidate.id === TOOLBAR_COMMAND_IDS.sketchSolve.spline
    )

    expect(command).toBeDefined()
    expect(command?.onSubmit({})).toBeUndefined()
    expect(sentEvents).toEqual([])
  })

  it('runs experimental toolbar commands with the user feature flag', () => {
    const sentEvents: unknown[] = []
    const kclManager = {
      modelingState: {
        matches: (state: unknown) => state === 'sketchSolveMode',
        context: { sketchSolveToolName: null },
      },
      sendModelingEvent: (event: unknown) => {
        sentEvents.push(event)
        return true
      },
    } as unknown as KclManager
    const userFeatures = {
      has: vi.fn(() => true),
    } satisfies UserFeaturesService

    const command = createToolbarCommands(
      () => kclManager,
      () => userFeatures
    ).find(
      (candidate) => candidate.id === TOOLBAR_COMMAND_IDS.sketchSolve.spline
    )

    expect(command).toBeDefined()
    expect(command?.onSubmit({})).toBe(true)
    expect(sentEvents).toEqual([
      { type: 'equip tool', data: { tool: 'splineTool' } },
    ])
  })

  it('exits sketch solve mode while a sketch solve tool is equipped', () => {
    const sentEvents: unknown[] = []
    const kclManager = {
      modelingState: {
        matches: (state: unknown) => state === 'sketchSolveMode',
        context: { sketchSolveToolName: 'lineTool' },
      },
      sendModelingEvent: (event: unknown) => {
        sentEvents.push(event)
        return true
      },
    } as unknown as KclManager

    const command = createToolbarCommands(() => kclManager).find(
      (candidate) => candidate.id === TOOLBAR_COMMAND_IDS.sketchSolve.exit
    )

    expect(command?.onSubmit({})).toBe(true)
    expect(sentEvents).toEqual([{ type: 'Exit sketch' }])
  })
  it('runs toolbar commands selected by keymaps against the resolved editor', async () => {
    const sentEvents: unknown[] = []
    const kclManager = {
      modelingState: {
        matches: (state: unknown) => state === 'sketchSolveMode',
        context: { sketchSolveToolName: null },
      },
      sendModelingEvent: (event: unknown) => {
        sentEvents.push(event)
        return true
      },
    } as unknown as KclManager
    const command = createToolbarCommands(() => kclManager).find(
      (candidate) => candidate.id === TOOLBAR_COMMAND_IDS.sketchSolve.line
    )
    if (!command) {
      throw new Error('Missing sketch solve line toolbar command')
    }

    const registry = new Registry()
    await registry.configure([
      [provideWasmPromise(() => Promise.resolve({} as ModuleType))],
      commandsForTest(),
      [provideCommand(command)],
    ])
    const commandSystem = registry.required(commandSystemService)
    commandSystem.send({
      type: 'Find and select command',
      data: {
        groupId: command.groupId,
        name: String(command.name),
      },
    })

    expect(sentEvents).toEqual([
      { type: 'equip tool', data: { tool: 'lineTool' } },
    ])
    await registry.dispose()
  })

  it('runs select all in current sketch from keymaps outside legacy sketch state', () => {
    const sentEvents: unknown[] = []
    const kclManager = {
      modelingState: {
        matches: () => false,
      },
      artifactGraph: new Map(),
      sceneEntitiesManager: {
        activeSegments: {},
      },
      sendModelingEvent: (event: unknown) => {
        sentEvents.push(event)
        return true
      },
    } as unknown as KclManager
    const command = createAppCommands(() => kclManager).find(
      (candidate) =>
        candidate.id === APP_COMMAND_IDS.modeling.selectAllInCurrentSketch
    )

    expect(command).toBeDefined()
    command?.onSubmit({})

    expect(sentEvents).toEqual([
      {
        type: 'Set selection',
        data: {
          selectionType: 'completeSelection',
          selection: {
            graphSelections: [],
            otherSelections: [],
          },
        },
      },
    ])
  })

  it('refocuses the editor after formatting from the command palette', async () => {
    const format = vi.fn().mockResolvedValue(undefined)
    const focus = vi.fn()
    const kclManager = {
      format,
      editorView: { focus },
    } as unknown as KclManager
    const command = createAppCommands(() => kclManager).find(
      (candidate) => candidate.id === APP_COMMAND_IDS.editor.format
    )

    await command?.onSubmit({})

    expect(format).toHaveBeenCalledOnce()
    expect(focus).toHaveBeenCalledOnce()
  })

  it('does not refocus an old editor when formatting finishes after a switch', async () => {
    let finish = () => {}
    const formatted = new Promise<void>((resolve) => {
      finish = resolve
    })
    const focus = vi.fn()
    const first = {
      format: () => formatted,
      editorView: { focus },
    } as unknown as KclManager
    let current: KclManager | undefined = first
    const command = createAppCommands(() => current).find(
      (command) => command.id === APP_COMMAND_IDS.editor.format
    )
    const pending = command?.onSubmit({})
    current = undefined
    finish()
    await pending
    expect(focus).not.toHaveBeenCalled()
  })

  it('does not enter sketch after the executing editor changes files during startup', async () => {
    let finish = (_wasm: ModuleType) => {}
    const wasm = new Promise<ModuleType>((resolve) => {
      finish = resolve
    })
    const sendModelingEvent = vi.fn()
    const editor = {
      path: '/project/first.kcl',
      modelingState: {},
      wasmInstancePromise: wasm,
      sendModelingEvent,
    } as unknown as KclManager
    const command = createToolbarCommands(() => editor).find(
      (command) => command.id === TOOLBAR_COMMAND_IDS.modeling.sketch
    )
    const pending = command?.onSubmit({})
    editor.path = '/project/second.kcl'
    finish({} as ModuleType)
    await pending
    expect(sendModelingEvent).not.toHaveBeenCalled()
  })
})
