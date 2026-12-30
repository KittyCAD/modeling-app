import {
  AreaCaptureContext,
  type AreaCapture,
} from '@src/lib/workspaces/AreaCaptureContext'
import {
  AreaPortal,
  createAreaPlacement,
} from '@src/lib/workspaces/AreaPlacement'
import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, expect, it, vi } from 'vitest'
vi.mock('@src/clientSideScene/localRenderer/LocalWebGPUSceneView', () => ({
  LocalWebGPUSceneView: () => null,
}))
import { modelingStatusBarItems } from '@src/lib/kcl/modeling/ModelingStatusBar'
import { observedReferences } from '@src/lib/kcl/machine/picking'
import { KclScene } from '@src/lib/kcl/modeling/KclScene'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import { Themes } from '@src/lib/theme'
import { createContextualCommands } from '@src/lib/commands/contextual'
import {
  modelingBehaviorTestContext,
  modelingTestContext,
} from '@src/lib/kcl/modeling/testContext'
import type { ActiveSelectionItem } from '@src/lib/kcl/modeling/selection'
import type { ModelingStatusItem } from '@src/lib/kcl/registry/contract'
import type { LocalSceneMeasurementState } from '@src/lib/kcl/scene/localSceneMeasurements'
import type { ModelingCmd } from '@kittycad/lib'

beforeAll(async () => {
  // Keep the cold import of the real status controls outside DOM query timeouts.
  await import('@src/lib/kcl/modeling/statusItemViews')
})

