import type { ReactNode } from 'react'
import styles from './WorkspaceIntro.module.css'

export function WorkspaceIntro({
  artwork,
  heading,
  children,
}: {
  artwork?: ReactNode
  heading: string
  children: ReactNode
}) {
  return (
    <div className={styles.intro}>
      <div className={styles.artwork}>
        {artwork ??
          (import.meta.env.DEV && <span className={styles.badge}>New</span>)}
      </div>
      <h2 className="m-0 text-sm font-medium">{heading}</h2>
      <div className={styles.actions}>{children}</div>
    </div>
  )
}
