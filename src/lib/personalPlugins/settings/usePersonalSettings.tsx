import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import { PluginSettings } from '@src/lib/personalPlugins/settings/PluginSettings'
import { settingsPageFieldId } from '@src/registry/contracts/settingsPages'
import { useSettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import { useApp } from '@src/lib/boot'
import { useSignals } from '@preact/signals-react/runtime'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'

/** Keep page ownership and installation state behind the Settings presentation. */
export function usePersonalSettings(fieldsTab: SettingsLevel | undefined) {
  useSignals()
  const app = useApp()
  const { section, select } = useSettingsNavigation()
  const manager = app.registry.optional(personalPluginsService)
  const activePages = (manager?.entries.value ?? []).flatMap((entry) => {
    const page = entry.installation.enabled
      ? entry.settingsPage.value
      : undefined
    return page ? [{ entry, page }] : []
  })
  const target = section.target
  const hasPage = activePages.some(
    ({ page }) =>
      page.id === target ||
      Object.keys(page.fields).some(
        (key) => settingsPageFieldId(page.id, key) === target
      )
  )
  const pluginTarget = target?.startsWith('personal.installed-')
  const unavailable =
    pluginTarget && (!manager || manager.ready.value) && !hasPage
  // A saved link can arrive before its plugin publishes a page.
  const focusTarget =
    pluginTarget && !hasPage && !unavailable ? undefined : target

  const content =
    fieldsTab === 'user' && (activePages.length > 0 || unavailable) ? (
      <>
        {unavailable && (
          <p id={target} role="status">
            These plugin settings are unavailable.{' '}
            <button type="button" onClick={() => select({ tab: 'plugins' })}>
              Open Plugins
            </button>
          </p>
        )}
        {manager &&
          activePages.map(({ entry, page }) => (
            <PluginSettings
              key={page.id}
              entry={entry}
              manager={manager}
              busy={manager.busy.value}
            />
          ))}
      </>
    ) : null

  return {
    content,
    pages: activePages.map(({ page }) => page),
    focusTarget,
    unavailable,
  }
}
