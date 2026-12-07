import { Popover } from '@headlessui/react'
import { type ProjectCategoryResponse, projects } from '@kittycad/lib'
import {
  MarkdownEditor,
  type MarkdownEditorActions,
  normalizeMarkdownEditorValue,
} from '@kittycad/ui-components'
import { ActionButton } from '@src/components/ActionButton'
import { AquariumStatusDetails } from '@src/components/AquariumStatusBadge'
import type { ProjectStatus } from '@src/hooks/useProjectStatus'
import { collectApiPages } from '@src/lib/apiPagination'
import { createKCClient } from '@src/lib/kcClient'
import { noAutofillFormProps, noAutofillInputProps } from '@src/lib/autofill'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import type {
  CurrentProjectPublicationDetails,
  ProjectPublishSubmission,
} from '@src/lib/publishing/publication'

import { useCallback, useEffect, useMemo, useState } from 'react'

type PublishDialogMarkdownEditorKeymap = {
  focusScope: {
    onFocus: () => void
    onBlur: () => void
  }
  registerActions: (actions: MarkdownEditorActions) => () => void
}

type PublishDialogProps = {
  onSubmit: (args: ProjectPublishSubmission) => Promise<boolean>
  initialTitle?: string
  publishDisabled?: boolean
  publishRequiresUsername?: boolean
  willCloneProjectToCloud?: boolean
  accountUrl: string
  publicationDetails?: CurrentProjectPublicationDetails | null
  isLoadingPublicationDetails?: boolean
  markdownEditorKeymap?: PublishDialogMarkdownEditorKeymap
  projectStatus?: ProjectStatus | null
}

const AQUARIUM_TERMS_URL = 'https://zoo.dev/aquarium-terms-of-use'
// The active-only categories endpoint omits this retired category. Keep it
// available when already assigned so users may retain or remove it while editing.
const ARCHIVED_SPRING_MAKEATHON_CATEGORY: ProjectCategoryResponse = {
  id: '3bd6fb75-c6f6-413e-83f6-e93b6076ae0c',
  slug: 'makeathon',
  display_name: 'Makeathon',
  description: 'Entries from the April-May 2026 Makeathon event',
  sort_order: 220,
}

type ProjectCategoryWithStatus = ProjectCategoryResponse & {
  is_active?: boolean
}

