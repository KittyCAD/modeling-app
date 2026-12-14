import { isDesktop } from '@src/lib/isDesktop'
import type { CSSProperties, ReactNode } from 'react'
import styles from './AppHeader.module.css'

export type AppHeaderAppearance = 'legacy' | 'project-shell'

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
  const projectShell = appearance === 'project-shell'
  const mac = window.electron?.os.isMac
  const headerClassName = projectShell
    ? `sticky top-0 z-40 flex w-full shrink-0 select-none items-stretch justify-between gap-2 border-b b-4 bg-2 px-2 ${isDesktop() ? '[-webkit-app-region:drag]' : ''} ${mac ? 'pl-24' : ''}`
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
        className={
          projectShell
            ? 'flex min-w-0 items-stretch gap-2'
            : `!no-underline flex min-w-0 gap-2 ${mac ? 'ml-20' : ''}`
        }
      >
        {start}
      </div>
      <div
        data-testid="app-header-end"
        className={
          projectShell
            ? 'ml-auto flex shrink-0 items-center gap-2 py-1.5 [-webkit-app-region:no-drag]'
            : 'flex items-center gap-2 py-1.5 ml-auto'
        }
      >
        {end}
      </div>
    </header>
  )
}
