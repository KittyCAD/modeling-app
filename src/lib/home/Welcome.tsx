import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { Announcements } from '@src/components/Announcements'
import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { PATHS } from '@src/lib/paths'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { keymapService } from '@src/registry/contracts/keymap'
import { useMemo } from 'react'
import { useHomeLibraries } from '@src/lib/home/useHomeLibraries'
import { librarySearch } from '@src/lib/home/librarySearch'
export default function Welcome() {
  useSignals()
  const { auth, commands, registry } = useApp()
  const {
    selectedProjectLibrary,
    projectLibraries,
    canCreateInLibrary,
    openCreateProjectCommand,
    openImportProjectCommand,
    location,
  } = useHomeLibraries()
  const { query } = useMemo(() => librarySearch(registry), [registry])
  const keymap = registry.optional(keymapService)
  const apiToken = auth.useToken()
  const userId = auth.useUser()?.id
  const homeSidebarItems = registry.observe(homeSidebarItemsFacet).value
  const sidebarButtonClasses =
    'flex items-center p-2 gap-2 leading-tight border-transparent dark:border-transparent enabled:dark:border-transparent enabled:hover:border-primary/50 enabled:dark:hover:border-inherit active:border-primary dark:bg-transparent hover:bg-transparent'
  return (
    <div className="h-full overflow-auto p-4 lg:p-6">
      <aside
        data-testid="home-sidebar"
        className="flex min-h-full flex-col justify-between gap-6"
      >
        <ul className="flex flex-col">
          <li className="contents">
            <ActionButton
              Element="button"
              onClick={openCreateProjectCommand}
              className={sidebarButtonClasses}
              iconStart={{
                icon: 'plus',
                bgClassName: '!bg-transparent rounded-sm',
              }}
              data-testid="home-new-file"
            >
              Create project
            </ActionButton>
          </li>
          {projectLibraries.some(canCreateInLibrary) && (
            <li className="contents">
              <ActionButton
                Element="button"
                tabIndex={0}
                onClick={openImportProjectCommand}
                className={sidebarButtonClasses}
                iconStart={{
                  icon: 'importFolder',
                  bgClassName: '!bg-transparent rounded-sm',
                }}
              >
                Import project
              </ActionButton>
            </li>
          )}
          <li className="contents">
            <ActionButton
              Element="button"
              onClick={() =>
                selectCommand(commands, {
                  groupId: 'application',
                  name: 'create-a-sample',
                  argDefaultValues: {
                    source: 'kcl-samples',
                    ...(selectedProjectLibrary
                      ? {
                          libraryId: selectedProjectLibrary.id,
                        }
                      : {}),
                  },
                })
              }
              className={sidebarButtonClasses}
              iconStart={{
                icon: 'importFile',
                bgClassName: '!bg-transparent rounded-sm',
              }}
              data-testid="home-create-from-sample"
            >
              Create from a sample
            </ActionButton>
          </li>
        </ul>
        <ul className="flex flex-col">
          <li className="contents">
            <Announcements
              token={apiToken}
              suspendShortcuts={keymap?.suspendListening}
              popupUserId={
                location.pathname === PATHS.HOME &&
                !query &&
                commands.actor.getSnapshot().matches('Closed')
                  ? userId
                  : undefined
              }
            />
          </li>
          {homeSidebarItems
            .filter((item) => item.isVisible?.() ?? true)
            .map(({ id, Component }) => (
              <li key={id} className="contents">
                <Component className={sidebarButtonClasses} />
              </li>
            ))}
          <li className="contents">
            <ActionButton
              Element="externalLink"
              to={withSiteBaseURL('/account')}
              onClick={openExternalBrowserIfDesktop(
                withSiteBaseURL('/account')
              )}
              className={sidebarButtonClasses}
              iconStart={{
                icon: 'person',
                bgClassName: '!bg-transparent rounded-sm',
              }}
              data-testid="home-account"
            >
              View your account
            </ActionButton>
          </li>
          <li className="contents">
            <ActionButton
              Element="externalLink"
              to={withSiteBaseURL('/blog')}
              onClick={openExternalBrowserIfDesktop(withSiteBaseURL('/blog'))}
              className={sidebarButtonClasses}
              iconStart={{
                icon: 'glasses',
                bgClassName: '!bg-transparent rounded-sm',
              }}
              data-testid="home-blog"
            >
              Read the Zoo blog
            </ActionButton>
          </li>
        </ul>
      </aside>
    </div>
  )
}
