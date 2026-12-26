import type { ModelingCmd } from '@kittycad/lib'
import type { Selections } from '@src/machines/modelingSharedTypes'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

const useModelingContext = vi.hoisted(() => vi.fn())
vi.mock('@src/hooks/useModelingContext', () => ({ useModelingContext }))
vi.mock('@kittycad/ui-components', () => ({
  CopyTextButton: ({
    children,
    textToCopy,
    title,
  }: {
    children: React.ReactNode
    textToCopy: string
    title: string
  }) => (
    <button
      type="button"
      title={title}
      onClick={() => void navigator.clipboard.writeText(textToCopy)}
    >
      {children}
    </button>
  ),
  Draggable: ({
    children,
    Handle,
  }: {
    children: React.ReactNode
    Handle: React.ReactNode
  }) => (
    <div>
      {Handle}
      {children}
    </div>
  ),
}))

import {
  MeasurementStatusBarItem,
  MeasurementTool,
} from '@src/registry/extensions/engineScene/MeasurementTool'
import { measurementToolService } from '@src/registry/extensions/engineScene/measurementToolService'

import {
  MeasurementStatusBarItemView,
  MeasurementToolView,
} from './MeasurementToolView'
import {
  PhysicalAnalysisStatusBarItemView,
  PhysicalAnalysisToolView,
} from './physicalAnalysis/PhysicalAnalysisToolView'
import { createMeasurementToolService } from './measurementToolService'
import { createPhysicalAnalysisService } from './physicalAnalysis/physicalAnalysisService'
import type { SceneToolsHost } from './sceneToolsHost'

function response(type: string, data: unknown) {
  return {
    resp: { type: 'modeling', data: { modeling_response: { type, data } } },
  }
}
function setup(count: number, failSecond = false) {
  const selected: Selections = {
    graphSelections: Array.from({ length: count }, (_, index) => ({
      entityRef: { type: 'edge', side_faces: [`face-${index}`], index: 3 },
      engineTopologyFallback: {
        parentId: 'pump-body',
        primitiveIndex: index + 10,
      },
    })),
    otherSelections: [],
  }
  const commands: ModelingCmd[] = []
  const sendSceneCommand = ({ cmd }: { cmd: ModelingCmd }) => {
    commands.push(cmd)
    if (cmd.type === 'solid3d_get_edge_uuid') {
      if (failSecond && cmd.edge_index === 11)
        return Promise.resolve(
          new Error('Selected edge could not be resolved.')
        )
      return Promise.resolve(
        response(cmd.type, { edge_id: `edge-${cmd.edge_index}` })
      )
    }
    if (cmd.type === 'edge_get_length')
      return Promise.resolve(response(cmd.type, { length: 42 }))
    if (cmd.type === 'entity_get_distance')
      return Promise.resolve(
        response(cmd.type, { min_distance: 5, max_distance: 5 })
      )
    return Promise.resolve(new Error('Unexpected command'))
  }
  useModelingContext.mockReturnValue({
    state: {
      matches: (value: string) => value === 'idle',
      context: {
        engineCommandManager: { sendSceneCommand },
        kclManager: {
          artifactGraph: new Map(),
          fileSettings: { defaultLengthUnit: 'mm' },
        },
        selectionRanges: selected,
        store: {},
      },
    },
  })
  return commands
}

beforeEach(() => {
  measurementToolService.close()
  measurementToolService.lastDistanceMode.value = null
})

describe('Face API measurement wiring', () => {
  it.each(
    [MeasurementTool, MeasurementStatusBarItem].map((Component) => ({
      Component,
      name: Component.name,
    }))
  )(
    'resolves a reference-only edge before measuring its length ($name)',
    async ({ Component }) => {
      const commands = setup(1)
      render(<Component />)
      if (Component === MeasurementTool) await screen.findByText('42')
      else await screen.findByRole('button', { name: /Measure:.*42/ })
      expect(commands).toEqual([
        {
          type: 'solid3d_get_edge_uuid',
          object_id: 'pump-body',
          edge_index: 10,
        },
        { type: 'edge_get_length', edge_id: 'edge-10' },
      ])
    }
  )

  it('resolves two edges and measures supported axis distance', async () => {
    const commands = setup(2)
    render(<MeasurementTool />)
    await screen.findByText('5')
    expect(commands).toEqual([
      { type: 'solid3d_get_edge_uuid', object_id: 'pump-body', edge_index: 10 },
      { type: 'solid3d_get_edge_uuid', object_id: 'pump-body', edge_index: 11 },
      {
        type: 'entity_get_distance',
        entity_id1: 'edge-10',
        entity_id2: 'edge-11',
        distance_type: { type: 'on_axis', axis: 'x' },
      },
    ])
  })

  it('shows a resolution failure without measuring the remaining edge', async () => {
    const commands = setup(2, true)
    render(<MeasurementTool />)
    await screen.findByText('Selected edge could not be resolved.')
    await waitFor(() => expect(commands).toHaveLength(2))
    expect(commands.every((cmd) => cmd.type === 'solid3d_get_edge_uuid')).toBe(
      true
    )
    expect(screen.queryByText('No selection.')).not.toBeInTheDocument()
  })
})

