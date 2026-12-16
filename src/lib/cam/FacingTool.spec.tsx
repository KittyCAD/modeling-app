import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { loadWasm } from '@src/unitTestUtils'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { it, expect, vi, onTestFinished } from 'vitest'
import { Vector3 } from 'three'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import { createCamExecutor } from '@src/lib/cam/executor'
import { createCamControls } from '@src/lib/cam/debug'
import { FacingTool } from '@src/lib/cam/FacingTool'
import type { Planner } from '@src/lib/cam/planner'

it('previews one picked face with the dialog values and restores the view selection on close', async () => {
  const selection = createSceneSelection(
    {
      pick: async ({ clientX }) => ({
        reference: { type: 'face', face_id: String(clientX) },
      }),
      present: async () => {},
    },
    ['face']
  )
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  onTestFinished(() => selection.dispose())
  const pick = (id: number) => selection.pick({ clientX: id, clientY: 0 }, true)
  await pick(1)
  const model = {
    selection,
    focus: vi.fn(),
    show: vi.fn(),
    seek: vi.fn(),
    resolveFace: (id: number) => ({
      identity: { id, uuid: null },
      normal: new Vector3(0, 0, 1),
      vertices: [new Vector3(), new Vector3(10, 0, 0), new Vector3(0, 20, 0)],
    }),
  }
  const cam = createCamExecutor()
  const planner = vi.fn<Planner>(() => [
    { kind: 'rapid', x: 0, y: 0 },
    { kind: 'line', x: 0, y: 10 },
  ])
  cam.planner.value = planner
  const controls = createCamControls()
  controls.equipped.value = true
  const view = render(
    <FacingTool
      controls={controls}
      shortcuts={{}}
      settings={createTestSettings()}
      wasmPromise={loadWasm()}
      model={model}
      cam={cam}
      authored={[]}
      onClose={vi.fn()}
    />
  )
  expect(await screen.findByText('Face 2')).toBeVisible()
  await act(async () => pick(3))
  expect(screen.queryByText('Face 2')).toBeNull()
  expect(screen.getByText('Face 4')).toBeVisible()
  const edit = (name: RegExp, value: string) => {
    const view = EditorView.findFromDOM(screen.getByRole('textbox', { name }))
    if (!view) throw new Error('Missing KCL editor')
    act(() =>
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      })
    )
  }
  await screen.findByRole('slider')
  edit(/Direction/, '[1,0]')
  expect(
    await screen.findByText(/Enter three unitless direction components/)
  ).toBeVisible()
  expect(screen.queryByRole('slider')).toBeNull()
  edit(/Direction/, '[1, 2 - 2, 0]')
  edit(/Diameter/, '0.25in * 2')
  edit(/Stepover/, '70 / 2')
  await waitFor(() =>
    expect(planner).toHaveBeenLastCalledWith(20, 10, {
      direction: [1, 0, 0],
      diameter: 12.7,
      stepover: 0.35,
    })
  )
  const before = planner.mock.calls.length
  act(() => controls.run('inspect'))
  fireEvent.click(screen.getByLabelText('Next move'))
  fireEvent.click(screen.getByLabelText('Bounds'))
  expect(model.seek).toHaveBeenLastCalledWith(
    1,
    expect.objectContaining({ bounds: true })
  )
  expect(planner).toHaveBeenCalledTimes(before)
  fireEvent.click(screen.getByText('Run again'))
  expect(await screen.findByText('Identical moves')).toBeVisible()
  expect(planner).toHaveBeenCalledTimes(before + 1)
  act(() => {
    cam.planner.value = () => [
      { kind: 'rapid', x: 0, y: 0 },
      { kind: 'line', x: 0, y: 11 },
    ]
  })
  expect(await screen.findByText('Changed at move 2')).toBeVisible()
  edit(/Stepover/, '30')
  await waitFor(() =>
    expect(screen.queryByText('Changed at move 2')).toBeNull()
  )
  edit(/Stepover/, '10mm')
  expect(await screen.findByText(/Stepover must be a percentage/)).toBeVisible()
  edit(/Stepover/, '101')
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  expect(screen.queryByRole('slider')).toBeNull()
  fireEvent.click(screen.getByText('Reset to defaults'))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled()
  )
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.getByRole('slider')).toBeVisible()
  fireEvent.click(screen.getByText('Edit facing'))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled()
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Remove Face 4 from selection' })
  )
  expect(screen.queryByRole('slider')).toBeNull()
  expect(selection.displayed.peek()).toHaveLength(0)
  view.unmount()
  expect(selection.displayed.peek()[0].reference).toEqual({
    type: 'face',
    face_id: '1',
  })
})
