import { signal } from '@preact/signals-core'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import AssemblyPane from '@src/lib/kcl/assemblyMap/AssemblyPane'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { settingsService } from '@src/registry/contracts/settings'
import { LayoutType } from '@src/lib/layout/types'
import { loadWasm } from '@src/unitTestUtils'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'

const useApp = vi.hoisted(() => vi.fn())
vi.mock('@src/lib/boot', () => ({ useApp }))

it('follows the classic editor and its unsaved imports without starting a project-shell editor', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const wasm = await loadWasm()
  const settings = createTestSettings()
  const native = createTestKclExecutionSettings(() => settings.current.value)
  const root = '/__zoo_cloud__/example'
  const editor = (name: string, code: string) => ({
    path: root + '/' + name,
    hasEditsSinceLastExecutionSignal: signal(false),
    codeSignal: signal('@settings(kclVersion = 3.0)\n' + code),
    getPendingFileCode: (path: string) =>
      path.endsWith('/fork.kcl')
        ? '@settings(kclVersion = 3.0)\nimport "pin.kcl" as pin'
        : undefined,
  })
  const executingEditor = signal(
    editor('main.kcl', 'import "fork.kcl" as fork\nimport "pin.kcl" as pin')
  )
  const readFile = vi.fn(async () =>
    new TextEncoder().encode('@settings(kclVersion = 3.0)')
  )
  const children = ['main.kcl', 'pin.kcl', 'fork.kcl'].map((name) => ({
    name,
    path: root + '/' + name,
    children: null,
  }))
  useApp.mockReturnValue({
    projectSignal: signal({
      executingEditor,
      projectIORefSignal: signal({ path: root, children }),
      findEditor: () => undefined,
    }),
    registry: {
      required: (key: unknown) => (key === settingsService ? settings : native),
    },
    auth: { useToken: () => undefined },
    fileOperations: { stat: async () => ({ kind: 'file' }), readFile },
    wasmPromise: Promise.resolve(wasm),
  })
  const width = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockReturnValue(320)
  const height = vi
    .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
    .mockReturnValue(500)
  onTestFinished(() => {
    width.mockRestore()
    height.mockRestore()
    useApp.mockReset()
  })
  const onClose = vi.fn()
  render(
    <AssemblyPane
      layout={{
        id: 'assembly-explorer',
        label: 'Assembly Explorer',
        areaType: 'assembly-explorer',
        type: LayoutType.Simple,
      }}
      areaConfig={{ hide: () => false }}
      onClose={onClose}
    />
  )
  const pane = within(screen.getByRole('region', { name: 'Assembly Explorer' }))
  expect(await pane.findByRole('heading', { name: 'main' })).toBeInTheDocument()
  expect(pane.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent(
    '63%'
  )
  expect(readFile).toHaveBeenCalledExactlyOnceWith(root + '/pin.kcl')
  fireEvent.click(pane.getByRole('button', { name: 'fork' }))
  expect(pane.getAllByRole('heading', { name: 'pin' })).toHaveLength(2)
  const path = within(pane.getByRole('navigation', { name: 'Assembly path' }))
  expect(path.getByText('fork')).toHaveAttribute('aria-current', 'location')
  expect(path.getByText('fork')).toHaveAttribute('title', 'fork.kcl')
  expect(path.getByRole('button', { name: 'main' })).toHaveAttribute(
    'title',
    'main.kcl'
  )
  fireEvent.click(path.getByRole('button', { name: 'main' }))
  expect(path.queryByRole('button')).toBeNull()
  expect(pane.getAllByRole('heading', { name: 'pin' })).toHaveLength(1)
  act(() => {
    executingEditor.value = editor('pin.kcl', '')
  })
  expect(await pane.findByRole('heading', { name: 'pin' })).toBeInTheDocument()
  expect(pane.queryByRole('heading', { name: 'main' })).toBeNull()
  act(() => {
    executingEditor.value.codeSignal.value += '\nimport "fork.kcl" as fork'
  })
  expect(await pane.findByRole('heading', { name: 'fork' })).toBeInTheDocument()
  fireEvent.click(pane.getByRole('button', { name: 'Close Assembly Explorer' }))
  expect(onClose).toHaveBeenCalledOnce()
})
