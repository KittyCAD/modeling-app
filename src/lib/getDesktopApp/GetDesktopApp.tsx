import {
  ActionButton,
  type ActionButtonProps,
} from '@src/components/ActionButton'
import { getProjectHeaderButtonClasses } from '@src/components/actionButtonStyles'
import { getDesktopHandoffUrl } from '@src/lib/navigation/desktop'
import type { ProjectMenuItemProps } from '@src/lib/projectSession/next/projectMenu'
import {
  cloudProjectId,
  type Project,
} from '@src/lib/projectSession/next/types'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { HomeSidebarItemProps } from '@src/registry/contracts/homeSidebar'
import type { ProjectExplorerProjectMenuItemComponentProps } from '@src/registry/contracts/projectExplorer'
import { APP_DOWNLOAD_PATH } from '@src/routes/utils'

function GetDesktopAppLink({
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
      iconStart={showIcon ? { icon: 'download' } : undefined}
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
}: Pick<ProjectMenuItemProps, 'className' | 'close'>) {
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

function desktopUrl(id: string | undefined, versionId?: string) {
  if (!id) return
  const href = projectWorkspaceHref({
    scope: 'project',
    project: { kind: 'cloud', id, versionId },
  })
  return getDesktopHandoffUrl(new URL(href, window.location.origin))
}

function projectDesktopUrl(project: Project) {
  return desktopUrl(cloudProjectId(project), project.version?.versionId)
}

export function ProjectMenuOpenInDesktopApp(
  props: ProjectMenuItemProps | ProjectExplorerProjectMenuItemComponentProps
) {
  const href =
    'session' in props
      ? projectDesktopUrl(props.session.project.value)
      : desktopUrl(props.context.project.cloudProjectId)
  if (!href) return null

  return (
    <li className="contents">
      <ActionButton
        Element="button"
        className={props.className}
        onClick={() => {
          window.location.href = href
          props.close()
        }}
      >
        <span className="min-w-0 flex-1 truncate">Open in desktop app</span>
      </ActionButton>
    </li>
  )
}

export function DesktopAppButton({ project }: { project: Project }) {
  return (
    <a
      href={projectDesktopUrl(project)}
      className={`${getProjectHeaderButtonClasses()} whitespace-nowrap`}
      title="Open in desktop app"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        className="text-primary"
      >
        <rect x="1.5" y="2.5" width="13" height="9" rx="1" />
        <path d="M8 12v2M5 14.5h6" />
      </svg>
      <span className="max-lg:sr-only">Open in desktop app</span>
    </a>
  )
}
