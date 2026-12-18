import {
  runtimeService,
  type RuntimeInfo,
} from '@src/registry/contracts/runtime'
import { signal } from '@preact/signals-core'
import { showWarningToast } from '@src/components/ToastWarning'
import { showSketchOnImportToast } from '@src/components/SketchOnImportToast'
import { createHistory } from '@src/lib/activity/history'
import { Registry, provide } from 'plankton'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { it, expect } from 'vitest'
import toast from 'react-hot-toast'
import { ActivityCapture } from '@src/lib/activity/ActivityCapture'
import { activityItems } from '@src/lib/activity/registry'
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
  await registry.configure([activityItems])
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
      <area.Component />
    </>
  )
  expect(screen.getByText('Model exported')).toBeVisible()
  act(() => {
    screen.getByRole('button', { name: 'Mark all read' }).click()
  })
  expect(companion.present().badge).toBe(0)
  expect(history.entries.value).toHaveLength(1)
})

it('does not carry an in-flight or already-visible notification across an account or environment change', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(async () => {
    cleanup()
    toast.remove()
    await registry.dispose()
  })
  const active = signal(createHistory())
  await registry.configure([provide(activityService, active)])
  const ui = render(<ActivityCapture registry={registry} />)
  act(() => {
    toast.loading('Exporting', { id: 'export' })
  })
  act(() => {
    active.value = createHistory()
  })
  act(() => {
    toast.success('Old account export', { id: 'export' })
  })
  expect(active.value.entries.value).toEqual([])
  act(() => {
    toast.success('New account export')
  })
  expect(active.value.entries.value.map((e) => e.message)).toEqual([
    'New account export',
  ])
  ui.unmount()
  active.value = createHistory()
  render(<ActivityCapture registry={registry} />)
  expect(active.value.entries.value).toEqual([])
})

it('retains warning and imported-face text after rich notifications disappear', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(async () => {
    cleanup()
    toast.remove()
    await registry.dispose()
  })
  await registry.configure([activityItems])
  const history = registry.required(activityService).value
  render(<ActivityCapture registry={registry} />)
  act(() => {
    showWarningToast('Review constraints', { title: 'Warning' })
    showSketchOnImportToast('assembly.step')
  })
  act(() => toast.remove())
  expect(history.entries.value.map((e) => e.message)).toEqual([
    expect.stringContaining('assembly.step'),
    'Warning. Review constraints',
  ])
  expect(history.unread.value).toBe(2)
})

it('keeps the current feed on runtime refresh and switches feeds when the app environment changes', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(async () => {
    await registry.dispose()
  })
  const current = signal<RuntimeInfo>({
    target: 'web',
    hasWindow: true,
    isWeb: true,
    isServer: false,
    isDesktop: false,
    isPlaywright: false,
    environmentName: 'zoo.dev',
    apiBaseUrl: 'https://api.zoo.dev',
  })
  await registry.configure([
    activityItems,
    provide(runtimeService, {
      current,
      get: () => current.value,
      refresh: () => current.value,
    }),
  ])
  const history = registry.required(activityService)
  const [companion] = registry.get(companionsFacet)
  if (companion.scope !== 'global') throw new Error('Expected global Activity')
  history.value.add({ id: '1', kind: 'success', message: 'Exported', time: 1 })
  current.value = { ...current.value }
  expect(companion.present().badge).toBe(1)
  current.value = { ...current.value, environmentName: 'dev.zoo.dev' }
  expect(companion.present().badge).toBe(0)
  history.value.add({ id: '2', kind: 'success', message: 'Exported', time: 2 })
  current.value = {
    ...current.value,
    apiBaseUrl: 'https://preview.dev.zoo.dev',
  }
  expect(companion.present().badge).toBe(0)
})
