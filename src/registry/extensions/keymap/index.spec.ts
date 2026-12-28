import { deferOperation } from '@src/lib/commands/operation'
import { selectionEntry } from '@src/lib/navigation/selection'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import type { Command } from '@src/lib/commandTypes'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { kclCommands } from '@src/lib/kclCommands'
import { selectionBindingsExtension } from '@src/lib/kcl/registry/selectionBindings'
import { resolveSelectionClick } from '@src/lib/selectionClickBindings'
import {
  type CommandSystemService,
  commandScopeService,
  commandScopesFacet,
  commandSystemService,
  FILE_COMMAND_SCOPES,
  GLOBAL_COMMAND_SCOPES,
  HOME_COMMAND_SCOPE,
  MODE_MODELING_COMMAND_SCOPE,
  MODELING_DIALOG_FOCUSED_COMMAND_SCOPE,
  SETTINGS_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import {
  type FileOperationsRegistryService,
  fileOperationsService,
} from '@src/registry/contracts/fileOperations'
import {
  CODE_EDITOR_FOCUSED_KEYMAP_SCOPE,
  CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE,
  EDITABLE_FOCUSED_KEYMAP_SCOPE,
  KEYMAP_SCHEMA_VERSION,
  MODE_MODELING_KEYMAP_SCOPE,
  keymapContract,
  keymapEventOwnersFacet,
  keymapScopesFacet,
  keymapService,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
  type PersistedKeymap,
  provideKeymapDocument,
  provideKeymapItem,
} from '@src/registry/contracts/keymap'
import { defaultKeymap } from '@src/registry/extensions/keymap/defaultKeymap'
import {
  factory as defineFactory,
  contribute,
  slot as createSlot,
  type InputOf,
  provide,
  Registry,
} from 'plankton'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import keymapExtension from '.'
const persistenceMocks = vi.hoisted(() => ({
  readUserKeymapFile: vi.fn(),
  writeUserKeymapFile: vi.fn(),
}))
const testFileOperations = {} as FileOperationsRegistryService
vi.mock('@src/registry/extensions/keymap/persistence', () => persistenceMocks)
describe('keymap extension', () => {
  it('keeps undo and redo with the focused editor', async () => {
    await moduleFsViaModuleImport({
      type: StorageName.NodeFS,
      options: {},
    })
    const send = vi.fn()
    const registry = await createRegistryWithKeymapItems(
      [
        {
          id: 'legacy-undo',
          title: 'Legacy undo',
          source: 'test',
          command: 'legacy-undo',
          keystrokes: ['mod+z'],
          when: [CODE_EDITOR_FOCUSED_KEYMAP_SCOPE],
        },
        {
          id: 'legacy-redo',
          title: 'Legacy redo',
          source: 'test',
          command: 'legacy-redo',
          keystrokes: ['mod+shift+z'],
          when: [CODE_EDITOR_FOCUSED_KEYMAP_SCOPE],
        },
        {
          id: 'other-shortcut',
          title: 'Other shortcut',
          source: 'test',
          command: 'other-shortcut',
          keystrokes: ['mod+k'],
          when: [CODE_EDITOR_FOCUSED_KEYMAP_SCOPE],
        },
      ],
      {
        send,
        extraItems: [editorsExtension],
      }
    )
    const editors = registry.required(editorsService)
    const first = requireSuccess(editors.openEditor('first.txt', 'original'))
    const second = requireSuccess(editors.openEditor('second.txt', 'separate'))
    document.body.append(
      codeSurface(registry.required(editorsService), first).dom,
      codeSurface(registry.required(editorsService), second).dom
    )
    try {
      first.dispatch({
        changes: {
          from: 0,
          to: 8,
          insert: 'edited',
        },
      })
      codeSurface(registry.required(editorsService), first).focus()
      const press = (key: string, shiftKey = false) =>
        codeSurface(
          registry.required(editorsService),
          first
        ).contentDOM.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            code: `Key${key.toUpperCase()}`,
            keyCode: key.toUpperCase().charCodeAt(0),
            shiftKey,
            ctrlKey: !/Mac/.test(navigator.platform),
            metaKey: /Mac/.test(navigator.platform),
            bubbles: true,
            cancelable: true,
          })
        )
      press('z')
      expect(
        codeSurface(
          registry.required(editorsService),
          first
        ).state.doc.toString()
      ).toBe('original')
      press('Z', true)
      expect(
        codeSurface(
          registry.required(editorsService),
          first
        ).state.doc.toString()
      ).toBe('edited')
      press('z')
      press('y')
      expect(
        codeSurface(
          registry.required(editorsService),
          first
        ).state.doc.toString()
      ).toBe('edited')
      expect(
        codeSurface(
          registry.required(editorsService),
          second
        ).state.doc.toString()
      ).toBe('separate')
      expect(send).not.toHaveBeenCalled()
      press('k')
      expect(send).toHaveBeenCalledOnce()
    } finally {
      codeSurface(registry.required(editorsService), first).dom.remove()
      codeSurface(registry.required(editorsService), second).dom.remove()
      await registry.dispose()
    }
  })
  it('leaves widget keys local while allowing explicitly scoped editable bindings', async () => {
    const send = vi.fn()
    const tree = document.createElement('zoo-feature-tree')
    const row = document.createElement('zoo-feature-tree-row')
    const _keymapEventOwnersContribution: InputOf<
      typeof keymapEventOwnersFacet
    > = {
      id: 'tree',
      scope: 'feature-tree.focused',
      owns: (event) => event.composedPath().includes(tree),
    } satisfies InputOf<typeof keymapEventOwnersFacet>
    const registry = await createRegistryWithKeymapItems(
      [
        {
          id: 'global-x',
          title: 'Global X',
          source: 'test',
          command: 'global-x',
          keystrokes: ['x'],
          when: [CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE],
        },
        {
          id: 'tree-y',
          title: 'Tree Y',
          source: 'test',
          command: 'tree-y',
          keystrokes: ['y'],
          when: ['feature-tree.focused'],
        },
      ],
      {
        send,
        extraItems: [
          [
            contribute(
              keymapEventOwnersFacet,
              () => _keymapEventOwnersContribution
            ),
          ],
        ],
      }
    )
    const keymap = registry.required(keymapService)
    keymap.applyScope('feature-tree.focused')
    const event = (key: string) => {
      const event = createKeyboardEventWithTarget(key, row, {
        cancelable: true,
      })
      vi.spyOn(event, 'composedPath').mockReturnValue([row, tree])
      return event
    }
    const printable = event('x')
    expect(
      keymap.handleKeyDown(printable, {
        source: 'global',
      })
    ).toBe(false)
    expect(printable.defaultPrevented).toBe(false)
    expect(send).not.toHaveBeenCalled()
    expect(
      keymap.handleKeyDown(event('y'), {
        source: 'global',
      })
    ).toBe(true)
    expect(send).toHaveBeenCalledOnce()
    await registry.dispose()
  })
  beforeEach(() => {
    persistenceMocks.readUserKeymapFile.mockReset().mockResolvedValue({
      version: KEYMAP_SCHEMA_VERSION,
      bindings: [],
    })
    persistenceMocks.writeUserKeymapFile
      .mockReset()
      .mockResolvedValue(undefined)
  })
  it('contributes the default keymap as the Base source', async () => {
    const registry = await createRegistryWithKeymapItems([])
    const keymap = registry.required(keymapService)
    expect(
      keymap.keymap.value.items.find(
        (item) => item.id === 'command-palette.open'
      )?.source
    ).toBe('Base')
    await registry.dispose()
  })
  it('shares active scope state with the command scope service', async () => {
    const registry = await createRegistryWithKeymapItems([])
    const commandScopes = registry.required(commandScopeService)
    const keymap = registry.required(keymapService)
    commandScopes.applyScope('test.command-scope')
    expect(keymap.getCurrentScopes()).toContain('test.command-scope')
    keymap.applyScope('test.keymap-scope')
    expect(commandScopes.activeScopes.value).toContain('test.keymap-scope')
    keymap.removeScope('test.command-scope')
    expect(commandScopes.getCurrentScopes()).not.toContain('test.command-scope')
    await registry.dispose()
  })
  it('matches primary, middle, and secondary clicks for the actions offered by the caller', async () => {
    const chords = ['ctrl+click', 'ctrl+middle-click', 'ctrl+right-click']
    const registry = await createRegistryWithKeymapItems(
      chords.map((chord, button) => ({
        id: `example.click.${button}`,
        command: `example.click.${button}`,
        title: `Example action ${button}`,
        source: 'test',
        keystrokes: [chord],
      }))
    )
    try {
      const keymap = registry.required(keymapService)
      for (const button of [0, 1, 2]) {
        const event = new MouseEvent('mouseup', { button, ctrlKey: true })
        const command = `example.click.${button}`
        expect(
          keymap.matchClick(event, [], (item) =>
            item.command.startsWith('example.')
          )?.command
        ).toBe(command)
        expect(keymap.matchClick(event, [], () => false)).toBeUndefined()
      }
      await keymap.addUserBinding({
        command: 'zds.selection.toggle',
        keystrokes: ['right-click'],
      })
      const secondaryClick = new MouseEvent('mouseup', { button: 2 })
      expect(keymap.matchClick(secondaryClick, [], () => true)?.command).toBe(
        'zds.selection.toggle'
      )
      expect(
        resolveSelectionClick(
          () => keymap,
          secondaryClick,
          MODE_MODELING_KEYMAP_SCOPE
        )
      ).toBeUndefined()
    } finally {
      await registry.dispose()
    }
  })

  it('resolves viewport clicks while the code editor has keyboard focus', async () => {
    const registry = await createRegistryWithKeymapItems([])
    const keymap = registry.required(keymapService)
    const editor = document.createElement('div')
    editor.className = 'cm-editor'
    editor.tabIndex = 0
    document.body.append(editor)
    try {
      editor.focus()
      expect(keymap.getCurrentScopes()).toContain(
        CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
      )
      for (const scope of [
        MODE_MODELING_KEYMAP_SCOPE,
        MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
      ] as const) {
        expect(
          resolveSelectionClick(() => keymap, new MouseEvent('mouseup'), scope)
        ).toEqual({
          additive: true,
          clearOnMiss: true,
        })
        expect(
          resolveSelectionClick(
            () => keymap,
            new MouseEvent('mouseup', { ctrlKey: true }),
            scope
          )
        ).toEqual({
          additive: false,
          clearOnMiss: true,
        })
      }
    } finally {
      editor.remove()
      await registry.dispose()
    }
  })

  it('applies one saved toggle gesture in both modeling and Sketch Solve', async () => {
    const registry = await createRegistryWithKeymapItems([])
    const keymap = registry.required(keymapService)
    try {
      await keymap.addUserBinding({
        command: 'zds.selection.toggle',
        keystrokes: ['shift+click'],
        when: [MODE_MODELING_KEYMAP_SCOPE, MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      })
      const resolve = (init: MouseEventInit) =>
        resolveSelectionClick(
          () => keymap,
          new MouseEvent('mouseup', init),
          MODE_MODELING_KEYMAP_SCOPE
        )
      for (const scope of [
        MODE_MODELING_KEYMAP_SCOPE,
        MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
      ] as const) {
        expect(
          resolveSelectionClick(
            () => keymap,
            new MouseEvent('mouseup', { shiftKey: true }),
            scope
          )
        ).toEqual({
          additive: true,
          clearOnMiss: false,
        })
        expect(
          resolveSelectionClick(() => keymap, new MouseEvent('mouseup'), scope)
        ).toBeUndefined()
      }
      const resume = keymap.suspendListening()
      expect(resolve({ shiftKey: true })).toBeUndefined()
      resume()
      expect(resolve({ shiftKey: true })?.additive).toBe(true)
    } finally {
      await registry.dispose()
    }
  })

  it('leaves keyboard input alone when a binding mixes keys and a click', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'mixed-input',
        title: 'Mixed input',
        source: 'test',
        command: 'mixed-input',
        keystrokes: ['f9', 'click'],
      },
    ])
    try {
      const keymap = registry.required(keymapService)
      expect(
        keymap.handleKeyDown(new KeyboardEvent('keydown', { key: 'F9' }), {
          source: 'global',
        })
      ).toBe(false)
      expect(
        keymap.matchClick(new MouseEvent('mouseup'), [], () => true)
      ).toBeUndefined()
    } finally {
      await registry.dispose()
    }
  })
  it('keeps the keymap scope ValueSpec as a command scope alias', () => {
    expect(keymapScopesFacet).toBe(commandScopesFacet)
    expect(keymapContract.keymapScopesFacet).toBe(commandScopesFacet)
  })
  it('submits modeling dialogs only from the active collector or scene focus', async () => {
    const registry = await createRegistryWithKeymapItems([])
    const keymap = registry.required(keymapService)
    const form = document.createElement('form')
    const selection = document.createElement('button')
    selection.type = 'button'
    selection.dataset.modelingDialogSelection = 'true'
    const remove = document.createElement('button')
    remove.type = 'button'
    form.append(selection, remove)
    const scene = document.createElement('div')
    scene.dataset.modelingViewport = ''
    const canvas = document.createElement('canvas')
    canvas.tabIndex = 0
    scene.append(canvas, form)
    document.body.append(scene)
    const requestSubmit = vi
      .spyOn(form, 'requestSubmit')
      .mockImplementation(() => {})
    for (const target of [selection, document.body, canvas]) {
      if (target === document.body) selection.blur()
      else target.focus()
      expect(
        keymap.handleKeyDown(createKeyboardEventWithTarget('Enter', target), {
          source: 'global',
        })
      ).toBe(true)
      expect(keymap.getCurrentScopes()).toContain(
        MODELING_DIALOG_FOCUSED_COMMAND_SCOPE
      )
    }
    remove.focus()
    expect(
      keymap.handleKeyDown(createKeyboardEventWithTarget('Enter', remove), {
        source: 'global',
      })
    ).toBe(false)
    expect(keymap.getCurrentScopes()).not.toContain(
      MODELING_DIALOG_FOCUSED_COMMAND_SCOPE
    )
    expect(requestSubmit).toHaveBeenCalledTimes(3)
    scene.remove()
    await registry.dispose()
  })
  it('keeps the Import command compatible with saved Insert shortcuts', () => {
    const commands = kclCommands({
      kclManager: {
        fileSettings: {},
      },
    } as Parameters<typeof kclCommands>[0])
    expect(commands.find((command) => command.name === 'Import')?.id).toBe(
      'code:Insert'
    )
    expect(
      defaultKeymap.bindings.find(
        (binding) => binding.id === 'toolbar.modeling.insert'
      )?.command
    ).toBe('code:Insert')
  })
  it('uses Shift+Escape to exit sketch across desktop and web', () => {
    expect(
      defaultKeymap.bindings.find(
        (binding) => binding.id === 'toolbar.sketch.exit'
      )?.keystrokes
    ).toEqual(['shift+escape'])
    expect(
      defaultKeymap.bindings.filter((binding) =>
        binding.id.startsWith('toolbar.sketch.exit')
      )
    ).toHaveLength(1)
  })
  it('uses P for the hovered tool picker while preserving sketch shortcuts', () => {
    const toolPicker = defaultKeymap.bindings.find(
      (binding) => binding.id === 'toolbar.sketch.tool-picker'
    )
    expect(toolPicker?.keystrokes).toEqual(['p'])
    expect(toolPicker?.command).toBe('zds.toolbar.sketch.toolPicker')
    const spline = defaultKeymap.bindings.find(
      (binding) => binding.id === 'toolbar.sketch.spline'
    )
    expect(spline?.keystrokes).toEqual(['s'])
    expect(spline?.command).toBe('zds.toolbar.sketch.spline')
    const construction = defaultKeymap.bindings.find(
      (binding) => binding.id === 'toolbar.sketch.construction'
    )
    expect(construction?.keystrokes).toEqual(['q'])
    expect(construction?.command).toBe('zds.toolbar.sketch.construction')
  })
  it('marks a partial match and awaits more input', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.keystrokes',
        title: 'Test keystrokes',
        command: 'test.keystrokes',
        source: 'test',
        keystrokes: ['q', 'w'],
        when: [CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE],
      },
    ])
    const keymap = registry.required(keymapService)
    const event = new KeyboardEvent('keydown', {
      key: 'q',
    })
    expect(
      keymap.handleKeyDown(event, {
        source: 'global',
      })
    ).toBe(true)
    expect(keymap.partialMatch.value).toBe(true)
    await registry.dispose()
  })
  it('runs a full match and clears partial match state', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.full',
        title: 'Test full',
        command: 'test.full',
        source: 'test',
        keystrokes: ['x'],
        when: [CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE],
      },
    ])
    const keymap = registry.required(keymapService)
    const event = new KeyboardEvent('keydown', {
      key: 'x',
    })
    expect(
      keymap.handleKeyDown(event, {
        source: 'global',
      })
    ).toBe(true)
    expect(keymap.partialMatch.value).toBe(false)
    await registry.dispose()
  })
  it('matches macOS Option-modified letter chords by physical key code', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.alt-d',
        title: 'Test Alt+D',
        command: 'test.alt-d',
        source: 'test',
        keystrokes: ['alt+d'],
        when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      },
    ])
    const keymap = registry.required(keymapService)
    keymap.applyScope(MODE_SKETCH_SOLVE_KEYMAP_SCOPE)
    const event = new KeyboardEvent('keydown', {
      key: '\u2202',
      code: 'KeyD',
      altKey: true,
    })
    expect(
      keymap.handleKeyDown(event, {
        source: 'global',
      })
    ).toBe(true)
    await registry.dispose()
  })
  it.each([',', '<'])(
    'matches the web Settings binding when Shift+Comma reports %s',
    async (key) => {
      const registry = await createRegistryWithKeymapItems([])
      try {
        const keymap = registry.required(keymapService)
        const press = () =>
          keymap.handleKeyDown(
            new KeyboardEvent('keydown', {
              key,
              code: 'Comma',
              shiftKey: true,
              ctrlKey: true,
              metaKey: true,
              cancelable: true,
            }),
            { source: 'global' }
          )
        expect(press()).toBe(true)
        expect(keymap.partialMatch.value).toBe(false)
        await keymap.savePersistedKeymap({
          version: KEYMAP_SCHEMA_VERSION,
          bindings: [
            { command: 'zds.settings.open', keystrokes: ['mod+shift+p'] },
          ],
        })
        expect(press()).toBe(false)
        await keymap.savePersistedKeymap({
          version: KEYMAP_SCHEMA_VERSION,
          bindings: [
            { command: '-zds.settings.open', keystrokes: ['mod+shift+,'] },
          ],
        })
        expect(press()).toBe(false)
      } finally {
        await registry.dispose()
      }
    }
  )
  it.each([
    '/project/cloud-id?telemetry=',
    '/local/%2Fprojects%2Fpart?telemetry=',
    '/project/cloud-id?telemetry=&pool=existing',
    '/local/%2Fprojects%2Fpart?telemetry=&pool=existing',
  ])('opens Settings from %s using its project root', async (pathname) => {
    window.history.replaceState(null, '', pathname)
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.open-settings',
        title: 'Open settings',
        command: 'zds.settings.open',
        source: 'test',
        keystrokes: ['mod+,'],
        when: ['base'],
      },
    ])
    try {
      registry.required(keymapService).handleKeyDown(
        new KeyboardEvent('keydown', {
          key: ',',
          ctrlKey: true,
          metaKey: true,
          cancelable: true,
        }),
        { source: 'global' }
      )
      expect(
        selectionEntry(registry.required(routerService).selection.peek())
          .pathname
      ).toBe(new URL(pathname, window.location.origin).pathname)
      expect(
        new URLSearchParams(
          selectionEntry(registry.required(routerService).selection.peek())
            .search
        ).get('pool')
      ).toBe(new URL(pathname, window.location.origin).searchParams.get('pool'))
    } finally {
      await registry.dispose()
    }
  })
  it.each([
    '/local/%2Fprojects%2Fpart?pool=existing&settings=',
    '/project/cloud-id?pool=existing&settings=',
  ])(
    'does not navigate again when the Settings shortcut is used at %s',
    async (url) => {
      window.history.replaceState(null, '', url)
      const registry = await createRegistryWithKeymapItems([
        {
          id: 'test.open-settings',
          title: 'Open settings',
          command: 'zds.settings.open',
          source: 'test',
          keystrokes: ['mod+,'],
          when: ['base'],
        },
      ])
      const navigate = vi.fn()
      const reset = registry.required(routerService).connect(navigate)
      try {
        registry.required(keymapService).handleKeyDown(
          new KeyboardEvent('keydown', {
            key: ',',
            ctrlKey: true,
            metaKey: true,
            cancelable: true,
          }),
          { source: 'global' }
        )
        expect(navigate).not.toHaveBeenCalled()
        expect(
          selectionEntry(registry.required(routerService).selection.peek())
            .pathname +
            selectionEntry(registry.required(routerService).selection.peek())
              .search
        ).toBe(url)
      } finally {
        reset()
        await registry.dispose()
      }
    }
  )
  it('uses keybindings as a settings tab argument', async () => {
    window.history.replaceState(null, '', '/?settings=user')
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.keybindings-tab',
        title: 'Test keybindings tab',
        command: 'zds.settings.tab',
        source: 'test',
        keystrokes: ['k'],
        arguments: {
          tab: 'keybindings',
        },
        when: ['settings-open'],
      },
    ])
    const keymap = registry.required(keymapService)
    keymap.applyScope('settings-open')
    const event = new KeyboardEvent('keydown', {
      key: 'k',
    })
    expect(
      keymap.handleKeyDown(event, {
        source: 'global',
      })
    ).toBe(true)
    expect(
      new URLSearchParams(
        selectionEntry(registry.required(routerService).selection.peek()).search
      ).get('settings')
    ).toBe('keybindings')
    await registry.dispose()
  })
  it('does not let a user binding broaden a built-in action context', async () => {
    window.history.replaceState(null, '', '/?settings=user')
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.user-settings-tab',
        title: 'Test user settings tab',
        command: 'zds.settings.tab',
        source: 'User',
        keystrokes: ['mod+u'],
        arguments: {
          tab: 'keybindings',
        },
      },
    ])
    const keymap = registry.required(keymapService)
    const outsideSettingsEvent = createModUEvent()
    expect(
      keymap.handleKeyDown(outsideSettingsEvent, {
        source: 'global',
      })
    ).toBe(false)
    expect(outsideSettingsEvent.defaultPrevented).toBe(false)
    keymap.applyScope(SETTINGS_COMMAND_SCOPE)
    const settingsEvent = createModUEvent()
    expect(
      keymap.handleKeyDown(settingsEvent, {
        source: 'global',
      })
    ).toBe(true)
    expect(settingsEvent.defaultPrevented).toBe(true)
    await registry.dispose()
  })
  it('selects non-built-in command IDs through the command system', async () => {
    const onSubmit = vi.fn()
    const send = vi.fn()
    const registry = await createRegistryWithKeymapItems(
      [
        {
          id: 'test.user-command-keymap',
          title: 'Test user command keymap',
          command: 'test.command',
          source: 'User',
          keystrokes: ['mod+u'],
          arguments: {
            value: 'abc',
          },
        },
      ],
      {
        commands: [
          createTestCommand('test.command', GLOBAL_COMMAND_SCOPES, {
            name: 'Run test command',
            args: {
              value: {
                inputType: 'string',
                required: true,
              },
            },
            operation: deferOperation(onSubmit),
          }),
        ],
        send,
      }
    )
    const keymap = registry.required(keymapService)
    const event = new KeyboardEvent('keydown', {
      key: 'u',
      ctrlKey: true,
      metaKey: true,
    })
    expect(
      keymap.handleKeyDown(event, {
        source: 'global',
      })
    ).toBe(true)
    expect(send).toHaveBeenCalledWith({
      type: 'Find and select command',
      data: {
        groupId: 'test',
        name: 'Run test command',
        argDefaultValues: {
          value: 'abc',
        },
      },
    })
    expect(onSubmit).not.toHaveBeenCalled()
    await registry.dispose()
  })
  it('does not let a user binding broaden a command context', async () => {
    const send = vi.fn()
    const registry = await createRegistryWithKeymapItems(
      [
        {
          id: 'test.file-command-keymap',
          title: 'Test file command keymap',
          command: 'test.file-command',
          source: 'User',
          keystrokes: ['mod+u'],
        },
      ],
      {
        commands: [createTestCommand('test.file-command', FILE_COMMAND_SCOPES)],
        send,
      }
    )
    const keymap = registry.required(keymapService)
    keymap.applyScope(HOME_COMMAND_SCOPE)
    const homeEvent = createModUEvent()
    expect(
      keymap.handleKeyDown(homeEvent, {
        source: 'global',
      })
    ).toBe(false)
    expect(homeEvent.defaultPrevented).toBe(false)
    expect(send).not.toHaveBeenCalled()
    keymap.applyScope(MODE_MODELING_COMMAND_SCOPE)
    const modelingEvent = createModUEvent()
    expect(
      keymap.handleKeyDown(modelingEvent, {
        source: 'global',
      })
    ).toBe(true)
    expect(modelingEvent.defaultPrevented).toBe(true)
    expect(send).toHaveBeenCalledOnce()
    keymap.applyScope(SETTINGS_COMMAND_SCOPE)
    const settingsEvent = createModUEvent()
    expect(
      keymap.handleKeyDown(settingsEvent, {
        source: 'global',
      })
    ).toBe(false)
    expect(settingsEvent.defaultPrevented).toBe(false)
    expect(send).toHaveBeenCalledOnce()
    await registry.dispose()
  })
  it.each(['test.command-that-no-longer-exists', 'toString'])(
    'does not consume a shortcut for unknown command %s',
    async (command) => {
      const registry = await createRegistryWithKeymapItems(
        [
          {
            id: 'test.stale-command-keymap',
            title: 'Stale command keymap',
            command,
            source: 'User',
            keystrokes: ['mod+u'],
          },
        ],
        {
          commands: [],
        }
      )
      const keymap = registry.required(keymapService)
      const event = createModUEvent()
      expect(
        keymap.handleKeyDown(event, {
          source: 'global',
        })
      ).toBe(false)
      expect(event.defaultPrevented).toBe(false)
      await registry.dispose()
    }
  )
  it('waits for the initial persisted keymap load before saving overrides', async () => {
    let resolveInitialRead: ((keymap: PersistedKeymap) => void) | undefined
    persistenceMocks.readUserKeymapFile.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveInitialRead = resolve
      })
    )
    const registry = await createRegistryWithKeymapItems([], {
      commands: [
        createTestCommand('zds.toolbar.sketch.line', [
          MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
        ]),
      ],
    })
    const keymap = registry.required(keymapService)
    keymap.applyScope(MODE_SKETCH_SOLVE_KEYMAP_SCOPE)
    const savePromise = keymap.savePersistedKeymap({
      version: KEYMAP_SCHEMA_VERSION,
      bindings: [
        {
          command: 'zds.toolbar.sketch.line',
          keystrokes: ['shift+q'],
          when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
        },
      ],
    })
    await Promise.resolve()
    expect(persistenceMocks.writeUserKeymapFile).not.toHaveBeenCalled()
    resolveInitialRead?.({
      version: KEYMAP_SCHEMA_VERSION,
      bindings: [],
    })
    await savePromise
    expect(persistenceMocks.writeUserKeymapFile).toHaveBeenCalledOnce()
    expect(persistenceMocks.writeUserKeymapFile).toHaveBeenCalledWith(
      testFileOperations,
      {
        version: KEYMAP_SCHEMA_VERSION,
        bindings: [
          {
            command: 'zds.toolbar.sketch.line',
            keystrokes: ['shift+q'],
            when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
          },
        ],
      }
    )
    expect(
      keymap.handleKeyDown(
        new KeyboardEvent('keydown', {
          key: 'l',
        }),
        {
          source: 'global',
        }
      )
    ).toBe(false)
    expect(
      keymap.handleKeyDown(
        new KeyboardEvent('keydown', {
          key: 'Q',
          shiftKey: true,
        }),
        {
          source: 'global',
        }
      )
    ).toBe(true)
    await registry.dispose()
  })
  it('normalizes legacy scopes before storing and writing user bindings', async () => {
    const registry = await createRegistryWithKeymapItems([])
    const keymap = registry.required(keymapService)
    const legacyKeymap = {
      version: KEYMAP_SCHEMA_VERSION,
      bindings: [
        {
          command: 'test.legacy',
          keystrokes: ['mod+l'],
          scopes: ['legacy-context'],
        },
      ],
    } as const
    await keymap.savePersistedKeymap(legacyKeymap)
    const expected = {
      version: KEYMAP_SCHEMA_VERSION,
      bindings: [
        {
          command: 'test.legacy',
          keystrokes: ['mod+l'],
          when: ['legacy-context'],
        },
      ],
    }
    expect(keymap.persistedKeymap.value).toEqual(expected)
    expect(persistenceMocks.writeUserKeymapFile).toHaveBeenCalledWith(
      testFileOperations,
      expected
    )
    await registry.dispose()
  })
  it('lets CodeMirror source handle contenteditable targets', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.code-mirror',
        title: 'Test CodeMirror',
        command: 'test.code-mirror',
        source: 'test',
        keystrokes: ['escape'],
      },
    ])
    const keymap = registry.required(keymapService)
    const target = document.createElement('div')
    target.contentEditable = 'true'
    document.body.append(target)
    target.dispatchEvent(
      new FocusEvent('focusin', {
        bubbles: true,
      })
    )
    const globalEvent = createKeyboardEventWithTarget('Escape', target)
    const codeMirrorEvent = createKeyboardEventWithTarget('Escape', target)
    expect(
      keymap.handleKeyDown(globalEvent, {
        source: 'global',
      })
    ).toBe(false)
    expect(
      keymap.handleKeyDown(codeMirrorEvent, {
        source: 'codeMirror',
      })
    ).toBe(true)
    target.remove()
    await registry.dispose()
  })
  it('leaves Escape to an open sketch menu before canceling the sketch action', async () => {
    const send = vi.fn()
    const scope = MODE_SKETCH_SOLVE_KEYMAP_SCOPE
    const registry = await createRegistryWithKeymapItems([], {
      commands: [createTestCommand('zds.toolbar.sketch.cancel', [scope])],
      send,
    })
    const keymap = registry.required(keymapService)
    keymap.applyScope(scope)
    const toolbar = document.createElement('div')
    toolbar.dataset.currentMode = 'sketchSolve'
    const trigger = document.createElement('button')
    trigger.setAttribute('aria-controls', 'constraints')
    toolbar.append(trigger)
    const escape = () =>
      createKeyboardEventWithTarget('Escape', trigger, { cancelable: true })
    trigger.setAttribute('aria-expanded', 'true')
    const first = escape()
    expect(keymap.handleKeyDown(first, { source: 'global' })).toBe(false)
    expect(first.defaultPrevented).toBe(false)
    expect(send).not.toHaveBeenCalled()
    trigger.setAttribute('aria-expanded', 'false')
    expect(keymap.handleKeyDown(escape(), { source: 'global' })).toBe(true)
    expect(send).toHaveBeenCalledOnce()
    await registry.dispose()
  })
  it('ignores unmodified global shortcuts from input targets', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.sketch-solve-line',
        title: 'Test sketch solve line',
        command: 'test.sketch-solve-line',
        source: 'test',
        keystrokes: ['l'],
        when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      },
    ])
    const keymap = registry.required(keymapService)
    const input = document.createElement('input')
    document.body.append(input)
    keymap.applyScope(MODE_SKETCH_SOLVE_KEYMAP_SCOPE)
    keymap.removeScope(CODE_EDITOR_FOCUSED_KEYMAP_SCOPE)
    keymap.applyScope(CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE)
    input.dispatchEvent(
      new FocusEvent('focusin', {
        bubbles: true,
      })
    )
    expect(keymap.getCurrentScopes()).not.toContain(
      CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
    )
    expect(keymap.getCurrentScopes()).toContain(EDITABLE_FOCUSED_KEYMAP_SCOPE)
    expect(
      keymap.handleKeyDown(createKeyboardEventWithTarget('l', input), {
        source: 'global',
      })
    ).toBe(false)
    input.remove()
    await registry.dispose()
  })
  it('does not run modified mode shortcuts from input targets', async () => {
    const send = vi.fn()
    const registry = await createRegistryWithKeymapItems(
      [
        {
          id: 'test.sketch-select-all-keymap',
          title: 'Test sketch select all',
          command: 'test.sketch-select-all',
          source: 'test',
          keystrokes: ['mod+a'],
          when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
        },
      ],
      {
        commands: [
          createTestCommand('test.sketch-select-all', [
            MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
          ]),
        ],
        send,
      }
    )
    const keymap = registry.required(keymapService)
    const input = document.createElement('input')
    document.body.append(input)
    keymap.applyScope(MODE_SKETCH_SOLVE_KEYMAP_SCOPE)
    input.dispatchEvent(
      new FocusEvent('focusin', {
        bubbles: true,
      })
    )
    const event = createKeyboardEventWithTarget('a', input, {
      ctrlKey: true,
      metaKey: true,
      cancelable: true,
    })
    expect(keymap.getCurrentScopes()).toContain(EDITABLE_FOCUSED_KEYMAP_SCOPE)
    expect(
      keymap.handleKeyDown(event, {
        source: 'global',
      })
    ).toBe(false)
    expect(event.defaultPrevented).toBe(false)
    expect(send).not.toHaveBeenCalled()
    input.remove()
    await registry.dispose()
  })
  it('does not run mode keybindings from CodeMirror while the editor is focused', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.sketch-solve-line',
        title: 'Test sketch solve line',
        command: 'test.sketch-solve-line',
        source: 'test',
        keystrokes: ['l'],
        when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      },
    ])
    const keymap = registry.required(keymapService)
    const event = new KeyboardEvent('keydown', {
      key: 'l',
    })
    keymap.applyScope(MODE_SKETCH_SOLVE_KEYMAP_SCOPE)
    keymap.removeScope(CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE)
    keymap.applyScope(CODE_EDITOR_FOCUSED_KEYMAP_SCOPE)
    expect(
      keymap.handleKeyDown(event, {
        source: 'codeMirror',
      })
    ).toBe(false)
    await registry.dispose()
  })
  it('handles default undo and redo keybindings from CodeMirror while the editor is focused', async () => {
    const registry = await createRegistryWithKeymapItems([], {
      commands: ['zds.editor.undo', 'zds.editor.redo'].map((id) =>
        createTestCommand(id, [CODE_EDITOR_FOCUSED_KEYMAP_SCOPE])
      ),
    })
    const keymap = registry.required(keymapService)
    keymap.removeScope(CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE)
    keymap.applyScope(CODE_EDITOR_FOCUSED_KEYMAP_SCOPE)
    expect(
      keymap.handleKeyDown(
        new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          metaKey: true,
        }),
        {
          source: 'codeMirror',
        }
      )
    ).toBe(true)
    expect(
      keymap.handleKeyDown(
        new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          metaKey: true,
          shiftKey: true,
        }),
        {
          source: 'codeMirror',
        }
      )
    ).toBe(true)
    await registry.dispose()
  })
  it('does not treat arbitrary editable content as the code editor', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.sketch-solve-line',
        title: 'Test sketch solve line',
        command: 'test.sketch-solve-line',
        source: 'test',
        keystrokes: ['l'],
        when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      },
    ])
    const keymap = registry.required(keymapService)
    const editableTarget = document.createElement('div')
    editableTarget.contentEditable = 'true'
    document.body.append(editableTarget)
    keymap.applyScope(MODE_SKETCH_SOLVE_KEYMAP_SCOPE)
    editableTarget.dispatchEvent(
      new FocusEvent('focusin', {
        bubbles: true,
      })
    )
    expect(keymap.getCurrentScopes()).not.toContain(
      CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
    )
    expect(keymap.getCurrentScopes()).toContain(EDITABLE_FOCUSED_KEYMAP_SCOPE)
    expect(
      keymap.handleKeyDown(createKeyboardEventWithTarget('l', editableTarget), {
        source: 'global',
      })
    ).toBe(false)
    document.body.dispatchEvent(
      new Event('pointerdown', {
        bubbles: true,
      })
    )
    expect(keymap.getCurrentScopes()).not.toContain(
      EDITABLE_FOCUSED_KEYMAP_SCOPE
    )
    expect(keymap.getCurrentScopes()).toContain(
      CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE
    )
    expect(
      keymap.handleKeyDown(createKeyboardEventWithTarget('l', document.body), {
        source: 'global',
      })
    ).toBe(true)
    editableTarget.remove()
    await registry.dispose()
  })
  it('reconciles stale editable focus before matching a global keydown', async () => {
    const registry = await createRegistryWithKeymapItems([
      {
        id: 'test.sketch-solve-line',
        title: 'Test sketch solve line',
        command: 'test.sketch-solve-line',
        source: 'test',
        keystrokes: ['l'],
        when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      },
    ])
    const keymap = registry.required(keymapService)
    const input = document.createElement('input')
    document.body.append(input)
    keymap.applyScope(MODE_SKETCH_SOLVE_KEYMAP_SCOPE)
    input.dispatchEvent(
      new FocusEvent('focusin', {
        bubbles: true,
      })
    )
    input.remove()
    expect(keymap.getCurrentScopes()).toContain(EDITABLE_FOCUSED_KEYMAP_SCOPE)
    expect(
      keymap.handleKeyDown(createKeyboardEventWithTarget('l', document.body), {
        source: 'global',
      })
    ).toBe(true)
    expect(keymap.getCurrentScopes()).not.toContain(
      EDITABLE_FOCUSED_KEYMAP_SCOPE
    )
    expect(keymap.getCurrentScopes()).toContain(
      CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE
    )
    await registry.dispose()
  })
  it('opens the palette with editor scope only while CodeMirror has focus', async () => {
    const registry = await createRegistryWithKeymapItems([])
    const keymap = registry.required(keymapService)
    const editor = document.createElement('div')
    const content = document.createElement('div')
    const commandPaletteTrigger = document.createElement('button')
    editor.className = 'cm-editor'
    content.className = 'cm-content'
    content.contentEditable = 'true'
    editor.append(content)
    commandPaletteTrigger.dataset.commandScopePreserveFocus = 'true'
    document.body.append(editor, commandPaletteTrigger)
    content.tabIndex = 0
    content.focus()
    commandPaletteTrigger.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
      })
    )
    expect(keymap.getCurrentScopes()).toContain(
      CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
    )
    expect(keymap.getCurrentScopes()).not.toContain(
      CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE
    )

    content.blur()
    commandPaletteTrigger.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true })
    )
    expect(keymap.getCurrentScopes()).not.toContain(
      CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
    )
    expect(keymap.getCurrentScopes()).toContain(
      CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE
    )
    editor.remove()
    commandPaletteTrigger.remove()
    await registry.dispose()
  })
  it('treats CodeMirror form controls as editable, not editor content', async () => {
    const send = vi.fn()
    const registry = await createRegistryWithKeymapItems(
      [
        {
          id: 'test.code-editor-undo',
          title: 'Test code editor undo',
          command: 'test.code-editor-undo',
          source: 'test',
          keystrokes: ['mod+z'],
          scopes: [CODE_EDITOR_FOCUSED_KEYMAP_SCOPE],
        },
      ],
      {
        commands: [
          createTestCommand('test.code-editor-undo', [
            CODE_EDITOR_FOCUSED_KEYMAP_SCOPE,
          ]),
        ],
        send,
      }
    )
    const keymap = registry.required(keymapService)
    const editor = document.createElement('div')
    const content = document.createElement('div')
    const searchPanel = document.createElement('div')
    const searchInput = document.createElement('input')
    editor.className = 'cm-editor'
    content.className = 'cm-content'
    content.contentEditable = 'true'
    searchPanel.className = 'cm-panel cm-search'
    searchPanel.append(searchInput)
    editor.append(content, searchPanel)
    document.body.append(editor)
    content.dispatchEvent(
      new FocusEvent('focusin', {
        bubbles: true,
      })
    )
    expect(keymap.getCurrentScopes()).toContain(
      CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
    )
    searchInput.dispatchEvent(
      new FocusEvent('focusin', {
        bubbles: true,
      })
    )
    expect(keymap.getCurrentScopes()).not.toContain(
      CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
    )
    expect(keymap.getCurrentScopes()).toContain(EDITABLE_FOCUSED_KEYMAP_SCOPE)
    const undoEvent = createKeyboardEventWithTarget('z', searchInput, {
      ctrlKey: true,
      metaKey: true,
      cancelable: true,
    })
    expect(
      keymap.handleKeyDown(undoEvent, {
        source: 'global',
      })
    ).toBe(false)
    expect(undoEvent.defaultPrevented).toBe(false)
    expect(send).not.toHaveBeenCalled()
    editor.remove()
    await registry.dispose()
  })
  it('accepts JSON-style keymap document contributions', async () => {
    const keymapSlot = createSlot([], Symbol())
    const registry = new Registry()
    await registry.configure([
      keymapExtension,
      defineFactory({
        ...keymapSlot,
        create: () => ({
          items: [
            [
              provideKeymapDocument({
                source: 'test-keymap-document',
                bindings: [
                  {
                    id: 'test.document',
                    title: 'Test document',
                    command: 'zds.settings.tab',
                    keystrokes: ['j'],
                    when: [CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE],
                  },
                ],
              }),
            ],
          ],
        }),
      }),
    ])
    const keymap = registry.required(keymapService)
    expect(keymap.keymap.value.items).toContainEqual(
      expect.objectContaining({
        id: 'test.document',
        source: 'test-keymap-document',
      })
    )
    await registry.dispose()
  })
})
async function createRegistryWithKeymapItems(
  items: Parameters<typeof provideKeymapItem>[0][],
  options: {
    commands?: Command[]
    send?: CommandSystemService['send']
    extraItems?: Parameters<Registry['configure']>[0]
  } = {}
) {
  const inferredCommands = [...new Set(items.map((item) => item.command))].map(
    (id) => createTestCommand(id, GLOBAL_COMMAND_SCOPES)
  )
  const commands = options.commands ?? inferredCommands
  const keymapSlot = createSlot([], Symbol())
  const registry = new Registry()
  await registry.configure([
    [provide(fileOperationsService, testFileOperations)],
    provide(
      routerService,
      createNavigationService({
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
        state: null,
        key: 'test',
      })
    ),
    keymapExtension,
    selectionBindingsExtension,
    ...(commands.length > 0
      ? [createTestCommandSystemItem(commands, options.send ?? vi.fn())]
      : []),
    ...(options.extraItems ?? []),
    defineFactory({
      ...keymapSlot,
      create: () => ({
        items: [[...items.map(provideKeymapItem)]],
      }),
    }),
  ])
  return registry
}
function createTestCommandSystemItem(
  commands: Command[],
  send: CommandSystemService['send']
) {
  return [
    provide(commandSystemService, {
      actor: {
        getSnapshot: () => ({
          context: {
            commands,
          },
        }),
      },
      send,
      useState: vi.fn(),
    } as unknown as CommandSystemService),
  ]
}
function createTestCommand(
  id: string,
  scopes: Command['scopes'],
  overrides: Partial<Omit<Command, 'id' | 'scopes'>> = {}
): Command {
  return {
    id,
    scopes,
    groupId: 'test',
    name: id,
    needsReview: false,
    operation: deferOperation(vi.fn()),
    ...overrides,
  }
}
function createKeyboardEventWithTarget(
  key: string,
  target: EventTarget,
  init: KeyboardEventInit = {}
) {
  const event = new KeyboardEvent('keydown', {
    ...init,
    key,
  })
  Object.defineProperty(event, 'target', {
    value: target,
  })
  return event
}
function createModUEvent() {
  return new KeyboardEvent('keydown', {
    key: 'u',
    ctrlKey: true,
    metaKey: true,
    cancelable: true,
  })
}
