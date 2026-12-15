import { Combobox } from '@headlessui/react'
import { CustomIcon } from '@src/components/CustomIcon'
import { reportRejection } from '@src/lib/trap'
import type { Workspace } from '@src/lib/workspaces/layout'
import { createContext, useState } from 'react'

export const WorkspaceSelectionContext = createContext<
  | {
      workspace?: Workspace
      options: readonly Workspace[]
      select: (id: string) => void | Promise<void>
    }
  | undefined
>(undefined)

export function WorkspacePicker({
  options,
  workspace,
  select,
}: {
  options: readonly Workspace[]
  workspace: Workspace
  select: (id: string) => void | Promise<void>
}) {
  const [query, setQuery] = useState('')
  const filtered = options.filter(({ label }) =>
    label.toLowerCase().includes(query.trim().toLowerCase())
  )

  return (
    <Combobox
      as="div"
      className="relative flex items-center gap-1 rounded px-2 hover:bg-3"
      value={workspace.id}
      onChange={(id) => void Promise.resolve(select(id)).catch(reportRejection)}
    >
      {({ open }) => (
        <>
          <Combobox.Input
            aria-label="Workspace"
            displayValue={(id: string) =>
              options.find((option) => option.id === id)?.label ?? ''
            }
            className="w-24 border-0 bg-transparent py-1 text-sm"
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => setQuery('')}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <Combobox.Button
            aria-label="Show workspaces"
            className="border-0 bg-transparent p-0"
            onClick={() => setQuery('')}
          >
            <CustomIcon name="arrowDown" className="h-3 w-3" aria-hidden />
          </Combobox.Button>
          {open && (
            <Combobox.Options className="absolute right-0 top-full z-50 mt-1 min-w-36 rounded bg-default p-1 text-sm shadow-lg">
              {filtered.map(({ id, label }) => (
                <Combobox.Option key={id} value={id}>
                  {({ active, selected }) => (
                    <span
                      className={`block cursor-default rounded px-2 py-1.5 ${active ? 'bg-3' : ''} ${selected ? 'font-semibold' : ''}`}
                    >
                      {label}
                    </span>
                  )}
                </Combobox.Option>
              ))}
              {!filtered.length && (
                <li className="px-2 py-1.5 text-2">No matching workspaces</li>
              )}
            </Combobox.Options>
          )}
        </>
      )}
    </Combobox>
  )
}
