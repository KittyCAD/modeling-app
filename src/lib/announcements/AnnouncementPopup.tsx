import type { Announcement } from '@kittycad/lib'
import { CustomIcon } from '@src/components/CustomIcon'
import { useEffect, useId, useRef, useState } from 'react'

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

function wasDismissed(key: string) {
  try {
    return window.localStorage.getItem(key) === 'true'
  } catch {
    // Don't repeatedly interrupt someone if dismissal storage is inaccessible.
    return true
  }
}

export function AnnouncementPopup({
  announcement,
  userId,
}: {
  announcement: PopupAnnouncement
  userId: string
}) {
  const { id, title, body, video } = announcement
  const storageKey = 'zoo.popup.dismissed.' + userId + '.' + id
  const [dismissed, setDismissed] = useState(() => wasDismissed(storageKey))
  const headingId = useId()
  const videoRef = useRef<HTMLVideoElement>(null)
  const [soundOn, setSoundOn] = useState(false)
  const [videoFailed, setVideoFailed] = useState(false)
  const [imageFailed, setImageFailed] = useState(false)

  useEffect(() => {
    if (dismissed) return
    function onStorage(event: StorageEvent) {
      if (event.key === storageKey && event.newValue === 'true') {
        setDismissed(true)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [dismissed, storageKey])

  function dismiss() {
    setDismissed(true)
    try {
      window.localStorage.setItem(storageKey, 'true')
    } catch (error) {
      console.warn('Could not save announcement dismissal', error)
    }
  }

  function toggleSound() {
    const player = videoRef.current
    if (!player) return
    if (player.volume === 0) player.volume = 0.5
    player.muted = soundOn
  }

  if (dismissed) return null

  const movie = mediaUrl(video?.url)
  const cover = mediaUrl(video?.cover_url)?.href
  const hasVideo = movie?.origin === 'https://zoo.dev' && !videoFailed
  const showImage = !video?.url && cover && !imageFailed

  return (
    <section
      role="dialog"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation()
          dismiss()
        }
      }}
      className={`fixed bottom-12 right-4 z-10 max-h-[calc(100dvh-7rem)] w-[calc(100vw-2rem)] ${hasVideo || showImage ? 'max-w-lg' : 'max-w-md'} overflow-y-auto rounded-xl border b-4 bg-default p-5 text-default shadow-2xl [overflow-wrap:anywhere]`}
    >
      <div className="mb-4 flex items-center justify-between">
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
      <h2
        id={headingId}
        className="m-0 text-xl font-semibold leading-7 tracking-tight"
      >
        {title}
      </h2>
      {body && (
        <p className="mb-0 mt-2 whitespace-pre-wrap text-sm leading-6 text-2">
          {body}
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-end gap-3 text-sm font-medium">
        {hasVideo && (
          <button
            type="button"
            aria-label="Sound"
            aria-pressed={soundOn}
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
    </section>
  )
}
