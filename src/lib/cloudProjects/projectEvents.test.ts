import type { ApiEvent } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import { watchProjectEvents } from '@src/lib/cloudProjects/projectEvents'

it.each([
  { type: 'project_changed', revision: '2' },
  { type: 'project_metadata_changed' },
  { type: 'project_access_changed' },
  { type: 'project_deleted' },
] as const)('checks only the matching project on $type', (change) => {
  const subscribe = vi.fn((_listener: (event: ApiEvent) => void) => () => {})
  const watcher = { checkNow: vi.fn(), setStreamReady: vi.fn() }
  const stop = watchProjectEvents(
    { ready: signal(true), subscribe },
    'one',
    watcher
  )
  const [notify] = subscribe.mock.calls[0]
  const event = { ...change, id: 'event', created_at: '2026-12-18T00:00:00Z' }
  notify({ ...event, project_id: 'other' })
  expect(watcher.checkNow).not.toHaveBeenCalled()
  notify({ ...event, project_id: 'one' })
  expect(watcher.checkNow).toHaveBeenCalledOnce()
  stop?.()
})
