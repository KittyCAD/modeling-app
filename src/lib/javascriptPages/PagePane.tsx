import type { ReadonlySignal } from '@preact/signals-core'
import { useMemo } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import {
  activeTextFileSignal,
  openActiveTextFile,
} from '@src/lib/activeTextFile'
import { useApp } from '@src/lib/boot'
import fsZds from '@src/lib/fs-zds'
import { ProjectPage } from '@src/lib/javascriptPages/ProjectPage'
import { isPageScript } from '@src/lib/javascriptPages/script'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import type { AreaTypeComponentProps } from '@src/lib/layout/types'
import { listProjectFileEntries } from '@src/lib/projectSession/listProjectFileEntries'
import { reportRejection } from '@src/lib/trap'

export default function PagePane({
  layout,
  onClose,
  engine,
  selected,
}: AreaTypeComponentProps & {
  engine: PageEngine
  selected: ReadonlySignal<string | undefined>
}) {
  useSignals()
  const app = useApp()
  const project = app.projectSignal.value
  const tree = project?.projectIORefSignal.value.children
  const files = useMemo(() => listProjectFileEntries(tree ?? []), [tree])
  const scripts = useMemo(
    () => files.filter((f) => isPageScript(f.path)),
    [files]
  )
  const selectedPath = selected.value
  const file = scripts.find((f) => f.path === selectedPath)
  const opened = activeTextFileSignal.value
  const active = opened?.path === selectedPath ? opened : null
  return (
    <LayoutPanel
      id={layout.id + '-pane'}
      title={layout.label}
      className="min-h-0"
    >
      <LayoutPanelHeader
        id={layout.id}
        title={layout.label}
        onClose={onClose}
        icon="code"
      />
      <div className="flex flex-col min-h-0 overflow-hidden">
        <select
          className="bg-default mx-2 my-1 text-sm shrink-0"
          aria-label="JavaScript file"
          value={file?.path ?? ''}
          onChange={(e) => {
            void openActiveTextFile(app.fileOperations, e.target.value).catch(
              reportRejection
            )
          }}
        >
          <option value="" disabled>
            {scripts.length
              ? 'Select a JavaScript file'
              : 'No JavaScript files in this project'}
          </option>
          {scripts.map((f) => (
            <option key={f.path} value={f.path}>
              {fsZds.relative(project!.path, f.path)}
            </option>
          ))}
        </select>
        {project &&
          file &&
          (active?.status === 'error' ? (
            <p role="alert">{active.error}</p>
          ) : (
            <ProjectPage
              project={project}
              files={files}
              file={file}
              engine={engine}
            />
          ))}
      </div>
    </LayoutPanel>
  )
}