export function PublishDialog({
  onSubmit,
  initialTitle = '',
  publishDisabled = false,
  publishRequiresUsername = false,
  willCloneProjectToCloud = false,
  accountUrl,
  publicationDetails = null,
  isLoadingPublicationDetails = false,
  markdownEditorKeymap,
  projectStatus = null,
}: PublishDialogProps) {
  const [title, setTitle] = useState(initialTitle)
  const [description, setDescription] = useState('')
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([])
  const [hasEditedTitle, setHasEditedTitle] = useState(false)
  const [hasEditedDescription, setHasEditedDescription] = useState(false)
  const [hasEditedCategories, setHasEditedCategories] = useState(false)
  const [hasTriedSubmit, setHasTriedSubmit] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [categories, setCategories] = useState<ProjectCategoryWithStatus[]>([])
  const [isLoadingCategories, setIsLoadingCategories] = useState(true)
  const [categoriesError, setCategoriesError] = useState<string | null>(null)
  const [descriptionEditorActions, setDescriptionEditorActions] =
    useState<MarkdownEditorActions | null>(null)
  const [descriptionEditorFocused, setDescriptionEditorFocused] =
    useState(false)

  useEffect(() => {
    if (!publicationDetails) {
      return
    }

    if (!hasEditedTitle) {
      setTitle(publicationDetails.title || initialTitle)
    }
    if (!hasEditedDescription) {
      setDescription(publicationDetails.description || '')
    }
    if (!hasEditedCategories) {
      setSelectedCategoryIds(publicationDetails.categoryIds)
    }
  }, [
    hasEditedCategories,
    hasEditedDescription,
    hasEditedTitle,
    initialTitle,
    publicationDetails,
  ])

  const loadCategories = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingCategories(true)
    setCategoriesError(null)

    try {
      const client = createKCClient(undefined, undefined, {
        signal,
        cache: 'no-cache',
      })
      const nextCategories: ProjectCategoryWithStatus[] = await collectApiPages(
        projects.list_project_categories_pager({ client })
      )
      if (signal?.aborted) return
      setCategories(
        [...nextCategories].sort((a, b) => a.sort_order - b.sort_order)
      )
    } catch (error) {
      if (signal?.aborted) {
        return
      }

      setCategories([])
      setCategoriesError(
        error instanceof Error
          ? error.message
          : 'Failed to load Aquarium categories.'
      )
    } finally {
      if (!signal?.aborted) {
        setIsLoadingCategories(false)
      }
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadCategories(controller.signal)

    return () => {
      controller.abort()
    }
  }, [loadCategories])

  useEffect(() => {
    if (!markdownEditorKeymap || !descriptionEditorFocused) {
      return
    }

    markdownEditorKeymap.focusScope.onFocus()
    return () => {
      markdownEditorKeymap.focusScope.onBlur()
    }
  }, [descriptionEditorFocused, markdownEditorKeymap])

  useEffect(() => {
    if (
      !markdownEditorKeymap ||
      !descriptionEditorFocused ||
      !descriptionEditorActions
    ) {
      return
    }

    return markdownEditorKeymap.registerActions(descriptionEditorActions)
  }, [descriptionEditorActions, descriptionEditorFocused, markdownEditorKeymap])

  const normalizedDescription = useMemo(
    () => normalizeMarkdownEditorValue(description),
    [description]
  )
  const activeCategories = useMemo(
    () => categories.filter((category) => category.is_active !== false),
    [categories]
  )
  const availableCategories = useMemo(() => {
    const assignedCategoryIds = new Set(publicationDetails?.categoryIds ?? [])
    const pickerCategories = categories.filter(
      (category) =>
        category.is_active !== false ||
        (category.slug === 'makeathon' && assignedCategoryIds.has(category.id))
    )

    if (
      assignedCategoryIds.has(ARCHIVED_SPRING_MAKEATHON_CATEGORY.id) &&
      !pickerCategories.some(
        (category) => category.id === ARCHIVED_SPRING_MAKEATHON_CATEGORY.id
      )
    ) {
      pickerCategories.push(ARCHIVED_SPRING_MAKEATHON_CATEGORY)
    }

    return pickerCategories.sort((a, b) => a.sort_order - b.sort_order)
  }, [categories, publicationDetails?.categoryIds])
  const activeCategoryIds = useMemo(
    () => new Set(activeCategories.map((category) => category.id)),
    [activeCategories]
  )
  // A retired category can only be submitted if it was already assigned. (don't want past event participants to lose their association with it)
  const submittedCategoryIds = selectedCategoryIds.filter(
    (categoryId) =>
      activeCategoryIds.has(categoryId) ||
      publicationDetails?.categoryIds.includes(categoryId)
  )
  const activeMakeathonId = activeCategories.find(
    (category) => category.slug === 'makeathon'
  )?.id
  const needsAdditionalCategory =
    activeMakeathonId !== undefined &&
    selectedCategoryIds.includes(activeMakeathonId) &&
    !activeCategories.some(
      (category) =>
        category.slug !== 'makeathon' &&
        selectedCategoryIds.includes(category.id)
    )
  const titleIsValid = title.trim().length > 0
  const descriptionIsValid = normalizedDescription.trim().length > 0
  const categoryValidationError = needsAdditionalCategory
    ? 'Choose at least one additional category for your "Makeathon" submission.'
    : submittedCategoryIds.length === 0
      ? 'Select at least one category.'
      : null
  const showCategoryError =
    categoryValidationError !== null &&
    (hasTriedSubmit || needsAdditionalCategory)
  const submitDisabled =
    isSubmitting ||
    publishDisabled ||
    isLoadingCategories ||
    isLoadingPublicationDetails ||
    Boolean(categoriesError)
  const lastSubmittedText = useMemo(
    () => getLastSubmittedText(publicationDetails),
    [publicationDetails]
  )

  async function handleSubmit() {
    setHasTriedSubmit(true)

    if (
      !titleIsValid ||
      !descriptionIsValid ||
      categoryValidationError ||
      submitDisabled
    ) {
      return
    }

    setIsSubmitting(true)
    try {
      await onSubmit({
        title: title.trim(),
        description: normalizedDescription.trim(),
        categoryIds: submittedCategoryIds,
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Popover.Panel
      static
      className="fixed right-4 top-16 z-20 flex max-h-[calc(100vh-5rem)] w-[30rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded border border-chalkboard-30/80 bg-chalkboard-10/95 text-sm text-chalkboard-100 shadow-2xl backdrop-blur-sm dark:border-chalkboard-80/60 dark:bg-chalkboard-90/95 dark:text-chalkboard-10"
    >
      <div className="shrink-0 border-b border-chalkboard-20/70 bg-chalkboard-20/70 px-4 py-4 text-chalkboard-100 dark:border-chalkboard-80/70 dark:bg-chalkboard-80/70 dark:text-chalkboard-10">
        <div className="min-w-0">
          <h2 className="text-base font-medium leading-none">
            Publish project
          </h2>
          <p className="mt-2 text-xs leading-5 text-chalkboard-70 dark:text-chalkboard-30">
            Submit this project for review in the Aquarium.
          </p>
        </div>
      </div>

      <form
        {...noAutofillFormProps}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4"
        onSubmit={(event) => {
          event.preventDefault()
          void handleSubmit()
        }}
      >
        <AquariumStatusDetails projectStatus={projectStatus} />

        <section className="flex flex-col gap-3">
          <div>
            <label
              htmlFor="publish-project-title"
              className="text-xs font-medium uppercase tracking-[0.14em] text-chalkboard-60 dark:text-chalkboard-40"
            >
              Title*
            </label>
            <input
              {...noAutofillInputProps}
              id="publish-project-title"
              type="text"
              required
              value={title}
              onChange={(event) => {
                setHasEditedTitle(true)
                setTitle(event.target.value)
              }}
              placeholder="Industrial Robot Arm"
              aria-invalid={hasTriedSubmit && !titleIsValid}
              className={`mt-2 w-full rounded border bg-chalkboard-10/90 px-2.5 py-2 text-sm text-chalkboard-100 placeholder:text-chalkboard-60 focus:outline-none focus-visible:outline-appForeground dark:bg-chalkboard-90/80 dark:text-chalkboard-10 dark:placeholder:text-chalkboard-40 ${
                hasTriedSubmit && !titleIsValid
                  ? 'border-destroy-60'
                  : 'border-chalkboard-20/80 dark:border-chalkboard-80/70'
              }`}
            />
            <p className="mt-2 text-xs leading-5 text-chalkboard-60 dark:text-chalkboard-40">
              This will also be used as the project title.
            </p>
            {hasTriedSubmit && !titleIsValid && (
              <p className="mt-2 text-xs leading-5 text-destroy-60 dark:text-destroy-40">
                A title is required.
              </p>
            )}
          </div>

          <div>
            <p
              id="publish-project-description-label"
              className="text-xs font-medium uppercase tracking-[0.14em] text-chalkboard-60 dark:text-chalkboard-40"
            >
              Description*
            </p>
            <MarkdownEditor
              id="publish-project-description"
              value={description}
              onChange={(value) => {
                setHasEditedDescription(true)
                setDescription(value)
              }}
              ariaLabel="Project description"
              className="mt-2"
              describedBy={
                hasTriedSubmit && !descriptionIsValid
                  ? 'publish-project-description-error'
                  : undefined
              }
              invalid={hasTriedSubmit && !descriptionIsValid}
              labelledBy="publish-project-description-label"
              onActionsChange={setDescriptionEditorActions}
              onFocusChange={setDescriptionEditorFocused}
              placeholder="Tell people about what you made..."
              required={true}
              suppressDefaultKeyboardShortcuts={true}
              testId="publish-project-description-editor"
            />
            {hasTriedSubmit && !descriptionIsValid && (
              <p
                id="publish-project-description-error"
                className="mt-2 text-xs leading-5 text-destroy-60 dark:text-destroy-40"
              >
                A description is required.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <p
              id="publish-project-categories-label"
              className="text-xs font-medium uppercase tracking-[0.14em] text-chalkboard-60 dark:text-chalkboard-40"
            >
              Categories*
            </p>

            <div
              role="group"
              aria-labelledby="publish-project-categories-label"
              aria-describedby={
                showCategoryError
                  ? 'publish-project-categories-error'
                  : undefined
              }
              className={`max-h-[19rem] overflow-y-auto overscroll-contain rounded-lg border bg-chalkboard-10/70 p-1.5 dark:bg-chalkboard-100/40 ${
                showCategoryError
                  ? 'border-destroy-60'
                  : 'border-chalkboard-20/80 dark:border-chalkboard-80/70'
              }`}
            >
              {isLoadingCategories ? (
                <div className="px-2 py-6 text-xs leading-5 text-chalkboard-60 dark:text-chalkboard-40">
                  Loading Aquarium categories...
                </div>
              ) : categoriesError ? (
                <div className="flex flex-col gap-3 px-2 py-3 text-xs leading-5 text-chalkboard-60 dark:text-chalkboard-40">
                  <p>{categoriesError}</p>
                  <div>
                    <ActionButton
                      Element="button"
                      type="button"
                      className="py-0.5"
                      onClick={() => {
                        void loadCategories()
                      }}
                    >
                      Retry
                    </ActionButton>
                  </div>
                </div>
              ) : availableCategories.length === 0 ? (
                <div className="px-2 py-6 text-xs leading-5 text-chalkboard-60 dark:text-chalkboard-40">
                  No Aquarium categories are currently available.
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {availableCategories.map((category) => {
                    const isSelected = selectedCategoryIds.includes(category.id)

                    return (
                      <label
                        key={category.id}
                        className={`relative flex w-full cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-left ${
                          isSelected
                            ? 'border-chalkboard-30/80 bg-chalkboard-10/90 dark:border-chalkboard-60/80 dark:bg-chalkboard-90/80'
                            : 'border-chalkboard-20/80 bg-chalkboard-10/40 hover:border-chalkboard-30/80 dark:border-chalkboard-80/70 dark:bg-chalkboard-100/20 dark:hover:border-chalkboard-70'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={isLoadingPublicationDetails}
                          onChange={() => {
                            setHasEditedCategories(true)
                            setSelectedCategoryIds((current) =>
                              isSelected
                                ? current.filter(
                                    (value) => value !== category.id
                                  )
                                : [...current, category.id]
                            )
                          }}
                          className="absolute inset-0 z-10 m-0 h-full w-full cursor-pointer appearance-none rounded-lg border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-appForeground"
                        />
                        <div
                          aria-hidden="true"
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            isSelected
                              ? 'border-chalkboard-30 bg-chalkboard-100 text-chalkboard-10 dark:border-chalkboard-30 dark:bg-chalkboard-10 dark:text-chalkboard-100'
                              : 'border-chalkboard-30 bg-transparent text-transparent dark:border-chalkboard-70'
                          }`}
                        >
                          <CheckIcon />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium leading-4 text-chalkboard-100 dark:text-chalkboard-10">
                            {category.display_name}
                          </p>
                          <p className="mt-0.5 text-xs leading-4 text-chalkboard-60 dark:text-chalkboard-40">
                            {category.description}
                          </p>
                        </div>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
            {showCategoryError && (
              <p
                id="publish-project-categories-error"
                role="alert"
                className="text-xs leading-5 text-destroy-60 dark:text-destroy-40"
              >
                {categoryValidationError}
              </p>
            )}
          </div>
        </section>

        <section className="sticky -bottom-4 z-10 -mx-4 -mb-4 border-t border-chalkboard-20/70 bg-chalkboard-10/95 px-4 pb-4 pt-4 backdrop-blur-sm dark:border-chalkboard-80/70 dark:bg-chalkboard-90/95">
          {willCloneProjectToCloud && (
            <p className="mb-3 w-full rounded border border-destroy-40 bg-destroy-10/50 px-3 py-2 text-xs leading-5 text-destroy-80 dark:border-destroy-80 dark:bg-destroy-80/20 dark:text-destroy-20">
              Publishing creates a new project in Personal Cloud. The original
              project stays in its current folder.
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4 md:gap-6">
            <div className="min-w-0 flex-1">
              <p className="text-xs leading-5 text-chalkboard-60 dark:text-chalkboard-40">
                {lastSubmittedText ? (
                  lastSubmittedText
                ) : isLoadingPublicationDetails ? (
                  'Checking current Aquarium submission status...'
                ) : (
                  <>
                    By submitting, you agree to our{' '}
                    <a
                      href={AQUARIUM_TERMS_URL}
                      target="_blank"
                      rel="noreferrer"
                      onClick={openExternalBrowserIfDesktop(AQUARIUM_TERMS_URL)}
                      className="underline underline-offset-2 hover:text-chalkboard-100 dark:hover:text-chalkboard-10"
                    >
                      Aquarium terms &amp; conditions
                    </a>
                    .
                  </>
                )}
              </p>
              {publishRequiresUsername && (
                <p className="mt-2 text-xs leading-5 text-destroy-60 dark:text-destroy-40">
                  Set a username in your{' '}
                  <a
                    href={accountUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={openExternalBrowserIfDesktop(accountUrl)}
                    className="underline underline-offset-2"
                  >
                    account settings
                  </a>{' '}
                  before publishing to Aquarium.
                </p>
              )}
            </div>
            <ActionButton
              Element="button"
              type="submit"
              disabled={submitDisabled || needsAdditionalCategory}
              iconStart={{
                icon: 'share',
                bgClassName: '!bg-transparent',
              }}
              className="shrink-0 self-end whitespace-nowrap py-1 pl-0.5 pr-1.5 sm:self-auto !rounded-md"
            >
              {isSubmitting
                ? 'Submitting...'
                : getSubmitButtonLabel(publicationDetails)}
            </ActionButton>
          </div>
        </section>
      </form>
    </Popover.Panel>
  )
}

function getSubmitButtonLabel(
  publicationDetails: CurrentProjectPublicationDetails | null
) {
  return publicationDetails && hasBeenSubmitted(publicationDetails)
    ? 'Update submission'
    : 'Submit for review'
}

function getLastSubmittedText(
  publicationDetails: CurrentProjectPublicationDetails | null
) {
  if (!publicationDetails || !hasBeenSubmitted(publicationDetails)) {
    return null
  }

  const lastSubmittedAt =
    publicationDetails.submittedAt || publicationDetails.updatedAt

  return `This project was last submitted for review on ${formatDate(lastSubmittedAt)}.`
}

function hasBeenSubmitted(
  publicationDetails: CurrentProjectPublicationDetails
): boolean {
  return !['private', 'draft'].includes(publicationDetails.publicationStatus)
}

function formatDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.valueOf())) {
    return value
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="h-3 w-3"
      aria-hidden="true"
    >
      <path
        d="M3 8.5L6.25 11.75L13 4.75"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
