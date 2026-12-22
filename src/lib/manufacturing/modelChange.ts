import { projects, type ProjectFileResponse } from '@kittycad/lib'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import type { DraftPart } from '@src/lib/manufacturing/draft'
import type { SavedListing } from '@src/lib/manufacturing/project'

function differs(a?: ProjectFileResponse, b?: ProjectFileResponse) {
  if (!a) return false
  if (!b) return true
  if (
    Number.isSafeInteger(a.byte_size) &&
    Number.isSafeInteger(b.byte_size) &&
    a.byte_size !== b.byte_size
  )
    return true
  return (
    !!a.sha256 &&
    !!b.sha256 &&
    a.sha256.toLowerCase() !== b.sha256.toLowerCase()
  )
}

// Only compare files used by each submitted model. A save can be unrelated.
export async function changedModels(
  account: Pick<FactoryAccount, 'clientFor'>,
  listing: SavedListing,
  submittedParts: readonly DraftPart[],
  signal: AbortSignal
): Promise<ReadonlySet<string>> {
  const changed = new Set<string>()
  const groups = new Map<string, DraftPart[]>()
  for (const part of submittedParts) {
    const { id, version } = part.project
    if (
      id !== listing.id ||
      !version ||
      version === listing.version ||
      !listing.files.has(part.entry)
    )
      continue
    const group = groups.get(version) ?? []
    group.push(part)
    groups.set(version, group)
  }
  async function check([version, parts]: [string, DraftPart[]]) {
    const pinned = await projects
      .get_project_version({
        client: account.clientFor(signal),
        id: listing.id,
        version_id: version,
      })
      .catch(() => undefined)
    // A missing historical listing must never prevent a specification edit.
    if (signal.aborted || pinned?.id !== version || !pinned.files) return
    const files = new Map(
      pinned.files
        .filter((f) => f.file_role === 'project_file')
        .map((f) => [f.relative_path, f])
    )
    for (const part of parts) {
      const paths = [part.entry, ...(part.dependencies ?? [])]
      if (
        paths.some((path) => differs(files.get(path), listing.files.get(path)))
      )
        changed.add(part.entry)
    }
  }
  const versions = [...groups]
  for (let i = 0; i < versions.length && !signal.aborted; i += 4) {
    await Promise.all(versions.slice(i, i + 4).map(check))
  }
  return changed
}
