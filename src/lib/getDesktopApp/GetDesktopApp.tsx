import {
  ActionButton,
  type ActionButtonProps,
} from '@src/components/ActionButton'
import { getDesktopHandoffUrl } from '@src/lib/navigation/desktop'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { HomeSidebarItemProps } from '@src/registry/contracts/homeSidebar'
import type { ProjectExplorerProjectMenuItemComponentProps } from '@src/registry/contracts/projectExplorer'
import { APP_DOWNLOAD_PATH } from '@src/routes/utils'

const downloadIcon = {
  icon: 'download' as const,
}

export function GetDesktopAppLink({
  className,
  testId,
  onMouseUp,
  showIcon = false,
  variant,
}: {
  className: string
  testId: string
  onMouseUp?: () => void
  showIcon?: boolean
  variant?: ActionButtonProps['variant']
}) {
  return (
    <ActionButton
      Element="externalLink"
      variant={variant}
      to={withSiteBaseURL(`/${APP_DOWNLOAD_PATH}`)}
      className={className}
      iconStart={showIcon ? downloadIcon : undefined}
      aria-label="Get desktop app"
      data-testid={testId}
      onMouseUp={onMouseUp}
    >
      <span className="min-w-0 flex-1 truncate">Get desktop app</span>
    </ActionButton>
  )
}

export function HomeGetDesktopApp({ className }: HomeSidebarItemProps) {
  return (
    <GetDesktopAppLink
      className={className}
      testId="home-get-desktop-app"
      showIcon
      variant="ghost"
    />
  )
}

export function ProjectMenuGetDesktopApp({
  className,
  close,
}: ProjectExplorerProjectMenuItemComponentProps) {
  return (
    <li className="contents">
      <GetDesktopAppLink
        className={className}
        testId="project-menu-get-desktop-app"
        onMouseUp={close}
      />
    </li>
  )
}

export function ProjectMenuOpenInDesktopApp({
  context: { project },
  className,
  close,
}: ProjectExplorerProjectMenuItemComponentProps) {
  return (
    <OpenInDesktopAppLink
      id={project.cloudProjectId}
      className={className}
      close={close}
    />
  )
}

/** The handoff needs a cloud identity, not a legacy project controller. */
export function OpenInDesktopAppLink({
  id,
  versionId,
  className,
  close,
}: {
  id: string | undefined
  versionId?: string
  className: string
  close: () => void
}) {
  if (!id) return null

  return (
    <li className="contents">
      <ActionButton
        Element="button"
        className={className}
        onClick={() => {
          window.location.href = getDesktopHandoffUrl(
            new URL(
              projectWorkspaceHref({
                scope: 'project',
                project: { kind: 'cloud', id, versionId },
              }),
              window.location.origin
            )
          )
          close()
        }}
      >
        <span className="min-w-0 flex-1 truncate">Open in desktop app</span>
      </ActionButton>
    </li>
  )
}
