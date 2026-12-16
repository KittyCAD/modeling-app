import { Dialog, Menu } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { reportRejection } from '@src/lib/trap'
import type { Workspace, Arrangement } from '@src/lib/workspaces/layout'
import type { WorkspaceLibrary } from '@src/lib/workspaces/library'
import { createContext, useState } from 'react'

type Selection = {
  workspace?: Workspace
  options: readonly Workspace[]
  select: (id: string) => void | Promise<void>
  projectProblem?: string
  share?: (item: Workspace) => Promise<string | Error | undefined>
  library?: WorkspaceLibrary
}
export const WorkspaceSelectionContext = createContext<Selection | undefined>(
  undefined
)

const button =
  'm-0 inline-flex h-7 items-center justify-center gap-1 rounded-md border b-4 bg-default px-2 text-xs text-default hover:bg-3/50 focus-visible:outline focus-visible:outline-primary disabled:opacity-50'
const field =
  'm-0 w-full rounded-md border b-4 bg-default px-2 py-1.5 text-sm text-default'

export function WorkspacePicker({
  share,
  projectProblem,
  options,
  workspace,
  select,
  library,
}: Selection & { workspace: Workspace }) {
  useSignals()
  const [open, setOpen] = useState(false)
  const current = library?.active.value
  const choose = (id: string) =>
    void Promise.resolve(select(id)).catch(reportRejection)
  return (
    <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
      <SearchablePicker
        label="Workspace"
        buttonLabel="Show workspaces"
        value={workspace.id}
        options={options}
        onChange={choose}
      />
      {library && current && (
        <>
          <Menu as="div" className="relative">
            <Menu.Button
              className="m-0 inline-flex h-7 w-7 items-center justify-center rounded-md border-0 bg-transparent p-0 text-default hover:bg-black/5 focus-visible:outline focus-visible:outline-primary disabled:opacity-50 dark:hover:bg-white/10"
              disabled={current.arranging.value}
              title="Workspace options"
              aria-label="Workspace options"
            >
              <CustomIcon name="three-dots" className="h-4 w-4" aria-hidden />
            </Menu.Button>
            <Menu.Items className="absolute right-0 top-full z-50 mt-1 flex w-48 flex-col rounded-lg border b-4 bg-default p-1 text-default shadow-lg dark:!bg-chalkboard-80">
              <Menu.Item>
                <button
                  type="button"
                  className="menuButton ui-active:bg-primary/15"
                  onClick={current.begin}
                >
                  Arrange
                  <CustomIcon name="layout" className="h-4 w-4" aria-hidden />
                </button>
              </Menu.Item>
              <Menu.Item>
                <button
                  type="button"
                  className="menuButton ui-active:bg-primary/15"
                  onClick={() => setOpen(true)}
                >
                  Manage Workspaces
                </button>
              </Menu.Item>
            </Menu.Items>
          </Menu>
          {open && (
            <WorkspaceManager
              share={share}
              projectProblem={projectProblem}
              workspace={workspace}
              options={options}
              library={library}
              current={current}
              close={() => setOpen(false)}
              select={choose}
            />
          )}
        </>
      )}
    </div>
  )
}

function WorkspaceManager({
  share,
  projectProblem,
  workspace,
  options,
  library,
  current,
  close,
  select,
}: {
  share?: Selection['share']
  projectProblem?: string
  workspace: Workspace
  options: readonly Workspace[]
  library: WorkspaceLibrary
  current: Arrangement
  close: () => void
  select: (id: string) => void
}) {
  useSignals()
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
          else if (id) close()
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
    if (!editing) select(item.id)
    close()
  }
  return (
    <Dialog open onClose={close} className="relative z-50 text-default">
      <div className="fixed inset-0 bg-black/40" aria-hidden />
      <div className="fixed inset-0 grid place-items-center overflow-auto p-4">
        <Dialog.Panel className="flex w-full max-w-md flex-col gap-4 rounded-xl border b-4 bg-2 p-5 text-sm shadow-xl">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-lg font-semibold">
              Manage Workspaces
            </Dialog.Title>
            <button
              className={button}
              onClick={close}
              aria-label="Close Workspace settings"
            >
              <CustomIcon name="close" className="h-4 w-4" />
            </button>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="workspace-headers">Area headers</label>
            <select
              id="workspace-headers"
              className={field + ' !w-auto'}
              value={library.revealHeaders.value ? 'auto' : 'always'}
              onChange={(e) => library.setReveal(e.target.value === 'auto')}
            >
              <option value="always">Always visible</option>
              <option value="auto">Reveal near top</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto truncate font-medium">
              {workspace.label}
            </span>
            <button
              className={button}
              onClick={() => {
                current.reset(workspace)
                close()
              }}
            >
              Reset layout
            </button>
            {library.definitions.value.some((w) => w.id === workspace.id) && (
              <button
                className={button}
                onClick={() => {
                  library.save({
                    ...workspace,
                    layout: current.get(),
                    statusBar: current.statusBar.value,
                  })
                  close()
                }}
              >
                Update default
              </button>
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
              autoFocus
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
                  className={field}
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
            <div className="flex justify-end gap-2">
              {editing && (
                <button
                  type="button"
                  className={button}
                  onClick={() => begin()}
                >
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
                className={button + ' !bg-primary !text-white'}
              >
                {editing ? 'Save changes' : 'Create Workspace'}
              </button>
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
                  <button className={button} onClick={() => begin(w)}>
                    Edit
                  </button>
                  <button
                    className={button}
                    onClick={() => {
                      if (confirm === w.id) {
                        library.remove(w.id)
                        begin()
                      } else setConfirm(w.id)
                    }}
                  >
                    {confirm === w.id ? 'Confirm delete' : 'Delete'}
                  </button>
                </div>
              ))}
            </div>
          )}
          {projectProblem && <p role="status">{projectProblem}</p>}
          {(library.problem.value || current.problem.value) && (
            <p role="status">
              {library.problem.value ?? current.problem.value}
            </p>
          )}
        </Dialog.Panel>
      </div>
    </Dialog>
  )
}
