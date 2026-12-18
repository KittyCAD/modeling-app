import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  saveSimulationPreference,
  simulationPreference,
  watchSimulationPreference,
} from '@src/lib/zookeeper/simulationConsent'
import { noAutofillInputProps } from '@src/lib/autofill'
import { revealInFileExplorer } from '@src/lib/revealInFileExplorer'
import {
  defaultInstructions,
  type InstructionMode,
  type InstructionSettings,
  instructionsChanged,
  loadInstructionSettings,
  proactiveWorkspaceChanges,
  saveInstructionSettings,
  setProactiveWorkspaceChanges,
} from '@src/lib/zookeeper/applicationInstructions'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

const field = 'rounded-md border b-4 bg-default px-2 py-1.5 text-default'
interface Draft {
  original: InstructionSettings
  mode: InstructionMode
  text: string
}

export function ZookeeperSettings({
  files,
  simulationKey,
}: {
  files?: FileOperationsRegistryService
  simulationKey?: string
}) {
  const [latest, setLatest] = useState<InstructionSettings>()
  const [draft, setDraft] = useState<Draft>()
  const [proactive, setProactive] = useState(proactiveWorkspaceChanges)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const path = latest?.path
  useEffect(() => {
    let generation = 0
    function refresh() {
      const request = ++generation
      setProactive(proactiveWorkspaceChanges())
      void loadInstructionSettings(files).then((current) => {
        if (request === generation) setLatest(current)
      })
    }
    const electron = window.electron
    const key = crypto.randomUUID()
    if (path) electron?.watchFileOn(path, key, refresh)
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('storage', refresh)
    window.addEventListener(instructionsChanged, refresh)
    return () => {
      generation++
      if (path) electron?.watchFileOff(path, key)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('storage', refresh)
      window.removeEventListener(instructionsChanged, refresh)
    }
  }, [files, path])

  const mode = draft?.mode ?? latest?.mode ?? 'default'
  const text = draft?.text ?? latest?.text ?? ''
  function change(mode: InstructionMode, text: string) {
    if (!latest) return
    setError('')
    setDraft({ original: draft?.original ?? latest, mode, text })
  }
  async function save() {
    if (!draft) return
    setSaving(true)
    const problem = await saveInstructionSettings(
      draft.original,
      mode,
      text,
      files
    )
    setLatest(await loadInstructionSettings(files))
    setSaving(false)
    setError(problem?.message ?? '')
    if (!problem) setDraft(undefined)
  }
  const warning =
    error ||
    latest?.error ||
    (!draft && latest && latest.mode !== 'default' && !latest.text?.trim()
      ? 'No personal instructions found. Using the default system prompt.'
      : undefined)
  return (
    <>
      <SimulationSetting preferenceKey={simulationKey} />
      <section
        id="zookeeperInstructions"
        className="flex flex-col gap-3 rounded-lg border b-4 p-4 text-sm"
      >
        <label className="flex flex-wrap items-center justify-between gap-2 font-medium">
          System prompt
          <select
            className={field + ' max-w-full font-normal'}
            disabled={!latest || saving}
            value={mode}
            onChange={(event) => {
              const value = event.target.value
              if (
                value === 'default' ||
                value === 'append' ||
                value === 'replace'
              )
                change(value, text)
            }}
          >
            <option value="default">Use default system prompt</option>
            <option value="append">Append personal instructions</option>
            <option value="replace">Replace default system prompt</option>
          </select>
        </label>
        <details>
          <summary className="cursor-pointer text-2">
            View default system prompt
          </summary>
          <pre className="mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-md bg-2 p-3 font-sans text-xs leading-relaxed">
            {defaultInstructions}
          </pre>
        </details>
        {mode !== 'default' && (
          <label className="flex flex-col gap-2">
            Personal instructions
            <textarea
              {...noAutofillInputProps}
              className={
                field +
                ' min-h-28 w-full resize-y font-mono text-xs leading-relaxed'
              }
              disabled={!!latest?.error || saving}
              placeholder="I prefer millimeters and side-by-side views of the model and code."
              value={text}
              onChange={(event) => change(mode, event.target.value)}
            />
          </label>
        )}
        <p className="text-xs leading-relaxed text-2">
          {path
            ? 'Edit zookeeper.md here or in the app settings folder.'
            : 'This browser stores your personal instructions.'}{' '}
          Changes apply to your next message in any project. Using the default
          preserves your personal instructions. ZDS sends APP_USAGE.md with each
          message and includes zookeeper.md when personal instructions are
          enabled. These files may be stored with the conversation. Keep secrets
          out of your instructions. Zookeeper can inspect the current Workspace
          when needed.
        </p>
        {path && latest?.text !== undefined && (
          <button
            className={field + ' self-start text-xs'}
            onClick={() => revealInFileExplorer(path)}
          >
            Show zookeeper.md in folder
          </button>
        )}
        {draft && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="rounded-md border-0 bg-primary px-3 py-1.5 text-white disabled:opacity-60"
              disabled={
                saving ||
                (mode !== 'default' && (!text.trim() || !!latest?.error))
              }
              onClick={() => {
                void save()
              }}
            >
              Save instructions
            </button>
            <button
              type="button"
              className={field}
              disabled={saving}
              onClick={() => {
                setDraft(undefined)
                setError('')
              }}
            >
              Discard edits
            </button>
          </div>
        )}
        {warning && (
          <p role="alert" className="text-xs">
            {warning}
          </p>
        )}
      </section>
      <section
        id="zookeeperWorkspaces"
        className="flex flex-col gap-1 p-2 text-sm"
      >
        <label className="flex items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={proactive}
            onChange={(event) => {
              const enabled = event.target.checked
              const problem = setProactiveWorkspaceChanges(enabled)
              setError(problem?.message ?? '')
              if (!problem) setProactive(enabled)
            }}
          />
          Allow proactive Workspace changes
        </label>
        <p className="pl-5 text-xs text-2">
          Let Zookeeper switch Workspaces and arrange Areas to help with a task.
          When off, it waits for a direct request. It can still open Settings
          and show tools.
        </p>
      </section>
    </>
  )
}

function SimulationSetting({ preferenceKey }: { preferenceKey?: string }) {
  const [error, setError] = useState('')
  const preference = useSyncExternalStore(watchSimulationPreference, () =>
    preferenceKey ? simulationPreference(preferenceKey) : 'ask'
  )
  return (
    <section
      id="zookeeperSimulations"
      className="flex flex-col gap-1 p-2 text-sm"
    >
      <label className="flex flex-wrap items-center justify-between gap-2 font-medium">
        Simulation permission
        <select
          className={field + ' font-normal'}
          value={preference}
          disabled={!preferenceKey}
          onChange={(event) => {
            const value = event.target.value
            if (
              preferenceKey &&
              (value === 'ask' || value === 'always_allow' || value === 'never')
            ) {
              setError(
                saveSimulationPreference(preferenceKey, value)?.message ?? ''
              )
            }
          }}
        >
          <option value="ask">Ask</option>
          <option value="always_allow">Always Allow</option>
          <option value="never">Never</option>
        </select>
      </label>
      <p className="text-xs text-2">
        {preferenceKey
          ? 'Applies to future simulation requests in this project for your account on this device.'
          : 'Sign in and open a project to change its simulation permission.'}
      </p>
      {error && (
        <p role="alert" className="text-xs">
          {error}
        </p>
      )}
    </section>
  )
}
