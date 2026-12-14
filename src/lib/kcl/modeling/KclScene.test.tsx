import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, expect, it, vi } from 'vitest'
vi.mock('@src/clientSideScene/localRenderer/LocalWebGPUSceneView', () => ({
  LocalWebGPUSceneView: ({
    onModelPresented,
  }: {
    onModelPresented?: () => void
  }) => (
    <button data-testid="present-live-frame" onClick={onModelPresented}>
      Present frame
    </button>
  ),
}))
vi.mock('@src/lib/kcl/modeling/SavedKclViewport', () => ({
  SavedKclViewport: () => <div data-testid="saved-scene-viewport" />,
}))
import { KclScene } from '@src/lib/kcl/modeling/KclScene'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import type { ActiveSelectionItem } from '@src/lib/kcl/modeling/selection'
import type { ModelingStatusItem } from '@src/lib/kcl/registry/contract'
import type { SavedKclSceneOpening } from '@src/lib/kcl/modeling/savedScene'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'

beforeAll(async () => {
  // Keep the cold import of the real status controls outside DOM query timeouts.
  await import('@src/lib/kcl/modeling/statusItemViews')
})

it('keeps the same saved viewport mounted until the live renderer presents', () => {
  const view = modelingTestContext('local')
  view.context.session.resource.value = {
    ...view.resource,
    localHost: {} as LocalRendererHost,
  }
  const scene = {
    glb: new ArrayBuffer(20),
    artifacts: new Map(),
    filenames: {},
  }
  const state = signal<SavedKclSceneOpening['state']['value']>({
    type: 'saved',
    scene,
  })
  view.context.savedScene = {
    preferences: view.resource.preferences,
    revealSource: vi.fn(async () => {}),
    opening: {
      state,
      isCurrent: () => state.peek().type === 'saved',
      canRetain: () => true,
      entrypoint: '/project/main.kcl',
      root: '/project',
      fallBack: () => {
        state.value = { type: 'live', previousScene: scene }
      },
      releasePreview: () => {
        state.value = { type: 'live' }
      },
      dispose: vi.fn(),
      firstFrame: vi.fn(),
    },
  }
  try {
    render(<KclScene context={view.context} />)
    const saved = screen.getByTestId('saved-scene-viewport')
    expect(screen.queryByTestId('present-live-frame')).not.toBeInTheDocument()
    act(() => view.context.savedScene?.opening.fallBack())
    expect(screen.getByTestId('saved-scene-viewport')).toBe(saved)
    fireEvent.click(screen.getByTestId('present-live-frame'))
    expect(screen.queryByTestId('saved-scene-viewport')).not.toBeInTheDocument()
  } finally {
    view.dispose()
  }
})

it('keeps selection across remounts and clears it from the owning view status bar', async () => {
  const first = modelingTestContext(),
    second = modelingTestContext()
  const { selection } = first.resource
  try {
    const mounted = render(<KclScene context={first.context} />)
    await screen.findByText('No selection', {}, { timeout: 10000 })
    await act(async () => {
      await selection.pick({ clientX: 1, clientY: 0 })
    })
    expect(screen.getByLabelText('Scene selection')).toHaveTextContent(
      '1 selected'
    )
    mounted.unmount()
    render(
      <>
        <KclScene context={first.context} />
        <KclScene context={second.context} />
      </>
    )
    const bars = await screen.findAllByRole('contentinfo', {
      name: 'Modeling view status',
    })
    expect(within(bars[0]).getByLabelText('Scene selection')).toHaveTextContent(
      '1 selected'
    )
    expect(within(bars[1]).getByLabelText('Scene selection')).toHaveTextContent(
      'No selection'
    )
    fireEvent.click(within(bars[0]).getByTestId('selection-status'))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Clear selection' })
    )
    expect(selection.selected.peek()).toEqual([])
    expect(within(bars[0]).getByLabelText('Scene selection')).toHaveTextContent(
      'No selection'
    )
    expect(screen.queryByText('0 selected')).not.toBeInTheDocument()
  } finally {
    first.dispose()
    second.dispose()
  }
})

