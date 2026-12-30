import { createAssemblyViewport } from '@src/lib/kcl/exploded/viewport'
import { emptyExecState } from '@src/lang/wasm'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { signal } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import { createExecutor } from '@src/lib/executors/executor'
import { defineExecutorCapability } from '@src/lib/executors/registry/contract'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type {
  VerticalResult,
  VerticalState,
} from '@src/lib/kcl/assemblyMap/vertical'
import { VerticalView } from '@src/lib/kcl/assemblyMap/VerticalView'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/lib/kcl/exploded/viewport', () => ({
  createAssemblyViewport: vi.fn(),
}))

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

async function fixture() {
  const edges = {
    'main.kcl': ['pin.kcl', 'params.kcl'],
    'pin.kcl': [],
    'params.kcl': [],
  }
  const close = vi.fn()
  const openPart = vi.fn<VerticalResult['openPart']>(() => close)
  const data: VerticalResult = {
    graph: {
      root: 'main.kcl',
      snapshot: { src: 'main.kcl', files: new Map() },
      modules: new Map(
        Object.entries(edges).map(([path, imports]) => [
          path,
          { path, name: path, imports },
        ])
      ),
      buffers: new Set(),
    },
    index: new Map([['params.kcl', { sourceOnly: true }]]),
    load: vi.fn().mockResolvedValue(new Blob(['snapshot'])),
    loadModel: vi.fn(),
    getSettings: createTestSettings,
    openPart,
  }
  const source = createEditorDocument('')
  const editor = {
    ...source.document,
    id: Symbol(),
    src: signal('main.kcl'),
    classification: signal(undefined),
    readOnly: signal(false),
  }
  const capability = defineExecutorCapability({
    id: 'kcl.vertical',
    matches: '*',
    execute: () => data,
  })
  const { executor, dispose } = createExecutor(
    editor,
    signal([capability]),
    () => {}
  )
  onTestFinished(() => {
    dispose()
    source.dispose()
  })
  const { unmount } = render(
    <VerticalView
      active
      executor={executor}
      capability={capability}
      result={executor.result(capability)}
      state={signal<VerticalState>({ zoom: 1, all: false })}
      scroll={createRef()}
    />
  )
  const button = (name: string) => screen.getByRole('button', { name })
  const root = await screen.findByRole('button', {
    name: 'main',
    expanded: true,
  })
  return {
    button,
    root,
    close,
    openPart,
    loadModel: vi.mocked(data.loadModel),
    unmount,
  }
}

it('keeps expansion separate from 3D inspection on shared project cards', async () => {
  const { button, root, close, openPart } = await fixture()
  expect(
    within(root).getByRole('heading', { name: 'main' })
  ).toBeInTheDocument()
  expect(within(root).getByText('1 import')).toBeInTheDocument()
  fireEvent.click(root)
  expect(screen.queryByRole('button', { name: 'pin' })).toBeNull()
  fireEvent.click(root)
  fireEvent.click(screen.getByRole('checkbox', { name: 'All imports' }))
  expect(button('params')).toHaveTextContent('Source only')
  expect(openPart).not.toHaveBeenCalled()

  fireEvent.click(button('Zoom in'))
  const pin = button('pin')
  pin.focus()
  fireEvent.click(pin)
  expect(openPart.mock.calls[0][0]).toBe('pin.kcl')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Tree' })).toBeNull()
  const region = screen.getByRole('region', { name: 'Preview pin' })
  const preview = within(region)
  expect(region).toHaveFocus()
  expect(preview.getByText('pin')).toHaveAttribute('aria-current', 'location')
  const back = preview.getByRole('button', { name: 'Back to tree' })
  const progress = preview.getByRole('status')
  await vi.waitFor(() =>
    expect(region.querySelector('img')).toBeInTheDocument()
  )
  expect(progress).toHaveTextContent('Connecting…')
  const executing = signal(true)
  const commands = { pendingCommands: { first: {} } as Record<string, unknown> }
  const update = openPart.mock.calls[0][2]
  act(() => update({ executing, commands }))
  expect(progress).toHaveTextContent('Executing (1)')
  commands.pendingCommands.second = {}
  await preview.findByText('Executing (2)')
  act(() => {
    executing.value = false
  })
  expect(progress).toHaveTextContent('Updating model…')
  act(() => update('ready'))
  expect(progress).not.toBeInTheDocument()
  expect(region.querySelector('img')).toBeNull()
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(back)
  expect(pin).toHaveFocus()
  expect(button('Reset zoom')).toHaveTextContent('120%')
  expect(button('params')).toHaveTextContent('Source only')
  expect(close).toHaveBeenCalledOnce()

  fireEvent.click(button('Preview main'))
  expect(openPart.mock.calls[1][0]).toBe('main.kcl')
  expect(root).toHaveAttribute('aria-expanded', 'true')
  act(() => openPart.mock.calls[1][2](new Error('No geometry')))
  expect(screen.getByRole('alert')).toHaveTextContent('No geometry')
  fireEvent.click(button('Retry'))
  expect(openPart).toHaveBeenCalledTimes(3)
  expect(screen.getByText('Connecting…')).toBeInTheDocument()
  fireEvent.keyDown(button('Back to tree'), { key: 'Escape' })
  expect(close).toHaveBeenCalledTimes(3)
  expect(screen.queryByRole('region', { name: 'Preview main' })).toBeNull()
  expect(button('pin')).toBe(pin)
})

