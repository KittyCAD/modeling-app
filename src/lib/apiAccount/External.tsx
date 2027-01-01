import { type ReactNode } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'

export function External({
  href,
  children,
}: {
  href: string
  children: ReactNode
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={openExternalBrowserIfDesktop(href)}
      className="inline-flex items-center gap-1 text-xs font-medium text-default underline underline-offset-2 decoration-primary hover:decoration-current focus-visible:outline-primary"
    >
      {children}
      <CustomIcon
        name="arrowRight"
        className="h-3 w-3 shrink-0 -rotate-45"
        aria-hidden
      />
    </a>
  )
}
