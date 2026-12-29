import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useRef } from 'react'
import { expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/components/gizmo/AxisGizmoView', () => ({
  AxisGizmoView: () => null,
}))
vi.mock('@src/components/gizmo/CubeGizmoView', () => ({
  CubeGizmoView: () => <div aria-label="View orientation gizmo" />,
}))

import { CameraControls } from '@src/clientSideScene/CameraControls'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type { ModelingSelectionActions } from '@src/lib/kcl/modeling/behavior'
import { KclViewControls } from '@src/lib/kcl/modeling/KclViewControls'
import {
  createTestKclScene,
  createTestSettings,
} from '@src/lib/kcl/testFixtures'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import { Themes } from '@src/lib/theme'

function setup(id: string, presentation: 'local' | 'streamed' = 'streamed') {
  const settings = createTestSettings()
  const manager = new ConnectionManager({ settingsActor: settings.actor })
  const camera = new CameraControls(
    document.createElement('canvas'),
    manager,
    () => settings.current.peek()
  )
  camera.localCameraMode = presentation === 'local'
  const axis = vi.spyOn(camera, 'updateCameraToAxis').mockResolvedValue()
  const zoom = vi.spyOn(camera, 'zoomToFit').mockResolvedValue()
  const center = vi.spyOn(camera, 'centerOnSelection').mockResolvedValue()
  const reset = vi.fn(async () => {})
  const selection = createSceneSelection(
    {
      pick: async () => ({
        reference: { type: 'region', region_id: 'profile' },
      }),
      present: async () => {},
    },
    ['region']
  )
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  onTestFinished(() => {
    camera.dispose()
    selection.dispose()
  })
  const resource = createTestKclScene(presentation, {
    selection,
    viewControls: {
      id,
      sceneInfra: { camControls: camera },
      theme: signal<Themes.Light | Themes.Dark>(Themes.Light),
      gizmoType: signal<'axis' | 'cube'>('cube'),
      reset,
      toggleGizmo: () => {},
    },
  })
  return { resource, camera, axis, zoom, center, reset }
}
function View({
  resource,
  settings = createTestSettings(),
  sketching = false,
  id,
  selectionActions,
}: {
  settings?: ReturnType<typeof createTestSettings>
  sketching?: boolean
  resource: KclSceneResource
  id: string
  selectionActions?: ModelingSelectionActions
}) {
  const target = useRef<HTMLDivElement>(null)
  return (
    <div ref={target} data-testid={id}>
      <KclViewControls
        settings={settings}
        sketching={sketching}
        resource={resource}
        target={target}
        selectionActions={selectionActions}
      />
    </div>
  )
}

it('opens the shared camera menu on a right click, but not after an orbit drag', async () => {
  const { resource, camera, axis, center } = setup('one')
  render(<View resource={resource} id="one" />)
  const viewport = screen.getByTestId('one')
  expect(await screen.findByLabelText('View orientation gizmo')).toBeVisible()
  camera.wasDragging = true
  fireEvent.mouseUp(viewport, { button: 2 })
  expect(
    screen.queryByRole('button', { name: 'Zoom to fit' })
  ).not.toBeInTheDocument()
  camera.wasDragging = false
  fireEvent.mouseUp(viewport, { button: 2 })
  expect(
    screen.getByRole('button', { name: /Center view on selection/ })
  ).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Top view' }))
  expect(axis).toHaveBeenCalledWith('z')
  await act(async () => {
    await resource.selection.pick({ clientX: 10, clientY: 20 })
  })
  fireEvent.mouseUp(viewport, { button: 2 })
  fireEvent.click(
    screen.getByRole('button', { name: /Center view on selection/ })
  )
  expect(center).toHaveBeenCalledOnce()
})

it('offers selection actions from the viewport that opened the menu', () => {
  const first = setup('first')
  const second = setup('second')
  const revealSource = vi.fn(async () => {})
  render(
    <>
      <View
        resource={first.resource}
        id="first"
        selectionActions={{ revealSource }}
      />
      <View resource={second.resource} id="second" />
    </>
  )

  fireEvent.mouseUp(screen.getByTestId('second'), { button: 2 })
  expect(
    screen.getByRole('button', { name: 'View KCL source code' })
  ).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Top view' }))

  fireEvent.mouseUp(screen.getByTestId('first'), { button: 2 })
  expect(
    screen.getByRole('button', { name: 'Start sketch on selection' })
  ).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'View KCL source code' }))
  expect(revealSource).toHaveBeenCalledOnce()
})

it('returns pointer camera actions from the gizmo to the owning canvas', async () => {
  const first = setup('first', 'local')
  const second = setup('second', 'local')
  const revealSource = vi.fn(async () => {})
  render(
    <>
      <View resource={first.resource} id="first" />
      <View
        resource={second.resource}
        id="second"
        selectionActions={{ revealSource }}
      />
    </>
  )
  for (const [id, { camera }] of Object.entries({ first, second })) {
    camera.domElement.tabIndex = 0
    screen.getByTestId(id).appendChild(camera.domElement)
  }

  first.camera.domElement.focus()
  const trigger = await within(screen.getByTestId('second')).findByRole(
    'button',
    { name: /View settings/ }
  )
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('button', { name: 'Reset view' }), {
    detail: 1,
  })
  expect(second.reset).toHaveBeenCalledOnce()
  expect(first.reset).not.toHaveBeenCalled()
  expect(second.camera.domElement).toHaveFocus()

  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('button', { name: 'Reset view' }), {
    detail: 0,
  })
  expect(trigger).toHaveFocus()

  fireEvent.click(trigger)
  fireEvent.click(
    screen.getByRole('button', { name: 'View KCL source code' }),
    {
      detail: 1,
    }
  )
  expect(revealSource).toHaveBeenCalledOnce()
  expect(trigger).toHaveFocus()
})

it('offers project grid controls in the sketch menu', () => {
  const { resource } = setup('sketch')
  const settings = createTestSettings()
  const send = vi.spyOn(settings, 'send').mockImplementation(() => {})
  const before = settings.current.peek().modeling.showSketchGrid.current
  render(<View resource={resource} id="sketch" settings={settings} sketching />)
  fireEvent.mouseUp(screen.getByTestId('sketch'), { button: 2 })
  expect(screen.getByRole('button', { name: /Snap to Grid/ })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Show Sketch Grid' }))
  expect(send).toHaveBeenCalledWith({
    type: 'set.modeling.showSketchGrid',
    data: { level: 'project', value: !before },
  })
})