it('gives each view a footer while only the primary Workspace scene offers palette commands', async () => {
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
    const bars = screen.getAllByRole('contentinfo', {
      name: 'Modeling view status',
    })
    expect(bars).toHaveLength(3)
    for (const bar of bars.slice(0, 2)) {
      expect(
        await within(bar).findByRole('button', { name: 'Measure' })
      ).toBeVisible()
      expect(
        within(bar).getByRole('button', { name: 'File units' })
      ).toBeVisible()
      expect(
        within(bar).getByRole('button', { name: 'Capture screenshot' })
      ).toBeVisible()
      expect(within(bar).getByTestId('selection-status')).toHaveTextContent(
        'No selection'
      )
      expect(within(bar).getByTestId('selection-filter-status')).toBeVisible()
      expect(within(bar).queryByTestId('engine-executing-status')).toBeNull()
    }
    expect(
      await within(bars[2]).findByTestId('engine-executing-status')
    ).toBeVisible()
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

it.each(['local', 'streamed'] as const)(
  'matches the Modeling header and footer to the %s viewer and restores it on unmount',
  async (presentation) => {
    const view = modelingTestContext(presentation)
    const settings = view.context.settings.current.peek()
    settings.app.theme.user = Themes.Light
    settings.modeling.viewportRendering.user = 'default'
    const header = document.createElement('header')
    const menu = document.createElement('div')
    header.append(menu)
    const mounted = render(
      <AreaMenuTarget.Provider value={menu}>
        <KclScene context={view.context} workspaceRole="primary" />
      </AreaMenuTarget.Provider>
    )
    const footer = screen.getByRole('contentinfo', {
      name: 'Modeling view status',
    })
    const streamed = presentation === 'streamed'
    try {
      expect(footer.style.backgroundColor).toBe(header.style.backgroundColor)
      expect(header.style.backgroundColor).toBe(
        streamed ? 'rgb(249, 249, 249)' : 'rgb(250, 250, 250)'
      )
      await act(async () => {
        settings.app.theme.user = Themes.Dark
      })
      expect(footer.style.backgroundColor).toBe(header.style.backgroundColor)
      expect(header.style.backgroundColor).toBe(
        streamed ? 'rgb(28, 28, 28)' : 'rgb(30, 30, 30)'
      )
      await act(async () => {
        settings.app.theme.user = Themes.Light
        settings.modeling.viewportRendering.user = 'retrocad'
      })
      expect(footer.style.backgroundColor).toBe(header.style.backgroundColor)
      expect(header.style.backgroundColor).toBe(
        streamed ? 'rgb(0, 0, 0)' : 'rgb(250, 250, 250)'
      )
      expect(header.style.backgroundImage).toBe('')
      expect(header.classList.contains('dark')).toBe(streamed)
      expect(footer.classList.contains('dark')).toBe(streamed)
    } finally {
      mounted.unmount()
      view.dispose()
    }
    expect(header.style.background).toBe('')
    expect(header.classList.contains('dark')).toBe(false)
  }
)

const interactivePreview = { preview: true, toolbar: 'collapsible' }

it('only mounts collapsible tools for an editable preview without exposing Design shortcuts', async () => {
  const view = modelingTestContext()
  const attachCommands = vi.fn(() => () => {})
  const offerCommandsInPalette = vi.fn(() => () => {})
  view.context.behavior.presentation = signal({
    Component: () => <div role="toolbar" aria-label="Modeling tools" />,
    pickingEnabled: signal(true),
    attachCommands,
    offerCommandsInPalette,
  })
  try {
    const scene = <KclScene context={view.context} workspaceRole="primary" />
    const { rerender } = render(
      <AreaPresentationContext.Provider value={{ config: interactivePreview }}>
        {scene}
      </AreaPresentationContext.Provider>
    )
    expect(screen.queryByRole('toolbar', { name: 'Modeling tools' })).toBeNull()
    await act(async () => {
      view.preview.value = true
    })
    expect(
      screen.getByRole('toolbar', { name: 'Modeling tools' })
    ).toBeVisible()
    expect(attachCommands).not.toHaveBeenCalled()
    expect(offerCommandsInPalette).not.toHaveBeenCalled()
    await act(async () => {
      view.editor.readOnly.value = true
    })
    expect(screen.queryByRole('toolbar', { name: 'Modeling tools' })).toBeNull()
    await act(async () => {
      view.preview.value = false
      view.editor.readOnly.value = false
    })
    rerender(
      <AreaPresentationContext.Provider value={{}}>
        {scene}
      </AreaPresentationContext.Provider>
    )
    expect(
      screen.getByRole('toolbar', { name: 'Modeling tools' })
    ).toBeVisible()
  } finally {
    view.dispose()
  }
})

it('keeps the collapsed pencil disabled during setup only on editable interactive previews', async () => {
  const view = modelingTestContext()
  view.preview.value = true
  const pencil = () => screen.queryByRole('button', { name: 'Show toolbar' })
  const scene = (interactive: boolean, projectReadOnly = false) => (
    <AreaPresentationContext.Provider
      value={{
        config: interactive ? interactivePreview : undefined,
        projectReadOnly,
      }}
    >
      <KclScene context={view.context} />
    </AreaPresentationContext.Provider>
  )
  try {
    const { rerender } = render(scene(true))
    expect(pencil()).toBeDisabled()
    await act(async () => {
      view.editor.readOnly.value = true
    })
    expect(pencil()).toBeNull()
    await act(async () => {
      view.editor.readOnly.value = false
    })
    expect(pencil()).toBeDisabled()
    rerender(scene(true, true))
    expect(pencil()).toBeNull()
    rerender(scene(false))
    expect(pencil()).toBeNull()
  } finally {
    view.dispose()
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

it('waits for the current local measurements before summarizing the selected body', async () => {
  const view = modelingTestContext('local')
  const model = view.resource.selection.model.peek()!
  const items = signal<readonly ActiveSelectionItem[]>([
    {
      kind: 'model',
      value: { model, reference: { type: 'solid3d', solid3d_id: 'body' } },
    },
  ])
  const localMeasurement = signal<LocalSceneMeasurementState | undefined>()
  view.context.session.resource.value = { ...view.resource, localMeasurement }
  const context = {
    ...view.context,
    selection: { ...view.context.selection, items },
  }
  try {
    const { MeasurementItem } = await import(
      '@src/lib/kcl/modeling/statusItemViews'
    )
    await act(async () => {
      render(<MeasurementItem context={context} />)
    })
    expect(view.resource.commands.sendSceneCommand).not.toHaveBeenCalled()

    const properties = {
      volume: { volume: 12 },
      surface_area: { surface_area: 24 },
      center_of_mass: { center_of_mass: { x: 0, y: 0, z: 0 } },
    }
    const sendModelingCommand = vi.fn(async ({ type }: ModelingCmd) => {
      if (
        type !== 'volume' &&
        type !== 'surface_area' &&
        type !== 'center_of_mass'
      ) {
        throw new Error(`Unexpected measurement command ${type}`)
      }
      return {
        resp: {
          type: 'modeling',
          data: { modeling_response: { type, data: properties[type] } },
        },
      }
    })
    await act(async () => {
      localMeasurement.value = {
        generation: view.resource.runtime.state.peek().engineSceneGeneration,
        status: 'ready',
        sendModelingCommand,
        hasBody: (id) => id === 'body',
      }
    })
    await screen.findByRole('button', { name: /Measure: 12/ })
    expect(sendModelingCommand).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'volume', entity_ids: ['body'] })
    )
    sendModelingCommand.mockClear()
    await act(async () => {
      items.value = [
        {
          kind: 'model',
          value: {
            model,
            reference: { type: 'solid3d', solid3d_id: 'removed-body' },
          },
        },
      ]
    })
    expect(screen.getByRole('button', { name: 'Measure' })).toBeVisible()
    expect(sendModelingCommand).not.toHaveBeenCalled()
    expect(view.resource.commands.sendSceneCommand).not.toHaveBeenCalled()
  } finally {
    view.dispose()
  }
})

it('updates the status-bar distance on disconnect and reconnect with the same selection', async () => {
  const view = modelingTestContext('local')
  const connected = signal(true)
  const model = view.resource.selection.model.peek()!
  const items = signal<readonly ActiveSelectionItem[]>(
    ['body-a', 'body-b'].map((id) => ({
      kind: 'model',
      value: { model, reference: { type: 'solid3d', solid3d_id: id } },
    }))
  )
  const localMeasurement = signal<LocalSceneMeasurementState | undefined>({
    generation: view.resource.runtime.state.peek().engineSceneGeneration,
    status: 'ready',
    sendModelingCommand: async (command) => {
      if (command.type !== 'entity_get_distance') {
        return new Error('Expected a distance request')
      }
      const distance = command.distance_type?.type === 'euclidean' ? 12 : 5
      return {
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: command.type,
              data: { min_distance: distance, max_distance: distance },
            },
          },
        },
      }
    },
  })
  view.context.session.resource.value = {
    ...view.resource,
    isConnected: () => connected.peek(),
    exactMeasurementAvailable: () => connected.value,
    localMeasurement,
  }
  const context = {
    ...view.context,
    selection: { ...view.context.selection, items },
  }
  try {
    const { MeasurementItem } = await import(
      '@src/lib/kcl/modeling/statusItemViews'
    )
    render(<MeasurementItem context={context} />)
    await screen.findByRole('button', { name: /Measure: 3D distance: 12 mm/ })

    act(() => {
      connected.value = false
    })
    await screen.findByRole('button', { name: /Measure: X distance: 5 mm/ })

    act(() => {
      connected.value = true
    })
    await screen.findByRole('button', { name: /Measure: 3D distance: 12 mm/ })
  } finally {
    view.dispose()
  }
})

