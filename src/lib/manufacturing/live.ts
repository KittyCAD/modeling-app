import type { ApiEvent } from '@kittycad/lib'
import { effect, signal } from '@preact/signals-core'
import type { Notifications } from '@src/lib/notifications/registry/contract'
import type { UserEvents } from '@src/lib/userEvents/registry/contract'
import type { FactoryAccount } from '@src/lib/manufacturing/account'

// The published SDK must include these named events before the stream
// forwards them. Keep the pending contract at the subscription boundary.
type FactoryEvent = Pick<ApiEvent, 'id'> & { org_id?: string | null } & (
    | { type: 'factory_jobs_changed' }
    | {
        type: 'factory_job_changed'
        job_id: string
        notice?: 'ready' | 'updated' | 'reminder' | null
      }
  )

const messages = {
  ready: 'Quote ready',
  updated: 'Quote updated',
  reminder: 'Quote reminder',
}

// One listener per verified account, independent of how many Areas are open.
export function watchJobs(
  account: FactoryAccount,
  events: UserEvents | undefined,
  notifications: () => Notifications | undefined
) {
  const received = new Set<string>()
  const jobs = new Set<string>()
  // Collapse invalidations during a pending list read (including Load more)
  // into a single follow-up, without canceling user-initiated pagination.
  const dirty = signal(true)
  const stopList = effect(() => {
    if (!dirty.value || account.loading.value) return
    dirty.value = false
    void account.refresh()
  })
  let allJobs = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule(id?: string) {
    if (id) jobs.add(id)
    else allJobs = true
    if (timer !== undefined) return
    timer = setTimeout(() => {
      timer = undefined
      account.invalidateDetails(allJobs ? undefined : jobs)
      dirty.value = true
      jobs.clear()
      allJobs = false
    }, 100)
  }
  const unsubscribe = events?.subscribe((event: ApiEvent | FactoryEvent) => {
    if (
      (event.type !== 'factory_job_changed' &&
        event.type !== 'factory_jobs_changed') ||
      (event.org_id ?? undefined) !== account.orgId ||
      account.lifetime.aborted ||
      !account.verified() ||
      received.has(event.id)
    )
      return
    received.add(event.id)
    // Dedupe transport retries, not explicit resends of the same quote.
    if (received.size > 100) {
      const oldest = received.values().next()
      if (!oldest.done) received.delete(oldest.value)
    }
    if (event.type === 'factory_jobs_changed') {
      clearTimeout(timer)
      timer = undefined
      allJobs = false
      jobs.clear()
      account.clearHistory()
      dirty.value = true
      return
    }
    schedule(event.job_id)
    if (!event.notice) return
    const title = messages[event.notice]
    notifications()?.info(
      `${title} for job ${event.job_id.slice(0, 8)}. Open Manufacturing to review it.`,
      {
        push: {
          desktop: {
            title: 'Zoo Manufacturing',
            body: `${title}. Open Manufacturing to review it.`,
          },
        },
      }
    )
  })

  const onFocus = () => {
    if (!document.hidden) schedule()
  }
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onFocus)
  let ready = events?.ready.peek()
  const stop = effect(() => {
    const connected = events?.ready.value
    if (connected && !ready) schedule()
    ready = connected
  })
  return () => {
    clearTimeout(timer)
    unsubscribe?.()
    stop()
    stopList()
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', onFocus)
  }
}
