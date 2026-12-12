import { ActionButton } from '@src/components/ActionButton'
import Tooltip from '@src/components/Tooltip'
import {
  EXPORT_PROJECT_ARCHIVE_ICON,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'

/**
 * The set of action buttons that are displayed in the file explorer header
 * Based on your selection level
 *
 * A purely functional component, pass content in!
 */
export const FileExplorerHeaderActions = ({
  onCreateFile,
  onCreateFolder,
  onRefreshExplorer,
  onCollapseExplorer,
  onDownloadProject,
  readOnly = false,
}: {
  onCreateFile: () => void
  onCreateFolder: () => void
  onRefreshExplorer: () => void
  onCollapseExplorer: () => void
  onDownloadProject?: () => void
  readOnly?: boolean
}) => {
  const createAvailability = {
    disabled: readOnly,
    disabledReason: readOnly ? 'This project is read-only.' : undefined,
  }

  return (
    <>
      <ActionButton
        Element="button"
        data-testid="create-file-button"
        aria-label="New file"
        {...createAvailability}
        iconStart={{
          icon: 'filePlus',
          iconClassName: '!text-current',
          bgClassName: 'bg-transparent',
        }}
        className="!p-0 !bg-transparent hover:text-primary border-transparent hover:border-primary !outline-none"
        onClick={onCreateFile}
      >
        {!readOnly && <Tooltip position="bottom-right">New File...</Tooltip>}
      </ActionButton>

      <ActionButton
        Element="button"
        data-testid="create-folder-button"
        aria-label="New folder"
        {...createAvailability}
        iconStart={{
          icon: 'folderPlus',
          iconClassName: '!text-current',
          bgClassName: 'bg-transparent',
        }}
        className="!p-0 !bg-transparent hover:text-primary border-transparent hover:border-primary !outline-none"
        onClick={onCreateFolder}
      >
        {!readOnly && <Tooltip position="bottom-right">New Folder...</Tooltip>}
      </ActionButton>

      <ActionButton
        Element="button"
        data-testid="refresh-explorer"
        iconStart={{
          icon: 'subtract',
          iconClassName: '!text-current',
          bgClassName: 'bg-transparent',
        }}
        className="!p-0 !bg-transparent hover:text-primary border-transparent hover:border-primary !outline-none"
        onClick={onRefreshExplorer}
      >
        <Tooltip position="bottom-right">Refresh Explorer</Tooltip>
      </ActionButton>

      {onDownloadProject && (
        <ActionButton
          Element="button"
          data-testid="download-project-zip"
          aria-label={EXPORT_PROJECT_ARCHIVE_LABEL}
          iconStart={{
            icon: EXPORT_PROJECT_ARCHIVE_ICON,
            iconClassName: '!text-current',
            bgClassName: 'bg-transparent',
          }}
          className="!p-0 !bg-transparent hover:text-primary border-transparent hover:border-primary !outline-none"
          onClick={onDownloadProject}
        >
          <Tooltip position="bottom-right">
            {EXPORT_PROJECT_ARCHIVE_LABEL}
          </Tooltip>
        </ActionButton>
      )}

      <ActionButton
        Element="button"
        data-testid="collapse-all-folders-explorer"
        iconStart={{
          icon: 'collapse',
          iconClassName: '!text-current',
          bgClassName: 'bg-transparent',
        }}
        className="!p-0 !bg-transparent hover:text-primary border-transparent hover:border-primary !outline-none"
        onClick={onCollapseExplorer}
      >
        <Tooltip position="bottom-right">Collapse Folders in Explorer</Tooltip>
      </ActionButton>
    </>
  )
}
