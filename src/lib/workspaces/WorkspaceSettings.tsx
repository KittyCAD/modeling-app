import { ActionButton } from '@src/components/ActionButton'
import { useSignals } from '@preact/signals-react/runtime'
import { useState } from 'react'
import { reportRejection } from '@src/lib/trap'
import type { Workspace, Arrangement } from '@src/lib/workspaces/layout'
import type {
  WorkspaceLibrary,
  WorkspaceManagement,
} from '@src/lib/workspaces/library'

const field =
  'm-0 w-full h-7 rounded-md border b-4 bg-default px-2 text-xs text-default'

export function WorkspaceSettings({ library }: { library: WorkspaceLibrary }) {
  useSignals()
  const current = library.active.value
  const management = library.management.value
  if (!current || !management) return null
  return (
    <section
      id="workspaces"
      className="flex flex-col gap-3 rounded-lg border b-4 p-4 text-sm text-default"
    >
      <h3 className="font-semibold">Manage Workspaces</h3>
      {current.arranging.value ? (
        <p>Submit or cancel your arrangement before editing Workspaces.</p>
      ) : (
        <WorkspaceManager
          key={current.definition.id}
          library={library}
          current={current}
          {...management}
        />
      )}
    </section>
  )
}

function WorkspaceManager({
  library,
  current,
  share,
  select,
  options,
  projectProblem,
}: WorkspaceManagement & { library: WorkspaceLibrary; current: Arrangement }) {
  useSignals()
  const workspace =
    options.find((item) => item.id === current.definition.id) ??
    current.definition
  const [editing, edit] = useState<Workspace>()
  const [label, setLabel] = useState('')
  const [rule, setRule] = useState('any')
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<string>()
  function begin(item?: Workspace) {
    edit(item)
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
  const scope = editing?.defaultScope ?? workspace.defaultScope
  const [saving, setSaving] = useState(false)
  function save(shared = false) {
    const name = label.trim()
    if (
      !name ||
      options.some(
        (w) =>
          w.id !== editing?.id && w.label.toLowerCase() === name.toLowerCase()
      )
    ) {
      setError('Enter a unique Workspace name.')
      return
    }
    const item: Workspace = {
      id: editing?.id ?? 'user.' + scope + '.' + crypto.randomUUID(),
      label: name,
      defaultScope: scope,
      defaultVersion: editing?.defaultVersion ?? 1,
      layout: editing?.layout ?? current.get(),
      statusBar: editing ? editing.statusBar : current.statusBar.value,
      fileRules:
        scope !== 'file' || rule === 'any'
          ? undefined
          : rule === 'extension'
            ? [{ kind: 'extension', extension: value.trim() }]
            : rule === 'language'
              ? [{ kind: 'language', id: value.trim() }]
              : [{ kind: 'path', path: value.trim() }],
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
    const failure = library.save(item)
    if (failure) {
      setError(failure.message)
      return
    }
    if (!editing) void Promise.resolve(select(item.id)).catch(reportRejection)
    begin()
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto truncate font-medium">{workspace.label}</span>
        {library.definitions.value.some((w) => w.id === workspace.id) && (
          <ActionButton
            Element="button"
            size="sm"
            type="button"
            variant="secondary"
            onClick={() => {
              library.save({
                ...workspace,
                layout: current.get(),
                statusBar: current.statusBar.value,
              })
            }}
          >
            Update default
          </ActionButton>
        )}
      </div>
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
          id="workspace-label"
          placeholder="Workspace name"
          className={field}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={80}
        />
        {scope === 'file' && (
          <div className="flex gap-2">
            <select
              className={`${field} max-w-[220px]`}
              aria-label="Available for"
              value={rule}
              onChange={(e) => {
                setRule(e.target.value)
                setValue('')
              }}
            >
              <option value="any">Any file</option>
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
        <div className="flex flex-wrap justify-end gap-2">
          {editing && (
            <ActionButton
              Element="button"
              size="sm"
              type="button"
              variant="secondary"
              onClick={() => begin()}
            >
              Cancel
            </ActionButton>
          )}
          {share && !editing && (
            <ActionButton
              Element="button"
              size="sm"
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => save(true)}
            >
              Save to Project
            </ActionButton>
          )}
          <ActionButton
            Element="button"
            size="sm"
            disabled={saving}
            type="submit"
            variant="primary"
          >
            {editing ? 'Save changes' : 'Create Workspace'}
          </ActionButton>
        </div>
      </form>
      {library.definitions.value.length > 0 && (
        <div className="flex max-h-48 flex-col gap-2 overflow-auto border-t b-4 pt-3">
          <strong>My Workspaces</strong>
          {library.definitions.value.map((w) => (
            <div key={w.id} className="flex items-center gap-2">
              <span className="mr-auto truncate" title={w.label}>
                {w.label}
              </span>
              <span className="text-xs text-2">{w.defaultScope}</span>
              <ActionButton
                Element="button"
                size="sm"
                type="button"
                variant="secondary"
                onClick={() => begin(w)}
              >
                Edit
              </ActionButton>
              <ActionButton
                Element="button"
                size="sm"
                type="button"
                variant={confirm === w.id ? 'destructive' : 'secondary'}
                onClick={() => {
                  if (confirm === w.id) {
                    library.remove(w.id)
                    begin()
                  } else setConfirm(w.id)
                }}
              >
                {confirm === w.id ? 'Confirm delete' : 'Delete'}
              </ActionButton>
            </div>
          ))}
        </div>
      )}
      {projectProblem && <p role="status">{projectProblem}</p>}
      {(library.problem.value || current.problem.value) && (
        <p role="status">{library.problem.value ?? current.problem.value}</p>
      )}
    </>
  )
}