it.each(['mounted', 'replaced'])(
  'opens Measure in the stream %s after the status control rendered',
  async (lifecycle) => {
    setup(0)
    const original = document.createElement('div')
    original.id = 'stream'
    if (lifecycle === 'replaced') document.body.append(original)
    onTestFinished(() => original.remove())
    await act(async () => {
      render(<MeasurementStatusBarItem />)
    })

    original.remove()
    const stream = document.createElement('div')
    stream.id = 'stream'
    document.body.append(stream)
    onTestFinished(() => stream.remove())
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }))

    const close = await within(stream).findByRole('button', { name: /Close/ })
    expect(await within(stream).findByText('No selection.')).toBeVisible()
    fireEvent.click(close)
    expect(
      within(stream).queryByRole('button', { name: /Close/ })
    ).not.toBeInTheDocument()
  }
)

it.each([
  {
    View: MeasurementStatusBarItemView,
    name: 'Measure',
    service: 'measurement' as const,
  },
  {
    View: PhysicalAnalysisStatusBarItemView,
    name: 'Physical analysis',
    service: 'physicalAnalysis' as const,
  },
])(
  'opens and closes $name in only its supplied scene',
  async ({ View, name, service }) => {
    const containers = [
      document.createElement('div'),
      document.createElement('div'),
    ]
    for (const container of containers) document.body.append(container)
    onTestFinished(() => containers.forEach((container) => container.remove()))
    const hosts: SceneToolsHost[] = containers.map((container, index) => ({
      selections: { graphSelections: [], otherSelections: [] },
      artifactGraph: new Map(),
      idle: false,
      executing: false,
      unit: 'mm',
      executionKey: `scene-${index}`,
      sendModelingCommand: vi.fn(
        async () => new Error('Inactive scenes cannot execute')
      ),
      container,
      measurement: createMeasurementToolService(),
      physicalAnalysis: createPhysicalAnalysisService(),
    }))
    render(
      <>
        <View host={hosts[0]} />
        <View host={hosts[1]} />
      </>
    )

    fireEvent.click(screen.getAllByRole('button', { name })[1])
    const close = await within(containers[1]).findByRole('button', {
      name: /Close/,
    })
    expect(
      within(containers[0]).queryByRole('button', { name: /Close/ })
    ).not.toBeInTheDocument()
    expect(hosts[0][service].isOpen.value).toBe(false)
    expect(hosts[1][service].isOpen.value).toBe(true)

    fireEvent.click(close)
    expect(
      within(containers[1]).queryByRole('button', { name: /Close/ })
    ).not.toBeInTheDocument()
    expect(hosts[1][service].isOpen.value).toBe(false)
  }
)

it('refreshes open physical analysis when the visible bodies change', async () => {
  let visibleVolume = 37
  const sendModelingCommand = vi.fn(async (command: ModelingCmd) => {
    if (
      command.type !== 'volume' &&
      command.type !== 'surface_area' &&
      command.type !== 'center_of_mass' &&
      command.type !== 'mass'
    ) {
      throw new Error('Unexpected physical analysis command')
    }
    switch (command.type) {
      case 'volume':
        return response(command.type, { volume: visibleVolume })
      case 'surface_area':
        return response(command.type, { surface_area: 1 })
      case 'center_of_mass':
        return response(command.type, {
          center_of_mass: { x: 0, y: 0, z: 0 },
        })
      case 'mass':
        return response(command.type, { mass: 1 })
    }
  })
  const host: SceneToolsHost = {
    selections: { graphSelections: [], otherSelections: [] },
    artifactGraph: new Map(),
    idle: true,
    executing: false,
    unit: 'mm',
    executionKey: 'same-execution',
    sendModelingCommand,
    container: null,
    measurement: createMeasurementToolService(),
    physicalAnalysis: createPhysicalAnalysisService(),
  }

  const { rerender } = render(<PhysicalAnalysisToolView host={host} />)
  expect(await screen.findByText('37')).toBeVisible()

  visibleVolume = 15
  rerender(
    <PhysicalAnalysisToolView host={{ ...host, visibilityRevision: 1 }} />
  )
  expect(await screen.findByText('15')).toBeVisible()
  expect(screen.queryByText('37')).not.toBeInTheDocument()
})

it.each([true, false])(
  'marks approximate edge length in the status bar and clipboard (approximate %s)',
  async (approximate) => {
    const host: SceneToolsHost = {
      selections: {
        graphSelections: [
          { entityRef: { type: 'solid2d_edge', edge_id: 'edge' } },
        ],
        otherSelections: [],
      },
      artifactGraph: new Map(),
      idle: true,
      executing: false,
      unit: 'mm',
      executionKey: 'test',
      localMeasurements: true,
      liveExactMeasurement: true,
      sendModelingCommand: async () =>
        response('edge_get_length', { length: 42, approximate }),
      container: null,
      measurement: createMeasurementToolService(),
      physicalAnalysis: createPhysicalAnalysisService(),
    }
    render(<MeasurementStatusBarItemView host={host} />)
    const button = await screen.findByRole('button', { name: /Measure:.*42/ })
    expect(button.textContent?.includes('≈')).toBe(approximate)

    const writeText = vi.fn().mockResolvedValue(undefined)
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    onTestFinished(() => {
      if (clipboard) {
        Object.defineProperty(navigator, 'clipboard', clipboard)
      } else {
        Reflect.deleteProperty(navigator, 'clipboard')
      }
    })
    render(<MeasurementToolView host={host} />)
    fireEvent.click(await screen.findByTitle('Copy measurement'))
    expect(writeText).toHaveBeenCalledWith(
      approximate ? 'Length: ≈ 42 mm' : 'Length: 42 mm'
    )
  }
)
