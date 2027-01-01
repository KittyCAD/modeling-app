import { expect, it, vi } from 'vitest'
import { createNotifications } from '@src/lib/notifications/notifications'
import { createHistory } from '@src/lib/notifications/history'
import { notificationPresenter } from '@src/lib/notifications/notificationPresenter'
import { toastPresenter } from '@src/lib/notifications/toastPresenter'

it('routes desktop alerts with or without a toast and records each result once', ({
  onTestFinished,
}) => {
  using showToast = vi.spyOn(toastPresenter, 'show').mockReturnValue(undefined)
  const showDesktopNotification = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('electron', { showDesktopNotification })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const publisher = createNotifications(notificationPresenter)
  const history = createHistory()
  publisher.connect(history)
  const message = 'Your export is ready.'
  const preview = { title: 'Zookeeper', body: 'Added a hole.' }
  publisher.notifications.info(message, { push: { desktop: true } })
  publisher.notifications.success('Finished', {
    toast: false,
    push: { desktop: preview },
  })
  publisher.dispose()
  publisher.notifications.error('Disposed', { push: { desktop: true } })
  expect(showToast).toHaveBeenCalledExactlyOnceWith(
    history.entries.value[1].id,
    'info',
    message
  )
  expect(showDesktopNotification.mock.calls).toEqual([
    [{ title: 'Design Studio', body: message }],
    [preview],
  ])
  expect(history.entries.value.map((e) => e.message)).toEqual([
    'Finished',
    message,
  ])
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
    [id, 'error', 'Import failed', {}],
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
