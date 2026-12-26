import { DisabledControlTooltip } from '@src/components/DisabledControlTooltip'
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
  const createDisabledReason = readOnly
    ? 'This project is read-only.'
    : undefined

  return (
    <>
      <DisabledControlTooltip label="New file" reason={createDisabledReason}>
        <ActionButton
          variant="secondary"
          size="sm"
          iconOnly
          Element="button"
          type="button"
          data-testid="create-file-button"
          aria-label="New file"
          disabled={readOnly}
          iconStart={{ icon: 'filePlus' }}
          onClick={onCreateFile}
        >
          {!readOnly && <Tooltip position="bottom-right">New File...</Tooltip>}
        </ActionButton>
      </DisabledControlTooltip>

      <DisabledControlTooltip label="New folder" reason={createDisabledReason}>
        <ActionButton
          variant="secondary"
          size="sm"
          iconOnly
          Element="button"
          type="button"
          data-testid="create-folder-button"
          aria-label="New folder"
          disabled={readOnly}
          iconStart={{ icon: 'folderPlus' }}
          onClick={onCreateFolder}
        >
          {!readOnly && (
            <Tooltip position="bottom-right">New Folder...</Tooltip>
          )}
        </ActionButton>
      </DisabledControlTooltip>

      <ActionButton
        variant="secondary"
        size="sm"
        iconOnly
        Element="button"
        type="button"
        data-testid="refresh-explorer"
        aria-label="Refresh Explorer"
        iconStart={{ icon: 'subtract' }}
        onClick={onRefreshExplorer}
      >
        <Tooltip position="bottom-right">Refresh Explorer</Tooltip>
      </ActionButton>

      {onDownloadProject && (
        <ActionButton
          variant="secondary"
          size="sm"
          iconOnly
          Element="button"
          type="button"
          data-testid="download-project-zip"
          aria-label={EXPORT_PROJECT_ARCHIVE_LABEL}
          iconStart={{ icon: EXPORT_PROJECT_ARCHIVE_ICON }}
          onClick={onDownloadProject}
        >
          <Tooltip position="bottom-right">
            {EXPORT_PROJECT_ARCHIVE_LABEL}
          </Tooltip>
        </ActionButton>
      )}

      <ActionButton
        variant="secondary"
        size="sm"
        iconOnly
        Element="button"
        type="button"
        data-testid="collapse-all-folders-explorer"
        aria-label="Collapse Folders in Explorer"
        iconStart={{ icon: 'collapse' }}
        onClick={onCollapseExplorer}
      >
        <Tooltip position="bottom-right">Collapse Folders in Explorer</Tooltip>
      </ActionButton>
    </>
  )
}
