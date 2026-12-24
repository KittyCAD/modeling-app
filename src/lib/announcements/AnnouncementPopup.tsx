import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { announcementDismissals } from '@src/lib/announcements/registry/contract'
import {
  dismissalMarker,
  type DismissalMarker,
  type Dismissals,
} from '@src/lib/announcements/dismissals'
import { Dialog } from '@headlessui/react'
import type { Announcement } from '@kittycad/lib'
import { CustomIcon } from '@src/components/CustomIcon'
import { useEffect, useMemo, useRef, useState } from 'react'

// The SDK pager preserves the API's optional media fields even on SDK versions
// whose generated Announcement type doesn't include them yet.
type PopupAnnouncement = Announcement & {
  video?: { url?: string; cover_url?: string }
}

function mediaUrl(value?: string) {
  if (!value || !URL.canParse(value)) return
  const url = new URL(value)
  if (url.protocol === 'https:' && !url.username && !url.password) return url
}

export function AnnouncementPopup({
  announcement,
  userId,
  suspendShortcuts,
}: {
  announcement: PopupAnnouncement
  userId: string
  suspendShortcuts?: () => () => void
}) {
  useSignals()
  const marker = useMemo(
    () => dismissalMarker(announcement.id),
    [announcement.id]
  )
  const dismissals = useApp().registry.optional(announcementDismissals)?.value
  if (
    marker instanceof Error ||
    !dismissals ||
    dismissals.accountId !== userId ||
    dismissals.dismissed(marker.id)
  )
    return null
  return (
    <Popup
      key={dismissals.key}
      announcement={announcement}
      marker={marker}
      dismissals={dismissals}
      suspendShortcuts={suspendShortcuts}
    />
  )
}

function Popup({
  announcement,
  dismissals,
  marker,
  suspendShortcuts,
}: {
  announcement: PopupAnnouncement
  marker: DismissalMarker
  dismissals: Dismissals
  suspendShortcuts?: () => () => void
}) {
  const { title, body, video } = announcement
  const [ready, setReady] = useState<Dismissals>()
  const open = ready === dismissals
  const videoRef = useRef<HTMLVideoElement>(null)
  const [soundOn, setSoundOn] = useState(false)
  const [videoFailed, setVideoFailed] = useState(false)
  const [imageFailed, setImageFailed] = useState(false)

  useEffect(() => {
    let active = true
    void dismissals.shouldShow(marker).then((show) => {
      if (
        active &&
        show &&
        !document.querySelector('[aria-modal="true"], dialog[open]')
      )
        setReady(dismissals)
    })
    return () => {
      active = false
    }
  }, [dismissals, marker])

  useEffect(() => {
    if (open) return suspendShortcuts?.()
  }, [open, suspendShortcuts])

  function dismiss() {
    void dismissals.dismiss(marker)
  }

  function toggleSound() {
    const player = videoRef.current
    if (!player) return
    if (player.volume === 0) player.volume = 0.5
    player.muted = soundOn
  }

  if (!open) return null

  const movie = mediaUrl(video?.url)
  const cover = mediaUrl(video?.cover_url)?.href
  const hasVideo = movie?.origin === 'https://zoo.dev' && !videoFailed
  const showImage = !video?.url && cover && !imageFailed

  return (
    <Dialog
      open
      onClose={dismiss}
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40 backdrop-blur-sm"
    >
      <div className="flex min-h-full items-center justify-center p-4">
        <Dialog.Panel
          onKeyDown={(event) => {
            // Handle Escape before the command bar consumes it at document level.
            if (event.key === 'Escape' && !event.defaultPrevented) {
              event.stopPropagation()
              dismiss()
            }
          }}
          className={`w-full ${hasVideo || showImage ? 'max-w-2xl' : 'max-w-md'} min-w-0 rounded-xl border b-4 bg-default p-6 text-default shadow-2xl [overflow-wrap:anywhere]`}
        >
          <div className="mb-5 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-2">
              <CustomIcon
                aria-hidden="true"
                name="sparkles"
                className="h-5 w-5 text-primary"
              />
              Zoo Design Studio
            </div>
            <button
              type="button"
              aria-label="Close announcement"
              onClick={dismiss}
              className="-m-1.5 rounded-md border-none p-1.5 text-2 hover:bg-2 focus-visible:ring-2 focus-visible:ring-primary"
            >
              <CustomIcon name="close" className="h-5 w-5" />
            </button>
          </div>
          {hasVideo && (
            <video
              aria-label={title}
              ref={videoRef}
              controls
              muted
              onVolumeChange={({ currentTarget }) => {
                setSoundOn(!currentTarget.muted && currentTarget.volume > 0)
              }}
              onError={() => setVideoFailed(true)}
              playsInline
              preload={cover ? 'none' : 'metadata'}
              poster={cover}
              src={movie.href}
              className="mb-5 aspect-video max-h-[50vh] w-full rounded-lg bg-2 object-contain"
            />
          )}
          {showImage && (
            <img
              src={cover}
              alt={title}
              onError={() => setImageFailed(true)}
              className="mb-5 max-h-[50vh] w-full rounded-lg object-contain"
            />
          )}
          <Dialog.Title className="text-xl font-semibold leading-7 tracking-tight">
            {title}
          </Dialog.Title>
          {body && (
            <Dialog.Description className="mt-2 whitespace-pre-wrap text-sm leading-6 text-2">
              {body}
            </Dialog.Description>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
            {hasVideo && (
              <button
                type="button"
                aria-label="Sound"
                aria-pressed={soundOn}
                title={soundOn ? 'Turn sound off' : 'Turn sound on'}
                onClick={toggleSound}
                className="m-0 mr-auto flex items-center gap-2 rounded-md border-none px-2 py-2 text-sm font-medium text-2 hover:bg-2 focus-visible:ring-2 focus-visible:ring-primary"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                >
                  <path d="M2 7h3l5-4v14l-5-4H2z" />
                  <path
                    d={
                      soundOn
                        ? 'M13 7a5 5 0 0 1 0 6M16 4a9 9 0 0 1 0 12'
                        : 'M13 8l5 5m0-5-5 5'
                    }
                  />
                </svg>
                {soundOn ? 'Sound on' : 'Sound off'}
              </button>
            )}
            <button
              type="button"
              onClick={dismiss}
              className="m-0 rounded-md px-4 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-primary"
            >
              Dismiss
            </button>
          </div>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
}
