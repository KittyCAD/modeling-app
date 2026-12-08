import { useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { PluginInstallations } from '@src/lib/communityPlugins/installations'
import { isPluginPermission } from '@src/lib/communityPlugins/persistence'
import {
  pluginButton,
  pluginPrimaryButton,
} from '@src/lib/communityPlugins/presentation'
import {
  compilePlugin,
  matchesPluginSource,
  type PluginSource,
} from '@src/lib/communityPlugins/source'
import { isErr } from '@src/lib/trap'

type ImportState =
  | { kind: 'idle' }
  | { kind: 'reading' }
  | { kind: 'error'; message: string }
  | { kind: 'review'; filename: string; source: PluginSource }

export function InstallPluginFromFile({
  manager,
}: {
  manager: PluginInstallations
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

  async function inspect(file: File) {
    if (!matchesPluginSource({ src: file.name })) {
      showError('Choose a .zds.ts or .zds.js file.')
      return
    }
    if (file.size > 128_000) {
      showError('Plugin file exceeds 128 KB.')
      return
    }
    setState({ kind: 'reading' })
    try {
      const source = await compilePlugin(await file.text())
      if (isErr(source)) showError(source)
      else setState({ kind: 'review', filename: file.name, source })
    } catch (cause) {
      showError(cause)
    }
  }

  async function install(source: PluginSource) {
    setInstalling(true)
    try {
      const error = await manager.install(
        source,
        'snapshot',
        undefined,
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

  const manifest = state.kind === 'review' ? state.source.manifest : undefined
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
          if (file) void inspect(file)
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
                      : `Unsupported permission: ${permission}`}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No additional permissions requested.</p>
            )}
          </div>
          <p className="text-2">
            {replaces
              ? 'ZDS will replace and enable the installed plugin, keeping its settings.'
              : 'ZDS will save and enable this snapshot.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={pluginPrimaryButton}
              disabled={disabled || unsupported}
              onClick={() => void install(state.source)}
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
              Cancel
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
