import { signal } from '@preact/signals-core'
import { showWarningToast } from '@src/components/ToastWarning'
import { showSketchOnImportToast } from '@src/components/SketchOnImportToast'
import { createHistory } from '@src/lib/notifications/history'
import { Registry, provide } from 'plankton'
import { act, cleanup, render } from '@testing-library/react'
import { it, expect } from 'vitest'
import toast from 'react-hot-toast'
import { LegacyToastCapture } from '@src/lib/notifications/LegacyToastCapture'
import {
  notificationHistory,
  notificationPublisher,
} from '@src/lib/notifications/registry'
import {
  notificationsService,
  notificationHistoryService,
} from '@src/lib/notifications/registry/contract'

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
  await registry.configure([provide(notificationHistoryService, active)])
  const ui = render(<LegacyToastCapture registry={registry} />)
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
  render(<LegacyToastCapture registry={registry} />)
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
  await registry.configure([notificationHistory, notificationPublisher])
  const history = registry.required(notificationHistoryService).value
  render(<LegacyToastCapture registry={registry} />)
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

it('presents a service notification once and never replays it into history', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(async () => {
    cleanup()
    toast.remove()
    await registry.dispose()
  })
  await registry.configure([notificationPublisher, notificationHistory])
  render(<LegacyToastCapture registry={registry} />)
  const history = registry.required(notificationHistoryService).value
  const publisher = registry.required(notificationsService)
  act(() => publisher.info('Library updated'))
  expect(history.entries.value.map((e) => e.message)).toEqual([
    'Library updated',
  ])
  history.clear()
  act(() => {
    toast.success('Project saved')
  })
  expect(history.entries.value.map((e) => e.message)).toEqual(['Project saved'])
})