it('pauses and resumes the same exploded scene and preserves the tree branch and zoom', async () => {
  const { button, root, loadModel, unmount } = await fixture()
  const viewport = {
    display: vi.fn().mockResolvedValue(true),
    open: vi.fn(),
    back: vi.fn(),
    setActive: vi.fn(),
    dispose: vi.fn(),
  }
  const glb = new Uint8Array([1, 2, 3])
  const members = new Map([['pin.kcl', ['body']]])
  loadModel.mockResolvedValue({
    glb,
    members,
    artifacts: new Map(),
    defaultView: {},
    unit: 'mm',
    defaultPlanes: emptyExecState().defaultPlanes,
  })
  vi.mocked(createAssemblyViewport).mockResolvedValueOnce(viewport)
  const path = () =>
    within(screen.getByRole('navigation', { name: 'Assembly path' }))
  const expectRootLabel = () => {
    expect(path().getByText('main')).toHaveAttribute('title', 'main.kcl')
    expect(path().getByText('main')).toHaveAttribute('aria-current', 'location')
    expect(path().queryByRole('button')).toBeNull()
  }
  expectRootLabel()
  expect(button('Tree')).toHaveAttribute('aria-pressed', 'true')
  expect(loadModel).not.toHaveBeenCalled()
  fireEvent.click(root)
  fireEvent.click(button('Zoom in'))
  fireEvent.click(button('Exploded'))
  await vi.waitFor(() => expect(viewport.setActive).toHaveBeenCalledWith(true))
  expect(viewport.display).toHaveBeenCalledWith(
    glb,
    members,
    expect.any(AbortSignal)
  )
  const [canvas, , , navigate, , , label] = vi.mocked(createAssemblyViewport)
    .mock.calls[0]
  expectRootLabel()
  expect(label('pin.kcl')).toBe('pin')
  act(() =>
    navigate({
      trail: ['main.kcl'],
      parts: ['main.kcl'],
      back: false,
      canExpand: true,
    })
  )
  expectRootLabel()
  act(() =>
    navigate({
      trail: ['main.kcl', 'pin.kcl'],
      parts: ['pin.kcl'],
      back: true,
      canExpand: true,
    })
  )
  expect(button('Back')).toBeInTheDocument()
  fireEvent.click(button('Tree'))
  expect(viewport.setActive).toHaveBeenLastCalledWith(false)
  expect(canvas.isConnected).toBe(false)
  expect(button('Reset zoom')).toHaveTextContent('120%')
  expect(screen.queryByRole('button', { name: 'pin' })).toBeNull()
  fireEvent.click(button('Exploded'))
  expect(viewport.setActive).toHaveBeenLastCalledWith(true)
  expect(canvas.isConnected).toBe(true)
  expect(loadModel).toHaveBeenCalledOnce()
  expect(viewport.display).toHaveBeenCalledOnce()
  expect(path().getByText('pin')).toHaveAttribute('aria-current', 'location')
  expect(path().getByText('pin')).toHaveAttribute('title', 'pin.kcl')
  expect(path().getAllByRole('button')).toHaveLength(1)
  fireEvent.click(path().getByRole('button', { name: 'main' }))
  expect(viewport.back).toHaveBeenCalledWith('main.kcl')
  fireEvent.click(button('Back'))
  expect(viewport.back).toHaveBeenLastCalledWith(undefined)
  unmount()
  expect(viewport.dispose).toHaveBeenCalledOnce()
})

it('cancels a pending model on return to Tree and can retry a failed load', async () => {
  const { button, loadModel } = await fixture()
  const pending = Promise.withResolvers<Error>()
  loadModel
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(new Error('Preview unavailable'))
  fireEvent.click(button('Exploded'))
  expect(screen.getByRole('status')).toHaveTextContent('Connecting…')
  fireEvent.click(button('Tree'))
  expect(loadModel.mock.calls[0][1].aborted).toBe(true)
  fireEvent.click(button('Exploded'))
  await act(async () => {
    pending.resolve(new Error('Old preview'))
  })
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Preview unavailable'
  )
  fireEvent.click(button('Retry'))
  await screen.findByRole('alert')
  expect(loadModel.mock.calls[2][4]).toBe(true)
})
