import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, expect, it, vi } from 'vitest'
vi.mock('@src/clientSideScene/localRenderer/LocalWebGPUSceneView', () => ({
  LocalWebGPUSceneView: () => null,
}))
import { KclScene } from '@src/lib/kcl/modeling/KclScene'
import { createContextualCommands } from '@src/lib/commands/contextual'
import {
  modelingBehaviorTestContext,
  modelingTestContext,
} from '@src/lib/kcl/modeling/testContext'
import type { ActiveSelectionItem } from '@src/lib/kcl/modeling/selection'
import type { ModelingStatusItem } from '@src/lib/kcl/registry/contract'

beforeAll(async () => {
  // Keep the cold import of the real status controls outside DOM query timeouts.
  await import('@src/lib/kcl/modeling/statusItemViews')
})

it('only offers palette commands from the primary Workspace scene and leaves standalone footers alone', () => {
  const paletteOpen = signal(false)
  const commands = createContextualCommands(paletteOpen)
  const scene = () => {
    const model = modelingTestContext()
    const { view } = modelingBehaviorTestContext(model.context)
    const source = commands.register({
      view,
      commands: signal([]),
      scopes: signal([]),
    })
    model.context.behavior.presentation = signal({
      Component: () => null,
      pickingEnabled: signal(true),
      offerCommandsInPalette: source.offerInPalette,
      attachCommands: () => () => {},
    })
    return { ...model, view }
  }
  const first = scene()
  const second = scene()
  const standalone = scene()
  const tree = (primary: typeof first.view) => (
    <>
      <KclScene
        workspaceRole={primary === first.view ? 'primary' : 'additional'}
        context={first.context}
      />
      <KclScene
        workspaceRole={primary === second.view ? 'primary' : 'additional'}
        context={second.context}
      />

      <KclScene instance={standalone.view} context={standalone.context} />
    </>
  )
  try {
    const mounted = render(tree(first.view))
    expect(commands.commandSource.peek()).toBeUndefined()
    paletteOpen.value = true
    expect(commands.commandSource.peek()?.view).toBe(first.view)
    expect(
      screen.getAllByRole('contentinfo', { name: 'Modeling view status' })
    ).toHaveLength(1)
    mounted.rerender(tree(second.view))
    expect(commands.commandSource.peek()?.view).toBe(second.view)
    mounted.unmount()
    expect(commands.commandSource.peek()).toBeUndefined()
  } finally {
    commands.dispose()
    first.dispose()
    second.dispose()
    standalone.dispose()
  }
})

it('keeps camera controls and geometry picking active in Home without offering editing shortcuts', async () => {
  const view = modelingTestContext()
  const attachCamera = vi.spyOn(view.context, 'attachCameraViewport')
  const attachCommands = vi.fn(() => () => {})
  const offerCommandsInPalette = vi.fn(() => () => {})
  view.context.behavior.presentation = signal({
    Component: () => null,
    pickingEnabled: signal(true),
    attachCommands,
    offerCommandsInPalette,
  })
  view.preview.value = true
  try {
    render(<KclScene context={view.context} workspaceRole="primary" />)
    expect(attachCamera).toHaveBeenCalledOnce()
    expect(attachCommands).not.toHaveBeenCalled()
    expect(offerCommandsInPalette).not.toHaveBeenCalled()
    await act(async () => {
      await view.resource.selection.pick({ clientX: 1, clientY: 0 })
    })
    expect(view.context.selection.items.value).toHaveLength(1)
    act(() => {
      view.preview.value = false
    })
    expect(attachCommands).toHaveBeenCalledOnce()
    expect(offerCommandsInPalette).toHaveBeenCalledOnce()
    expect(attachCamera).toHaveBeenCalledOnce()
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
      view.areaState.value = { ...view.areaState.peek(), stale: true }
    })
    expect(
      await within(bar).findByLabelText('Scene selection')
    ).toHaveTextContent('1 selected')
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

it('distinguishes an automatic B-rep fallback from an explicit mode and offers retry', async () => {
  const view = modelingTestContext()
  const preferred = signal<'implicit' | 'brep'>('implicit')
  const handedOff = signal(false)
  const switchTo = vi.fn()
  Object.assign(view.context, {
    geometryMode: {
      preferred,
      active: () => 'brep',
      hasNativeHandoff: () => handedOff.value,
      switchTo,
    },
  })
  try {
    view.resource.runtime.executing.value = false
    render(<KclScene context={view.context} />)
    const control = await screen.findByLabelText('Geometry execution mode')
    expect(control).toHaveDisplayValue('Implicit')
    expect(control).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'B-rep (fallback)' }))
    expect(switchTo).toHaveBeenCalledWith('implicit')
    await act(async () => {
      handedOff.value = true
    })
    expect(control).toHaveDisplayValue('Implicit')
    expect(
      screen.getByRole('button', { name: 'B-rep (handoff)' })
    ).toBeVisible()
    fireEvent.change(control, { target: { value: 'brep' } })
    expect(switchTo).toHaveBeenLastCalledWith('brep')
    await act(async () => {
      preferred.value = 'brep'
      handedOff.value = false
      view.areaState.value = { ...view.areaState.value, running: true }
    })
    expect(control).toHaveDisplayValue('B-rep')
    expect(control).toBeDisabled()
  } finally {
    view.dispose()
  }
})

