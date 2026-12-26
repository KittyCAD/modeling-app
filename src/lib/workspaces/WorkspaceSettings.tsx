import { startupOptions } from '@src/lib/workspaces/startup'
import { useSignals } from '@preact/signals-react/runtime'
import { useRef, useState } from 'react'
import { reportRejection } from '@src/lib/trap'
import type { Workspace } from '@src/lib/workspaces/layout'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import { saveWorkspace } from '@src/lib/workspaces/library'
import type { SettingComponentProps } from '@src/lib/settings/settingsTypes'
import {
  workspaceTabsService,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const button =
  'm-0 inline-flex h-7 items-center justify-center gap-1 rounded-md border b-4/50 bg-2 px-2 text-xs text-default enabled:hover:bg-3 focus-visible:outline focus-visible:outline-primary disabled:opacity-50'
const field = 'studio-field m-0 w-full border px-2 py-1.5 text-sm'

export function StartupWorkspace({
  registry,
  value,
  updateValue,
}: SettingComponentProps<string | undefined>) {
  useSignals()
  const options = startupOptions(
    registry.observe(workspaceDefinitionsFacet).value
  )
  return (
    <select
      aria-label="Startup workspace"
      className={field}
      value={value ?? ''}
      onChange={(event) => updateValue(event.currentTarget.value || undefined)}
    >
      <option value="">Automatic</option>
      {value && !options.some((option) => option.id === value) && (
        <option disabled value={value}>
          Unavailable ({value}) — using Automatic
        </option>
      )}
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

export function WorkspaceSettings(
  props: SettingComponentProps<readonly Workspace[]>
) {
  useSignals()
  const selection =
    props.registry.optional(workspaceTabsService)?.selection.value
  if (selection?.arrangement.arranging.value)
    return <p>Submit or cancel your arrangement before editing Workspaces.</p>
  return (
    <WorkspaceManager
      key={JSON.stringify([selection?.tabId, selection?.workspace.id])}
      selection={selection}
      definitions={props.value}
      updateValue={props.updateValue}
      presets={props.registry
        .get(workspaceDefinitionsFacet)
        .map((candidate) => candidate.workspace)
        .filter((workspace) => !workspace.id.startsWith('user.'))}
    />
  )
}

function WorkspaceManager({
  definitions,
  updateValue,
  selection,
  presets,
}: {
  definitions: readonly Workspace[]
  updateValue: (definitions: readonly Workspace[]) => void
  selection?: ActiveWorkspace
  presets: readonly Workspace[]
}) {
  useSignals()
  const current = selection?.arrangement
  const share = selection?.share
  const [editingId, edit] = useState<string>()
  const editing = definitions.find((w) => w.id === editingId)
  const activeId = selection?.workspace.id
  const nameInput = useRef<HTMLInputElement>(null)
  const [browse, setBrowse] = useState(
    !!selection?.workspace.scopes?.includes('project')
  )
  const [label, setLabel] = useState('')
  const [rule, setRule] = useState('any')
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<string>()
  function begin(item?: Workspace) {
    edit(item?.id)
    setBrowse(!!(item ?? selection?.workspace)?.scopes?.includes('project'))
    setLabel(item?.label ?? '')
    const first = item?.fileRules?.[0]
    setRule(first?.kind ?? 'any')
    setValue(
      first?.kind === 'language'
        ? first.id
        : first?.kind === 'extension'
          ? first.extension
          : (first?.path ?? '')
    )
    setError('')
    setConfirm(undefined)
  }
  const scope = editing?.defaultScope ?? selection?.workspace.defaultScope
  const [saving, setSaving] = useState(false)
  function updateDefault() {
    if (!current) return
    updateValue(
      definitions.map((workspace) =>
        workspace.id === activeId
          ? {
              ...workspace,
              layout: current.get(),
              statusBar: current.statusBar.value,
            }
          : workspace
      )
    )
  }
  function deleteWorkspace(id: string) {
    if (confirm !== id) {
      setConfirm(id)
      return
    }
    updateValue(definitions.filter((item) => item.id !== id))
    if (editingId === id) begin()
    else setConfirm(undefined)
  }
  function save(shared = false) {
    const name = label.trim()
    if (!scope) return
    const source =
      editing ??
      (current && { layout: current.get(), statusBar: current.statusBar.value })
    if (!source) return
    const item: Workspace = {
      id: editing?.id ?? 'user.' + scope + '.' + crypto.randomUUID(),
      label: name,
      defaultScope: scope,
      scopes: browse && scope === 'global' ? ['global', 'project'] : undefined,
      defaultVersion: editing?.defaultVersion ?? 1,
      layout: source.layout,
      statusBar: source.statusBar,
      fileRules:
        scope !== 'project' || rule === 'any'
          ? undefined
          : rule === 'extension'
            ? [{ kind: 'extension', extension: value.trim() }]
            : rule === 'language'
              ? [{ kind: 'language', id: value.trim() }]
              : [{ kind: 'path', path: value.trim() }],
    }
    const next = saveWorkspace(definitions, item, presets)
    if (next instanceof Error) {
      setError(next.message)
      return
    }
    if (shared && share) {
      setSaving(true)
      void share(item)
        .then((id) => {
          if (id instanceof Error) setError(id.message)
          else if (id) begin()
        })
        .catch((err: unknown) =>
          setError(
            err instanceof Error ? err.message : 'Could not save Workspace'
          )
        )
        .finally(() => setSaving(false))
      return
    }
    updateValue(next)
    if (!editing && selection)
      void Promise.resolve(selection.select(item.id)).catch(reportRejection)
    begin()
  }
  return (
    <div className="flex flex-col gap-4 pt-1">
      <div>
        <h3 id="user-workspaces" className="mb-2 text-xs font-medium text-2">
          User Workspaces
        </h3>
        {definitions.length === 0 ? (
          <p className="text-sm text-2">No user workspaces yet.</p>
        ) : (
          <ul
            aria-labelledby="user-workspaces"
            className="flex max-h-48 flex-col gap-2 overflow-auto"
          >
            {definitions.map((workspace) => {
              const active = workspace.id === activeId
              return (
                <li
                  key={workspace.id}
                  aria-current={active || undefined}
                  className="flex min-w-0 flex-wrap items-center gap-2"
                >
                  <span className="mr-auto flex min-w-0 items-center gap-1.5">
                    <span className="truncate" title={workspace.label}>
                      {workspace.label}
                    </span>
                    {active && (
                      <span className="rounded bg-primary/10 px-1.5 text-xs font-medium text-primary">
                        Current
                      </span>
                    )}
                  </span>
                  <span className="text-xs capitalize text-2">
                    {workspace.defaultScope}
                  </span>
                  {current && active && (
                    <button className={button} onClick={updateDefault}>
                      Update default
                    </button>
                  )}
                  <button
                    className={button}
                    onClick={() => {
                      begin(workspace)
                      nameInput.current?.focus()
                    }}
                  >
                    Edit
                  </button>
                  <button
                    className={button}
                    onClick={() => deleteWorkspace(workspace.id)}
                  >
                    {confirm === workspace.id ? 'Confirm delete' : 'Delete'}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {(editing || current) && (
        <form
          className="flex flex-col gap-2 border-t b-4 pt-3"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <label htmlFor="workspace-label" className="font-medium">
            {editing
              ? 'Edit Workspace'
              : 'Save current layout as a new Workspace'}
          </label>
          <input
            ref={nameInput}
            id="workspace-label"
            placeholder="Workspace name"
            className={field}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={80}
          />
          {scope === 'global' && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={browse}
                onChange={(event) => setBrowse(event.target.checked)}
              />
              Keep this Workspace when selecting projects and files
            </label>
          )}
          {scope === 'project' && (
            <div className="flex gap-2">
              <select
                className={field}
                aria-label="Available for"
                value={rule}
                onChange={(e) => {
                  setRule(e.target.value)
                  setValue('')
                }}
              >
                <option value="any">Any project, with or without a file</option>
                <option value="language">Language</option>
                <option value="extension">File extension</option>
                <option value="path">Project-relative path</option>
              </select>
              {rule !== 'any' && (
                <input
                  className={field}
                  aria-label="File rule"
                  placeholder={
                    rule === 'language'
                      ? 'kcl'
                      : rule === 'extension'
                        ? '.kcl'
                        : 'parts/main.kcl'
                  }
                  required
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              )}
            </div>
          )}
          {error && <span role="alert">{error}</span>}
          <div className="flex justify-end gap-2">
            {editing && (
              <button type="button" className={button} onClick={() => begin()}>
                Cancel
              </button>
            )}
            {share && !editing && (
              <button
                type="button"
                className={button}
                disabled={saving}
                onClick={() => save(true)}
              >
                Save to Project
              </button>
            )}
            <button
              disabled={saving}
              type="submit"
              className={button + ' !bg-3 enabled:hover:brightness-110'}
            >
              {editing ? 'Save changes' : 'Create Workspace'}
            </button>
          </div>
        </form>
      )}
      {current?.problem.value && <p role="status">{current.problem.value}</p>}
      {!current && !editing && <p>Open a Workspace to save its layout.</p>}
    </div>
  )
}
