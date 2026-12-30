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
    .mockResolvedValueOnce([list('plate')])
    .mockResolvedValueOnce(solid)
    .mockResolvedValueOnce(reply('feature_report', { report_json: report }))
  expect(await reviewModel(send)).toEqual({
    id: 'plate',
    blind: 1,
    through: 1,
    json: JSON.stringify(report, null, 2),
  })
  expect(send).toHaveBeenLastCalledWith({
    type: 'feature_report',
    object_id: 'plate',
  })
})

it('does not pick a solid from an ambiguous scene', async () => {
  const send = vi.fn().mockResolvedValue(list('left', 'right'))
  expect(await reviewModel(send)).toBeInstanceOf(Error)
  expect(send).toHaveBeenCalledTimes(1)
})

it('discards a pending report when the editor changes', async () => {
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
    act(() =>
      view.editor.dispatch({ changes: { from: 0, insert: '// changed\n' } })
    )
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
