import { reportRejection } from '@src/lib/trap'
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  readSettingsSection,
  settingsLink,
  settingsVisit,
  withoutSettings,
  type SettingsSection,
} from '@src/lib/settings/navigation'
import { useNavigation } from '@src/lib/navigation/NavigationView'

type Navigation = {
  section: SettingsSection
  select: (section: SettingsSection) => void
  close: () => void
}
const Context = createContext<Navigation | undefined>(undefined)

export function useSettingsNavigation() {
  const navigation = useContext(Context)
  // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- A missing provider is a programming error.
  if (!navigation) throw new Error('Missing Settings dialog')
  return navigation
}

/** The route adapter restores direct links and history visits. Fields only select typed sections. */
export function SettingsNavigation({ children }: { children: ReactNode }) {
  const { entry: location, navigate } = useNavigation()
  const [initial] = useState(() => readSettingsSection(location))
  const visit = settingsVisit(location.state)
  const { tab, target } = visit?.section ?? initial
  const [repeat, setRepeat] = useState(0)
  const navigation: Navigation = {
    // Reveal the row on each selection, even when the URL stays the same.
    section: useMemo(() => ({ tab, target, repeat }), [tab, target, repeat]),
    select(section) {
      const { to, state } = settingsLink(location, section)
      if (to !== location.pathname + location.search + location.hash)
        void Promise.resolve(navigate(to, { state, replace: true })).catch(
          reportRejection
        )
      else if (section.target) setRepeat((count) => count + 1)
    },
    close() {
      if (visit?.fromApp)
        return void Promise.resolve(navigate(-1)).catch(reportRejection)
      const { pathname, search, state } = withoutSettings(location)
      void Promise.resolve(
        navigate(pathname + search, { replace: true, state })
      ).catch(reportRejection)
    },
  }
  return <Context.Provider value={navigation}>{children}</Context.Provider>
}
