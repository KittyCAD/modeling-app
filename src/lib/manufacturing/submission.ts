import type { Signal } from '@preact/signals-core'
import type { App } from '@src/lib/app'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import {
  type Catalog,
  type Delivery,
  verifyDelivery,
} from '@src/lib/manufacturing/api'
import { type BodyCheck, checkBodies } from '@src/lib/manufacturing/bodyCheck'
import {
  type FactoryDraft,
  type NewOrder,
  type ReviewedOrder,
  reviewedDraft,
  reviewOrder,
} from '@src/lib/manufacturing/draft'
import { needsCloudLibrary } from '@src/lib/manufacturing/part'
import {
  type LibraryChoice,
  type LocalCopy,
  MissingDrawingError,
  mapParts,
  moveReviewedProject,
  resolveCloudOrder,
  resolveLocalOrder,
  reviewCopy,
  reviewDestination,
  type SavedOrder,
  saveCopy,
} from '@src/lib/manufacturing/project'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { isErr } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import type { WorkspaceTab } from '@src/lib/workspaces/tabs'

export type CloudReview = {
  draft: FactoryDraft
  order: SavedOrder
  opening: OpenProjectSession
  choice: LibraryChoice | LocalCopy
  fileCount: number
  tab?: WorkspaceTab
}

export interface AddressSuggestion {
  draft: FactoryDraft
  entered: Delivery
  suggested: Delivery
  choose: (choice: 'edit' | 'suggested') => void
}

type SubmissionResult = CloudReview | Error | { openCopy: string } | undefined
export interface Submission {
  review(catalog: Catalog): Promise<AddressSuggestion | Error | undefined>
  confirm(): Promise<SubmissionResult>
  approve(quote: CloudReview, libraryId?: string): Promise<SubmissionResult>
}

function checkedParts(
  parts: ReviewedOrder['parts'],
  checks: ReadonlyMap<string, BodyCheck>
) {
  return mapParts(parts, (part) => {
    const modelWarning = checks.get(part.entry)?.modelWarning
    return modelWarning || part.modelWarning ? { ...part, modelWarning } : part
  })
}

