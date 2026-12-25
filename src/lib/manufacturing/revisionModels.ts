import { signal } from '@preact/signals-core'
import type { App } from '@src/lib/app'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import { checkBodies } from '@src/lib/manufacturing/bodyCheck'
import {
  currentModelEdit,
  type DraftPart,
  type FactoryDraft,
} from '@src/lib/manufacturing/draft'
import { changedModels } from '@src/lib/manufacturing/modelChange'
import {
  partFromListing,
  savedDrawings,
  type SavedListing,
} from '@src/lib/manufacturing/project'
import { isErr } from '@src/lib/trap'

export function createRevisionModels(
  account: FactoryAccount,
  projectId: string | undefined,
  submittedParts: readonly DraftPart[] | undefined
) {
  const listing = signal<SavedListing | Error>()
  const changes = signal<{
    signal: AbortSignal
    entries: ReadonlySet<string>
  }>()

  function load() {
    if (!projectId) return
    const controller = new AbortController()
    const signal = AbortSignal.any([account.lifetime, controller.signal])
    changes.value = undefined
    listing.value = undefined
    savedDrawings(account, projectId, signal)
      .then(async (result) => {
        if (signal.aborted) return
        listing.value = result
        if (!submittedParts || isErr(result)) return
        // Historical comparisons are optional; PDFs are usable without them.
        const entries = await changedModels(
          account,
          result,
          submittedParts,
          signal
        ).catch(() => undefined)
        if (entries && !signal.aborted) changes.value = { signal, entries }
      })
      .catch(() => {
        if (!signal.aborted)
          listing.value = new Error(
            'Could not load the saved PDFs. Reopen the revision to try again.'
          )
      })
    return () => controller.abort()
  }

  function change(
    app: App,
    draft: FactoryDraft,
    part: DraftPart,
    setError: (error: '' | { draft: FactoryDraft; issue: Error }) => void
  ) {
    const comparison = changes.value
    const savedProject = listing.value
    if (
      !comparison ||
      comparison.signal.aborted ||
      !savedProject ||
      isErr(savedProject) ||
      savedProject.id !== part.project.id ||
      !comparison.entries.has(part.entry) ||
      !submittedParts?.some(
        (p) =>
          p.entry === part.entry && p.project.version === part.project.version
      ) ||
      account.keptModels.has(submittedParts, part.entry, savedProject.version)
    )
      return
    const saved = partFromListing(savedProject, part.entry, part.project.root)
    if (isErr(saved)) return
    const { signal } = comparison
    return {
      keep() {
        if (!account.canReplace(draft) || signal.aborted) return
        setError('')
        account.keptModels.keep(
          submittedParts,
          part.entry,
          savedProject.version
        )
      },
      async update() {
        if (
          !account.canReplace(draft) ||
          draft.editing?.model !== part ||
          signal.aborted
        )
          return
        const release = () => {
          if (account.readingPart.peek() === signal)
            account.readingPart.value = undefined
        }
        setError('')
        account.readingPart.value = signal
        signal.addEventListener('abort', release, { once: true })
        try {
          const result = await checkBodies(
            app,
            account.clientFor(signal),
            [saved],
            signal
          )
          const latest = account.draft.peek()
          if (signal.aborted || !currentModelEdit(latest, draft)) return
          const issue = isErr(result)
            ? result
            : account.selectModel(latest, {
                ...saved,
                modelWarning: result.get(saved.entry)?.modelWarning,
              })
          if (issue) setError({ draft: latest, issue })
        } finally {
          signal.removeEventListener('abort', release)
          release()
        }
      },
    }
  }

  return {
    load,
    change,
    get listingError() {
      const result = listing.value
      return isErr(result) ? result : undefined
    },
    drawingsFor({ project }: DraftPart) {
      const result = listing.value
      return !project.root &&
        result &&
        !isErr(result) &&
        result.id === project.id
        ? result
        : project
    },
  }
}
