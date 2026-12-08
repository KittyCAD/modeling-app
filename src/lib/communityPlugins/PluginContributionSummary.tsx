import { useSignals } from '@preact/signals-react/runtime'
import { readCommandContribution } from '@src/lib/communityPlugins/commandContribution'
import type { PluginSession } from '@src/lib/communityPlugins/session'
import type { PluginSource } from '@src/lib/communityPlugins/source'
import { declaredSettings } from '@src/lib/communityPlugins/settings/schema'
import { isErr } from '@src/lib/trap'

const settingTypes = { string: 'Text', number: 'Number', boolean: 'On/off' }

export function PluginContributionSummary({
  session,
  source,
}: {
  session: PluginSession
  source: PluginSource | undefined
}) {
  useSignals()
  const preview = session.published.value

  const contributions = preview?.runtime.contributions ?? []
  const observed = preview?.runtime.observedPermissions.value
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
      kind === 'command' || kind === 'settings' ? [] : [kind]
    )
  )

  return (
    <section
      aria-label="Contributions"
      className="rounded-xl border b-4 bg-default p-5"
    >
      <h2 className="font-semibold">Contributions</h2>
      {!preview ? (
        <p className="mt-1 text-sm text-2">
          Start a preview to see what this plugin registers.
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-2">
            {source === preview.source
              ? 'Registered by the running preview.'
              : 'Registered by the last working preview.'}{' '}
            Edit contributions in Code.
          </p>
          {contributions.length === 0 && (
            <p className="mt-3 text-sm">
              This preview registered no contributions.
            </p>
          )}
          <ul className="mt-3 divide-y b-4 text-sm">
            {commands.map(({ id, title, callback }, index) => {
              const permissions = observed?.get(callback)
              return (
                <li
                  key={`${id}.${index}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                >
                  <span>
                    <span className="mr-2 text-xs text-2">Command</span>{' '}
                    <span>{title}</span>
                  </span>
                  <span className="text-xs text-2">
                    {permissions === undefined ? (
                      'Run this command to see its permission use'
                    ) : permissions.length === 0 ? (
                      'No permission requests observed'
                    ) : (
                      <>
                        Requested on run: <code>{permissions.join(', ')}</code>
                      </>
                    )}
                  </span>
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
