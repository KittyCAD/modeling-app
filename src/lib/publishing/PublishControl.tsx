import { Popover } from '@headlessui/react'
import { type Signal, signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import {
  getActionButtonClasses,
  getProjectHeaderButtonClasses,
} from '@src/components/actionButtonStyles'
import { getAquariumStatusBadge } from '@src/components/AquariumStatusBadge'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import {
  PublishDialog,
  type PublishDialogMarkdownEditorKeymap,
  type PublishDraft,
} from '@src/lib/publishing/PublishDialog'
import type { ProjectStatus } from '@src/hooks/useProjectStatus'
import { createUsernameCheck } from '@src/lib/auth/userProfile'
import type {
  CurrentProjectPublicationDetails,
  ProjectPublishSubmission,
} from '@src/lib/publishing/publication'
import type { PublicationWorkflow } from '@src/lib/publishing/workflow'
import { err } from '@src/lib/trap'
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'

export type PublishDrafts = Signal<Record<string, PublishDraft>>

/** Publication UI receives account state and a source-bound workflow, without legacy services. */
export interface PublishControlProps {
  workflow: PublicationWorkflow
  draftKey: string
  disabled: boolean
  token: string
  username?: string
  isCheckingUser: boolean
  willCloneProjectToCloud: boolean
  onOpenAccount: () => void
  drafts?: PublishDrafts
  projectStatus: ProjectStatus | null
  markdownEditorKeymap?: PublishDialogMarkdownEditorKeymap
}

export function PublishControl(props: PublishControlProps) {
  return (
    <Popover className="relative hidden sm:flex">
      {({ open }) => <PublishPopoverContent {...props} open={open} />}
    </Popover>
  )
}

function PublishPopoverContent({
  workflow,
  draftKey,
  disabled,
  token,
  username,
  isCheckingUser,
  willCloneProjectToCloud,
  onOpenAccount,
  drafts: savedDrafts,
  projectStatus: fetchedProjectStatus,
  markdownEditorKeymap,
  open,
}: PublishControlProps & { open: boolean }) {
  useSignals()
  const [localDrafts] = useState<PublishDrafts>(() => signal({}))
  const drafts = savedDrafts ?? localDrafts
  const [publicationDetails, setPublicationDetails] =
    useState<CurrentProjectPublicationDetails | null>(null)
  const [isLoadingPublicationDetails, setIsLoadingPublicationDetails] =
    useState(false)
  const [submitted, setSubmitted] = useState<{
    workflow: PublicationWorkflow
    status: ProjectStatus
  } | null>(null)
  const [tokenWithUsername, setTokenWithUsername] = useState<string>()
  const activeWorkflow = useRef<PublicationWorkflow | undefined>(workflow)
  const requestVersion = useRef(0)
  const submissionVersion = useRef(0)
  useEffect(() => {
    activeWorkflow.current = workflow
    return () => {
      activeWorkflow.current = undefined
    }
  }, [workflow])
  const projectStatus =
    submitted?.workflow === workflow ? submitted.status : fetchedProjectStatus
  const buttonPresentation = getPublishButtonPresentation(projectStatus)
  useEffect(() => {
    let active = true
    const request = ++requestVersion.current
    setPublicationDetails(null)
    setIsLoadingPublicationDetails(open)
    if (open) {
      void (async () => {
        try {
          const details = await workflow.loadDetails()
          if (active && request === requestVersion.current)
            setPublicationDetails(err(details) ? null : details)
        } catch (error) {
          console.error('Failed to load project publication details', error)
        } finally {
          if (active && request === requestVersion.current)
            setIsLoadingPublicationDetails(false)
        }
      })()
    }
    return () => {
      active = false
    }
  }, [workflow, open])

  const cachedUsernameMissing = !isCheckingUser && !!token && !username?.trim()
  const publishRequiresUsername =
    cachedUsernameMissing && tokenWithUsername !== token
  useEffect(() => {
    if (!open || !cachedUsernameMissing || token === 'localhost') return

    const { refresh, cancel } = createUsernameCheck(token, (hasUsername) =>
      setTokenWithUsername(hasUsername ? token : undefined)
    )
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      cancel()
    }
  }, [open, token, cachedUsernameMissing])

  const handlePublish = async (submission: ProjectPublishSubmission) => {
    const submissionRequest = ++submissionVersion.current
    ++requestVersion.current
    setIsLoadingPublicationDetails(false)
    const result = await workflow
      .submit(submission)
      .catch((error: unknown) =>
        error instanceof Error
          ? error
          : new Error('Publishing the project failed.')
      )
    if (err(result)) {
      toast.error(result.message, { duration: 5000 })
      return false
    }
    if (!result) return false
    if (
      activeWorkflow.current !== workflow ||
      submissionRequest !== submissionVersion.current
    )
      return true
    ++requestVersion.current
    setIsLoadingPublicationDetails(false)
    const details = err(result.details) ? null : result.details
    setPublicationDetails(details)
    if (details)
      setSubmitted({
        workflow,
        status: {
          publicationStatus: details.publicationStatus,
          feedback:
            details.publicationStatus ===
            fetchedProjectStatus?.publicationStatus
              ? fetchedProjectStatus.feedback
              : undefined,
        },
      })
    return true
  }
  const buttonClasses = buttonPresentation.highlight
    ? getProjectHeaderButtonClasses(true)
    : getActionButtonClasses({
        variant: 'ghost',
        size: 'sm',
        className: 'disabled:!bg-transparent',
      })
  return (
    <>
      <Popover.Button
        type="button"
        disabled={disabled}
        className={`${buttonClasses} shrink-0 disabled:cursor-wait`}
        data-testid="publish-button"
      >
        <CustomIcon
          name={buttonPresentation.icon}
          aria-hidden="true"
          data-testid="publish-button-icon"
          data-icon={buttonPresentation.icon}
        />
        <span className="flex-1">{buttonPresentation.label}</span>
      </Popover.Button>
      {open && (
        <PublishDialog
          key={draftKey}
          draft={drafts.value[draftKey] ?? {}}
          onDraftChange={(update) => {
            const current = drafts.peek()
            drafts.value = {
              ...current,
              [draftKey]:
                typeof update === 'function'
                  ? update(current[draftKey] ?? {})
                  : update,
            }
          }}
          onSubmit={handlePublish}
          initialTitle={''}
          publishDisabled={isCheckingUser || publishRequiresUsername}
          publishRequiresUsername={publishRequiresUsername}
          willCloneProjectToCloud={willCloneProjectToCloud}
          onOpenAccount={onOpenAccount}
          publicationDetails={publicationDetails}
          isLoadingPublicationDetails={isLoadingPublicationDetails}
          markdownEditorKeymap={markdownEditorKeymap}
          projectStatus={projectStatus}
        />
      )}
    </>
  )
}
const aquariumStatusIcons = {
  private: 'share',
  draft: 'share',
  pending_review: 'eyeOpen',
  published: 'checkmark',
  rejected: 'close',
  deleted: 'share',
  changes_requested: 'triangleExclamation',
} satisfies Record<ProjectStatus['publicationStatus'], CustomIconName>
function getPublishButtonPresentation(projectStatus: ProjectStatus | null): {
  label: string
  icon: CustomIconName
  highlight: boolean
} {
  const aquariumStatus = getAquariumStatusBadge(projectStatus)
  if (!projectStatus || !aquariumStatus) {
    return {
      label: 'Publish',
      icon: 'share',
      highlight: false,
    }
  }
  return {
    label: aquariumStatus.label,
    icon: aquariumStatusIcons[projectStatus.publicationStatus],
    highlight: projectStatus.publicationStatus === 'changes_requested',
  }
}
