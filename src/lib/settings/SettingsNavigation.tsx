import { createContext, useContext, useState, type ReactNode } from 'react'
import {
  readSettingsSection,
  settingsLink,
  settingsVisit,
  withoutSettings,
  type SettingsSection,
} from '@src/lib/settings/navigation'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: Settings dialog route adapter (useLocation, useNavigate).
import { useLocation, useNavigate } from 'react-router-dom'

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
  const location = useLocation()
  const navigate = useNavigate()
  const [initial] = useState(() => readSettingsSection(location))
  const visit = settingsVisit(location.state)
  const navigation: Navigation = {
    section: visit?.section ?? initial,
    select(section) {
      const { to, state } = settingsLink(location, section)
      if (to !== location.pathname + location.search + location.hash)
        void navigate(to, { state, replace: true })
    },
    close() {
      if (visit?.fromApp) return void navigate(-1)
      const { pathname, search, state } = withoutSettings(location)
      void navigate(pathname + search, { replace: true, state })
    },
  }
  return <Context.Provider value={navigation}>{children}</Context.Provider>
}
