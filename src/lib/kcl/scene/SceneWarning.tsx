import type { ReactNode } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'

export function SceneWarning({
  title,
  details,
  action,
  children,
}: {
  title: string
  details?: string
  action?: { label: string; onClick: () => void }
  children: ReactNode
}) {
  return (
    <div className="pointer-events-none absolute inset-x-4 bottom-16 z-40 flex max-h-[calc(100%-5rem)] justify-center">
      <div
        role="presentation"
        onMouseUp={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        className="pointer-events-auto flex w-full max-w-xl items-start gap-4 overflow-auto rounded-xl border b-4 border-l-4 !border-l-destroy-50 bg-default p-4 text-default shadow-xl sm:p-5"
      >
        <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-destroy-10 text-destroy-80 dark:bg-destroy-80/60 dark:text-destroy-20">
          <CustomIcon
            name="close"
            className="size-6 rounded-full border-2 border-current"
            aria-hidden
          />
        </div>
        <div className="min-w-0 flex-1">
          <div role="alert">
            <h2 className="text-xl font-semibold leading-tight text-destroy-80 dark:text-destroy-20">
              {title}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-2">{children}</p>
          </div>
          {(action || details) && (
            <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-2">
              {action && (
                <ActionButton
                  Element="button"
                  type="button"
                  tabIndex={0}
                  className="min-h-8 bg-2 px-3 font-medium"
                  onClick={action.onClick}
                >
                  {action.label}
                </ActionButton>
              )}
              {details && (
                <details className="min-w-0 max-w-full text-xs text-2 open:basis-full">
                  <summary className="cursor-pointer py-1 font-medium">
                    Technical details
                  </summary>
                  <p className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded bg-2 p-2 font-mono">
                    {details}
                  </p>
                </details>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
