import {
  ActionButton,
  type ActionButtonProps,
} from '@src/components/ActionButton'
import { getProjectHeaderButtonClasses } from '@src/components/actionButtonStyles'
import { HeaderTooltip } from '@src/lib/appHeader/HeaderTooltip'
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
import { useEffect, useState } from 'react'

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

const desktopButtonSeenKey = 'zds.desktopAppButton.seen'

function useDesktopAppIntro() {
  const [showIntro, setShowIntro] = useState(() => {
    try {
      return localStorage.getItem(desktopButtonSeenKey) !== 'true'
    } catch {
      return true
    }
  })

  useEffect(() => {
    if (!showIntro) return
    const wide = window.matchMedia('(min-width: 1024px)')
    let timer: number | undefined

    function finish() {
      setShowIntro(false)
      try {
        localStorage.setItem(desktopButtonSeenKey, 'true')
      } catch {}
    }
    function schedule() {
      window.clearTimeout(timer)
      if (document.hidden || !wide.matches) return
      timer = window.setTimeout(finish, 5000)
    }

    schedule()
    wide.addEventListener('change', schedule)
    document.addEventListener('visibilitychange', schedule)
    return () => {
      window.clearTimeout(timer)
      wide.removeEventListener('change', schedule)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [showIntro])

  return showIntro
}

export function DesktopAppButton({ project }: { project: Project }) {
  const label = 'Open in desktop app'
  const intro = useDesktopAppIntro()
  const [heldByPointer, setHeldByPointer] = useState(false)
  const [heldByFocus, setHeldByFocus] = useState(false)
  const showLabel = intro || heldByPointer || heldByFocus

  return (
    <a
      href={projectDesktopUrl(project)}
      className={`${getProjectHeaderButtonClasses()} ${showLabel ? 'max-lg:!px-1.5' : '!px-1.5'}`}
      aria-label={label}
      onPointerEnter={() => setHeldByPointer(showLabel)}
      onPointerLeave={() => setHeldByPointer(false)}
      onFocus={() => setHeldByFocus(showLabel)}
      onBlur={() => setHeldByFocus(false)}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
      >
        <rect x="1.5" y="2.5" width="13" height="9" rx="1" />
        <path d="M8 12v2M5 14.5h6" />
      </svg>
      {showLabel && (
        <span className="whitespace-nowrap max-lg:hidden">{label}</span>
      )}
      <HeaderTooltip>{label}</HeaderTooltip>
    </a>
  )
}
