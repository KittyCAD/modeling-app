import { act, fireEvent, render, screen } from '@testing-library/react'
import { it, expect, vi, onTestFinished } from 'vitest'
import { Vector3 } from 'three'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import { createCamExecutor } from '@src/lib/cam/executor'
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
  const view = render(
    <FacingTool model={model} cam={cam} authored={[]} onClose={vi.fn()} />
  )
  expect(screen.getByText('Face 2')).toBeVisible()
  await act(async () => pick(3))
  expect(screen.queryByText('Face 2')).toBeNull()
  expect(screen.getByText('Face 4')).toBeVisible()
  const edit = (name: RegExp, value: string) =>
    fireEvent.change(screen.getByRole('textbox', { name }), {
      target: { value },
    })
  edit(/Direction/, '[1, , 0]')
  expect(screen.getByText(/Enter three direction components/)).toBeVisible()
  expect(screen.queryByRole('slider')).toBeNull()
  edit(/Direction/, '[1, 0, 0]')
  edit(/Diameter/, '8')
  edit(/Stepover/, '35')
  expect(planner).toHaveBeenLastCalledWith(20, 10, {
    direction: [1, 0, 0],
    diameter: 8,
    stepover: 0.35,
  })
  edit(/Stepover/, '101')
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  expect(screen.queryByRole('slider')).toBeNull()
  fireEvent.click(screen.getByText('Reset to defaults'))
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.getByRole('slider')).toBeVisible()
  fireEvent.click(screen.getByText('Edit facing'))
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
