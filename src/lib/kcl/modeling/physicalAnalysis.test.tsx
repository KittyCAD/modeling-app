import type { ModelingCmd, OkModelingCmdResponse } from '@kittycad/lib'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished } from 'vitest'
import { PhysicalAnalysisItem } from '@src/lib/kcl/modeling/statusItemViews'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'

function measure(cmd: ModelingCmd): OkModelingCmdResponse {
  if (cmd.type === 'volume')
    return {
      type: cmd.type,
      data: { output_unit: cmd.output_unit, volume: 1000 },
    }
  if (cmd.type === 'surface_area')
    return {
      type: cmd.type,
      data: { output_unit: cmd.output_unit, surface_area: 600 },
    }
  if (cmd.type === 'center_of_mass')
    return {
      type: cmd.type,
      data: {
        output_unit: cmd.output_unit,
        center_of_mass: { x: 5, y: 5, z: 5 },
      },
    }
  if (cmd.type === 'mass')
    return {
      type: cmd.type,
      data: { output_unit: cmd.output_unit, mass: cmd.material_density / 1000 },
    }
  throw new Error('Expected an analysis command')
}

function setup() {
  globalThis.localStorage.clear()
  const view = modelingTestContext()
  onTestFinished(view.dispose)
  const send = view.resource.commands.sendSceneCommand
  send.mockImplementation(async (request) => {
    if (request.type !== 'modeling_cmd_req') return null
    return {
      success: true,
      resp: {
        type: 'modeling',
        data: { modeling_response: measure(request.cmd) },
      },
    }
  })
  const item = () => <PhysicalAnalysisItem context={view.context} />
  const { rerender, unmount } = render(item())
  const panel = within(view.resource.element)
  return {
    ...view,
    send,
    panel,
    unmount,
    rerender: () => rerender(item()),
    open: () => act(() => view.context.physicalAnalysis.open()),
    density: (value: string) =>
      fireEvent.change(panel.getByTestId('physical-analysis-density'), {
        target: { value },
      }),
  }
}

it('rescales the measured mass across rerenders but remeasures changed geometry and units', async () => {
  const view = setup()
  view.open()
  await view.panel.findByText('7.85')
  view.rerender()
  view.density('2000')
  await view.panel.findByText('2')
  expect(view.send).toHaveBeenCalledTimes(4)
  act(() => {
    view.activeNamedView.value = { name: 'Other body', moduleKey: 'Main' }
  })
  await waitFor(() => expect(view.send).toHaveBeenCalledTimes(8))
  act(() =>
    view.resource.selection.setModel({
      sceneId: Symbol(),
      executionId: Symbol(),
    })
  )
  await waitFor(() => expect(view.send).toHaveBeenCalledTimes(12))
  fireEvent.change(view.panel.getByTestId('physical-analysis-area-unit'), {
    target: { value: 'cm2' },
  })
  await waitFor(() => expect(view.send).toHaveBeenCalledTimes(16))
})

it('drains all queries after a rejection and runs only the latest pending density', async () => {
  const view = setup()
  const gate = Promise.withResolvers<null>()
  view.send
    .mockRejectedValueOnce(new Error('No solid'))
    .mockReturnValueOnce(gate.promise)
  view.open()
  await waitFor(() => expect(view.send).toHaveBeenCalledTimes(4))
  await act(async () => {
    view.density('1000')
  })
  await act(async () => {
    view.density('3000')
  })
  expect(view.context.physicalAnalysis.preferences.peek().materialDensity).toBe(
    3000
  )
  expect(view.send).toHaveBeenCalledTimes(4)
  gate.resolve(null)
  await view.panel.findByText('3')
  expect(view.send).toHaveBeenCalledTimes(8)
})

it('drops queued measurements when the panel closes', async () => {
  const view = setup()
  const gate = Promise.withResolvers<null>()
  view.send.mockReturnValueOnce(gate.promise)
  view.open()
  await waitFor(() => expect(view.send).toHaveBeenCalledTimes(4))
  view.density('1000')
  view.unmount()
  await act(async () => gate.resolve(null))
  expect(view.send).toHaveBeenCalledTimes(4)
})
