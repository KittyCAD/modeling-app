import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { Announcements } from '@src/components/Announcements'
import { reportRejection } from '@src/lib/trap'
import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { keymapService } from '@src/registry/contracts/keymap'
import { useMemo } from 'react'
import HomeInvitation from '@src/lib/home/HomeInvitation'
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
    navigation,
  } = useHomeLibraries()
  const { query } = useMemo(() => librarySearch(registry), [registry])
  const keymap = registry.optional(keymapService)
  const apiToken = auth.useToken()
  const userId = auth.useUser()?.id
  const homeSidebarItems = registry.observe(homeSidebarItemsFacet).value
  const sidebarButtonClasses = '!justify-start text-left'
  return (
    <div className="h-full overflow-auto p-4 lg:p-6">
      <aside
        data-testid="home-sidebar"
        className="flex min-h-full flex-col justify-between gap-6"
      >
        <ul className="flex flex-col gap-1">
          <li className="contents">
            <HomeInvitation />
          </li>
          <li className="contents">
            <ActionButton
              variant="primary"
              size="md"
              Element="button"
              onClick={openCreateProjectCommand}
              className={sidebarButtonClasses}
              iconStart={{ icon: 'plus' }}
              data-testid="home-new-file"
            >
              Create project
            </ActionButton>
          </li>
          {projectLibraries.some(canCreateInLibrary) && (
            <li className="contents">
              <ActionButton
                variant="secondary"
                size="md"
                Element="button"
                tabIndex={0}
                onClick={openImportProjectCommand}
                className={sidebarButtonClasses}
                iconStart={{ icon: 'importFolder' }}
              >
                Import project
              </ActionButton>
            </li>
          )}
          <li className="contents">
            <ActionButton
              variant="secondary"
              size="md"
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
              iconStart={{ icon: 'importFile' }}
              data-testid="home-create-from-sample"
            >
              Create from a sample
            </ActionButton>
          </li>
        </ul>
        <ul className="flex flex-col gap-1">
          <li className="contents">
            <Announcements
              token={apiToken}
              suspendShortcuts={keymap?.suspendListening}
              popupUserId={
                navigation.dashboard &&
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
              variant="ghost"
              size="md"
              Element="button"
              onClick={() => {
                void registry
                  .required(workspaceTabsService)
                  .openGlobal('account', 'account.profile')
                  .catch(reportRejection)
              }}
              className={sidebarButtonClasses}
              iconStart={{ icon: 'person' }}
              data-testid="home-account"
            >
              View your account
            </ActionButton>
          </li>
          <li className="contents">
            <ActionButton
              variant="ghost"
              size="md"
              Element="externalLink"
              to={withSiteBaseURL('/blog')}
              onClick={openExternalBrowserIfDesktop(withSiteBaseURL('/blog'))}
              className={sidebarButtonClasses}
              iconStart={{ icon: 'glasses' }}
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