it('shows the active mesh pass in the footer until presentation finishes', async () => {
  const view = modelingTestContext()
  const meshPass = signal<number | null>(null)
  Object.assign(view.resource, { localHost: { meshPass } })
  try {
    render(<KclScene context={view.context} />)
    const footer = within(
      await screen.findByRole('contentinfo', { name: 'Modeling view status' })
    )
    await footer.findByTestId('engine-executing-status')
    for (const pass of [32, 64, 256]) {
      await act(async () => {
        meshPass.value = pass
      })
      const status = footer.getByTestId('implicit-meshing-status')
      expect(status).toHaveTextContent(`Meshing · ${pass}`)
      expect(within(status).getByLabelText('loading')).toBeVisible()
    }
    await act(async () => {
      meshPass.value = null
    })
    expect(footer.queryByTestId('implicit-meshing-status')).toBeNull()
    expect(footer.getByTestId('engine-executing-status')).toBeVisible()
  } finally {
    view.dispose()
  }
})

it('shows the engine spinner only during native execution', async () => {
  const view = modelingTestContext()
  try {
    view.areaState.value = {
      ...view.areaState.peek(),
      running: true,
      stale: true,
    }
    render(<KclScene context={view.context} />)
    const footer = await screen.findByRole('contentinfo', {
      name: 'Modeling view status',
    })
    const indicator = await within(footer).findByTestId(
      'engine-executing-status'
    )
    expect(within(indicator).getByLabelText('checkmark')).toBeVisible()
    expect(
      await within(footer).findByRole('button', { name: 'Physical analysis' })
    ).toBeEnabled()
    await act(async () => {
      view.resource.runtime.executing.value = true
    })
    expect(within(indicator).getByLabelText('loading')).toBeVisible()
    await act(async () => {
      view.resource.runtime.executing.value = false
    })
    expect(within(indicator).getByLabelText('checkmark')).toBeVisible()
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

it('labels first frame by the execution that drew it and resets for a new run', async () => {
  const view = modelingTestContext()
  const firstFrame = signal<
    import('@src/clientSideScene/localRenderer/host').FirstFrameTiming | null
  >(null)
  Object.assign(view.resource, { localHost: { firstFrame } })
  try {
    render(<KclScene context={view.context} />)
    await act(async () => {
      firstFrame.value = { mode: 'implicit', started: performance.now() }
    })
    const timer = await screen.findByTestId('first-frame-time')
    expect(timer).toHaveTextContent('Implicit · Rendering')
    await act(async () => {
      firstFrame.value = {
        mode: 'implicit',
        started: performance.now(),
        elapsedMs: 1234,
        meshRefinements: [
          { detail: 64, elapsedMs: 1410 },
          { detail: 256, elapsedMs: 1910 },
        ],
        nativeHandoffMs: null,
      }
    })
    expect(timer).toHaveTextContent('Implicit · First frame 1.23 s')
    expect(
      screen.getByText('64-cell mesh').nextElementSibling
    ).toHaveTextContent('1.41 s')
    expect(
      screen.getByText('256-cell mesh').nextElementSibling
    ).toHaveTextContent('1.91 s')
    expect(screen.getByTestId('native-handoff-time')).toHaveTextContent(
      'Waiting for B-rep'
    )
    expect(
      screen.getByLabelText('B-rep handoff in progress')
    ).toBeInTheDocument()
    await act(async () => {
      const run = firstFrame.peek()
      if (run) firstFrame.value = { ...run, nativeHandoffMs: 2780 }
    })
    expect(timer).toHaveTextContent('Implicit · First frame 1.23 s')
    expect(screen.getByTestId('native-handoff-time')).toHaveTextContent(
      'B-rep handoff 2.78 s'
    )
    expect(screen.queryByLabelText('B-rep handoff in progress')).toBeNull()
    expect(
      screen.getByText('B-rep handoff').nextElementSibling
    ).toHaveTextContent('2.78 s')
    await act(async () => {
      firstFrame.value = { mode: 'brep', started: performance.now() }
    })
    expect(timer).toHaveTextContent('B-rep · Rendering')
    expect(screen.queryByTestId('native-handoff-time')).toBeNull()
    expect(screen.queryByText('64-cell mesh')).toBeNull()
    await act(async () => {
      firstFrame.value = {
        mode: 'brep',
        started: 20,
        partialMs: 520,
        elapsedMs: 5480,
      }
    })
    expect(timer).toHaveTextContent(
      'B-rep · Partial 0.52 s · First frame 5.48 s'
    )
    await act(async () => {
      firstFrame.value = null
    })
    expect(screen.queryByTestId('first-frame-time')).toBeNull()
  } finally {
    view.dispose()
  }
})