it('orders extensible items by side and keeps their context bound to their own view', async () => {
  const first = modelingTestContext(),
    second = modelingTestContext()
  const contribution = (
    id: string,
    side: 'start' | 'end',
    order: number
  ): ModelingStatusItem => ({
    id,
    side,
    order,
    Component: ({ context }) => (
      <button onClick={() => context.measurement.open()}>{id}</button>
    ),
  })
  const items = signal([
    contribution('last', 'end', 20),
    contribution('first', 'end', 10),
    contribution('capture', 'start', 99),
  ])
  first.context.statusItems = items
  second.context.statusItems = signal([contribution('other', 'end', 0)])
  try {
    render(
      <>
        <KclScene context={first.context} />
        <KclScene context={second.context} />
      </>
    )
    const bars = screen.getAllByRole('contentinfo')
    expect(
      within(bars[0])
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['capture', 'first', 'last'])
    fireEvent.click(screen.getByRole('button', { name: 'first' }))
    expect(first.context.measurement.isOpen.peek()).toBe(true)
    expect(second.context.measurement.isOpen.peek()).toBe(false)
    await act(async () => {
      items.value = [contribution('replacement', 'end', 0)]
    })
    expect(screen.queryByText('first')).not.toBeInTheDocument()
    expect(screen.getByText('other')).toBeInTheDocument()
    expect(screen.queryByText('idle / hidePlanes')).not.toBeInTheDocument()
  } finally {
    first.dispose()
    second.dispose()
  }
})

it('opens analysis in the owning viewport and sends requests only to that scene', async () => {
  const first = modelingTestContext(),
    second = modelingTestContext()
  try {
    await act(async () => {
      render(
        <>
          <KclScene context={first.context} />
          <KclScene context={second.context} />
        </>
      )
    })
    const [, secondBar] = screen.getAllByRole('contentinfo', {
      name: 'Modeling view status',
    })
    fireEvent.click(
      await within(secondBar).findByRole('button', {
        name: 'Physical analysis',
      })
    )
    expect(second.context.physicalAnalysis.isOpen.peek()).toBe(true)
    expect(first.context.physicalAnalysis.isOpen.peek()).toBe(false)
    await within(second.resource.element).findByTestId(
      'physical-analysis-length-unit'
    )
    expect(
      within(first.resource.element).queryByTestId(
        'physical-analysis-length-unit'
      )
    ).not.toBeInTheDocument()
    expect(second.resource.commands.sendSceneCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        cmd: { type: 'volume', entity_ids: [], output_unit: 'mm3' },
      })
    )
    expect(first.resource.commands.sendSceneCommand).not.toHaveBeenCalled()
    fireEvent.click(
      within(second.resource.element).getByRole('button', { name: /Close$/ })
    )
    expect(second.context.physicalAnalysis.isOpen.peek()).toBe(false)
  } finally {
    first.dispose()
    second.dispose()
  }
})

it('keeps displayed selection and analysis available when the model is out of date', async () => {
  const view = modelingTestContext()
  try {
    render(<KclScene context={view.context} />)
    const bar = await screen.findByRole('contentinfo', {
      name: 'Modeling view status',
    })
    await act(async () => {
      await view.resource.selection.pick({ clientX: 1, clientY: 0 })
      view.editor.dispatch({ changes: { from: 0, insert: '// unrendered\n' } })
      view.viewState.value = { ...view.viewState.peek(), stale: true }
    })
    expect(
      await within(bar).findByLabelText('Scene selection')
    ).toHaveTextContent('1 selected')
    expect(
      within(bar).getByRole('status', { name: 'Model is out of date' })
    ).toBeVisible()
    const analysis = await within(bar).findByRole('button', {
      name: 'Physical analysis',
    })
    expect(analysis).toBeEnabled()
    fireEvent.click(analysis)
    await vi.waitFor(() =>
      expect(view.resource.commands.sendSceneCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          cmd: expect.objectContaining({ type: 'volume' }),
        })
      )
    )
    expect(view.context.render).not.toHaveBeenCalled()
  } finally {
    view.dispose()
  }
})

