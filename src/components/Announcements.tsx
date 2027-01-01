import type { Announcement } from '@kittycad/lib'
import { MarkdownText } from '@src/components/MarkdownText'
import { AnnouncementPopup } from '@src/lib/announcements/AnnouncementPopup'
import { useAnnouncements } from '@src/lib/announcements/useAnnouncements'

export function LatestAnnouncementPopup({
  userId,
  suspendShortcuts,
}: {
  userId: string
  suspendShortcuts?: () => () => void
}) {
  const { popup } = useAnnouncements()
  return popup ? (
    <AnnouncementPopup
      key={userId + '.' + popup.id}
      announcement={popup}
      userId={userId}
      suspendShortcuts={suspendShortcuts}
    />
  ) : null
}

export function Announcements() {
  const { banners } = useAnnouncements()
  return banners.map((announcement) => (
    <AnnouncementBanner key={announcement.id} announcement={announcement} />
  ))
}

function AnnouncementBanner({ announcement }: { announcement: Announcement }) {
  return (
    <section
      data-testid="announcement-banner"
      className="my-2 rounded-lg border border-primary/30 bg-chalkboard-10 px-4 py-3 text-xs dark:border-primary/40 dark:bg-chalkboard-90"
    >
      <p className="mb-2 font-bold text-primary">{announcement.title}</p>
      {announcement.body && (
        <MarkdownText
          text={announcement.body}
          className="leading-5 text-chalkboard-90 dark:text-chalkboard-20 [&_p+p]:mt-2"
        />
      )}
    </section>
  )
}
