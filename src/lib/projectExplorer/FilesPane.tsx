import type { ReactNode } from 'react'
import { useState } from 'react'
import { FileExplorerHeaderActions } from '@src/components/Explorer/FileExplorerHeaderActions'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import type { AreaTypeComponentProps } from '@src/lib/layout'

interface TreeRequests {
  createFilePressed: number
  createFolderPressed: number
  refreshExplorerPressed: number
  collapsePressed: number
}

/** The tree owns focus and mutation state; these counters deliver header actions to it. */
export function FilesPane({
  layout,
  onClose,
  readOnly,
  downloadProject,
  renderTree,
}: AreaTypeComponentProps & {
  readOnly: boolean
  downloadProject?: () => void
  renderTree: (requests: TreeRequests) => ReactNode
}) {
  const [createFilePressed, setCreateFile] = useState(0)
  const [createFolderPressed, setCreateFolder] = useState(0)
  const [refreshExplorerPressed, setRefresh] = useState(0)
  const [collapsePressed, setCollapse] = useState(0)
  return (
    <LayoutPanel
      title={layout.label}
      id={`${layout.id}-pane`}
      onClose={onClose}
      className="border-none"
    >
      <LayoutPanelHeader
        id={layout.id}
        title={layout.label}
        icon="folder"
        onClose={onClose}
        Menu={
          <FileExplorerHeaderActions
            readOnly={readOnly}
            onCreateFile={() => setCreateFile((count) => count + 1)}
            onCreateFolder={() => setCreateFolder((count) => count + 1)}
            onRefreshExplorer={() => setRefresh((count) => count + 1)}
            onCollapseExplorer={() => setCollapse((count) => count + 1)}
            onDownloadProject={downloadProject}
          />
        }
      />
      {renderTree({
        createFilePressed,
        createFolderPressed,
        refreshExplorerPressed,
        collapsePressed,
      })}
    </LayoutPanel>
  )
}
