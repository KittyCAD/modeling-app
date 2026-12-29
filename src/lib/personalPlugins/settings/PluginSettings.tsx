import { useSignals } from '@preact/signals-react/runtime'
import { useId, useState } from 'react'
import type { SettingDefinition, SettingValue } from '@zoo/zds-plugin'
import type { InstalledPluginSettings } from '@src/lib/personalPlugins/installations'
import {
  acceptsSettingValue,
  settingValue,
} from '@src/lib/personalPlugins/settings/schema'
import {
  pluginButton,
  pluginQuietButton,
} from '@src/lib/personalPlugins/presentation'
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
  const [draft, setDraft] = useState<string | boolean>(
    field.type === 'boolean' ? value === true : String(value)
  )
  const [error, setError] = useState<Error>()
  const commit = async () => {
    const parsed =
      field.type === 'number'
        ? typeof draft === 'string' && draft.trim()
          ? Number(draft)
          : NaN
        : draft
    if (!acceptsSettingValue(field, parsed)) {
      setError(new Error('Enter a value matching this setting and its limits.'))
      return
    }
    setError(await save(parsed))
  }
  return (
    <SettingsSection
      id={sectionId}
      title={field.title}
      description={field.description}
    >
      <form
        className="flex flex-col gap-2"
        aria-label={`${field.title} setting`}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void commit().catch(reportRejection)
        }}
      >
        <label htmlFor={id} className="sr-only">
          {field.title}
        </label>
        {field.description && (
          <span id={`${id}.description`} className="sr-only">
            {field.description}
          </span>
        )}
        {field.type === 'boolean' ? (
          <input
            id={id}
            type="checkbox"
            checked={draft === true}
            disabled={busy}
            aria-describedby={
              field.description ? `${id}.description` : undefined
            }
            onChange={(event) => setDraft(event.target.checked)}
          />
        ) : (
          <input
            id={id}
            type={field.type === 'number' ? 'number' : 'text'}
            step={field.type === 'number' ? 'any' : undefined}
            min={field.type === 'number' ? field.min : undefined}
            max={field.type === 'number' ? field.max : undefined}
            maxLength={
              field.type === 'string' ? (field.maxLength ?? 4000) : undefined
            }
            value={typeof draft === 'string' ? draft : ''}
            disabled={busy}
            aria-describedby={
              field.description ? `${id}.description` : undefined
            }
            className="min-h-9 w-full rounded-md border b-4 bg-default px-3 py-2 text-sm text-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
            onChange={(event) => setDraft(event.target.value)}
          />
        )}
        {incompatible && (
          <p role="status">
            The saved value is incompatible with this definition. The default is
            shown; the saved value is retained until reset or replaced.
          </p>
        )}
        {error && <p role="alert">{error.message}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={pluginButton} type="submit" disabled={busy}>
            Save {field.title}
          </button>
          <button
            className={pluginQuietButton}
            type="button"
            disabled={busy || !overridden}
            onClick={() => {
              void reset().then(setError).catch(reportRejection)
            }}
          >
            Reset {field.title}
          </button>
        </div>
      </form>
    </SettingsSection>
  )
}
