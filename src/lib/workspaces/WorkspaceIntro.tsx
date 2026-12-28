import { type ReactNode, useEffect, useState } from 'react'
import styles from './WorkspaceIntro.module.css'

const DAY_MS = 24 * 60 * 60 * 1000

function NewBadge({ since }: { since: string }) {
  const start = Date.parse(since)
  const end = start + 60 * DAY_MS
  const [now, setNow] = useState(Date.now)
  const nextChange = now < start ? start : end

  useEffect(() => {
    if (!Number.isFinite(nextChange) || now >= nextChange) return
    // A single 60-day timeout exceeds the browser's timer limit.
    // zds-performance-exception: feedback-lifetime -- Recheck the New badge at its calendar boundary.
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(nextChange - Date.now(), DAY_MS)
    )
    return () => clearTimeout(timer)
  }, [now, nextChange])

  return now >= start && now < end ? (
    <span className={styles.badge}>New</span>
  ) : null
}

export function WorkspaceIntro({
  artwork,
  newSince,
  heading,
  children,
}: {
  artwork?: ReactNode
  newSince?: string
  heading: string
  children: ReactNode
}) {
  return (
    <div className={styles.intro}>
      <div className={styles.artwork}>
        {artwork ?? (newSince && <NewBadge since={newSince} />)}
      </div>
      <h2 className="m-0 text-sm font-medium">{heading}</h2>
      <div className={styles.actions}>{children}</div>
    </div>
  )
}
