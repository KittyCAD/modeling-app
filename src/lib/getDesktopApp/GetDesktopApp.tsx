import {
  ActionButton,
  type ActionButtonProps,
} from '@src/components/ActionButton'
import { getProjectHeaderButtonClasses } from '@src/components/actionButtonStyles'
import { HeaderTooltip } from '@src/lib/appHeader/HeaderTooltip'
import { APP_DOWNLOAD_PATH } from '@src/lib/appVersion'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { getDesktopHandoffUrl } from '@src/lib/navigation/desktop'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { cloudProjectId } from '@src/lib/projectSession/next/types'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { HomeSidebarItemProps } from '@src/registry/contracts/homeSidebar'
import type { ProjectExplorerProjectMenuItemComponentProps } from '@src/registry/contracts/projectExplorer'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'

export const OPEN_IN_DESKTOP_APP = 'Open in desktop app'

function offerDesktopDownload() {
  const id = 'desktop-app-download'
  const dismiss = () => toast.dismiss(id)
  toast(
    <div className="flex items-center gap-2 text-sm">
      <span>
        Didn't open?{' '}
        <a
          className="text-link underline"
          href={withSiteBaseURL(`/${APP_DOWNLOAD_PATH}`)}
          target="_blank"
          rel="noreferrer"
          onClick={dismiss}
        >
          Download desktop app
        </a>
      </span>
      <ActionButton
        Element="button"
        variant="ghost"
        size="sm"
        iconOnly
        iconStart={{ icon: 'close' }}
        aria-label="Dismiss"
        onClick={dismiss}
      />
    </div>,
    { id, duration: 10_000 }
  )
}

export function openInDesktopApp(href: string) {
  window.location.href = href
  offerDesktopDownload()
}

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

function desktopUrl(id: string, versionId?: string) {
  const href = projectWorkspaceHref({
    scope: 'project',
    project: { kind: 'cloud', id, versionId },
  })
  return getDesktopHandoffUrl(new URL(href, window.location.origin))
}

export function projectDesktopUrl(
  session: OpenProjectSession | undefined,
  cloudRoot: string | undefined
) {
  if (!session || session.signal.aborted) return
  const project = session.project.value
  const id = cloudProjectId(project)
  if (!id || !REGEXP_UUIDV4.test(id)) return
  const versionId = project.version?.versionId
  if (
    !versionId &&
    (!cloudRoot || fsZds.join(cloudRoot, id) !== project.contents.path)
  )
    return
  return desktopUrl(id, versionId)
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
          openInDesktopApp(desktopUrl(id, versionId))
          close()
        }}
      >
        <span className="min-w-0 flex-1 truncate">{OPEN_IN_DESKTOP_APP}</span>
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

export function DesktopAppButton({ href }: { href: string }) {
  const intro = useDesktopAppIntro()
  const [heldByPointer, setHeldByPointer] = useState(false)
  const [heldByFocus, setHeldByFocus] = useState(false)
  const showLabel = intro || heldByPointer || heldByFocus

  return (
    <a
      href={href}
      className={`${getProjectHeaderButtonClasses()} !mr-1 ${showLabel ? 'max-lg:!px-1.5' : '!px-1.5'}`}
      aria-label={OPEN_IN_DESKTOP_APP}
      onClick={offerDesktopDownload}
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
        <span className="whitespace-nowrap max-lg:hidden">
          {OPEN_IN_DESKTOP_APP}
        </span>
      )}
      <HeaderTooltip>{OPEN_IN_DESKTOP_APP}</HeaderTooltip>
    </a>
  )
}
