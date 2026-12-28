import { expect, it, vi } from 'vitest'
import { Registry } from 'plankton'
import { createNotifications } from '@src/lib/notifications/notifications'
import { createHistory } from '@src/lib/notifications/history'
import notificationsExtension from '@src/lib/notifications/registry'
import {
  notificationHistoryService,
  notificationsService,
} from '@src/lib/notifications/registry/contract'
import { toastPresenter } from '@src/lib/notifications/toastPresenter'

it('delivers desktop alerts without creating a toast or Activity entry', async ({
  onTestFinished,
}) => {
  await using registry = new Registry()
  await registry.configure([notificationsExtension])
  const notifications = registry.required(notificationsService)
  const history = registry.required(notificationHistoryService).value
  const toast = vi.spyOn(toastPresenter, 'show').mockImplementation(() => {})
  const showDesktopNotification = vi.fn().mockResolvedValue(undefined)
  onTestFinished(() => {
    vi.unstubAllGlobals()
    toast.mockRestore()
  })

  const message = { title: 'Export', body: 'Your export is ready.' }
  vi.stubGlobal('electron', undefined)
  notifications.desktop(message)
  vi.stubGlobal('electron', { showDesktopNotification })
  notifications.info('Export started')
  notifications.desktop(message)
  expect(toast).toHaveBeenCalledOnce()
  expect(history.entries.value.map((entry) => entry.message)).toEqual([
    'Export started',
  ])
  await registry.configure([])
  notifications.desktop(message)
  expect(showDesktopNotification).toHaveBeenCalledExactlyOnceWith(message)
})

it('updates one presentation and records only the first outcome', () => {
  const presenter = { show: vi.fn(), dismiss: vi.fn() }
  const publisher = createNotifications(presenter)
  const history = createHistory()
  publisher.connect(history)
  const progress = publisher.notifications.loading('Importing')
  progress.update('Reading files')
  expect(history.entries.value).toEqual([])
  progress.error('Import failed')
  progress.success('Too late')
  progress.update('Still running')
  const id = history.entries.value[0].id
  expect(presenter.show.mock.calls).toEqual([
    [id, 'loading', 'Importing'],
    [id, 'loading', 'Reading files'],
    [id, 'error', 'Import failed'],
  ])
  expect(history.entries.value.map((e) => e.message)).toEqual(['Import failed'])
})

it('dismisses pending operations on teardown and ignores later callbacks', () => {
  const presenter = { show: vi.fn(), dismiss: vi.fn() }
  const publisher = createNotifications(presenter)
  const history = createHistory()
  publisher.connect(history)
  const cancelled = publisher.notifications.loading('First')
  cancelled.dismiss()
  cancelled.success('Cancelled')
  const pending = publisher.notifications.loading('Second')
  publisher.dispose()
  pending.error('Failed')
  publisher.notifications.info('Disposed')
  expect(presenter.dismiss).toHaveBeenCalledTimes(2)
  expect(presenter.show).toHaveBeenCalledTimes(2)
  expect(history.entries.value).toEqual([])
})