it('reports source preparation separately while displayed geometry stays queryable', async () => {
  const view = modelingTestContext()
  try {
    view.viewState.value = {
      ...view.viewState.peek(),
      running: true,
      stale: true,
    }
    render(<KclScene context={view.context} />)
    const footer = await screen.findByRole('contentinfo', {
      name: 'Modeling view status',
    })
    expect(
      await within(footer).findByRole('status', { name: 'Preparing model' })
    ).toBeVisible()
    expect(
      await within(footer).findByRole('button', { name: 'Physical analysis' })
    ).toBeEnabled()
    expect(view.resource.runtime.executing.peek()).toBe(false)
  } finally {
    view.dispose()
  }
})

it.each(['Measure', 'Physical analysis'])(
  'opens %s in the view whose status control was clicked',
  async (name) => {
    const first = modelingTestContext()
    const second = modelingTestContext()
    try {
      const mounted = render(
        <>
          <KclScene context={first.context} />
          <KclScene context={second.context} />
        </>
      )
      const buttons = await screen.findAllByRole('button', {
        name,
      })
      fireEvent.click(buttons[0])
      const service = name === 'Measure' ? 'measurement' : 'physicalAnalysis'
      expect(first.context[service].isOpen.peek()).toBe(true)
      expect(second.context[service].isOpen.peek()).toBe(false)
      const panel =
        name === 'Measure'
          ? 'measurement-draggable-panel'
          : 'physical-analysis-draggable-panel'
      expect(
        await within(first.resource.element).findByTestId(panel)
      ).toBeVisible()
      expect(within(second.resource.element).queryByTestId(panel)).toBeNull()
      mounted.unmount()
    } finally {
      first.dispose()
      second.dispose()
    }
  }
)

it('enables file-unit changes only in a ready Modeling context and follows Sketch selection', async () => {
  const view = modelingTestContext()
  const modeling = view.context.interactions.active.peek()
  if (!modeling) throw new Error('Expected a ready Modeling context')
  const selected = signal<readonly ActiveSelectionItem[]>([
    { kind: 'sketch', sessionId: Symbol(), sketchId: 1, id: 2 },
  ])
  try {
    render(<KclScene context={view.context} />)
    const units = await screen.findByRole('button', { name: 'File units' })
    expect(units).toBeEnabled()
    act(() =>
      view.context.interactions.observe({
        id: 'kcl.sketch',
        selection: {
          items: selected,
          canClear: signal(true),
          clear: () => {
            selected.value = []
          },
        },
        defaultPlanes: signal({ xy: false, xz: false, yz: false }),
      })
    )
    expect(units).toBeDisabled()
    expect(screen.getByLabelText('Scene selection')).toHaveTextContent(
      '1 sketch entity selected'
    )
    fireEvent.click(screen.getByTestId('selection-status'))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Clear selection' })
    )
    expect(selected.peek()).toEqual([])
    await act(async () => view.context.interactions.observe(modeling, true))
    expect(screen.getByRole('button', { name: 'File units' })).toBeDisabled()
    await act(async () => view.context.interactions.observe(modeling))
    expect(view.context.interactions.busy.peek()).toBe(false)
    expect(view.context.interactions.active.peek()?.id).toBe('kcl.modeling')
    expect(screen.getByRole('button', { name: 'File units' })).toBeEnabled()
    await act(async () => view.context.interactions.observe(undefined))
    expect(screen.getByRole('button', { name: 'File units' })).toBeDisabled()
  } finally {
    view.dispose()
  }
})
