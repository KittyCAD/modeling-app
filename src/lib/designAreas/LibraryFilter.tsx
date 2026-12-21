import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { Popover, Portal } from '@headlessui/react'
import { useId } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { useApp } from '@src/lib/boot'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { libraryView } from '@src/lib/workspaces/presets'
import { routerService } from '@src/registry/contracts/router'

export function LibraryFilter({
  libraries,
  selected,
  onToggle,
}: {
  libraries: readonly ProjectLibrary[]
  selected: ReadonlySet<string>
  onToggle: (id: string) => void
}) {
  const { registry } = useApp()
  const anchorName = `--library-filter-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const filtered = selected.size < libraries.length
  return (
    <Popover className="flex">
      <Popover.Button
        type="button"
        className={getActionButtonClasses({
          variant: 'secondary',
          size: 'sm',
          iconOnly: true,
          className: 'relative ui-open:!bg-3',
        })}
        aria-label="Filter libraries"
        title={
          filtered
            ? `${selected.size} of ${libraries.length} libraries selected`
            : 'Filter libraries'
        }
        style={{ anchorName }}
      >
        <CustomIcon name="three-dots" aria-hidden="true" />
        {filtered && (
          <span
            aria-hidden="true"
            className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-primary"
          />
        )}
      </Popover.Button>
      <Portal>
        <Popover.Panel
          focus
          role="group"
          aria-label="Project libraries"
          className="workspaceDropdown fixed z-50 flex max-h-[min(20rem,45vh)] w-60 max-w-[calc(100vw-1rem)] flex-col rounded-lg border b-4 bg-default p-1 text-xs text-default shadow-lg"
          style={{
            positionAnchor: anchorName,
            right: 'clamp(0.5rem, anchor(right), 100vw - 15.5rem)',
            top: 'anchor(bottom)',
            marginTop: 4,
            positionTryFallbacks: 'flip-block',
          }}
        >
          {libraries.length > 0 && (
            <div className="min-h-0 overflow-y-auto">
              {libraries.map((library) => (
                <label
                  key={library.id}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-3 focus-within:bg-3"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(library.id)}
                    onChange={() => onToggle(library.id)}
                    className="m-0 h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
                  />
                  <span className="min-w-0 break-words">
                    {library.commandLabel ?? library.title}
                  </span>
                </label>
              ))}
            </div>
          )}
          <div className="shrink-0 border-t b-4 pt-1 mt-1 only:m-0 only:border-0 only:p-0">
            <Popover.Button
              type="button"
              className="menuButton m-0 w-full px-2 py-1.5 hover:!bg-3 focus-visible:!bg-3"
              onClick={() => {
                void Promise.resolve(
                  registry
                    .required(routerService)
                    .navigate(PATHS.HOME + '?workspace=' + libraryView.id, {
                      state: workspaceTabHistory('home:' + crypto.randomUUID()),
                    })
                ).catch(reportRejection)
              }}
            >
              Manage Libraries...
            </Popover.Button>
          </div>
        </Popover.Panel>
      </Portal>
    </Popover>
  )
}
