import { selectionEntry } from '@src/lib/navigation/selection'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { useApp, useSingletons } from '@src/lib/boot'
import { withoutSettings } from '@src/lib/settings/navigation'
import type { Setting } from '@src/lib/settings/Setting'
import { reportRejection } from '@src/lib/trap'
import { routerService } from '@src/lib/navigation/registry/contract'
import { waitFor } from 'xstate'

/** Offers a restart while a setting's saved value is not yet in effect. */
export function SettingRestartButton({
  setting,
}: {
  setting: Setting<unknown>
}) {
  useSignals()
  const { settings, registry } = useApp()
  const { kclManager } = useSingletons()
  if (
    !setting.restartRequired?.(
      setting.currentSignal.value,
      kclManager.engineCommandManager
    )
  ) {
    return null
  }

  return (
    <ActionButton
      variant="primary"
      size="sm"
      Element="button"
      className="mt-2"
      onClick={() => {
        const router = registry.required(routerService)
        // Reloading before the change is saved would start with the old value.
        waitFor(settings.actor, (state) => state.matches('idle'))
          // The settings dialog is a route, so leave it or the reload reopens it.
          .then(() => {
            const { pathname, search, state } = withoutSettings(
              selectionEntry(router.selection.peek())
            )
            return router.navigate(pathname + search, { replace: true, state })
          })
          .then(() => window.location.reload())
          .catch(reportRejection)
      }}
      iconStart={{ icon: 'refresh' }}
    >
      Restart to apply
    </ActionButton>
  )
}
