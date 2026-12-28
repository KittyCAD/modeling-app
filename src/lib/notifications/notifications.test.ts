import { expect, it, vi } from 'vitest'
import { createNotifications } from '@src/lib/notifications/notifications'
import { createHistory } from '@src/lib/notifications/history'

it('adds a desktop alert to the same toast and Activity entry when requested', () => {
  const presenter = { show: vi.fn(), dismiss: vi.fn() }
  const desktop = vi.fn()
  const publisher = createNotifications(presenter, desktop)
  const history = createHistory()
  publisher.connect(history)
  const message = 'Your export is ready.'
  publisher.notifications.info(message, { desktop: true })
  expect(presenter.show).toHaveBeenCalledExactlyOnceWith(
    history.entries.value[0].id,
    'info',
    message
  )
  publisher.notifications.success('Saved')
  publisher.dispose()
  publisher.notifications.error('Disposed', { desktop: true })
  expect(desktop).toHaveBeenCalledExactlyOnceWith({
    title: 'Design Studio',
    body: message,
  })
  expect(history.entries.value.map((e) => e.message)).toEqual([
    'Saved',
    message,
  ])
})

it('updates one presentation and records only the first outcome', () => {
  const presenter = { show: vi.fn(), dismiss: vi.fn() }
  const desktop = vi.fn()
  const publisher = createNotifications(presenter, desktop)
  const history = createHistory()
  publisher.connect(history)
  const progress = publisher.notifications.loading('Importing', {
    desktop: true,
  })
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
  expect(desktop).toHaveBeenCalledExactlyOnceWith({
    title: 'Design Studio',
    body: 'Import failed',
  })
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
