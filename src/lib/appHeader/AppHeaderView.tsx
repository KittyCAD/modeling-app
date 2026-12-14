import { isDesktop } from '@src/lib/isDesktop'
import type { CSSProperties, ReactNode } from 'react'
import styles from './AppHeader.module.css'

/** Lay out header content and provide native window spacing and drag regions. */
export function AppHeaderView({
  start,
  end,
  className = '',
  style,
}: {
  start?: ReactNode
  end?: ReactNode
  className?: string
  style?: CSSProperties
}) {
  const trafficLightsOffset = window.electron?.os.isMac ? 'ml-20' : ''
  return (
    <header
      id="app-header"
      data-testid="app-header"
      className={`w-full flex ${styles.header || ''} ${isDesktop() ? styles.desktopApp : ''} overlaid-panes sticky top-0 z-40 px-2 justify-between bg-chalkboard-10 dark:bg-chalkboard-90 border-b border-chalkboard-30 dark:border-chalkboard-70 ${className}`}
      style={style}
    >
      <div
        data-testid="app-header-start"
        className={`!no-underline flex min-w-0 gap-2 ${trafficLightsOffset}`}
      >
        {start}
      </div>
      <div
        data-testid="app-header-end"
        className="flex items-center gap-2 py-1.5 ml-auto"
      >
        {end}
      </div>
    </header>
  )
}
