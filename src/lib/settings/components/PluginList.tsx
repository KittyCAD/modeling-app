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
import styles from './AllSettingsFields.module.css'

export const PluginsList = forwardRef<HTMLDivElement>((_, scrollRef) => {
  const inputs = usePreferenceInputs()
  const preferences = usePluginPreferences(inputs)
  return (
    <div className="relative overflow-y-auto text-sm text-left">
      <div ref={scrollRef} className="flex min-w-0 flex-col px-6 py-5">
        <h2 className="text-lg font-bold">Plugins</h2>
        <div className={styles.subsection}>
          {preferences.map((item) => (
            <PluginItem key={item.id} {...item} />
          ))}
        </div>
      </div>
    </div>
  )
})

function PluginItem({
  plugin,
  category,
  settingName,
  id,
}: ReturnType<typeof usePluginPreferences>[number]) {
  useSignals()
  const headingId = useId()
  const app = useApp()
  const resolvedService = app.registry.required(plugin.service)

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
        checked={resolvedService.active.value || false}
        onChange={() => {
          const nextActive = !resolvedService.active.value
          const event: DynamicBooleanSetEvent = {
            type: `set.${category}.${settingName}`,
            data: {
              level: 'user',
              value: nextActive,
            },
          }

          app.settings.actor.send(event)
        }}
      />
    </SettingsSection>
  )
}
