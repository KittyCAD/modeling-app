import { api_calls, type Client } from '@kittycad/lib'

interface Sample {
  time: number
  price?: number
  status?: number
}

export interface UsageWindow {
  dates: Date[]
  calls: Map<string, Sample>
  next?: string
}

// Group by local calendar day, including today. A day can span 23 or 25 hours.
export function calendar(days: number, now = new Date()): Date[] {
  return Array.from(
    { length: days },
    (_, i) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1 + i)
  )
}

// Bound the initial read for busy accounts. Keep only the fields needed for
// aggregation and deduplicate requests that move between result pages.
export async function loadUsage(
  client: Client,
  signal: AbortSignal,
  dates: Date[],
  previous?: UsageWindow
): Promise<UsageWindow> {
  const calls = new Map(previous?.calls)
  let next = previous?.next
  const start = dates[0].getTime()
  for (let page = 0; page < 3; page++) {
    signal.throwIfAborted()
    const result = await api_calls.user_list_api_calls({
      client,
      limit: 100,
      page_token: next,
      sort_by: 'created_at_descending',
    })
    signal.throwIfAborted()
    for (const call of result.items) {
      const time = Date.parse(call.created_at)
      if (time < start) return { dates, calls }
      if (!Number.isFinite(time)) continue
      calls.set(call.id, { time, price: call.price, status: call.status_code })
    }
    next = result.next_page
    if (!next) break
  }
  return { dates, calls, next }
}

function counts() {
  return { requests: 0, spend: 0, failures: 0, unpriced: 0, pending: 0 }
}

export function summarize({ dates, calls, next }: UsageWindow) {
  const total = counts()
  const days = dates.map((date) => ({ date, ...counts() }))
  const byDay = new Map(days.map((day) => [day.date.getTime(), day]))
  let oldest = Infinity
  for (const call of calls.values()) {
    const midnight = new Date(call.time).setHours(0, 0, 0, 0)
    const day = byDay.get(midnight)
    if (!day) continue
    oldest = Math.min(oldest, midnight)
    for (const bucket of [day, total]) {
      bucket.requests++
      if (call.price == null) bucket.unpriced++
      else bucket.spend += call.price
      if (call.status == null) bucket.pending++
      else if (call.status >= 400) bucket.failures++
    }
  }
  return {
    total,
    days: days.map((day) => ({
      ...day,
      partial: !!next && day.date.getTime() <= oldest,
    })),
  }
}
