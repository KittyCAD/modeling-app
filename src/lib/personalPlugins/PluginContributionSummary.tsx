import { CustomIcon } from '@src/components/CustomIcon'
import { ActionButton } from '@src/components/ActionButton'
import { reportRejection } from '@src/lib/trap'
import { useSignals } from '@preact/signals-react/runtime'
import { readCommandContribution } from '@src/lib/personalPlugins/registry/contributions'
import type { PluginSession } from '@src/lib/personalPlugins/session'
import { declaredSettings } from '@src/lib/personalPlugins/settings/schema'
import { isErr } from '@src/lib/trap'

const settingTypes = { string: 'Text', number: 'Number', boolean: 'On/off' }

export function PluginContributionSummary({
  session,
  run,
  views,
}: {
  views: readonly { id: string; label: string; open?: () => void }[]
  session: Pick<PluginSession, 'published'>
  run: (id: string) => Promise<void>
}) {
  useSignals()
  const preview = session.published.value

  const contributions = preview?.runtime.contributions ?? []
  const settings = declaredSettings(contributions)
  const fields =
    settings && !isErr(settings) ? Object.entries(settings.fields) : []
  const commands = contributions.flatMap(({ kind, definition }) => {
    if (kind !== 'command') return []
    const command = readCommandContribution(definition)
    return isErr(command) ? [] : [command]
  })
  const other = new Set(
    contributions.flatMap(({ kind }) =>
      kind === 'editorView' || kind === 'command' || kind === 'settings'
        ? []
        : [kind]
    )
  )

  return (
    <section aria-label="Contributions">
      {preview && (
        <>
          {contributions.length === 0 && (
            <p className="mt-3 text-sm">
              This preview registered no contributions.
            </p>
          )}
          <ul className="mt-1 text-sm">
            {commands.map(({ id, title, observedPermissions }, index) => {
              const permissions = observedPermissions.value
              return (
                <li
                  key={`${id}.${index}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                >
                  <span className="flex w-full items-center gap-2">
                    <span className="text-xs text-2">Command</span>{' '}
                    <span className="mr-auto font-medium">{title}</span>
                    <ActionButton
                      Element="button"
                      type="button"
                      size="sm"
                      variant="accent"
                      aria-label={'Run ' + title}
                      onClick={() => void run(id).catch(reportRejection)}
                    >
                      <CustomIcon
                        name="play"
                        aria-hidden="true"
                        className="size-4"
                      />
                      Run
                    </ActionButton>
                  </span>
                  {permissions && (
                    <span className="text-xs text-2">
                      {permissions.length === 0 ? (
                        'No permission requests observed'
                      ) : (
                        <>
                          Requested on run:{' '}
                          <code>{permissions.join(', ')}</code>
                        </>
                      )}
                    </span>
                  )}
                </li>
              )
            })}
            {fields.map(([key, field]) => (
              <li
                key={`setting.${key}`}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
              >
                <span>
                  <span className="mr-2 text-xs text-2">Setting</span>{' '}
                  <span>{field.title}</span>
                </span>
                <span className="text-xs text-2">
                  {settingTypes[field.type]}
                </span>
              </li>
            ))}
            {views.map((view) => (
              <li
                key={view.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span>{view.label}</span>
                {view.open ? (
                  <ActionButton
                    Element="button"
                    variant="secondary"
                    size="sm"
                    onClick={view.open}
                  >
                    Open Area
                  </ActionButton>
                ) : (
                  <span className="text-xs text-2">
                    Lock Builder to this file and select a matching document.
                  </span>
                )}
              </li>
            ))}
            {[...other].map((kind) => (
              <li key={kind} className="py-2">
                {kind}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
