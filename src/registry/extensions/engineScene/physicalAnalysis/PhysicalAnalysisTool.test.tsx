import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

// CopyTextButton reaches for the clipboard API, which happy-dom does not
// provide; the wrapper is irrelevant to the engine wiring under test.
vi.mock('@kittycad/ui-components', () => ({
  CopyTextButton: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  Draggable: ({
    children,
    Handle,
    style,
    'data-testid': testId,
  }: {
    children: React.ReactNode
    Handle: React.ReactNode
    style?: React.CSSProperties
    'data-testid'?: string
  }) => (
    <div style={style} data-testid={testId}>
      {Handle}
      {children}
    </div>
  ),
}))

import type { SceneToolsHost } from '../sceneToolsHost'
import { createMeasurementToolService } from '../measurementToolService'
import {
  PhysicalAnalysisDraggablePanelView as PhysicalAnalysisDraggablePanel,
  PhysicalAnalysisToolView as PhysicalAnalysisTool,
  PhysicalAnalysisStatusBarItemView as PhysicalAnalysisStatusBarItem,
} from './PhysicalAnalysisToolView'
import { createPhysicalAnalysisService } from './physicalAnalysisService'

const measurementToolService = createMeasurementToolService()
const physicalAnalysisService = createPhysicalAnalysisService()
type SceneCommand = { cmd: Record<string, unknown> }

function modelingResponse(type: string, data: unknown) {
  return {
    resp: { type: 'modeling', data: { modeling_response: { type, data } } },
  }
}

function setupAnalysis(defaultLengthUnit: SceneToolsHost['unit']) {
  const sentCommands: Record<string, unknown>[] = []
  const sendSceneCommand = vi.fn((request: SceneCommand) => {
    const cmd = request.cmd
    sentCommands.push(cmd)
    switch (cmd.type) {
      case 'volume':
        return Promise.resolve(modelingResponse('volume', { volume: 1000 }))
      case 'surface_area':
        return Promise.resolve(
          modelingResponse('surface_area', { surface_area: 600 })
        )
      case 'center_of_mass':
        return Promise.resolve(
          modelingResponse('center_of_mass', {
            center_of_mass: { x: 1, y: 2, z: 3 },
          })
        )
      case 'mass':
        return Promise.resolve(modelingResponse('mass', { mass: 7.85 }))
      default:
        return Promise.resolve(null)
    }
  })

  const host: SceneToolsHost = {
    selections: { graphSelections: [], otherSelections: [] },
    artifactGraph: new Map(),
    idle: true,
    executing: false,
    unit: defaultLengthUnit,
    executionKey: 'test',
    sendModelingCommand: (cmd) => sendSceneCommand({ cmd }),
    get container() {
      return document.getElementById('stream')
    },
    measurement: measurementToolService,
    physicalAnalysis: physicalAnalysisService,
  }

  return { host, sentCommands, sendSceneCommand }
}

function setupDeferredAnalysis(defaultLengthUnit: SceneToolsHost['unit']) {
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })

  const sendSceneCommand = vi.fn((request: SceneCommand) => {
    const cmd = request.cmd
    return gate.then(() => {
      switch (cmd.type) {
        case 'volume':
          return modelingResponse('volume', { volume: 1000 })
        case 'surface_area':
          return modelingResponse('surface_area', { surface_area: 600 })
        case 'center_of_mass':
          return modelingResponse('center_of_mass', {
            center_of_mass: { x: 1, y: 2, z: 3 },
          })
        default:
          return modelingResponse('mass', { mass: 7.85 })
      }
    })
  })

  const host: SceneToolsHost = {
    selections: { graphSelections: [], otherSelections: [] },
    artifactGraph: new Map(),
    idle: true,
    executing: false,
    unit: defaultLengthUnit,
    executionKey: 'test',
    sendModelingCommand: (cmd) => sendSceneCommand({ cmd }),
    get container() {
      return document.getElementById('stream')
    },
    measurement: measurementToolService,
    physicalAnalysis: physicalAnalysisService,
  }

  return { host, release: () => release?.() }
}

