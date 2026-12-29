import { Menu } from '@headlessui/react'
import {
  ActionButton,
  type ActionButtonProps,
} from '@src/components/ActionButton'
import { getProjectHeaderButtonClasses } from '@src/components/actionButtonStyles'
import { CustomIcon } from '@src/components/CustomIcon'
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

const downloadUrl = () => withSiteBaseURL(`/${APP_DOWNLOAD_PATH}`)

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
      to={downloadUrl()}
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

export function DesktopAppButton({ project }: { project?: Project }) {
  const href = project && projectDesktopUrl(project)
  const download = (
    <ActionButton
      Element="externalLink"
      to={downloadUrl()}
      variant={href ? 'ghost' : 'secondary'}
      size="sm"
      className={href ? 'menuButton' : 'whitespace-nowrap'}
      title="Download desktop app"
    >
      <CustomIcon name="download" className="h-4 w-4" aria-hidden />
      <span className={href ? undefined : 'max-lg:sr-only'}>
        Download desktop app
      </span>
    </ActionButton>
  )
  if (!href) return download

  return (
    <Menu as="div" className="relative flex shrink-0 items-center">
      <a
        href={href}
        className={`${getProjectHeaderButtonClasses()} !rounded-r-none whitespace-nowrap`}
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
      <Menu.Button
        className={`${getProjectHeaderButtonClasses()} relative !rounded-l-none !px-1.5 before:absolute before:inset-y-1.5 before:left-0 before:w-px before:bg-current before:opacity-20 aria-expanded:bg-3`}
        aria-label="Desktop app options"
        title="Desktop app options"
      >
        <CustomIcon name="caretDown" className="h-4 w-4" aria-hidden />
      </Menu.Button>
      <Menu.Items className="studio-menu absolute right-0 top-full z-50 mt-1 flex w-max flex-col p-1">
        <Menu.Item>{download}</Menu.Item>
      </Menu.Items>
    </Menu>
  )
}
