import { useSignals } from '@preact/signals-react/runtime'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import { listProjectFiles } from '@src/lib/projectSession/next/fileTree'

// File mutations target the current session. A pin only browses its own opening.
export function PinnedFiles({ opening, openFile }: ProjectAreaProps) {
  useSignals()
  const { path, children } = opening.project.value.contents
  const files = listProjectFiles(children ?? [])
  return (
    <ul className="m-0 overflow-auto p-2">
      {files.map((file) => (
        <li key={file.path}>
          <button
            type="button"
            className="w-full truncate text-left"
            title={file.path}
            onClick={() => openFile?.(file.path)}
          >
            {file.path.slice(path.length).replace(/^[/\\]/, '')}
          </button>
        </li>
      ))}
    </ul>
  )
}