describe('physical analysis tool', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    globalThis.localStorage.clear()
    physicalAnalysisService.reloadPreferences()
    physicalAnalysisService.close()
    measurementToolService.close()
  })

  it('seeds the unit dropdowns from the file length unit', async () => {
    const { host } = setupAnalysis('in')
    render(<PhysicalAnalysisTool host={host} />)

    expect(screen.getByTestId('physical-analysis-length-unit')).toHaveValue(
      'in'
    )
    expect(screen.getByTestId('physical-analysis-area-unit')).toHaveValue('in2')
    expect(screen.getByTestId('physical-analysis-volume-unit')).toHaveValue(
      'in3'
    )
    // Imperial length units seed the imperial mass and density units too.
    expect(screen.getByTestId('physical-analysis-mass-unit')).toHaveValue('lb')
    expect(screen.getByTestId('physical-analysis-density-unit')).toHaveValue(
      'lb:ft3'
    )
    expect(screen.getByTestId('physical-analysis-density')).toHaveValue(490)
  })

  it('analyzes the whole scene and renders every quantity', async () => {
    const { host, sentCommands } = setupAnalysis('mm')
    render(<PhysicalAnalysisTool host={host} />)

    await waitFor(() => {
      expect(sentCommands).toHaveLength(4)
    })

    // An empty entity_ids array is what tells the engine to use the whole
    // default scene rather than the current selection.
    for (const cmd of sentCommands) {
      expect(cmd.entity_ids).toEqual([])
    }

    expect(sentCommands).toEqual(
      expect.arrayContaining([
        { type: 'volume', entity_ids: [], output_unit: 'mm3' },
        { type: 'surface_area', entity_ids: [], output_unit: 'mm2' },
        { type: 'center_of_mass', entity_ids: [], output_unit: 'mm' },
        {
          type: 'mass',
          entity_ids: [],
          output_unit: 'g',
          material_density: 7850,
          material_density_unit: 'kg:m3',
        },
      ])
    )

    // Assert on the rendered values; the quantity names also appear as
    // dropdown labels, so they are not unique queries.
    await waitFor(() => {
      expect(screen.getByText('1,000')).toBeInTheDocument()
    })
    expect(screen.getByText('600')).toBeInTheDocument()
    expect(screen.getByText('7.85')).toBeInTheDocument()
    expect(screen.getByText('1, 2, 3')).toBeInTheDocument()

    // Units render as superscripts, not as a trailing ASCII 2 or 3.
    // Once in the unit dropdown, once against the result value.
    expect(screen.getAllByText('mm\u00b3')).toHaveLength(2)
    expect(screen.getAllByText('mm\u00b2')).toHaveLength(2)
    expect(screen.queryByText('mm3')).not.toBeInTheDocument()
    expect(screen.queryByText('mm2')).not.toBeInTheDocument()
  })

  it('uses persisted units in preference to the file length unit', async () => {
    physicalAnalysisService.setPreference('volumeUnit', 'l')
    physicalAnalysisService.setPreference('massUnit', 'kg')
    const { host, sentCommands } = setupAnalysis('mm')

    render(<PhysicalAnalysisTool host={host} />)

    await waitFor(() => {
      expect(sentCommands).toHaveLength(4)
    })

    expect(sentCommands).toEqual(
      expect.arrayContaining([
        { type: 'volume', entity_ids: [], output_unit: 'l' },
        // Untouched dropdowns still follow the file's unit.
        { type: 'surface_area', entity_ids: [], output_unit: 'mm2' },
      ])
    )
    expect(screen.getByTestId('physical-analysis-mass-unit')).toHaveValue('kg')
    expect(screen.getByTestId('physical-analysis-area-unit')).toHaveValue('mm2')
  })

  it('clears stale values and shows analyzing when a unit changes', async () => {
    const first = setupDeferredAnalysis('mm')
    const { rerender } = render(<PhysicalAnalysisTool host={first.host} />)

    expect(screen.getByText('Analyzing...')).toBeInTheDocument()
    first.release()
    await waitFor(() => {
      expect(screen.getByText('1,000')).toBeInTheDocument()
    })
    expect(screen.queryByText('Analyzing...')).not.toBeInTheDocument()

    // Swap the volume unit; the old numbers no longer match the controls.
    const second = setupDeferredAnalysis('mm')
    rerender(<PhysicalAnalysisTool host={second.host} />)
    fireEvent.change(screen.getByTestId('physical-analysis-volume-unit'), {
      target: { value: 'l' },
    })

    await waitFor(() => {
      expect(screen.getByText('Analyzing...')).toBeInTheDocument()
    })
    expect(screen.queryByText('1,000')).not.toBeInTheDocument()

    second.release()
    await waitFor(() => {
      expect(screen.getByText('1,000')).toBeInTheDocument()
    })
  })

  it('surfaces an engine error instead of results', async () => {
    const { host } = setupAnalysis('mm')
    host.sendModelingCommand = vi.fn(() =>
      Promise.resolve([{ errors: [{ message: 'No solids in the scene' }] }])
    )

    render(<PhysicalAnalysisTool host={host} />)

    await waitFor(() => {
      expect(screen.getByText('No solids in the scene')).toBeInTheDocument()
    })
    expect(screen.queryByText('1,000')).not.toBeInTheDocument()
    expect(screen.queryByText('7.85')).not.toBeInTheDocument()
  })

  it('only offsets the panel when the measurement panel is open', () => {
    const { host } = setupAnalysis('mm')
    physicalAnalysisService.open()
    const containerRef = { current: document.createElement('div') }
    const { rerender } = render(
      <PhysicalAnalysisDraggablePanel
        host={host}
        containerRef={containerRef}
        top={8}
      />
    )

    expect(screen.getByTestId('physical-analysis-draggable-panel')).toHaveStyle(
      { left: '8px' }
    )

    measurementToolService.open()
    rerender(
      <PhysicalAnalysisDraggablePanel
        host={host}
        containerRef={containerRef}
        top={8}
      />
    )

    expect(screen.getByTestId('physical-analysis-draggable-panel')).toHaveStyle(
      { left: '344px' }
    )
  })

  it.each(['mounted', 'replaced'])(
    'opens Physical analysis in the stream %s after the status control rendered',
    async (lifecycle) => {
      const { host } = setupAnalysis('mm')
      physicalAnalysisService.close()
      const original = document.createElement('div')
      original.id = 'stream'
      if (lifecycle === 'replaced') document.body.append(original)
      onTestFinished(() => original.remove())
      render(<PhysicalAnalysisStatusBarItem host={host} />)

      original.remove()
      const stream = document.createElement('div')
      stream.id = 'stream'
      document.body.append(stream)
      onTestFinished(() => stream.remove())
      fireEvent.click(screen.getByRole('button', { name: 'Physical analysis' }))

      const close = await within(stream).findByRole('button', { name: /Close/ })
      expect(await within(stream).findByText('1,000')).toBeVisible()
      fireEvent.click(close)
      expect(
        within(stream).queryByRole('button', { name: /Close/ })
      ).not.toBeInTheDocument()
    }
  )
})
