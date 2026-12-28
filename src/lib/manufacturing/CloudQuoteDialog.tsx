import { ActionButton } from '@src/components/ActionButton'
import { Spinner } from '@src/components/Spinner'
import { Dialog } from '@headlessui/react'
import { useId, useRef, useState } from 'react'
import { UploadPortal } from '@src/lib/manufacturing/Portal'
import { CustomIcon } from '@src/components/CustomIcon'

export function CloudQuoteDialog({
  projectName,
  owner,
  org,
  libraries,
  fileCount,
  moving,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  projectName: string
  owner: string
  org: boolean
  libraries: { id: string; name: string }[]
  fileCount: number
  moving: boolean
  pending: boolean
  error: string
  onCancel: () => void
  onConfirm: (libraryId?: string) => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const libraryField = useId()
  const [chosenLibraryId, setChosenLibraryId] = useState('')
  const libraryId =
    libraries.length === 1
      ? (libraries[0]?.id ?? '')
      : (libraries.find((library) => library.id === chosenLibraryId)?.id ?? '')
  const files = fileCount === 1 ? 'file' : 'files'
  const cancel = () => {
    if (!pending) onCancel()
  }

  return (
    <Dialog
      open
      onClose={cancel}
      initialFocus={panel}
      className="relative z-50"
    >
      <div className="fixed inset-0 bg-black/60" aria-hidden="true" />
      <div className="fixed inset-0 overflow-y-auto">
        <div className="grid min-h-full place-items-center p-4">
          <Dialog.Panel
            ref={panel}
            tabIndex={-1}
            className="studio-dialog w-full max-w-[550px] p-5 text-base leading-snug text-default outline-none sm:p-6 sm:text-lg sm:leading-snug [overflow-wrap:anywhere]"
          >
            <header className="mb-4 flex items-start gap-3">
              <CustomIcon
                name="cloud"
                aria-hidden
                className="h-7 w-7 shrink-0"
              />
              <Dialog.Title
                as="h2"
                className="min-w-0 flex-1 text-xl font-semibold sm:text-[22px]"
              >
                {moving
                  ? 'Move project to request a quote'
                  : 'Save to Zoo Cloud to request a quote'}
              </Dialog.Title>
              <ActionButton
                Element="button"
                type="button"
                variant="ghost"
                iconOnly
                aria-label="Close"
                onClick={cancel}
                disabled={pending}
                className="shrink-0"
              >
                <CustomIcon name="close" aria-hidden className="size-4" />
              </ActionButton>
            </header>

            <p className="mb-3 font-semibold">Project: {projectName}</p>
            <Dialog.Description as="p">
              <strong className="font-semibold">Zoo Manufacturing</strong> needs
              a saved version in{' '}
              {org ? (
                <>
                  a cloud library owned by{' '}
                  <strong className="font-semibold">{owner}</strong>
                </>
              ) : (
                'Personal Cloud'
              )}{' '}
              so we can track precisely what was submitted.
            </Dialog.Description>

            {org && (
              <div className="mt-4">
                <label htmlFor={libraryField} className="font-semibold">
                  Organization library
                </label>
                <div className="relative mt-2">
                  <select
                    id={libraryField}
                    className="min-w-0 w-full appearance-none rounded-md border b-3 bg-2 py-2.5 pl-3 pr-9 text-base sm:text-lg text-default focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                    value={libraryId}
                    disabled={pending || libraries.length === 0}
                    onChange={(event) => setChosenLibraryId(event.target.value)}
                  >
                    {libraries.length !== 1 && (
                      <option value="" disabled>
                        {libraries.length === 0
                          ? 'No organization libraries available'
                          : 'Choose a library'}
                      </option>
                    )}
                    {libraries.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <CustomIcon
                    name="caretDown"
                    aria-hidden
                    className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2"
                  />
                </div>
              </div>
            )}

            <div className="mt-4 rounded-md border border-primary bg-primary/15 px-4 py-3">
              {moving ? (
                <p>
                  <strong className="font-semibold">
                    {owner} will own the entire project
                  </strong>
                  , including {fileCount === 1 ? '' : 'all '}
                  {fileCount} {files} and all saved versions. No copy will
                  remain in Personal Cloud. Once the project is linked to a
                  manufacturing job, you can’t move it back.
                </p>
              ) : (
                <p>
                  <strong className="font-semibold">
                    {fileCount === 1 ? '' : 'All '}
                    {fileCount} project {files}
                  </strong>{' '}
                  will be copied into{' '}
                  {org ? 'the organization library' : 'Personal Cloud'}. After
                  submission, we’ll open the cloud project in this tab. Your
                  local files will stay on this computer. To update this job,
                  edit the cloud project and submit a revision.
                </p>
              )}
            </div>

            {moving && (
              <p className="mt-3 text-sm text-2">
                To keep your project personal, export the finished parts as STEP
                and upload them through the <UploadPortal />. The job will still
                belong to {owner}.
              </p>
            )}
            <p className="mt-3">
              By hitting submit, you are requesting a quote, not placing an
              order.
            </p>
            {error && (
              <p
                role="alert"
                className="mt-3 break-words text-destroy-80 dark:text-destroy-20"
              >
                {error}
              </p>
            )}

            <footer className="mt-4 flex flex-wrap items-center justify-end gap-3 border-t b-3 pt-4">
              {pending && (
                <p
                  role="status"
                  className="mr-auto flex items-center gap-2 text-sm text-2"
                >
                  <Spinner className="size-4 shrink-0" aria-hidden="true" />
                  {moving ? 'Moving and submitting…' : 'Saving and submitting…'}
                </p>
              )}
              <ActionButton
                Element="button"
                type="button"
                variant="secondary"
                onClick={cancel}
                disabled={pending}
              >
                Cancel
              </ActionButton>
              <ActionButton
                Element="button"
                type="button"
                variant="primary"
                disabled={pending || (org && !libraryId)}
                onClick={() => onConfirm(org ? libraryId : undefined)}
              >
                {moving ? 'Move and submit' : 'Save and submit'}
              </ActionButton>
            </footer>
          </Dialog.Panel>
        </div>
      </div>
    </Dialog>
  )
}