// Each action belongs to the exact draft the user reviewed. An Area may unmount
// during any await, but another Area can still resume from the account's draft.
export function createSubmission(
  app: App,
  account: FactoryAccount,
  state: Signal<FactoryDraft>,
  draft: FactoryDraft,
  bound?: OpenProjectSession
): Submission {
  const { order } = draft
  const current = () => !account.lifetime.aborted && state.peek() === draft
  const ready = () => !draft.receipt && account.canReplace(draft)
  const sessions = app.registry.optional(projectSessionService)
  const tabs = app.registry.optional(workspaceTabsService)

  function activeTab() {
    return tabs?.items.value.find((tab) => tab.id === tabs.activeId.value)
  }

  function isCurrentOpening(opening: OpenProjectSession) {
    return (
      !opening.signal.aborted &&
      app.registry.optional(projectSessionService) === sessions &&
      (draft.opening ?? sessions?.currentSession.value) === opening
    )
  }

  function copyProblem(opening: OpenProjectSession, tab?: WorkspaceTab) {
    if (
      !isCurrentOpening(opening) ||
      !tabs ||
      app.registry.optional(workspaceTabsService) !== tabs ||
      !tab ||
      activeTab() !== tab
    )
      return 'Return to the original local project tab and review the job again.'
    const editors = app.registry.optional(editorsService)
    const save = app.registry.optional(editorSaveService)
    if (!editors || !save)
      return 'Could not check for unsaved edits. Reopen the local project and try again.'
    const unsaved = editors.editors.value.some((editor) => {
      if (editors.openingFor(editor) !== opening) return false
      const state = save.state(editor).value
      return state.dirty || state.saving
    })
    if (unsaved)
      return 'Save your local changes and wait for saving to finish before continuing.'
  }

  async function review(catalog: Catalog) {
    if (!ready()) return
    const result = reviewOrder(draft, catalog)
    if (isErr(result)) return result
    account.pending.value = true
    try {
      if (result.jobId === undefined) {
        const signal = AbortSignal.any([
          account.lifetime,
          // zds-performance-exception: network-deadline -- Return control if the delivery verification request stalls.
          AbortSignal.timeout(15000),
        ])
        const entered = result.delivery
        const verified = await verifyDelivery(
          account.clientFor(signal),
          entered
        )
        if (!current()) return
        if (isErr(verified)) return verified
        if (verified === entered) {
          state.value = reviewedDraft(draft, result)
          return
        }
        return {
          draft,
          entered,
          suggested: verified,
          choose(choice: 'edit' | 'suggested') {
            if (!ready()) return
            const delivery = choice === 'edit' ? entered : verified
            // Editing a saved suggestion starts a one-off delivery, never an address book edit.
            const editable = {
              ...draft,
              delivery: {
                ...delivery.contact,
                ...delivery.postal,
                revision: '',
                saveAddress: delivery.saveAddress ? 'on' : '',
                expedited: result.expedited ? 'on' : '',
              },
            }
            state.value =
              choice === 'edit'
                ? editable
                : reviewedDraft(editable, { ...result, delivery })
          },
        }
      }
      const checks = await checkBodies(
        app,
        account.clientFor(account.lifetime),
        result.parts,
        account.lifetime
      )
      if (!current()) return
      if (isErr(checks)) return checks
      state.value = reviewedDraft(draft, {
        ...result,
        parts: checkedParts(result.parts, checks),
        helpers: new Map(
          Array.from(checks, ([entry, check]) => [entry, check.helpers])
        ),
      })
    } finally {
      account.pending.value = false
    }
  }

  async function confirm(): Promise<SubmissionResult> {
    if (!ready() || !order) return
    const source = order.parts[0].project
    if (order.jobId !== undefined) return submitPrepared(order)
    const opening = draft.opening ?? bound ?? sessions?.currentSession.peek()
    const tab = activeTab()
    const originalProject =
      'Return to the original project and review the job again.'
    // An acknowledged copy is a saved cloud project in its own right. Only
    // the original upload requires the local opening and the consent dialog.
    const copied = !!draft.copiedFrom && !!source.id
    const sourceMatches = () =>
      copied ||
      (opening &&
        isCurrentOpening(opening) &&
        opening.project.peek().contents.path === source.root &&
        opening.project.peek().storage?.projectId === source.id)
    if (!sourceMatches()) return new Error(originalProject)
    if (source.id) {
      const storage = app.registry.optional(cloudStorageService)
      // A copy may have been opened in a background tab since the rejection.
      if (
        (!copied || storage?.saves.peek().has(source.id)) &&
        !storage?.savedRevision(source.id)
      )
        return new Error(
          'Save your changes and wait for Zoo Cloud to finish saving before submitting.'
        )
    }
    account.pending.value = true
    let snapshot: SavedOrder
    try {
      const client = account.clientFor(account.lifetime)
      let copy: LocalCopy | Error | undefined
      if (!source.id) {
        if (!opening) return new Error(originalProject)
        const issue = copyProblem(opening, tab)
        if (issue) return new Error(issue)
        copy = await reviewCopy(
          app,
          client,
          account.orgId,
          order.parts,
          source.root,
          opening
        )
      }
      if (!current()) return
      if (isErr(copy)) return copy
      const saved = copy
        ? resolveLocalOrder(order, copy)
        : await resolveCloudOrder(client, account.orgId, order)
      if (!current()) return
      if (saved instanceof MissingDrawingError && sourceMatches()) {
        state.value = reviewedDraft(draft, { ...order, parts: saved.parts })
      }
      if (isErr(saved)) return saved
      if (!sourceMatches()) return new Error(originalProject)
      const checks = await checkBodies(
        app,
        client,
        saved.parts,
        account.lifetime,
        copy?.files
      )
      if (!current()) return
      if (isErr(checks)) return checks
      if (!sourceMatches()) return new Error(originalProject)
      // New quotes follow the latest save. Pause before any write if that save
      // raises a warning the customer hasn't seen for these exact bytes.
      const reviewWarnings = order.parts.flatMap((part) => {
        const warning = checks.get(part.entry)?.modelWarning
        return warning && warning.fingerprint !== part.modelWarning?.fingerprint
          ? [part.entry]
          : []
      })
      if (reviewWarnings.length) {
        state.value = reviewedDraft(draft, {
          ...order,
          parts: checkedParts(order.parts, checks),
          reviewWarnings,
        })
        return
      }
      snapshot = {
        ...saved,
        parts: checkedParts(saved.parts, checks),
        reviewWarnings: undefined,
      }
      const first = snapshot.parts[0]
      const choice =
        copy ??
        (needsCloudLibrary(first)
          ? await reviewDestination(client, account.orgId)
          : undefined)
      if (!current()) return
      if (isErr(choice)) return choice
      if (!sourceMatches()) return new Error(originalProject)
      if (choice) {
        if (!opening || copied) return new Error(originalProject)
        const issue = copy && copyProblem(opening, tab)
        if (issue) return new Error(issue)
        const fileCount = first.project.fileCount
        if (!fileCount) {
          return new Error(
            'Reopen the project to check the files before submitting.'
          )
        }
        return {
          draft,
          order: snapshot,
          choice,
          opening,
          fileCount,
          tab,
        }
      }
    } catch {
      if (!current()) return
      return new Error(
        'Could not read the saved project and Zoo Cloud libraries. Check your files and try again.'
      )
    } finally {
      account.pending.value = false
    }
    if (!current()) return
    state.value = reviewedDraft(draft, snapshot)
    return submitPrepared(snapshot)
  }

  async function approve(
    quote: CloudReview,
    libraryId?: string
  ): Promise<SubmissionResult> {
    if (!ready() || quote.draft !== draft || !order) return
    const { choice, opening, tab, order: snapshot } = quote
    if (!isCurrentOpening(opening)) {
      return new Error(
        'Return to the original project and review the job again.'
      )
    }
    if ('files' in choice) {
      const issue = copyProblem(opening, tab)
      if (issue) return new Error(issue)
    }
    if (
      account.org &&
      !choice.libraries.some((library) => library.id === libraryId)
    ) {
      return new Error('Choose an organization library.')
    }

    account.pending.value = true
    let saved: NewOrder | Error | 'uncertain'
    try {
      saved =
        'files' in choice
          ? await saveCopy(
              app,
              account.clientFor(account.lifetime),
              account.orgId,
              snapshot,
              { ...choice, libraryId },
              opening,
              () =>
                current() && account.verified() && !copyProblem(opening, tab)
            )
          : await moveReviewedProject(
              app,
              account,
              snapshot,
              { ...choice, libraryId },
              () => current() && account.verified() && isCurrentOpening(opening)
            )
    } catch {
      return new Error(
        'Could not verify the project and library. No job was submitted.'
      )
    } finally {
      account.pending.value = false
    }
    if (!current()) return
    if (saved === 'uncertain') {
      state.value = { ...quote.draft, copyUncertain: true }
      return
    }
    if (isErr(saved)) return saved

    // Releasing the retained local opening can close it synchronously.
    const canProceed =
      isCurrentOpening(opening) &&
      !('files' in choice && copyProblem(opening, tab))
    const acknowledged = reviewedDraft(draft, saved)
    if ('files' in choice && tab) {
      state.value = {
        ...acknowledged,
        opening: undefined,
        copiedFrom: { tabId: tab.id, signal: opening.signal },
      }
    } else state.value = acknowledged
    if (!canProceed)
      return new Error(
        'Your project is in Zoo Cloud. Open it to finish submitting your job.'
      )
    return submitPrepared(acknowledged.order)
  }

  async function submitPrepared(
    snapshot: ReviewedOrder
  ): Promise<SubmissionResult> {
    const base = state.peek()
    if (
      base.order !== snapshot ||
      account.pending.peek() ||
      account.lifetime.aborted
    )
      return
    const result = await account.submit(snapshot)
    if (account.lifetime.aborted || state.peek() !== base) return
    if (result.kind === 'submitted') {
      const receipt = { parts: snapshot.parts, receipt: result }
      state.value = base.jobId
        ? { ...receipt, jobId: base.jobId, jobVersionId: base.jobVersionId }
        : receipt
      const from = base.copiedFrom
      const tab = activeTab()
      const id = snapshot.parts[0].project.id
      if (
        id &&
        from &&
        tab &&
        tab.id === from.tabId &&
        tab.scope !== 'global' &&
        tab.opening?.signal === from.signal &&
        !copyProblem(tab.opening, tab)
      )
        return { openCopy: id }
    }
    if (result.kind === 'rejected') {
      // Keep the server's response available even if the submitting pane closed.
      const rejection = new Error(result.message)
      state.value = {
        ...base,
        rejection,
        order:
          result.revision && snapshot.delivery
            ? {
                ...snapshot,
                delivery: {
                  ...snapshot.delivery,
                  revision_id: result.revision,
                },
              }
            : snapshot,
      }
      return rejection
    }
  }
  return { review, confirm, approve }
}
