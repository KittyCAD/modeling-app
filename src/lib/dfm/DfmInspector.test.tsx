import { computed } from '@preact/signals-core'
import { DfmInspector } from '@src/lib/dfm/DfmInspector'
import { reviewModel, reviewTarget } from '@src/lib/dfm/featureReport'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import { act, fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

function reply(type: string, data: unknown) {
  return {
    success: true,
    resp: { type: 'modeling', data: { modeling_response: { type, data } } },
  }
}

const list = (...ids: string[]) =>
  reply('scene_get_entity_ids', { entity_ids: [ids] })
const solid = reply('solid3d_get_body_type', { body_type: 'solid' })

it('reports both hole types for the only solid and keeps the full Engine response', async () => {
  const report = {
    faces: [{ id: 3, uuid: 'wall' }],
    features: {
      holes: { 0: { blind: { profile: [] } }, 1: { through: { profile: [] } } },
    },
  }
  const send = vi
    .fn()
    .mockResolvedValueOnce([list('surface', 'plate')])
    .mockResolvedValueOnce(
      reply('solid3d_get_body_type', { body_type: 'surface' })
    )
    .mockResolvedValueOnce(solid)
    .mockResolvedValueOnce(reply('feature_report', { report_json: report }))
  expect(await reviewModel(send)).toEqual({
    id: 'plate',
    blind: [{ id: '0', profile: [] }],
    through: [{ id: '1', profile: [] }],
    json: JSON.stringify(report, null, 2),
  })
  expect(send).toHaveBeenLastCalledWith({
    type: 'feature_report',
    object_id: 'plate',
  })
})

it('does not pick a solid from an ambiguous scene', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(list('left', 'right'))
    .mockResolvedValue(solid)
  expect(await reviewModel(send)).toBeInstanceOf(Error)
  expect(send).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'feature_report' })
  )
})

it('discards a pending report when the rendered model becomes stale', async () => {
  const view = modelingTestContext()
  const pending = Promise.withResolvers<unknown>()
  const send = vi
    .fn()
    .mockResolvedValueOnce(list('plate'))
    .mockResolvedValueOnce(solid)
    .mockReturnValueOnce(pending.promise)
  const ready = computed(() => reviewTarget(view.context))
  const context = computed(() =>
    typeof ready.value === 'string' ? ready.value : send
  )
  const pane = render(<DfmInspector context={context} />)
  try {
    const button = pane.getByRole('button', { name: 'Review Model' })
    fireEvent.click(button)
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    act(() => {
      view.areaState.value = { ...view.areaState.peek(), stale: true }
    })
    await act(async () =>
      pending.resolve(
        reply('feature_report', { report_json: { features: { holes: {} } } })
      )
    )
    expect(
      pane.getByText('Render the latest model to review it.')
    ).toBeVisible()
    expect(pane.queryByText('Blind holes')).toBeNull()
  } finally {
    pane.unmount()
    view.dispose()
  }
})

it('stops querying the scene when the pane closes', async () => {
  const pending = Promise.withResolvers<unknown>()
  const send = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(solid)
  const pane = render(<DfmInspector context={computed(() => send)} />)
  fireEvent.click(pane.getByRole('button', { name: 'Review Model' }))
  pane.unmount()
  await act(async () => pending.resolve(list('part')))
  expect(send).toHaveBeenCalledTimes(1)
})

it('distinguishes an empty report from a failed query', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(list('block'))
    .mockResolvedValueOnce(solid)
    .mockResolvedValueOnce(
      reply('feature_report', {
        report_json: { faces: [], features: { holes: {} } },
      })
    )
    .mockResolvedValueOnce({
      success: false,
      errors: [{ message: 'Disconnected' }],
    })
  expect(await reviewModel(send)).toMatchObject({ blind: [], through: [] })
  expect(await reviewModel(send)).toEqual(new Error('Disconnected'))
})

it('groups holes by kind and shows the reported sections in millimeters', async () => {
  const report = {
    features: {
      holes: {
        0: {
          blind: {
            opening: 'straight',
            profile: [
              {
                cylinder: {
                  radius: 0.0029999999999999983,
                  depth: 0.008,
                  face_ids: [8, 10],
                },
              },
              { bottom: { flat: { face_id: 9 } } },
            ],
          },
        },
        1: {
          blind: {
            opening: 'straight',
            profile: [
              { cylinder: { radius: 0.002, depth: 0.004, face_ids: [1] } },
              {
                bottom: {
                  conical: {
                    start_radius: 0.002,
                    point_angle: (Math.PI * 2) / 3,
                    face_ids: [2],
                  },
                },
              },
            ],
          },
        },
        2: {
          through: {
            start_opening: 'unclassified',
            end_opening: 'unclassified',
            profile: [
              {
                cone: {
                  start_radius: 0.005,
                  end_radius: 0.003,
                  depth: 0.002,
                  face_ids: [0],
                },
              },
            ],
          },
        },
      },
    },
  }
  const send = vi
    .fn()
    .mockResolvedValueOnce(list('plate'))
    .mockResolvedValueOnce(solid)
    .mockResolvedValueOnce(reply('feature_report', { report_json: report }))
  const pane = render(<DfmInspector context={computed(() => send)} />)
  try {
    fireEvent.click(pane.getByRole('button', { name: 'Review Model' }))
    expect(await pane.findByText('3 holes')).toBeVisible()
    const blind = pane.getByText('Blind holes').closest('details')
    expect(blind).toHaveTextContent('Hole 0')
    expect(blind).toHaveTextContent('Ø6 mm · Reported depth 8 mm · Faces 8, 10')
    expect(blind).toHaveTextContent('Flat bottom · Face 9')
    expect(blind).toHaveTextContent('Conical bottom · Ø4 mm · 120° · Face 2')
    const through = pane.getByText('Through holes').closest('details')
    expect(through).toHaveTextContent('Hole 2')
    expect(through).toHaveTextContent(
      'Ø10 → Ø6 mm · Reported depth 2 mm · Face 0'
    )
  } finally {
    pane.unmount()
  }
})
