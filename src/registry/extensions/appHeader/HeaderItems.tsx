import ProjectSidebarMenu from '@src/components/ProjectSidebarMenu'
import UserSidebarMenu from '@src/components/UserSidebarMenu'
import { AppContext } from '@src/lib/appContext'
import { useContext } from 'react'
import { APP_NAME } from '@src/lib/constants'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import type { AppHeaderItemProps } from '@src/registry/contracts/appHeader'
import type { AuthRegistryService } from '@src/registry/contracts/auth'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export function ProjectHeaderItem({ context }: AppHeaderItemProps) {
  switch (context.type) {
    case 'project':
      return null
    case 'legacy-project':
      return <LegacyProjectMenu context={context} />
    case 'home':
      return (
        <span className="hidden self-center px-2 text-sm lg:block">
          {APP_NAME}
        </span>
      )
  }
}

function LegacyProjectMenu({
  context,
}: {
  context: Extract<AppHeaderItemProps['context'], { type: 'legacy-project' }>
}) {
  const app = useContext(AppContext)
  if (!app) return null
  return (
    <ProjectSidebarMenu app={app} enableMenu {...context}>
      {context.projectMenuChildren}
    </ProjectSidebarMenu>
  )
}

export function AccountMenu({
  auth,
  fileOperations,
  context,
}: {
  auth: AuthRegistryService
  fileOperations: FileOperationsRegistryService
  context: AppHeaderItemProps['context']
}) {
  const user = auth.useUser()
  return (
    <UserSidebarMenu
      user={user}
      fileOperations={fileOperations}
      onSignOut={() => auth.send({ type: 'Log out' })}
      onSignOutAll={() => auth.send({ type: 'Log out all' })}
      settingsBasePath={
        context.type === 'legacy-project'
          ? (context.absoluteFilePath ?? PATHS.HOME)
          : PATHS.HOME
      }
      settingsRoute={
        context.type === 'project'
          ? (section, search) =>
              buildDialogUrl(
                context.settingsBasePath,
                PATHS.SETTINGS,
                search,
                section
              )
          : undefined
      }
    />
  )
}
