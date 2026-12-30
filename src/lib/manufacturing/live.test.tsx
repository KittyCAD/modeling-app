import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { provide } from 'plankton'
import { expect, it, vi } from 'vitest'
import {
  cloudPart,
  job,
  jobId,
  manufacturingList,
  registry,
  seedDraft,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import manufacture from '@src/lib/manufacturing/registry'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { notificationsService } from '@src/lib/notifications/registry/contract'
import { userEventsService } from '@src/lib/userEvents/registry/contract'
import workspaces from '@src/lib/workspaces/registry'

const sent = {
  id: 'send',
  type: 'factory_job_changed',
  job_id: jobId,
  notice: 'ready',
}

async function connect() {
  const ready = signal(true)
  const org = signal<{ id: string }>()
  const unsubscribe = vi.fn()
  const subscribe = vi.fn().mockReturnValue(unsubscribe)
  const info = vi.fn()
  const fetch = vi.fn(async () => Response.json({ items: [job] }))
  vi.stubGlobal('fetch', fetch)
  await registry.configure([
    workspaces,
    manufacture,
    provide(routerService, createNavigationService()),
    provide(authService, {
      user: signal({ id: 'test' }),
      isLoggedIn: signal(true),
      token: signal('test'),
      organization: { current: org, loading: signal(false), error: signal() },
    } as unknown as AuthRegistryService),
    provide(userEventsService, { ready, subscribe }),
    provide(notificationsService, {
      info,
      error: vi.fn(),
      success: vi.fn(),
      loading: vi.fn(),
    }),
  ])
  const state = registry.required(factoryService).peek()
  if (!('account' in state)) throw new Error('Expected Manufacturing account')
  const { account } = state
  await vi.waitFor(() => expect(account.history.peek()).toHaveLength(1))
  expect(subscribe).toHaveBeenCalledOnce()
  return {
    account,
    org,
    ready,
    fetch,
    info,
    unsubscribe,
    emit: subscribe.mock.calls[0][0],
  }
}

it('coalesces refreshes but alerts once per authorized send without a mounted Area', async () => {
  const { fetch, emit, info, org, unsubscribe } = await connect()
  emit({ ...sent, id: 'org', org_id: 'other' })
  emit({ ...sent, id: 'project', type: 'project_changed' })
  emit({ ...sent, id: 'status', notice: undefined })
  expect(info).not.toHaveBeenCalled()
  emit(sent)
  emit(sent)
  emit({ ...sent, id: 'another', notice: 'updated' })
  emit({ ...sent, id: 'resend', notice: 'reminder' })
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(info.mock.calls.map(([message]) => message)).toEqual([
    'Quote ready for job c2965d7f. Open Manufacturing to review it.',
    'Quote updated for job c2965d7f. Open Manufacturing to review it.',
    'Quote reminder for job c2965d7f. Open Manufacturing to review it.',
  ])
  expect(info.mock.calls[0][1].push.desktop.body).not.toContain(
    job.id.slice(0, 8)
  )
  org.value = { id: 'other' }
  expect(unsubscribe).toHaveBeenCalledOnce()
  emit({ ...sent, id: 'late' })
  expect(info).toHaveBeenCalledTimes(3)
})

it('reloads the selected job even when its version stays the same, preserving the draft', async () => {
  const { account, emit, ready, info } = await connect()
  const draft = { parts: [cloudPart('draft.kcl')] }
  seedDraft(account, draft)
  const detail = vi
    .spyOn(account, 'detail')
    .mockResolvedValue({ job, is_expedited: false })
  render(manufacturingList(jobId))
  await screen.findByText('In production')
  detail.mockResolvedValue({
    job: { ...job, status: 'shipped' },
    is_expedited: false,
  })
  act(() => {
    emit({ ...sent, notice: undefined })
  })
  await screen.findByText('Shipped')
  expect(detail).toHaveBeenCalledTimes(2)
  act(() => {
    ready.value = false
    ready.value = true
    fireEvent.focus(window)
  })
  await vi.waitFor(() => expect(detail).toHaveBeenCalledTimes(3))
  expect(account.draft.peek()).toBe(draft)
  expect(info).not.toHaveBeenCalled()
})

it('finishes Load more before refreshing a burst and drops stale rows on loss of scope', async () => {
  const { account, fetch, emit } = await connect()
  const page = Promise.withResolvers<Response>()
  fetch.mockReturnValueOnce(page.promise)
  const more = account.refresh('more')
  const refresh = vi.spyOn(account, 'invalidateDetails')
  emit({ ...sent, id: 'change-1', notice: undefined })
  emit({ ...sent, id: 'change-2', notice: undefined })
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(fetch).toHaveBeenCalledTimes(2)
  page.resolve(Response.json({ items: [{ ...job, id: 'older' }] }))
  await more
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))

  const stale = Promise.withResolvers<Response>()
  fetch
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  const pending = account.refresh()
  emit({ id: 'removed', type: 'factory_jobs_changed' })
  expect(account.history.peek()).toEqual([])
  stale.resolve(Response.json({ items: [job] }))
  await pending
  await vi.waitFor(() => expect(account.failed.peek()).toBe(true))
  expect(account.history.peek()).toEqual([])
})
