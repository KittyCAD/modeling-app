import '@src/lib/projectSession/next/testFeature'
import { Registry } from 'plankton'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { it, expect } from 'vitest'
import toast from 'react-hot-toast'
import { ActivityCapture } from '@src/lib/activity/ActivityCapture'
import activity from '@src/lib/activity/registry'
import { activityService } from '@src/lib/activity/registry/contract'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { companionsFacet } from '@src/lib/workspaces/registry/companions'

it('records completed notifications while the Activity Area is absent and shares read state with the companion', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(async () => {
    cleanup()
    toast.remove()
    await registry.dispose()
  })
  await registry.configure([activity])
  const history = registry.required(activityService).value
  const [area] = registry.get(workspaceAreasFacet)
  const [companion] = registry.get(companionsFacet)
  if (area.scope !== 'global' || companion.scope !== 'global')
    throw new Error('Expected global Activity contributions')
  const ui = render(<ActivityCapture registry={registry} />)
  act(() => {
    toast.loading('Exporting', { id: 'export' })
  })
  expect(history.entries.value).toEqual([])
  act(() => {
    toast.success('Model exported', { id: 'export' })
  })
  await waitFor(() => expect(companion.present().badge).toBe(1))
  act(() => toast.remove('export'))
  ui.rerender(
    <>
      <ActivityCapture registry={registry} />
      <area.Component welcome={null} libraries={null} />
    </>
  )
  expect(screen.getByText('Model exported')).toBeVisible()
  act(() => {
    screen.getByRole('button', { name: 'Mark all read' }).click()
  })
  expect(companion.present().badge).toBe(0)
  expect(history.entries.value).toHaveLength(1)
})
