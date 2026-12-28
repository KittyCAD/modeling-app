import { appearancePreferences } from '@src/lib/appearance/registry/preferences'
import { settingsFacet } from '@src/lib/settings/registry/contract'
import { contribute } from 'plankton'
import { computed, effect } from '@preact/signals-core'
import { factory } from 'plankton'
import { observations } from '@src/lib/settings/registry/contract'
import {
  darkModeMatcher,
  getResolvedTheme,
  setThemeClass,
  Themes,
} from '@src/lib/theme'

/** Follow the system only while the user has selected its theme. */
export default [
  contribute(settingsFacet, () => appearancePreferences),
  factory({
    dependencies: { settings: observations },
    create: ({ settings }) => {
      const theme = computed(
        () =>
          settings.settingsService.current.value?.current.value.app.theme
            .currentSignal.value
      )
      return {
        start() {
          if (typeof document === 'undefined') return
          const previous = document.body.classList.contains('dark')
          const stop = effect(() => {
            const selected = theme.value
            if (!selected) return
            setThemeClass(getResolvedTheme(selected))
            if (selected !== Themes.System) return
            const update = (event: MediaQueryListEvent) =>
              setThemeClass(event.matches ? Themes.Dark : Themes.Light)
            darkModeMatcher?.addEventListener('change', update)
            return () => darkModeMatcher?.removeEventListener('change', update)
          })
          return () => {
            stop()
            document.body.classList.toggle('dark', previous)
          }
        },
      }
    },
  }),
]
