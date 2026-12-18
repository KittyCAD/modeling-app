import {
  CapabilitySummary,
  PluginConflict,
} from '@src/lib/personalPlugins/CapabilitySummary'
import { useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { PluginInstallations } from '@src/lib/personalPlugins/installations'
import {
  isPluginPermission,
  pluginPermissionLabels,
} from '@src/lib/personalPlugins/persistence'
import {
  pluginButton,
  pluginPrimaryButton,
} from '@src/lib/personalPlugins/presentation'
import {
  compilePlugin,
  matchesPluginSource,
  type PluginSource,
} from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'

type ImportState =
  | { kind: 'idle' }
  | { kind: 'reading' }
  | { kind: 'error'; message: string }
  | {
      kind: 'review'
      filename: string
      source: PluginSource
      project?: PluginProjectFiles
    }

/** Saved files in one project opening, read only after the user selects a file. */
export interface PluginProjectFiles {
  paths: readonly string[]
  read: (path: string) => Promise<string>
  isCurrent: () => boolean
}

export function InstallPluginFromFile({
  manager,
  project,
}: {
  manager: PluginInstallations
  project?: PluginProjectFiles
}) {
  useSignals()
  const picker = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<ImportState>({ kind: 'idle' })
  const [installing, setInstalling] = useState(false)
  const disabled = installing || manager.busy.value || !manager.ready.value
  const showError = (cause: unknown) =>
    setState({
      kind: 'error',
      message: isErr(cause) ? cause.message : String(cause),
    })

  async function inspect(
    filename: string,
    read: () => Promise<string>,
    origin?: PluginProjectFiles
  ) {
    if (!matchesPluginSource({ src: filename })) {
      showError('Choose a .zds.ts or .zds.js file.')
      return
    }
    setState({ kind: 'reading' })
    try {
      const contents = await read()
      if (origin && !origin.isCurrent()) {
        setState({ kind: 'idle' })
        return
      }
      const source = await compilePlugin(contents)
      if (origin && !origin.isCurrent()) {
        setState({ kind: 'idle' })
        return
      }
      if (isErr(source)) showError(source)
      else setState({ kind: 'review', filename, source, project: origin })
    } catch (cause) {
      if (origin && !origin.isCurrent()) setState({ kind: 'idle' })
      else showError(cause)
    }
  }

  async function install(review: Extract<ImportState, { kind: 'review' }>) {
    if (review.project && (!project || !review.project.isCurrent())) return
    const { source } = review
    setInstalling(true)
    try {
      const error = await manager.install(
        source,
        { kind: 'snapshot' },
        new Set(source.manifest.permissions)
      )
      if (error) showError(error)
      else setState({ kind: 'idle' })
    } catch (cause) {
      showError(cause)
    } finally {
      setInstalling(false)
    }
  }

  const conflict =
    state.kind === 'review' ? manager.checkInstall(state.source) : undefined
  const manifest =
    state.kind === 'review' &&
    (!state.project || (project && state.project.isCurrent()))
      ? state.source.manifest
      : undefined
  const unsupported = manifest?.permissions.some(
    (permission) => !isPluginPermission(permission)
  )
  const replaces = manager.entries.value.find(
    (entry) => entry.installation.pluginId === manifest?.id
  )
  return (
    <div className="flex flex-col items-start gap-3">
      <input
        ref={picker}
        type="file"
        hidden
        accept=".zds.ts,.zds.js"
        aria-label="Choose plugin file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (!file) return
          if (file.size > 128_000) showError('Plugin file exceeds 128 KB.')
          else void inspect(file.name, () => file.text())
        }}
      />
      <button
        type="button"
        className={pluginButton}
        disabled={disabled || state.kind === 'reading'}
        onClick={() => picker.current?.click()}
      >
        Install from file…
      </button>
      {project && (
        <section
          aria-label="Plugin files in this project"
          className="w-full text-sm"
        >
          <h3 className="font-medium">Plugin files in this project</h3>
          {project.paths.length ? (
            <ul className="mt-2 flex flex-col gap-2">
              {project.paths.map((path) => (
                <li key={path}>
                  <button
                    type="button"
                    className={`${pluginButton} max-w-full break-all text-left`}
                    disabled={disabled || state.kind === 'reading'}
                    onClick={() =>
                      void inspect(path, () => project.read(path), project)
                    }
                  >
                    Review {path}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-2">No .zds.ts or .zds.js files found.</p>
          )}
        </section>
      )}
      {state.kind === 'reading' && <p role="status">Reading plugin…</p>}
      {state.kind === 'error' && <p role="alert">{state.message}</p>}
      {state.kind === 'review' && manifest && (
        <section
          aria-label="Review plugin installation"
          className="flex w-full flex-col gap-3 rounded-lg border b-4 bg-default p-4 text-sm"
        >
          <div>
            <h3 className="break-words font-semibold">{manifest.name}</h3>
            <p className="break-words text-xs text-2">
              {state.filename} · {manifest.id}
              {manifest.version && ` · v${manifest.version}`}
            </p>
            {manifest.description && (
              <p className="mt-2 whitespace-pre-line break-words">
                {manifest.description}
              </p>
            )}
          </div>
          <div>
            <h4 className="font-medium">Requested permissions</h4>
            {manifest.permissions.length ? (
              <ul className="ml-4 list-disc break-words">
                {manifest.permissions.map((permission) => (
                  <li key={permission}>
                    {permission === 'ui.notify'
                      ? 'Show notifications in ZDS'
                      : isPluginPermission(permission)
                        ? pluginPermissionLabels[permission].title
                        : `Unsupported permission: ${permission}`}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No additional permissions requested.</p>
            )}
          </div>
          <CapabilitySummary contracts={manifest} />
          {conflict && <PluginConflict error={conflict} />}
          {!conflict && (
            <p className="text-2">
              {replaces
                ? 'ZDS will replace and enable the installed plugin, keeping its settings.'
                : 'ZDS will save and enable this snapshot.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={pluginPrimaryButton}
              disabled={disabled || unsupported || !!conflict}
              onClick={() => void install(state)}
            >
              {manifest.permissions.length
                ? 'Approve and install snapshot'
                : 'Install snapshot'}
            </button>
            <button
              type="button"
              className={pluginButton}
              disabled={installing}
              onClick={() => setState({ kind: 'idle' })}
            >
              {conflict && replaces ? 'Keep current version' : 'Cancel'}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
