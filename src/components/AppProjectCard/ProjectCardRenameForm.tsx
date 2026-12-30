import { ActionButton } from '@src/components/ActionButton'
import Tooltip from '@src/components/Tooltip'
import { noAutofillFormProps, noAutofillInputProps } from '@src/lib/autofill'
import type { HTMLProps } from 'react'
import { forwardRef } from 'react'

interface ProjectCardRenameFormProps extends HTMLProps<HTMLFormElement> {
  projectName: string
  onDismiss: () => void
}

export const ProjectCardRenameForm = forwardRef(
  (
    { projectName, onDismiss, ...props }: ProjectCardRenameFormProps,
    ref: React.Ref<HTMLInputElement>
  ) => {
    return (
      <form {...props} {...noAutofillFormProps}>
        <input
          {...noAutofillInputProps}
          className="min-w-0 dark:bg-chalkboard-80 dark:border-chalkboard-40 focus:outline-none"
          type="text"
          data-testid="project-rename-input"
          aria-label="Project name"
          onClickCapture={(e) => e.preventDefault()}
          name="newProjectName"
          required
          defaultValue={projectName}
          ref={ref}
          onKeyDown={(e) => {
            // In Firefox the same Enter can activate the surrounding project link.
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
            if (e.key === 'Escape') {
              onDismiss()
            }
          }}
        />
        <div className="flex items-center gap-1">
          <ActionButton
            variant="primary"
            size="sm"
            iconOnly
            Element="button"
            type="submit"
            aria-label="Rename project"
            iconStart={{ icon: 'checkmark' }}
          >
            <Tooltip position="left">Rename project</Tooltip>
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            iconOnly
            Element="button"
            iconStart={{ icon: 'close' }}
            type="button"
            aria-label="Cancel"
            onClick={(event) => {
              // The rename form sits inside the project card's link.
              event.preventDefault()
              onDismiss()
            }}
          >
            <Tooltip position="left">Cancel</Tooltip>
          </ActionButton>
        </div>
      </form>
    )
  }
)
