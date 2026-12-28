import { createContext, type ReactNode, useContext } from 'react'
import type { Announcement } from '@kittycad/lib'
import { MarkdownText } from '@src/components/MarkdownText'
import { AnnouncementPopup } from '@src/lib/announcements/AnnouncementPopup'
import { useAnnouncements } from '@src/lib/announcements/useAnnouncements'

const BannerContext = createContext<ReactNode>(null)

export function Announcements({
  children,
  token,
  popupUserId,
  suspendShortcuts,
}: {
  children?: ReactNode
  token?: string
  popupUserId?: string
  suspendShortcuts?: () => () => void
}) {
  const { popup, banners } = useAnnouncements(token)
  const list = banners.map((announcement) => (
    <AnnouncementBanner key={announcement.id} announcement={announcement} />
  ))

  return (
    <BannerContext.Provider value={list}>
      {popup && popupUserId && (
        <AnnouncementPopup
          key={popupUserId + '.' + popup.id}
          announcement={popup}
          userId={popupUserId}
          suspendShortcuts={suspendShortcuts}
        />
      )}
      {children ?? list}
    </BannerContext.Provider>
  )
}

export function AnnouncementBanners({ token }: { token?: string }) {
  // Welcome can also be placed in a workspace without Home's popup.
  return useContext(BannerContext) ?? <Announcements token={token} />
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
