import { isolateHistory } from '@codemirror/commands'
import { useSignals } from '@preact/signals-react/runtime'
import { useId, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  createBuilderSource,
  editBuilderBlocks,
  editBuilderManifest,
  readBuilderBlocks,
  type BuilderBlock,
} from '@src/lib/communityPlugins/builderSource'
import {
  supportedPluginPermissions,
  type PluginPermission,
} from '@src/lib/communityPlugins/persistence'
import {
  pluginButton,
  pluginPrimaryButton,
  pluginQuietButton,
} from '@src/lib/communityPlugins/presentation'
import {
  MAX_PLUGIN_SOURCE_LENGTH,
  parsePluginManifest,
  type PluginManifest,
} from '@src/lib/communityPlugins/source'
import type { Editor } from '@src/lib/editors/registry/contract'
import { isErr } from '@src/lib/trap'

const panel = 'rounded-xl border b-4 bg-default p-5'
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
  if (source.length > MAX_PLUGIN_SOURCE_LENGTH) return null
  const manifest = parsePluginManifest(source)
  const draft = readBuilderBlocks(source)
  const blocks = draft && !isErr(draft) ? draft.blocks : undefined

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

  function addBlock(kind: BuilderBlock['kind']) {
    if (!blocks) return
    let index = 1
    while (
      blocks.some(
        (block) => block.kind === kind && block.id === `${kind}-${index}`
      )
    )
      index++
    const id = `${kind}-${index}`
    const block: BuilderBlock =
      kind === 'command'
        ? {
            kind,
            id,
            title: 'New command',
            message: 'Hello from a local plugin!',
          }
        : { kind, id, title: 'New setting', default: '' }
    apply(editBuilderBlocks(source, [...blocks, block]))
  }

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
      {!source.trim() ? (
        <section className={panel} aria-label="Create a plugin">
          <h2 className="text-lg font-semibold">Start with a blank plugin</h2>
          <p className="mt-1 text-sm text-2">
            Set up a profile and add commands and settings to this file.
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
          {!isErr(manifest) && (
            <>
              <details className={panel}>
                <summary className="cursor-pointer font-semibold">
                  Edit profile
                </summary>
                <ProfileForm
                  key={JSON.stringify(manifest)}
                  manifest={manifest}
                  readOnly={readOnly}
                  save={(next) => apply(editBuilderManifest(source, next))}
                />
              </details>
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
          <section className={panel} aria-label="Contribution blocks">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Contributions</h2>
              {blocks && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={pluginButton}
                    disabled={readOnly}
                    onClick={() => addBlock('command')}
                  >
                    Add command
                  </button>
                  <button
                    type="button"
                    className={pluginButton}
                    disabled={readOnly}
                    onClick={() => addBlock('setting')}
                  >
                    Add setting
                  </button>
                </div>
              )}
            </div>
            {isErr(draft) ? (
              <p className="mt-2 text-sm text-2">{draft.message}</p>
            ) : !blocks ? (
              <p className="mt-2 text-sm text-2">
                This plugin’s contributions are authored in Code. Start with a
                blank plugin file to use editable blocks.
              </p>
            ) : blocks.length === 0 ? (
              <p className="mt-2 text-sm text-2">
                Add a command or a text setting to get started.
              </p>
            ) : (
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {blocks.map((block, i) => (
                  <BlockForm
                    key={JSON.stringify(block)}
                    block={block}
                    settings={blocks.filter((item) => item.kind === 'setting')}
                    readOnly={readOnly}
                    save={(next) =>
                      apply(
                        editBuilderBlocks(
                          source,
                          blocks.map((item, index) =>
                            index === i ? next : item
                          )
                        )
                      )
                    }
                    remove={() =>
                      apply(
                        editBuilderBlocks(
                          source,
                          blocks.filter((_, index) => index !== i)
                        )
                      )
                    }
                  />
                ))}
              </div>
            )}
          </section>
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
  const [name, setName] = useState(manifest.name)
  const [description, setDescription] = useState(manifest.description ?? '')
  const [id, setId] = useState(manifest.id)
  return (
    <form
      aria-label="Plugin profile"
      className="mt-4"
      onSubmit={(event) => {
        event.preventDefault()
        save({ ...manifest, name, description, id })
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

function BlockForm({
  block,
  settings,
  readOnly,
  save,
  remove,
}: {
  block: BuilderBlock
  settings: readonly Extract<BuilderBlock, { kind: 'setting' }>[]
  readOnly: boolean
  save: (next: BuilderBlock) => void
  remove: () => void
}) {
  const [draft, setDraft] = useState(block)
  const messageId = useId()
  const kind = draft.kind === 'command' ? 'Command' : 'Setting'
  return (
    <form
      aria-label={`${kind}: ${block.title}`}
      className="min-w-0 rounded-lg border b-4 bg-2/60 p-4"
      onSubmit={(event) => {
        event.preventDefault()
        save(draft)
      }}
    >
      <div className="mb-3 flex min-w-0 items-center gap-2">
        <CustomIcon
          name={draft.kind === 'command' ? 'function' : 'settings'}
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-primary"
        />
        <span className="text-xs text-2">{kind}</span>
        <h3 className="min-w-0 break-words font-semibold">{block.title}</h3>
      </div>
      <fieldset disabled={readOnly} className="min-w-0 flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {kind} title
          <input
            required
            className={field}
            maxLength={120}
            value={draft.title}
            onChange={(event) =>
              setDraft({ ...draft, title: event.target.value })
            }
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {kind} ID
          <input
            required
            className={field}
            maxLength={64}
            value={draft.id}
            onChange={(event) => setDraft({ ...draft, id: event.target.value })}
          />
        </label>
        {draft.kind === 'setting' ? (
          <label className="flex flex-col gap-1 text-sm">
            Default value
            <input
              className={field}
              maxLength={1000}
              value={draft.default}
              onChange={(event) =>
                setDraft({ ...draft, default: event.target.value })
              }
            />
          </label>
        ) : (
          <>
            <div className="flex flex-col gap-1 text-sm">
              <label htmlFor={messageId}>Notification message</label>
              <select
                id={messageId}
                className={field}
                value={draft.settingId ?? ''}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    settingId: event.target.value || undefined,
                  })
                }
              >
                <option value="">Custom text</option>
                {settings.map((setting) => (
                  <option key={setting.id} value={setting.id}>
                    {setting.title}
                  </option>
                ))}
              </select>
            </div>
            {!draft.settingId && (
              <label className="flex flex-col gap-1 text-sm">
                Notification text
                <input
                  className={field}
                  maxLength={1000}
                  value={draft.message}
                  onChange={(event) =>
                    setDraft({ ...draft, message: event.target.value })
                  }
                />
              </label>
            )}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={pluginButton}>
            Save {kind.toLowerCase()}
          </button>
          <button type="button" className={pluginQuietButton} onClick={remove}>
            Remove {kind.toLowerCase()}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
