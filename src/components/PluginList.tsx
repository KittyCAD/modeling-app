import type { Feature } from '@kittycad/lib'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { Toggle } from '@src/components/Toggle/Toggle'
import { useApp } from '@src/lib/boot'
import type { Setting } from '@src/lib/settings/Setting'
import type { DynamicBooleanSetEvent } from '@src/lib/settings/settingsTypes'
import { shouldHideSetting } from '@src/lib/settings/settingsUtils'
import { userFeaturesContextHas } from '@src/machines/userFeaturesMachine'
import { zdsPluginActivationSettingsFacet } from '@src/registry/createZdsPlugin'
import type { PluginRecord, Registry } from 'plankton'
import type { ForwardedRef } from 'react'
import { forwardRef } from 'react'

type PluginsListProps = {
  plugins: readonly PluginRecord[]
  registry: Registry
}

export const PluginsList = forwardRef(
  (props: PluginsListProps, scrollRef: ForwardedRef<HTMLDivElement>) => {
    useSignals()
    const app = useApp()
    const settingsContext = app.settings.useSettings()
    const userFeaturesContext = app.userFeatures.useContext()
    const hasFeature = (feature: Feature) =>
      userFeaturesContextHas(userFeaturesContext, feature, false)
    const activationSettings = props.registry.get(
      zdsPluginActivationSettingsFacet
    )

    // A plugin's activation toggle is a settings entry, so it obeys the same
    // visibility rules: hide it here whenever that setting is hidden on this
    // platform/level or gated behind a feature the user lacks. This keeps the
    // plugins list in sync with the settings panel and command bar instead of
    // hardcoding per-plugin exceptions (e.g. cloud sync, which is web-only
    // infrastructure and must not expose a toggle there).
    const settingsByCategory = settingsContext as unknown as Record<
      string,
      Record<string, Setting | undefined> | undefined
    >
    const failedLoads = app.failedPluginLoads.value
    return (
      <div className="relative overflow-y-auto pb-16">
        <div ref={scrollRef} className="flex flex-col gap-12">
          {props.plugins.map((plugin) => {
            const { category, settingName } = activationSettings.find(
              (setting) => setting.pluginId === plugin.id
            ) ?? { category: 'plugins', settingName: plugin.id }
            const setting = settingsByCategory[category]?.[settingName]
            if (
              setting &&
              shouldHideSetting(setting, 'user', settingsContext, hasFeature)
            )
              return null
            const checked = setting
              ? Boolean(setting.user ?? setting.getFallback('user'))
              : props.registry.required(plugin.service).active.value
            return (
              <div key={plugin.id} className="my-2">
                <div className="flex gap-2 mb-2">
                  <h2 className="text-lg bold flex-1">{plugin.title}</h2>
                  <Toggle
                    className="flex-none"
                    name={`plugin-toggle-${plugin.id}`}
                    checked={checked}
                    onChange={(event) => {
                      const change: DynamicBooleanSetEvent = {
                        type: `set.${category}.${settingName}`,
                        data: { level: 'user', value: event.target.checked },
                      }
                      app.settings.actor.send(change)
                    }}
                  />
                </div>
                <p className="text-2 text-sm">{plugin.description}</p>
                {checked && failedLoads.has(plugin.id) && (
                  <p
                    role="alert"
                    className="mt-2 flex items-start gap-1.5 text-xs text-destroy-70 dark:text-destroy-30"
                  >
                    <CustomIcon
                      name="triangleExclamation"
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0"
                    />
                    Failed to load. Turn off and on to retry.
                  </p>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }
)
