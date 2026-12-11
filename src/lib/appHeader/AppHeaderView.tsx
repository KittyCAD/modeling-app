import { isDesktop } from '@src/lib/isDesktop'
import type { CSSProperties, ReactNode } from 'react'

/** Lay out header content and provide native window spacing and drag regions. */
export function AppHeaderView({
  start,
  end,
  className = '',
  style,
  nativeFileMenuCreated = false,
}: {
  start?: ReactNode
  end?: ReactNode
  className?: string
  style?: CSSProperties
  nativeFileMenuCreated?: boolean
}) {
  return (
    <header
      id="app-header"
      data-testid="app-header"
      data-native-file-menu={nativeFileMenuCreated}
      className={`sticky top-0 z-40 flex w-full shrink-0 select-none items-stretch justify-between gap-2 border-b b-4 bg-2 px-2 ${isDesktop() ? '[-webkit-app-region:drag]' : ''} ${window.electron?.os.isMac ? 'pl-24' : ''} ${className}`}
      style={style}
    >
      <div
        data-testid="app-header-start"
        className="flex min-w-0 items-stretch gap-2"
      >
        {start}
      </div>
      <div
        data-testid="app-header-end"
        className="ml-auto flex shrink-0 items-center gap-2 py-1.5 [-webkit-app-region:no-drag]"
      >
        {end}
      </div>
    </header>
  )
}
