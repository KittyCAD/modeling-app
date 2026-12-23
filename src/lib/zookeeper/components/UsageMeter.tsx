import styles from './UsageMeter.module.css'

export function UsageMeter({
  balance,
  allowance,
  active,
  error,
  overrun,
}: {
  balance?: number
  allowance?: number
  active: boolean
  error: boolean
  overrun: number
}) {
  const unlimited = balance === Infinity
  const minutes =
    balance !== undefined && Number.isFinite(balance)
      ? Math.max(0, balance)
      : undefined
  const fraction = unlimited
    ? 1
    : minutes !== undefined && allowance && allowance > 0
      ? Math.min(1, minutes / allowance)
      : 0
  return (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.25"
        className="!size-5 -rotate-90"
      >
        <circle cx="10" cy="10" r="6.25" opacity=".18" />
        {!error && fraction > 0 && (
          <circle
            className={styles.remaining}
            cx="10"
            cy="10"
            r="6.25"
            pathLength="100"
            strokeDasharray={[fraction * 100, 100].join(' ')}
            strokeLinecap="round"
          />
        )}
        {active && !error && (
          <circle
            className={styles.trace}
            cx="10"
            cy="10"
            r="9"
            strokeWidth="1.25"
            pathLength="100"
            strokeDasharray="20 80"
            strokeLinecap="round"
          />
        )}
      </svg>
      <span className="tabular-nums">
        {error ? (
          <span className="text-destroy-80 dark:text-destroy-20">
            Unavailable
          </span>
        ) : unlimited ? (
          <>
            <span aria-hidden className="text-base">
              ∞
            </span>
            <span className="sr-only">Unlimited</span>
          </>
        ) : minutes === undefined ? (
          <>
            <span aria-hidden>…</span>
            <span className="sr-only">Loading</span>
          </>
        ) : (
          <>
            {minutes > 0 && minutes < 1 ? '< 1' : Math.floor(minutes)} min
            <span className="sr-only"> remaining</span>
          </>
        )}
      </span>
      {active && <span className="sr-only"> Running</span>}
      {overrun > 0 && (
        <span className="tabular-nums text-destroy-80 dark:text-destroy-20">
          <span className="sr-only"> Overrun </span>${overrun.toFixed(2)}
        </span>
      )}
    </>
  )
}
