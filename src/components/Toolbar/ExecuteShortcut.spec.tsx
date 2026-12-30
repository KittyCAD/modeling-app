import { EditorView } from '@codemirror/view'
import { signal } from '@preact/signals-core'
import { testPrograms } from '@src/lang/testHelpers/program'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { toolbarActions, toolbarInputs } from '@src/lib/kcl/machine/toolbar'
import { treeActions } from '@src/lib/kcl/machine/treeActions'
import { createModelingSession } from '@src/lib/kcl/modeling/sessionController'
import { TestNavigation } from '@src/test-setup/navigation'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { type ComponentType, Suspense } from 'react'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: () => environment.app,
}))
vi.mock('@src/hooks/usePlatform', () => ({ default: () => 'linux' }))

import { KclParseFailure } from '@src/lang/errors'
import { ModelingFeatureTree } from '@src/lib/kcl/featureTree/ModelingFeatureTree'
import type { ModelingSourceLocation } from '@src/lib/kcl/modeling/revealSource'
import {
  KCL_RENDER_COMMAND,
  KCL_RENDER_SCOPE,
} from '@src/lib/kcl/registry/renderCommands'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
import { createSettings } from '@src/lib/settings/initialSettings'
import * as settingsUtils from '@src/lib/settings/settingsUtils'
import {
  DEFAULT_COMMAND_SCOPES,
  MODE_MODELING_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import {
  createKeymapTree,
  type KeymapBinding,
  type KeymapItem,
  keymapService,
  resolveKeymapItems,
} from '@src/registry/contracts/keymap'
import { projectSession } from '@src/registry/contracts/projectSession'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { Toolbar } from '@src/Toolbar'
import {
  buildModelingMachineInput,
  headlessSceneControls,
} from '@src/unitTestUtils'
import type { ComponentProps } from 'react'

function TestFeatureTree() {
  const { actor, input, app, execute, keymapTree, scopes, revealSource } =
    environment
  const model = input.kclManager
  const src = app.project.executingPath
  const files = new Map(
    [src, '/project/bracket.kcl'].map((path) => [
      path,
      new TextEncoder().encode(model.code),
    ])
  )
  const sources = { src, files }
  const parseFailure = model.hasParseErrors()
    ? { sources, error: new KclParseFailure(model.diagnosticsSignal.value) }
    : undefined
  const props = {
    owner: {
      featureTree: model,
      sceneCurrent: signal(true),

      commands: app.commands,
      commandSource: { activate: vi.fn() },

      keymapTree,
      keymapScopes: scopes,
      tree: treeActions(actor, actor.send, actor.send, vi.fn()),
      signal: new AbortController().signal,
      attachCommandFocus: vi.fn(),
    },
    context: {
      render: execute,
      editor: { signal: new AbortController().signal },
      view: { codeView: signal(undefined) },
    },
    execution: signal({
      displayed: { result: model.execState, sources, program: null },
      program: null,
      parseFailure,
      error: parseFailure?.error,
      documentReadOnly: false,
      operations: model.operationsByModule,
      code: model.code,
      running: false,
      stale: model.hasEditsSinceLastExecutionSignal.value,
      readOnly: false,
    }),
    revealSource,
    openModeling: vi.fn(),
    fileOperations: model.fileOperations,
  } satisfies ComponentProps<typeof ModelingFeatureTree>
  return <ModelingFeatureTree {...props} />
}
beforeEach(() => {
  vi.spyOn(settingsUtils, 'loadAndValidateSettings').mockResolvedValue({
    settings: createSettings(),
    configuration: {},
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

let environment: Awaited<ReturnType<typeof setup>>
async function setup(
  command: string = APP_COMMAND_IDS.editor.render,
  scope: string = MODE_MODELING_COMMAND_SCOPE
) {
  const input = await buildModelingMachineInput()
  const actor = createModelingSession(input, {
    controls: headlessSceneControls,
  }).start()
  onTestFinished(() => {
    actor.stop()
  })
  const settings = createTestSettings()
  settings.current.value = createSettings({
    textEditor: {
      automaticallyRender: defineBooleanExtensionSetting({
        defaultValue: false,
        description: 'Automatically render changes',
      }),
    },
  })
  input.kclManager.source.updateCodeEditor('a = 1')
  const execute = vi.fn(async () => {})
  const executingEditor = signal({
    executeCode: execute,
  })
  const defaults: KeymapItem[] = [
    {
      id: 'editor.render',
      command,
      title: 'Render code',
      source: 'Base',
      when: [scope],
      keystrokes: ['mod+s'],
    },
  ]
  const keymapTree = signal(createKeymapTree(defaults))

  const keymap = {
    keymap: keymapTree,
    getCurrentScopes: () => [MODE_MODELING_COMMAND_SCOPE],
  }
  const scopes = signal(DEFAULT_COMMAND_SCOPES)
  const revealSource = vi.fn(async (location: ModelingSourceLocation) => {
    const view = input.kclManager.source.editorView
    if (view && location.isCurrent()) location.apply?.(view)
  })
  const app = {
    settings,
    project: { path: '/project', executingPath: '/project/main.kcl' },
    layout: { openPane: vi.fn() },
    commands: {
      actor: input.commandBarActor,
      send: (event: Parameters<typeof input.commandBarActor.send>[0]) =>
        input.commandBarActor.send(event),
    },
    userFeatures: { useHas: () => false },
    registry: {
      required: () => keymap,
      optional: (token: unknown) =>
        token === projectSession
          ? { executingEditor }
          : token === keymapService
            ? keymap
            : undefined,
      observe: () => scopes,
    },
  }
  const setBindings = (bindings: KeymapBinding[]) =>
    act(() => {
      keymapTree.value = createKeymapTree(
        resolveKeymapItems(defaults, { version: 2, bindings })
      )
    })
  return {
    app,
    revealSource,
    keymapTree,
    scopes,
    input,
    actor,
    execute,
    setBindings,
  }
}

async function show(Component: ComponentType) {
  await act(async () => {
    render(
      <TestNavigation>
        <Suspense fallback={<p>Loading</p>}>
          <Component />
        </Suspense>
      </TestNavigation>
    )
  })
}

it.each([
  {
    name: 'toolbar',
    Component: () => (
      <Toolbar
        {...toolbarInputs(
          environment.actor,
          environment.input.results,
          environment.input.wasmInstance,
          toolbarActions(environment.actor.send, vi.fn()),
          false
        )}
        hasEdits={
          environment.input.results.hasEditsSinceLastExecutionSignal.value
        }
        isExecuting={environment.input.results.isExecutingSignal.value}
      />
    ),
    command: APP_COMMAND_IDS.editor.render,
    scope: MODE_MODELING_COMMAND_SCOPE,
  },
  {
    name: 'Feature Tree',
    Component: TestFeatureTree,
    command: KCL_RENDER_COMMAND,
    scope: KCL_RENDER_SCOPE,
  },
])(
  'updates the $name Execute hint after remapping and removes it when unbound',
  async ({ Component, command, scope }) => {
    environment = await setup(command, scope)
    await show(Component)
    const execute = screen.getByRole('button', { name: /Execute Ctrl\+S$/ })
    const remapping: KeymapBinding = {
      command,
      when: [scope],
      keystrokes: ['mod+shift+r'],
    }
    environment.setBindings([remapping])
    expect(execute).toHaveAccessibleName(/Execute Ctrl\+Shift\+R$/)
    expect(within(execute).queryByText('Ctrl+S')).not.toBeInTheDocument()
    fireEvent.click(execute)
    expect(environment.execute).toHaveBeenCalledOnce()
    environment.setBindings([
      remapping,
      {
        ...remapping,
        command: '-' + command,
      },
    ])
    expect(execute).toHaveAccessibleName(/Execute$/)
    expect(execute.querySelector('kbd')).toBeNull()
    fireEvent.click(execute)
    expect(environment.execute).toHaveBeenCalledTimes(2)
  }
)

it('omits the Feature Tree shortcut when only a legacy editor binding exists', async () => {
  environment = await setup()

  await show(TestFeatureTree)
  const execute = screen.getByRole('button', { name: /Execute$/ })
  expect(execute.querySelector('kbd')).toBeNull()
  fireEvent.click(execute)
  expect(environment.execute).toHaveBeenCalledOnce()
})

it('opens an imported module at the beginning of its own file', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  environment = await setup()
  const model = environment.input.kclManager
  const fixture = testPrograms.get(model)
  if (!fixture) throw new Error('Expected a test program')
  fixture.executedSource.value = model.code
  const path = '/project/bracket.kcl'
  Object.assign(model.execState, {
    ...model.execState,
    filenames: {
      1: { type: 'Local', value: path, original_import_path: null },
    },
    operations: {
      map: {
        0: [
          {
            type: 'ModuleInstance',
            name: 'bracket',
            moduleId: 1,
            nodePath: { steps: [] },
            sourceRange: [120, 145, 0],
          },
        ],
      },
    },
  })
  await show(TestFeatureTree)
  const row = (await screen.findByText('bracket')).closest('button')
  if (!row) throw new Error('Missing imported module row')
  fireEvent.contextMenu(row)
  fireEvent.click(
    await screen.findByRole('button', { name: 'View KCL source code' })
  )
  expect(environment.revealSource).toHaveBeenCalledWith(
    expect.objectContaining({ path, range: [0, 0, 1] })
  )
})

it('reveals the failing source and applies the suggested fix', async () => {
  environment = await setup()
  const { kclManager } = environment.input
  const source = '@settings(kclVersion = 3.0)\n// π\nanswer = true || false'
  await act(async () => {
    kclManager.source.dispatch({
      changes: {
        from: 0,
        to: kclManager.source.editorState.doc.length,
        insert: source,
      },
    })

    const view = new EditorView({
      state: kclManager.source.editorState,
      dispatch: (transaction) => kclManager.source.dispatch(transaction),
    })
    vi.spyOn(kclManager.source, 'editorView', 'get').mockReturnValue(view)
    onTestFinished(() => view.destroy())
  })
  await show(TestFeatureTree)

  expect(
    screen.getByText('KCL parse errors are blocking the current feature tree.')
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'View error' }))
  expect(environment.revealSource).toHaveBeenCalledWith(
    expect.objectContaining({ source })
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Replace \`||\` with \`|\`' })
  )
  expect(kclManager.source.editorState.doc.toString()).toBe(
    source.replace('||', '|')
  )
})
