import type { UrlDialog } from '@src/lib/navigation/registry/persistence'
import { selectionEntry, shellAddress } from '@src/lib/navigation/selection'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import * as Schema from 'effect/Schema'
import { workspaceTabId } from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import type { Entry } from '@src/lib/navigation/entry'

const settingsTab = Schema.Literal('user', 'project', 'keybindings', 'plugins')
export type SettingsTab = typeof settingsTab.Type
export const isSettingsTab = Schema.is(settingsTab)

const settingsVisitSchema = Schema.Struct({
  tab: Schema.optional(settingsTab),
  target: Schema.optional(Schema.String),
  fromApp: Schema.Boolean,
})
/** The only shareable Settings state is where to look. Edits stay with the settings actor. */
export type SettingsSection = { tab?: SettingsTab; target?: string }
type Address = Pick<Entry, 'pathname' | 'search'> &
  Partial<Pick<Entry, 'hash' | 'state' | 'key'>>

export function inSettings({ pathname }: Address) {
  return shellAddress(pathname).dialog === PATHS.SETTINGS
}

/** Each Settings visit carries its section independently of the underlying tab. */
export function settingsVisit(
  state: unknown
): { section: SettingsSection; fromApp: boolean } | undefined {
  if (!state || typeof state !== 'object' || !('settings' in state)) return
  const visit = state.settings
  if (!visit || typeof visit !== 'object' || !('section' in visit)) return
  const section = visit.section
  if (!section || typeof section !== 'object') return
  const tab = 'tab' in section ? section.tab : undefined
  const target = 'target' in section ? section.target : undefined
  if (tab !== undefined && !isSettingsTab(tab)) return
  if (target !== undefined && typeof target !== 'string') return
  return {
    section: { tab, target },
    fromApp: 'fromApp' in visit && visit.fromApp === true,
  }
}

export function readSettingsSection(location: Address): SettingsSection {
  const visit = settingsVisit(location.state)
  if (visit) return visit.section
  const tab = new URLSearchParams(location.search).get('tab')
  const section: SettingsSection = isSettingsTab(tab) ? { tab } : {}
  if (location.hash) {
    try {
      section.target = decodeURIComponent(location.hash.slice(1))
    } catch {
      // An invalid bookmark fragment must not prevent the dialog from opening.
    }
  }
  return section
}

export function withoutSettings(location: Entry): Entry {
  const { base, dialog } = shellAddress(location.pathname)
  if (dialog !== PATHS.SETTINGS) return location
  const params = new URLSearchParams(location.search)
  params.delete('tab')
  const search = params.toString()
  const { settings: _, ...state } = location.state ?? {}
  return {
    ...location,
    pathname: base === '/' ? PATHS.HOME : base,
    search: search ? '?' + search : '',
    hash: '',
    state,
  }
}

/** One push per opening. Section changes replace that same entry, including on a direct link. */
export function settingsLink(location: Address, section: SettingsSection = {}) {
  const replace = inSettings(location)
  const { base } = shellAddress(location.pathname)
  const to =
    buildDialogUrl(base, PATHS.SETTINGS, location.search, section.tab) +
    (section.target ? '#' + encodeURIComponent(section.target) : '')
  const tabId = workspaceTabId(location.state, location.key ?? '')
  return {
    to,
    replace,
    state: {
      ...location.state,
      ...(tabId && { workspaceTabId: tabId }),
      settings: {
        section,
        fromApp: !replace || settingsVisit(location.state)?.fromApp === true,
      },
    },
  }
}

export function openSettings(
  router: RouterRegistryService,
  section?: SettingsSection
) {
  const location = selectionEntry(router.selection.peek())
  if (!section && inSettings(location)) return
  const { to, ...options } = settingsLink(location, section)
  if (to === location.pathname + location.search + location.hash) return
  return router.navigate(to, options)
}

/** Only a section is shareable. Never serialize the Settings actor or its edits. */
export const settingsPersistence: UrlDialog = {
  kind: 'dialog',
  path: PATHS.SETTINGS,
  publish: (entry) => ({
    ...readSettingsSection(entry),
    fromApp: settingsVisit(entry.state)?.fromApp ?? false,
  }),
  restore(section) {
    if (!Schema.is(settingsVisitSchema)(section)) return
    const { tab, target, fromApp } = section
    return { settings: { section: { tab, target }, fromApp } }
  },
}