it('keeps view-only controls out of both sides of the project bar', () => {
  const view = modelingTestContext()
  try {
    view.context.statusItems = signal<readonly ModelingStatusItem[]>([
      {
        id: 'standalone',
        side: 'end',
        workspace: 'hidden',
        order: 0,
        Component: () => null,
      },
    ])
    expect(modelingStatusBarItems(view.context, 'project')).toEqual({
      start: [],
      end: [],
    })
    expect(modelingStatusBarItems(view.context, 'area')).toEqual({
      start: [],
      end: [],
    })
    expect(modelingStatusBarItems(view.context).end).toMatchObject([
      { id: 'modeling:standalone' },
    ])
  } finally {
    view.dispose()
  }
})

it('shows elapsed time beside the file only in the project bar', async () => {
  const view = modelingTestContext()
  try {
    const items = modelingStatusBarItems(view.context, 'project')
    expect(items.end).toEqual([])
    expect(items.start.map((item) => item.id)).toEqual(['modeling:execution'])
    const area = modelingStatusBarItems(view.context, 'area')
    expect(area.start.map((item) => item.id)).toEqual([
      'modeling:screenshot',
      'modeling:measurement',
      'modeling:physical-analysis',
      'modeling:file-units',
      'modeling:experimental-features',
    ])
    expect(area.end.map((item) => item.id)).toEqual([
      'modeling:selection-filter',
      'modeling:selection',
    ])
    const execution = items.start.find(
      (item) => item.id === 'modeling:execution'
    )
    if (!execution || !('component' in execution))
      throw new Error('Missing project execution item')
    const Execution = execution.component
    render(<Execution />)
    const indicator = await screen.findByTestId('engine-executing-status')
    expect(indicator).toHaveTextContent('25 ms')
    act(() => {
      view.resource.runtime.executing.value = true
    })
    expect(indicator).not.toHaveTextContent('25 ms')
    expect(within(indicator).getByLabelText('loading')).toBeVisible()
    expect(
      modelingStatusBarItems(view.context).end.some(
        (item) => item.id === 'modeling:execution'
      )
    ).toBe(true)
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

it('measures the picked edge after the machine separates topology from the face reference', async () => {
  const view = modelingTestContext()
  const { resource, context } = view
  const owner = resource.selection.handoff()
  const send = resource.commands.sendSceneCommand
  send.mockImplementation(async (request) => {
    if (request.type !== 'modeling_cmd_req') return null
    const { cmd } = request
    if (cmd.type !== 'solid3d_get_edge_uuid' && cmd.type !== 'edge_get_length')
      return null
    return {
      success: true,
      resp: {
        type: 'modeling',
        data: {
          modeling_response:
            cmd.type === 'solid3d_get_edge_uuid'
              ? { type: cmd.type, data: { edge_id: 'picked-edge' } }
              : { type: cmd.type, data: { length: 42 } },
        },
      },
    }
  })
  const mounted = render(<KclScene workspaceRole="primary" context={context} />)
  try {
    fireEvent.click(await screen.findByRole('button', { name: 'Measure' }))
    act(() =>
      owner.observe(
        observedReferences({
          graphSelections: [
            {
              entityRef: {
                type: 'edge',
                side_faces: ['wall', 'cap'],
                index: 3,
              },
              engineTopologyFallback: { parentId: 'body', primitiveIndex: 0 },
            },
          ],
          otherSelections: [],
        }),
        ['edge']
      )
    )
    const panel = await within(resource.element).findByTestId(
      'measurement-draggable-panel'
    )
    expect(await within(panel).findByText('42')).toBeVisible()
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        cmd: {
          type: 'solid3d_get_edge_uuid',
          object_id: 'body',
          edge_index: 0,
        },
      })
    )
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        cmd: { type: 'edge_get_length', edge_id: 'picked-edge' },
      })
    )
  } finally {
    mounted.unmount()
    owner.release()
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
          <KclScene workspaceRole="primary" context={first.context} />
          <KclScene workspaceRole="additional" context={second.context} />
        </>
      )
      const buttons = await screen.findAllByRole('button', {
        name,
      })
      fireEvent.click(buttons[1])
      const service = name === 'Measure' ? 'measurement' : 'physicalAnalysis'
      expect(second.context[service].isOpen.peek()).toBe(true)
      expect(first.context[service].isOpen.peek()).toBe(false)
      const panel =
        name === 'Measure'
          ? 'measurement-draggable-panel'
          : 'physical-analysis-draggable-panel'
      expect(
        await within(second.resource.element).findByTestId(panel)
      ).toBeVisible()
      expect(within(first.resource.element).queryByTestId(panel)).toBeNull()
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

it('offers only the visible primary viewer and releases it on collapse or replacement', () => {
  const first = modelingTestContext()
  const second = modelingTestContext()
  const placement = createAreaPlacement()
  const current = signal<AreaCapture>()
  const source = (view: typeof first, visible = true) => (
    <AreaCaptureContext.Provider
      value={{ editorId: view.editor.id, source: current }}
    >
      <AreaPortal id="preview" placement={placement} visible={visible}>
        <KclScene context={first.context} workspaceRole="primary" />
        <KclScene context={second.context} workspaceRole="primary" />
      </AreaPortal>
    </AreaCaptureContext.Provider>
  )
  vi.spyOn(first.resource, 'captureScreenshot').mockReturnValue('first')
  vi.spyOn(second.resource, 'captureScreenshot').mockReturnValue('second')
  const mounted = render(source(first))
  try {
    expect(current.value?.capture()).toBe('first')
    const target = current.value?.target
    mounted.rerender(source(second))
    expect(current.value?.target).not.toBe(target)
    expect(current.value?.capture()).toBe('second')
    mounted.rerender(source(second, false))
    expect(current.value).toBeUndefined()
  } finally {
    mounted.unmount()
    first.dispose()
    second.dispose()
  }
})
