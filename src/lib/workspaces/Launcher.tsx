import { ActionButton } from '@src/components/ActionButton'
import { Popover } from '@headlessui/react'
import { Suspense, useState, type ReactNode } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/statusBarStyles'
import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import type { Presentation } from '@src/lib/workspaces/registry/companions'
import type { Side } from '@src/lib/workspaces/status'

export const control =
  'm-0 flex h-7 shrink-0 items-center gap-1 rounded-md border-0 bg-transparent px-2 text-xs text-default hover:bg-3 focus-visible:outline focus-visible:outline-primary'
export function Badge({ value }: { value: Presentation }) {
  return (
    <>
      <CustomIcon name={value.icon} aria-hidden className="h-4 w-4" />
      <span className="max-w-40 truncate">{value.label}</span>
      {!!value.badge && (
        <span className="rounded-full bg-3 px-1.5 text-xs text-default">
          {value.badge}
        </span>
      )}
    </>
  )
}

export function Launcher({
  top,
  side,
  value,
  children,
}: {
  top: boolean
  value: Presentation
  side: Side
  children: ReactNode
}) {
  const [menu, setMenu] = useState<HTMLDivElement | null>(null)
  return (
    <Popover className="flex items-center">
      <Popover.Button
        className={defaultStatusBarItemClassNames}
        title={value.label + ' tray · ' + (value.detail ?? 'Open')}
      >
        <Badge value={value} />
        <CustomIcon
          name={top ? 'caretDown' : 'caretUp'}
          className="h-3 w-3"
          aria-hidden
        />
      </Popover.Button>
      <Popover.Panel
        focus
        aria-label={value.label}
        role="dialog"
        style={side === 'start' ? { left: 8 } : { right: 8 }}
        data-status-tray=""
        className={`${top ? 'absolute top-full mt-2' : 'fixed bottom-10'} z-50 flex h-[min(26rem,75vh)] w-[min(24rem,95vw)] flex-col overflow-hidden rounded-xl border b-4 bg-default text-default shadow-xl`}
      >
        {({ close }) => (
          <>
            <div className="flex items-center gap-1 border-b b-4 bg-2 px-2 py-1 text-sm">
              <CustomIcon name={value.icon} aria-hidden className="h-4 w-4" />
              {value.label}
              <div ref={setMenu} className="ml-auto flex" />
              <ActionButton
                Element="button"
                variant="ghost"
                size="sm"
                iconOnly
                type="button"
                aria-label={'Close ' + value.label}
                onClick={() => close()}
              >
                <CustomIcon name="close" className="h-4 w-4" />
              </ActionButton>
            </div>
            <AreaMenuTarget.Provider value={menu}>
              <Suspense fallback={null}>{children}</Suspense>
            </AreaMenuTarget.Provider>
          </>
        )}
      </Popover.Panel>
    </Popover>
  )
}
