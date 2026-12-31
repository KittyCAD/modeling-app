import type { PluginMetadata as PluginManifest } from '@zoo/zds-plugin'
import { ActionButton } from '@src/components/ActionButton'
import { isolateHistory } from '@codemirror/commands'
import { useSignals } from '@preact/signals-react/runtime'
import { useState } from 'react'
import {
  createBuilderSource,
  editBuilderManifest,
} from '@src/lib/personalPlugins/builderSource'
import {
  supportedPluginPermissions,
  type PluginPermission,
} from '@src/lib/personalPlugins/permissions'
import {
  MAX_PLUGIN_SOURCE_LENGTH,
  parsePluginManifest,
} from '@src/lib/personalPlugins/source'
import type { Editor } from '@src/lib/editors/registry/contract'
import { isErr } from '@src/lib/trap'

const panel = 'border-t b-4 pt-3'
const field = 'w-full rounded-md border b-4 bg-default px-2 py-1.5 text-sm'
const permissionLabels: Record<
  PluginPermission,
  { title: string; description: string }
> = {
  'ui.notify': {
    title: 'Show notifications',
    description: 'Display a message in ZDS when a user runs a plugin command.',
  },
}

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
  const manifest =
    !parsed || isErr(parsed)
      ? undefined
      : { ...parsed, permissions: parsed.permissions.permissions }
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
    <>
      <header className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h1 className="text-lg font-semibold tracking-tight">
            {manifest?.name ?? 'Your local plugin'}
          </h1>
          {manifest?.version && (
            <span className="text-xs text-2">v{manifest.version}</span>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-2 text-xs text-2">
          {manifest && (
            <>
              <code>{manifest.id}</code>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="truncate" title={path}>
            {path ?? 'Unsaved source'}
          </span>
        </div>

        {manifest && (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-2 hover:text-default py-1.5">
              Edit profile
            </summary>
            <p className="text-xs text-2">API {manifest.apiVersion}</p>
            <ProfileForm
              key={JSON.stringify(manifest)}
              manifest={manifest}
              readOnly={readOnly}
              save={(next) => apply(editBuilderManifest(source, next))}
            />
          </details>
        )}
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
          <ActionButton
            Element="button"
            variant="secondary"
            size="sm"
            type="button"
            className="mt-3"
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
          </ActionButton>
        </section>
      ) : (
        <>
          {manifest && (
            <>
              <details>
                <summary className="cursor-pointer text-xs text-2 hover:text-default py-1.5">
                  Edit permissions
                </summary>
                <p className="mt-1 text-sm text-2">
                  Changes here edit the source file.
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
              </details>
            </>
          )}
        </>
      )}
    </>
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
      className="mt-2"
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
        <ActionButton
          Element="button"
          variant="secondary"
          size="sm"
          type="submit"
          className="self-start"
        >
          Save profile
        </ActionButton>
      </fieldset>
    </form>
  )
}
