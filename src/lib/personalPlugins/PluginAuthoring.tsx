import { CapabilitySummary } from '@src/lib/personalPlugins/CapabilitySummary'
import { isolateHistory } from '@codemirror/commands'
import { useSignals } from '@preact/signals-react/runtime'
import { useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  createBuilderSource,
  editBuilderManifest,
} from '@src/lib/personalPlugins/builderSource'
import {
  supportedPluginPermissions,
  pluginPermissionLabels as permissionLabels,
} from '@src/lib/personalPlugins/persistence'
import {
  pluginButton,
  pluginPrimaryButton,
} from '@src/lib/personalPlugins/presentation'
import {
  MAX_PLUGIN_SOURCE_LENGTH,
  parsePluginManifest,
  type PluginManifest,
} from '@src/lib/personalPlugins/source'
import type { Editor } from '@src/lib/editors/registry/contract'
import { isErr } from '@src/lib/trap'

const panel = 'rounded-xl border b-4 bg-default p-5'
const field = 'w-full rounded-md border b-4 bg-default px-2 py-1.5 text-sm'
export function PluginAuthoring({ editor }: { editor: Editor }) {
  useSignals()
  const source = editor.contents.value
  const readOnly = editor.readOnly.value
  const [error, setError] = useState<string>()
  const path = editor.src.value
  const parsed =
    source.length <= MAX_PLUGIN_SOURCE_LENGTH
      ? parsePluginManifest(source)
      : undefined
  const manifest = isErr(parsed) ? undefined : parsed
  function apply(edit: ReturnType<typeof editBuilderManifest>) {
    if (editor.readOnly.peek() || editor.signal.aborted) return
    if (editor.contents.peek() !== source) {
      setError('The source changed. Review the latest version and try again.')
      return
    }
    if (isErr(edit)) {
      setError(edit.message)
      return
    }
    setError(undefined)
    editor.dispatch({ changes: edit, annotations: isolateHistory.of('full') })
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex min-w-0 gap-4 border-b b-4 pb-6">
        <div className="mt-1 grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <CustomIcon name="function" aria-hidden="true" className="h-7 w-7" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="mb-1 text-xs font-medium uppercase tracking-widest text-2">
            Plugin Builder
          </p>
          <h1 className="break-words text-2xl font-semibold tracking-tight">
            {manifest?.name ?? 'Your local plugin'}
          </h1>
          <CapabilitySummary contracts={manifest} />
          {manifest?.description && (
            <p className="mt-2 max-w-2xl whitespace-pre-line break-words text-sm leading-6 text-2">
              {manifest.description}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-2">
            {manifest && (
              <>
                <code className="max-w-full break-all rounded border b-4 bg-default px-2 py-1">
                  {manifest.id}
                </code>
                {manifest.version && (
                  <span className="break-all">v{manifest.version}</span>
                )}
                <span className="rounded bg-3/50 px-2 py-1">
                  API {manifest.apiVersion}
                </span>
              </>
            )}
            <span className="rounded bg-3/50 px-2 py-1">Local source</span>
          </div>
          <p className="mt-3 flex min-w-0 items-center gap-1.5 text-xs text-2">
            <CustomIcon
              name="file"
              aria-hidden="true"
              className="h-4 w-4 shrink-0"
            />
            <span className="truncate font-mono" title={path}>
              {path ?? 'Unsaved source'}
            </span>
          </p>
          {manifest && (
            <details className="mt-4">
              <summary className={`${pluginButton} cursor-pointer list-none`}>
                Edit profile
              </summary>
              <ProfileForm
                key={JSON.stringify(manifest)}
                manifest={manifest}
                readOnly={readOnly}
                save={(next) => apply(editBuilderManifest(source, next))}
              />
            </details>
          )}
        </div>
      </header>

      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
      {!source.trim() ? (
        <section className={panel} aria-label="Create a plugin">
          <h2 className="text-lg font-semibold">Start with a blank plugin</h2>
          <p className="mt-1 text-sm text-2">
            Set up a profile and write your plugin’s contributions in Code.
          </p>
          <button
            type="button"
            className={`${pluginPrimaryButton} mt-3`}
            disabled={readOnly}
            onClick={() =>
              apply({
                from: 0,
                to: source.length,
                insert: createBuilderSource(editor.src.peek()),
              })
            }
          >
            Create plugin
          </button>
        </section>
      ) : (
        <>
          {manifest && (
            <>
              <section
                className={panel}
                aria-label="Permissions the plugin can request"
              >
                <h2 className="font-semibold">
                  Permissions the plugin can request
                </h2>
                <p className="mt-1 text-sm text-2">
                  Requests are written to the file. Review and approve access
                  separately before running the plugin.
                </p>
                <div className="mt-3 flex flex-col gap-2">
                  {supportedPluginPermissions.map((permission) => {
                    const { title, description } = permissionLabels[permission]
                    return (
                      <label
                        key={permission}
                        className="flex items-start gap-3 rounded-lg bg-2/70 p-3 text-sm"
                      >
                        <input
                          type="checkbox"
                          aria-label={`Request permission: ${title}`}
                          checked={manifest.permissions.includes(permission)}
                          disabled={readOnly}
                          className="mt-1 accent-primary"
                          onChange={(event) =>
                            apply(
                              editBuilderManifest(source, {
                                ...manifest,
                                permissions: event.target.checked
                                  ? [...manifest.permissions, permission]
                                  : manifest.permissions.filter(
                                      (item) => item !== permission
                                    ),
                              })
                            )
                          }
                        />
                        <span>
                          <span className="block font-medium">{title}</span>
                          <span className="text-2">{description}</span>
                        </span>
                      </label>
                    )
                  })}
                </div>
              </section>
            </>
          )}
        </>
      )}
    </div>
  )
}

function ProfileForm({
  manifest,
  readOnly,
  save,
}: {
  manifest: PluginManifest
  readOnly: boolean
  save: (next: PluginManifest) => void
}) {
  const [version, setVersion] = useState(manifest.version ?? '')
  const [name, setName] = useState(manifest.name)
  const [description, setDescription] = useState(manifest.description ?? '')
  const [id, setId] = useState(manifest.id)
  return (
    <form
      aria-label="Plugin profile"
      className="mt-4"
      onSubmit={(event) => {
        event.preventDefault()
        save({
          ...manifest,
          name,
          description,
          id,
          version: version.trim() || undefined,
        })
      }}
    >
      <fieldset disabled={readOnly} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Plugin name
          <input
            className={field}
            required
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Release version (optional)
          <input
            className={field}
            placeholder="0.1.0"
            maxLength={64}
            value={version}
            onChange={(event) => setVersion(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Description
          <textarea
            className={field}
            rows={2}
            maxLength={2000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Plugin ID
          <input
            className={field}
            required
            maxLength={64}
            value={id}
            onChange={(event) => setId(event.target.value)}
          />
        </label>
        <button type="submit" className={`${pluginButton} self-start`}>
          Save profile
        </button>
      </fieldset>
    </form>
  )
}
