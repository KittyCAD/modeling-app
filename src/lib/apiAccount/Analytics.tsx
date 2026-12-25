import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useMemo, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { authService } from '@src/lib/auth/registry/contract'
import { createKCClient } from '@src/lib/kcClient'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import {
  calendar,
  loadUsage,
  summarize,
  type UsageWindow,
} from '@src/lib/apiAccount/analyticsData'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import styles from './Analytics.module.css'

const guidance = {
  requests:
    'Each request is one job or question sent to Zoo. The app also makes requests in the background.',
  spend:
    'Spend adds up the prices Zoo reported in US dollars. Requests without a price are left out.',
  failures:
    'These requests returned an error. Open API usage and check the status for that day to see what happened.',
}

const metrics = [
  { id: 'requests', label: 'Requests' },
  { id: 'spend', label: 'Spend' },
  { id: 'failures', label: 'Failures' },
] as const
type Metric = (typeof metrics)[number]
type Counts = ReturnType<typeof summarize>['total']
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
})
const tickDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
})

function valueLabel(metric: Metric, counts: Counts) {
  if (metric.id !== 'spend') return counts[metric.id].toLocaleString()
  if (counts.requests && counts.unpriced === counts.requests) return 'No prices'
  return dollars.format(counts.spend)
}

function UsageChart({
  data,
  metric,
  setMetric,
}: {
  data: UsageWindow
  metric: Metric
  setMetric: (metric: Metric) => void
}) {
  const [index, setIndex] = useState(data.dates.length - 1)
  const { days, total } = useMemo(() => summarize(data), [data])
  const missingPrices =
    metric.id === 'spend' &&
    total.requests > 0 &&
    total.unpriced === total.requests
  const peak = Math.max(...days.map((day) => day[metric.id]))
  const selected = days[index]
  const detail =
    selected.partial && !selected.requests
      ? 'Not loaded'
      : valueLabel(metric, selected) + (selected.partial ? ' (partial)' : '')
  return (
    <>
      <p className="m-0 text-sm text-2">{guidance[metric.id]}</p>
      <div role="group" aria-label="Chart metric" className={styles.metrics}>
        {metrics.map((item) => (
          <button
            type="button"
            className={styles.metric}
            key={item.id}
            aria-pressed={metric.id === item.id}
            onClick={() => setMetric(item)}
          >
            <span>{item.label}</span>
            <strong>{valueLabel(item, total)}</strong>
          </button>
        ))}
      </div>
      {missingPrices ? (
        <p role="status" className="m-0 text-sm">
          Zoo hasn’t listed prices for these requests. The cost is unknown. Try
          another date range or check individual requests in API usage.
        </p>
      ) : total.requests ? (
        <div className={styles.figure}>
          <div className={styles.legend}>
            <span>{metric.label} per day · Select a day to see its total</span>
            <span>
              {tickDate.format(selected.date)} <strong>{detail}</strong>
            </span>
          </div>
          <div className={styles.plot}>
            <div className={styles.axis} aria-hidden="true">
              <span>
                {peak === 0
                  ? ''
                  : metric.id === 'spend'
                    ? dollars.format(peak)
                    : peak.toLocaleString()}
              </span>
              <span>0</span>
            </div>
            <div
              className={styles.graph}
              onPointerMove={(event) => {
                const rect = event.currentTarget.getBoundingClientRect()
                const ratio = (event.clientX - rect.left) / rect.width
                setIndex(
                  Math.max(
                    0,
                    Math.min(days.length - 1, Math.floor(ratio * days.length))
                  )
                )
              }}
            >
              {days.map((day, i) => (
                <div
                  key={day.date.getTime()}
                  aria-hidden="true"
                  className={styles.column}
                  data-current={i === index}
                  data-partial={day.partial}
                >
                  <span
                    className={styles.bar}
                    data-failure={metric.id === 'failures'}
                    style={{
                      height: peak ? (day[metric.id] / peak) * 100 + '%' : 0,
                      minHeight: day[metric.id] ? 2 : 0,
                    }}
                  />
                </div>
              ))}
              <input
                className={styles.cursor}
                type="range"
                min={0}
                max={days.length - 1}
                aria-label={metric.label + ' by day'}
                aria-valuetext={tickDate.format(selected.date) + ' ' + detail}
                value={index}
                onChange={(event) => setIndex(event.target.valueAsNumber)}
              />
            </div>
            <div className={styles.dates} aria-hidden="true">
              {[0, Math.floor(days.length / 2), days.length - 1].map((i) => (
                <span key={i}>{tickDate.format(days[i].date)}</span>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <p role="status" className="my-auto py-5 text-center text-2">
          No recorded API calls in this period. Try a longer period.
        </p>
      )}
      <div className={styles.notes}>
        {total.unpriced > 0 && !missingPrices && (
          <span>
            Spend excludes {total.unpriced.toLocaleString()} unpriced{' '}
            {total.unpriced === 1 ? 'call' : 'calls'}.
          </span>
        )}
        {total.pending > 0 && (
          <span>{total.pending.toLocaleString()} pending.</span>
        )}
        {data.next && (
          <span>
            Striped days are incomplete. Load more to include older requests.
          </span>
        )}
      </div>
    </>
  )
}

export function Analytics({ token }: { token: string }) {
  const [metric, setMetric] = useState<Metric>(metrics[0])
  const [period, setPeriod] = useState(7)
  const [request, setRequest] = useState<{ previous?: UsageWindow }>({})
  const [data, setData] = useState<UsageWindow>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const client = createKCClient(token, undefined, {
      signal,
      cache: 'no-store',
    })
    setBusy(true)
    setFailed(false)
    setData(request.previous)
    void loadUsage(
      client,
      signal,
      request.previous?.dates ?? calendar(period),
      request.previous
    )
      .then((result) => {
        if (!signal.aborted) setData(result)
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true)
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false)
      })
    return () => controller.abort()
  }, [token, period, request])
  return (
    <div className={styles.area} data-reading-surface>
      <AreaMenu>
        <button
          type="button"
          title="Refresh analytics"
          aria-label="Refresh analytics"
          className={styles.refresh}
          onClick={() => setRequest({})}
          disabled={busy}
        >
          <CustomIcon name="refresh" className="h-4 w-4" aria-hidden />
        </button>
      </AreaMenu>
      <div className={styles.content} aria-busy={busy}>
        <div className={styles.toolbar}>
          {data?.next ? (
            <div className={styles.more}>
              <span>
                Partial history · Latest {data.calls.size.toLocaleString()}{' '}
                requests
              </span>
              {!failed && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRequest({ previous: data })}
                >
                  {busy ? 'Loading...' : 'Load more'}
                </button>
              )}
            </div>
          ) : (
            <span>Your account totals · Choose what to compare</span>
          )}
          <select
            aria-label="Analytics period"
            value={period}
            onChange={(event) => {
              setPeriod(Number(event.target.value))
              setRequest({})
            }}
          >
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
          </select>
        </div>
        {busy && !data && <span role="status">Loading API activity...</span>}
        {failed && (
          <div role="alert" className={styles.more}>
            Could not load API activity.
            <button type="button" onClick={() => setRequest({ ...request })}>
              Retry
            </button>
          </div>
        )}
        {data && (
          <UsageChart
            key={data.dates.length}
            data={data}
            metric={metric}
            setMetric={setMetric}
          />
        )}
      </div>
    </div>
  )
}

export function AnalyticsArea() {
  useSignals()
  const auth = useApp().registry.required(authService)
  const user = auth.user.value
  return user ? (
    <Analytics key={user.id} token={auth.token.value} />
  ) : (
    <p className={areaNotice.info}>
      Sign in to compare daily requests, prices and failures for your Zoo
      account.
    </p>
  )
}
