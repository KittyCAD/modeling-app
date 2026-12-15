import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import {
  EXPORT_MODEL_ICON,
  EXPORT_MODEL_LABEL,
  EXPORT_PROJECT_ARCHIVE_ICON,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'
import { createContext } from 'react'

export const LegacyModelingHeader = createContext(false)

export function ModelingTool({
  id,
  label,
  icon,
  disabled,
  onClick,
}: {
  id: string
  label: string
  icon: CustomIconName
  disabled?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={disabled ?? label}
      disabled={!!disabled}
      data-testid={id + '-pane-button'}
      data-onboarding-id={id + '-pane-button'}
      className="m-0 grid h-7 w-7 place-items-center rounded border-0 bg-transparent p-0 text-default hover:bg-3 disabled:opacity-40"
      onClick={onClick}
    >
      <CustomIcon name={icon} aria-hidden className="h-4 w-4" />
    </button>
  )
}

export function ModelingTools({
  addFile,
  exportModel,
  archive,
  make,
  importDisabled,
  exportDisabled,
  makeDisabled,
}: {
  addFile: () => void
  exportModel: () => void
  archive: () => void
  make?: () => void
  importDisabled?: string
  exportDisabled?: string
  makeDisabled?: string
}) {
  return (
    <div
      role="group"
      aria-label="Modeling tools"
      className="flex items-center gap-0.5"
    >
      <ModelingTool
        id="add-file-to-project"
        label="Add file to project"
        icon="importFile"
        disabled={importDisabled}
        onClick={addFile}
      />
      <ModelingTool
        id="export"
        label={EXPORT_MODEL_LABEL}
        icon={EXPORT_MODEL_ICON}
        disabled={exportDisabled}
        onClick={exportModel}
      />
      <ModelingTool
        id="export-project-archive"
        label={EXPORT_PROJECT_ARCHIVE_LABEL}
        icon={EXPORT_PROJECT_ARCHIVE_ICON}
        onClick={archive}
      />
      {make && (
        <ModelingTool
          id="make"
          label="Make part"
          icon="printer3d"
          disabled={makeDisabled}
          onClick={make}
        />
      )}
    </div>
  )
}
