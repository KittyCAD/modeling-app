import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { versionLabel } from '@src/lib/workspaces/tabs'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { FileExplorerHeaderActions } from '@src/components/Explorer/FileExplorerHeaderActions'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import { Menu } from '@headlessui/react'
import { EXPORT_PROJECT_ARCHIVE_LABEL } from '@src/lib/constants'

interface TreeRequests {
  createFilePressed: number
  createFolderPressed: number
  refreshExplorerPressed: number
  collapsePressed: number
}

/** The tree owns focus and mutation state; these counters deliver header actions to it. */
export function FilesPane({
  renderFrame,
  readOnly,
  versionId,
  downloadProject,
  renderTree,
}: {
  renderFrame?: (menu: ReactNode, tree: ReactNode) => ReactNode
  readOnly: boolean
  versionId?: string
  downloadProject?: () => void
  renderTree: (requests: TreeRequests) => ReactNode
}) {
  const [createFilePressed, setCreateFile] = useState(0)
  const [createFolderPressed, setCreateFolder] = useState(0)
  const [refreshExplorerPressed, setRefresh] = useState(0)
  const [collapsePressed, setCollapse] = useState(0)
  const createFile = () => setCreateFile((count) => count + 1)
  const createFolder = () => setCreateFolder((count) => count + 1)
  const refresh = () => setRefresh((count) => count + 1)
  const collapse = () => setCollapse((count) => count + 1)
  const tree = renderTree({
    createFilePressed,
    createFolderPressed,
    refreshExplorerPressed,
    collapsePressed,
  })
  if (renderFrame)
    return renderFrame(
      <FileExplorerHeaderActions
        readOnly={readOnly}
        onCreateFile={createFile}
        onCreateFolder={createFolder}
        onRefreshExplorer={refresh}
        onCollapseExplorer={collapse}
        onDownloadProject={downloadProject}
      />,
      tree
    )
  const actions = [
    { label: 'New file', run: createFile, disabled: readOnly },
    { label: 'New folder', run: createFolder, disabled: readOnly },
    { label: 'Refresh', run: refresh },
    { label: 'Collapse all folders', run: collapse },
    { label: EXPORT_PROJECT_ARCHIVE_LABEL, run: downloadProject },
  ]
  return (
    <>
      <AreaMenu>
        {versionId && (
          <code
            className="mr-1 text-xs text-2"
            title={`Files from saved version ${versionId}`}
          >
            {versionLabel(versionId)}
          </code>
        )}
        <HeaderMenu buttonLabel="Project Files menu">
          {actions.map(
            ({ label, run, disabled }) =>
              run && (
                <Menu.Item key={label} disabled={disabled}>
                  <button
                    type="button"
                    className="menuButton"
                    disabled={disabled}
                    title={disabled ? 'This project is read-only.' : undefined}
                    onClick={run}
                  >
                    {label}
                  </button>
                </Menu.Item>
              )
          )}
        </HeaderMenu>
      </AreaMenu>
      {tree}
    </>
  )
}
