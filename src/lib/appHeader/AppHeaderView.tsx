import { isDesktop } from '@src/lib/isDesktop'
import type { CSSProperties, ReactNode } from 'react'
import styles from './AppHeader.module.css'

export type AppHeaderAppearance = 'legacy' | 'workspace'

/** Lay out header content and provide native window spacing and drag regions. */
export function AppHeaderView({
  start,
  end,
  appearance = 'legacy',
  className = '',
  style,
}: {
  start?: ReactNode
  end?: ReactNode
  appearance?: AppHeaderAppearance
  className?: string
  style?: CSSProperties
}) {
  const workspace = appearance === 'workspace'
  const mac = window.electron?.os.isMac
  const headerClassName = workspace
    ? `sticky top-0 z-40 flex h-9 w-full shrink-0 select-none items-stretch justify-between gap-2 bg-2 px-2 max-sm:h-auto max-sm:flex-wrap max-sm:gap-y-0 ${isDesktop() ? '[-webkit-app-region:drag]' : ''}`
    : `w-full flex ${styles.header || ''} ${isDesktop() ? styles.desktopApp : ''} overlaid-panes sticky top-0 z-40 px-2 justify-between bg-chalkboard-10 dark:bg-chalkboard-90 border-b border-chalkboard-30 dark:border-chalkboard-70`
  return (
    <header
      id="app-header"
      data-testid="app-header"
      className={`${headerClassName} ${className}`}
      style={style}
    >
      <div
        data-testid="app-header-start"
        className={`flex min-w-0 gap-2 ${workspace ? 'items-stretch max-sm:h-9 max-sm:min-w-36 max-sm:flex-1' : '!no-underline'} ${mac ? 'ml-20' : ''}`}
      >
        {start}
      </div>
      <div
        data-testid="app-header-end"
        className={
          workspace
            ? 'ml-auto flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag] max-sm:max-w-full max-sm:flex-wrap max-sm:justify-end'
            : 'flex items-center gap-2 py-1.5 ml-auto'
        }
      >
        {end}
      </div>
    </header>
  )
}
