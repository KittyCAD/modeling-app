import { useSignals } from '@preact/signals-react/runtime'
import { useId, useState } from 'react'
import type { SettingDefinition, SettingValue } from '@zoo/zds-plugin'
import type { InstalledPluginSettings } from '@src/lib/personalPlugins/installations'
import {
  acceptsSettingValue,
  settingValue,
} from '@src/lib/personalPlugins/settings/schema'
import { Toggle } from '@src/components/Toggle/Toggle'
import { noAutofillInputProps } from '@src/lib/autofill'
import { CommitInput } from '@src/lib/settings/components/SettingsFieldInput'
import { pluginQuietButton } from '@src/lib/personalPlugins/presentation'
import { reportRejection } from '@src/lib/trap'
import { SettingsSection } from '@src/lib/settings/components/SettingsSection'
import { settingsPageFieldId } from '@src/registry/contracts/settingsPages'

export function PluginSettings({
  entry,
  manager,
  busy,
}: {
  entry: InstalledPluginSettings['entries']['value'][number]
  manager: InstalledPluginSettings
  busy: boolean
}) {
  useSignals()
  const formId = useId()
  const page = entry.settingsPage.value
  if (!page || !entry.installation.enabled) return null
  const values = entry.settingsValues.value
  return (
    <section
      id={page.id}
      className="mt-4 flex min-w-0 flex-col gap-3"
      aria-label={`${page.title} settings`}
    >
      <h3 className="text-lg font-semibold">{page.title}</h3>
      {Object.entries(page.fields).map(([key, field]) => {
        const value = settingValue(field, key, values)
        const overridden = Object.hasOwn(values, key)
        return (
          <SettingField
            key={`${page.id}.${key}:${JSON.stringify(field)}:${JSON.stringify(value)}`}
            id={`${formId}-${key}`}
            sectionId={settingsPageFieldId(page.id, key)}
            field={field}
            value={value}
            overridden={overridden}
            incompatible={
              overridden && !acceptsSettingValue(field, values[key])
            }
            busy={busy}
            save={(value) =>
              manager.setSetting(entry.installation.id, key, value)
            }
            reset={() => manager.resetSetting(entry.installation.id, key)}
          />
        )
      })}
      <button
        className={`${pluginQuietButton} self-start`}
        type="button"
        disabled={busy || Object.keys(values).length === 0}
        onClick={() => {
          void manager
            .resetSetting(entry.installation.id)
            .catch(reportRejection)
        }}
      >
        Reset plugin settings
      </button>
    </section>
  )
}

function SettingField({
  id,
  sectionId,
  field,
  value,
  overridden,
  incompatible,
  busy,
  save,
  reset,
}: {
  id: string
  sectionId: string
  field: SettingDefinition
  value: SettingValue
  overridden: boolean
  incompatible: boolean
  busy: boolean
  save: (value: SettingValue) => Promise<Error | undefined>
  reset: () => Promise<Error | undefined>
}) {
  const [error, setError] = useState<Error>()
  const commit = async (parsed: SettingValue) => {
    if (!acceptsSettingValue(field, parsed)) {
      setError(new Error('Enter a value matching this setting and its limits.'))
      return
    }
    setError(parsed === value ? undefined : await save(parsed))
  }
  return (
    <SettingsSection
      id={sectionId}
      title={field.title}
      description={field.description}
    >
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="sr-only">
          {field.title}
        </label>
        {field.description && (
          <span id={`${id}.description`} className="sr-only">
            {field.description}
          </span>
        )}
        {field.type === 'boolean' ? (
          <Toggle
            name={id}
            checked={value === true}
            disabled={busy}
            onChange={(event) =>
              void commit(event.target.checked).catch(reportRejection)
            }
          />
        ) : (
          <CommitInput
            {...noAutofillInputProps}
            id={id}
            type={field.type === 'number' ? 'number' : 'text'}
            step={field.type === 'number' ? 'any' : undefined}
            min={field.type === 'number' ? field.min : undefined}
            max={field.type === 'number' ? field.max : undefined}
            maxLength={
              field.type === 'string' ? (field.maxLength ?? 4000) : undefined
            }
            defaultValue={String(value)}
            aria-describedby={
              field.description ? `${id}.description` : undefined
            }
            className="studio-field h-7 px-2 text-xs border w-full max-w-sm"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing)
                event.currentTarget.blur()
            }}
            onCommit={(input) => {
              const next =
                field.type === 'number' ? input.valueAsNumber : input.value
              void commit(next).catch(reportRejection)
            }}
          />
        )}
        {incompatible && (
          <p role="status">
            The saved value is incompatible with this definition. The default is
            shown; the saved value is retained until reset or replaced.
          </p>
        )}
        {error && <p role="alert">{error.message}</p>}
        <button
          className={`${pluginQuietButton} self-start`}
          type="button"
          disabled={busy || !overridden}
          onClick={() => {
            void reset().then(setError).catch(reportRejection)
          }}
        >
          Reset {field.title}
        </button>
      </div>
    </SettingsSection>
  )
}
