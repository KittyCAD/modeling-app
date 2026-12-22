import { ActionButton } from '@src/components/ActionButton'
import { type FactoryDraft, partsOf } from '@src/lib/manufacturing/draft'
import { Dialog } from '@headlessui/react'
import { create, type InstanceProps } from 'react-modal-promise'

export function discardCopy(draft: FactoryDraft) {
  const source =
    draft.opening?.project.peek().metadata.title ??
    (partsOf(draft)[0] ?? draft.pendingParts?.find((card) => card.part)?.part)
      ?.source
  return draft.jobId
    ? {
        title: 'Discard this revision?',
        action: 'Discard revision',
        description: (
          <>
            {source && (
              <>
                This revision is for <strong>{source}</strong>.{' '}
              </>
            )}
            Your original job will not be removed. This only discards the
            current revision in progress.
          </>
        ),
      }
    : {
        title: 'Discard this unfinished job?',
        action: 'Discard job',
        description: (
          <>
            {source && (
              <>
                This unfinished job is for <strong>{source}</strong>.{' '}
              </>
            )}
            Your project files and submitted jobs won’t change.
          </>
        ),
      }
}

type Confirmation = InstanceProps<boolean> & {
  copy: ReturnType<typeof discardCopy>
  project?: string
}

export const confirmDiscard = create<Confirmation, boolean>(
  function ConfirmDiscard({ isOpen, onResolve, copy, project }) {
    const keep = () => onResolve(false)
    return (
      <Dialog open={isOpen} onClose={keep} className="fixed inset-0 z-50">
        <div aria-hidden="true" className="fixed inset-0 bg-black/40" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <Dialog.Panel className="studio-dialog flex max-h-full w-full min-w-0 max-w-md flex-col gap-3 overflow-auto p-4 text-sm text-default [overflow-wrap:anywhere]">
            <Dialog.Title className="text-base font-semibold">
              {copy.title}
            </Dialog.Title>
            <Dialog.Description>
              {copy.description} Discard it to start a new job
              {project && (
                <>
                  {' '}
                  in <strong>{project}</strong>
                </>
              )}
              .
            </Dialog.Description>
            <div className="flex flex-wrap justify-end gap-2">
              <DiscardActions
                action={copy.action}
                keep={keep}
                discard={() => onResolve(true)}
              />
            </div>
          </Dialog.Panel>
        </div>
      </Dialog>
    )
  }
)

export function DiscardActions({
  action,
  disabled,
  keep,
  discard,
}: {
  action: string
  disabled?: boolean
  keep: () => void
  discard: () => void
}) {
  // Keep the destructive action out of the form's implicit Enter submission.
  return (
    <>
      <ActionButton
        Element="button"
        type="button"
        variant="secondary"
        autoFocus
        disabled={disabled}
        onClick={keep}
      >
        Go back
      </ActionButton>
      <ActionButton
        Element="button"
        type="button"
        variant="destructive"
        disabled={disabled}
        onClick={(event) => {
          if (event.detail < 2) discard()
        }}
      >
        {action}
      </ActionButton>
    </>
  )
}
