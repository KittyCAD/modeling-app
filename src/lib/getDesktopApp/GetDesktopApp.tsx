import { ActionButton } from '@src/components/ActionButton'
import { getProjectHeaderButtonClasses } from '@src/components/actionButtonStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import { HeaderTooltip } from '@src/lib/appHeader/HeaderTooltip'
import { desktopDownloadUrl } from '@src/lib/appVersion'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { getDesktopHandoffUrl } from '@src/lib/navigation/desktop'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectMenuItemProps } from '@src/lib/projectSession/next/projectMenu'
import { cloudProjectId } from '@src/lib/projectSession/next/types'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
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
          href={desktopDownloadUrl()}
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
  const href = projectWorkspaceHref({
    scope: 'project',
    project: { kind: 'cloud', id, versionId },
  })
  return getDesktopHandoffUrl(new URL(href, window.location.origin))
}

export function DesktopMenuItem({
  session,
  className,
  close,
  hrefFor,
}: ProjectMenuItemProps & {
  hrefFor: (session: OpenProjectSession) => string | undefined
}) {
  return (
    <li className="contents">
      <ActionButton
        Element="button"
        className={className}
        onClick={() => {
          const href = hrefFor(session)
          if (href) openInDesktopApp(href)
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
      <CustomIcon name="desktop" />
      {showLabel && (
        <span className="whitespace-nowrap max-lg:hidden">
          {OPEN_IN_DESKTOP_APP}
        </span>
      )}
      <HeaderTooltip>{OPEN_IN_DESKTOP_APP}</HeaderTooltip>
    </a>
  )
}
