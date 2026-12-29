import { InstalledPluginsSection } from '@src/lib/personalPlugins/InstalledPlugins'
import type { PluginProjectFiles } from '@src/lib/personalPlugins/InstallPluginFromFile'
import { CustomIcon } from '@src/components/CustomIcon'
import { Toggle } from '@src/components/Toggle/Toggle'
import { useApp } from '@src/lib/boot'
import {
  usePreferenceInputs,
  usePluginPreferences,
} from '@src/lib/settings/components/usePreferences'
import type { DynamicBooleanSetEvent } from '@src/lib/settings/settingsTypes'
import { useSignals } from '@preact/signals-react/runtime'
import { forwardRef, useId } from 'react'
import { SettingsSection } from '@src/lib/settings/components/SettingsSection'

export const PluginsList = forwardRef<
  HTMLDivElement,
  { project?: PluginProjectFiles }
>(({ project }, scrollRef) => {
  const app = useApp()
  const inputs = usePreferenceInputs()
  const preferences = usePluginPreferences(inputs)
  return (
    <div className="relative overflow-y-auto text-sm text-left">
      <div ref={scrollRef} className="flex min-w-0 flex-col px-6 py-5">
        <InstalledPluginsSection registry={app.registry} project={project} />
        <h2 className="mt-6 text-base font-semibold">Built-in plugins</h2>
        {preferences.map((item) => (
          <PluginItem key={item.id} {...item} />
        ))}
      </div>
    </div>
  )
})

function PluginItem({
  plugin,
  category,
  settingName,
  setting,
  id,
}: ReturnType<typeof usePluginPreferences>[number]) {
  useSignals()
  const headingId = useId()
  const app = useApp()
  // A failed plugin is inactive but its saved preference remains on until reset.
  const checked = setting
    ? Boolean(setting.user ?? setting.getFallback('user'))
    : app.registry.required(plugin.service).active.value

  return (
    <SettingsSection
      stacked
      id={id}
      headingId={headingId}
      headingClassName="text-sm font-medium"
      title={plugin.title}
      description={plugin.description}
    >
      <Toggle
        aria-labelledby={headingId}
        name={`plugin-toggle-${plugin.id}`}
        checked={checked}
        onChange={(event) => {
          const change: DynamicBooleanSetEvent = {
            type: `set.${category}.${settingName}`,
            data: {
              level: 'user',
              value: event.target.checked,
            },
          }

          app.settings.actor.send(change)
        }}
      />
      {checked && app.failedPluginLoads.value.has(plugin.id) && (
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
    </SettingsSection>
  )
}
