import { signal } from '@preact/signals-core'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { factory, Registry, provide } from 'plankton'
import { it, expect, vi, onTestFinished } from 'vitest'
import { modelTree, contributeModelTreeArea } from '@src/lib/modelTree/registry'
import {
  ModelTree,
  createModelTreeState,
  type ModelTreeProps,
} from '@src/lib/modelTree/ModelTree'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandsExtension } from '@src/registry/extensions/commands'
import keymapExtension from '@src/registry/extensions/keymap'
import { machineManagerExtension } from '@src/registry/extensions/machineManager'
import { KEYMAP_SCHEMA_VERSION } from '@src/registry/contracts/keymap'

vi.mock('@src/registry/extensions/keymap/persistence', () => ({
  readUserKeymapFile: async () => ({
    version: KEYMAP_SCHEMA_VERSION,
    bindings: [],
  }),
  writeUserKeymapFile: vi.fn(),
}))

it('routes shortcuts to mounted disclosures only while focused and retains choices across replacement', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const instance = {
    id: Symbol(),
    editor: modelingTestContext().editor,
    element: signal(undefined),
    codeView: signal(undefined),
  }
  const state = createModelTreeState()
  let tree!: ModelTreeProps['tree']
  const host = factory({
    dependencies: { tree: modelTree },
    create: (deps) => {
      tree = deps.tree
      return { exports: tree }
    },
  })
  const area = (id: string, order: number) =>
    contributeModelTreeArea({
      id,
      title: id,
      order,
      shortcut: id,
      Component: () => <div data-testid={id} />,
    })
  const roots = [
    provide(fileOperationsService, testFileOperations),
    provideWasmPromise(() => new Promise<ModuleType>(() => {})),
    machineManagerExtension,
    commandsExtension,
    keymapExtension,
    host,
    area('b', 2),
  ]
  const features = area('f', 1)
  await registry.configure([...roots, features, features])
  const click = vi.fn()
  const view = render(
    <ModelTree tree={tree} instance={instance} state={state} />
  )
  document.addEventListener('click', click)
  onTestFinished(() => document.removeEventListener('click', click))
  expect(tree.areas.value.map((a) => a.id)).toEqual(['f', 'b'])
  const toggle = () =>
    fireEvent.keyDown(document.body, { key: 'T', shiftKey: true })
  fireEvent.keyDown(document.body, { key: 'f' })
  expect(screen.getByTestId('f')).toBeTruthy()
  toggle()
  expect(document.activeElement).toBe(screen.getByRole('group'))
  fireEvent.keyDown(document.activeElement!, { key: 'f' })
  expect(screen.queryByTestId('f')).toBeNull()
  toggle()
  expect(screen.queryByTestId('b')).toBeNull()
  fireEvent.click(screen.getByTestId('engine-scene-model-tree-hud-expand'))
  expect(click).not.toHaveBeenCalled()
  expect(screen.queryByTestId('f')).toBeNull()
  expect(screen.getByTestId('b')).toBeTruthy()
  await act(async () => registry.configure(roots))
  expect(tree.areas.value.map((a) => a.id)).toEqual(['b'])
  view.unmount()
  expect(tree.focused.value).toBeUndefined()
})
