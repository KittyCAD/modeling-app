import type {
  Client,
  ProjectAccessResponse,
  ProjectResponse,
} from '@kittycad/lib'
import { ApiError, orgs, projects } from '@kittycad/lib'
import type { App } from '@src/lib/app'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type {
  ProjectArchiveFile,
  RemoteProject,
} from '@src/lib/cloudProjects/runtime/types'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import type { ConfiguredPart } from '@src/lib/manufacturing/api'
import type { NewOrder } from '@src/lib/manufacturing/draft'
import {
  isModelEntry,
  isProjectPdf,
  type Part,
} from '@src/lib/manufacturing/part'
import { PERSONAL_CLOUD_PROJECT_LIBRARY_TITLE } from '@src/lib/projectLibraries'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import {
  prepareProjectTomlForDuplication,
  setProjectDefaultFileInProjectTomlContents,
} from '@src/lib/projectTomlMetadata'
import { isErr, reportRejection } from '@src/lib/trap'
import isEqual from 'react-fast-compare'
import { v4 } from 'uuid'

export function cloudProjectLabel(id: string, title?: string | null) {
  return title || 'Cloud project · ' + id.slice(-8)
}

function canTransfer(access: ProjectAccessResponse) {
  return (
    access.scope === 'personal' &&
    !access.organization_id &&
    access.can_edit &&
    access.can_manage_organization
  )
}

function savedProjectDetails(
  project: ProjectResponse,
  orgId: string | undefined,
  id: string,
  revising: boolean
) {
  const transferToOrgId =
    !revising && canTransfer(project.access) ? orgId : undefined
  if (
    project.id !== id ||
    !project.revision ||
    (!project.access.can_edit && !revising) ||
    (orgId && !transferToOrgId
      ? project.access.scope !== 'organization' ||
        project.access.organization_id !== orgId
      : project.access.scope !== 'personal' || !project.access.can_edit)
  )
    return new Error('Choose a saved project belonging to this account.')
  const files = new Map(
    project.files
      .filter((f) => f.file_role === 'project_file')
      .map((f) => [f.relative_path, f])
  )
  return {
    files,
    metadata: {
      id,
      version: project.revision,
      transferToOrgId,
      fileCount: files.size,
      pdfs: [...files.keys()].filter(isProjectPdf),
    },
  }
}

export async function savedDrawings(
  account: Pick<FactoryAccount, 'clientFor' | 'orgId'>,
  id: string,
  signal: AbortSignal
) {
  const project = await projects.get_project({
    client: account.clientFor(signal),
    id,
  })
  const saved = savedProjectDetails(project, account.orgId, id, true)
  return isErr(saved)
    ? saved
    : { ...saved.metadata, title: project.title, files: saved.files }
}

export type SavedListing = Exclude<
  Awaited<ReturnType<typeof savedDrawings>>,
  Error
>

export function partFromListing(
  { title, files, ...metadata }: SavedListing,
  entry: string,
  root = ''
): Part | Error {
  if (!isModelEntry(entry))
    return new Error('Choose a KCL, STEP, or STP model from Project Files.')
  const model = files.get(entry)
  if (!model)
    return new Error('Save ' + entry + ' to Zoo Cloud before choosing it.')
  return {
    source: title,
    entry,
    files: [],
    project: { ...metadata, root, size: model.byte_size },
  }
}

export async function savedPart(
  client: Client,
  orgId: string | undefined,
  id: string,
  root: string,
  entry: string,
  revising: boolean
): Promise<Part | Error> {
  if (!isModelEntry(entry))
    return new Error('Choose a KCL, STEP, or STP model from Project Files.')
  const project = await projects.get_project({ client, id })
  const saved = savedProjectDetails(project, orgId, id, revising)
  if (isErr(saved)) return saved
  return partFromListing(
    { ...saved.metadata, title: project.title, files: saved.files },
    entry,
    root
  )
}

export class MissingDrawingError extends Error {
  constructor(
    path: string,
    readonly parts: NewOrder['parts']
  ) {
    super(
      'The saved project no longer contains ' +
        path +
        '. Save the PDF, choose another one, or remove it from this job.'
    )
  }
}

// Resolve every model and drawing from the same saved file listing.
function resolveSaved<T>(
  order: NewOrder,
  source: SavedOrder['source'],
  files: ReadonlyMap<string, T>,
  resolve: (part: ConfiguredPart, model: T) => ConfiguredPart
): SavedOrder | Error {
  const parts: ConfiguredPart[] = []
  for (const part of order.parts) {
    const model = files.get(part.entry)
    if (model === undefined)
      return new Error(
        'The saved project no longer contains ' +
          part.entry +
          '. Save the model or choose another model from Project Files.'
      )
    const saved = resolve(part, model)
    const missing = part.drawings?.find((d) => !files.has(d.path))
    if (missing) {
      // Refresh the pickers without changing any selected paths or pins.
      const pdfs = saved.project.pdfs
      return new MissingDrawingError(
        missing.path,
        mapParts(order.parts, (item) => ({
          ...item,
          project: { ...item.project, pdfs },
        }))
      )
    }
    parts.push(saved)
  }
  const [first, ...rest] = parts
  return { ...order, source, parts: [first, ...rest], helpers: undefined }
}

export function mapParts(
  [first, ...rest]: NewOrder['parts'],
  f: (part: ConfiguredPart) => ConfiguredPart
): NewOrder['parts'] {
  return [f(first), ...rest.map(f)]
}

// Only a snapshot resolved against the saved files may be offered for
// copy or transfer. The user approves exactly the versions checked here.
export type SavedOrder = NewOrder & { readonly source: 'cloud' | 'local' }

export async function resolveCloudOrder(
  client: Client,
  orgId: string | undefined,
  order: NewOrder
): Promise<SavedOrder | Error> {
  const id = order.parts[0].project.id
  if (!id) return new Error('Choose a saved Zoo Cloud project.')
  const project = await projects.get_project({ client, id })
  const saved = savedProjectDetails(project, orgId, id, false)
  if (isErr(saved)) return saved
  if (!project.revision.trim())
    return new Error('Save the project to Zoo Cloud before submitting.')
  // Ownership can change before the chosen library is acknowledged. A fresh
  // confirmation must still finish that move, even from a different pane.
  if (
    orgId &&
    order.parts.some((part) => part.project.transferToOrgId === orgId)
  )
    saved.metadata.transferToOrgId = orgId
  return resolveSaved(order, 'cloud', saved.files, (part, model) => ({
    ...part,
    source: project.title,
    project: {
      ...saved.metadata,
      destinationLibrary: part.project.destinationLibrary,
      root: part.project.root,
      size: model.byte_size,
    },
    drawings: part.drawings?.map((d) => ({
      ...d,
      version: project.revision,
    })),
  }))
}

// Verify the ownership transfer and library assignment before requesting the quote.
export async function moveReviewedProject(
  app: App,
  account: FactoryAccount,
  order: SavedOrder,
  destination: LibraryChoice,
  currentDraft: () => boolean
): Promise<NewOrder | Error> {
  const project = order.parts[0].project
  const id = project.id
  const orgId = account.orgId
  const storage = app.registry.optional(cloudStorageService)
  const sessions = app.registry.optional(projectSessionService)
  const opening =
    account.draft.peek().opening ?? sessions?.currentSession.peek()
  const current = () =>
    !account.lifetime.aborted &&
    currentDraft() &&
    opening &&
    !opening.signal.aborted &&
    (account.draft.peek().opening ?? sessions?.currentSession.peek()) ===
      opening &&
    opening.project.peek().storage?.projectId === id &&
    app.registry.optional(cloudStorageService) === storage
  if (
    !id ||
    !project.version ||
    !orgId ||
    !account.org ||
    !storage ||
    order.source !== 'cloud' ||
    !current() ||
    project.transferToOrgId !== orgId
  )
    return new Error('Return to the original project and review the job again.')

  const client = account.clientFor(account.lifetime)
  const [org, saved, selected] = await Promise.all([
    orgs.get_user_org({ client }),
    projects.get_project({ client, id }),
    verifiedDestination(client, orgId, destination),
  ])
  if (!selected)
    return new Error(
      'Review the destination library again. No job was submitted.'
    )
  if (
    !current() ||
    org.id !== orgId ||
    org.name !== account.owner ||
    saved.id !== id ||
    saved.revision !== project.version ||
    saved.title !== order.parts[0].source
  )
    return new Error(
      'The project or organization changed. Choose the saved model again.'
    )

  // A retry can find either step already completed after a lost response.
  const matchesReview = (remote: RemoteProject) =>
    current() &&
    remote.id === id &&
    remote.access?.scope === 'organization' &&
    remote.access.organization_id === orgId &&
    remote.access.can_edit &&
    remote.revision === project.version
  let result: RemoteProject = saved
  try {
    if (saved.access.scope === 'personal') {
      if (!canTransfer(saved.access))
        return new Error('You no longer have permission to move this project.')
      result = await storage.transferProjectToOrganization(id)
    }
    if (!matchesReview(result))
      return new Error(
        'Check the project owner and saved version before continuing. No job was submitted.'
      )
    if (!result.library_id && result.metadata_revision) {
      await storage.changeProjectLibrary(
        id,
        selected.id,
        result.metadata_revision
      )
      if (!current())
        return new Error('Return to the project to check the move.')
      result = await projects.get_project({ client, id })
    }
    if (!matchesReview(result) || result.library_id !== selected.id)
      return new Error(
        'Check the project and destination library. No job was submitted.'
      )
  } catch (error) {
    if (result.access?.scope === 'organization')
      return new Error(
        'Your organization owns the project. Retry here, or open Share and choose Move project to finish the move. No job was submitted.'
      )
    if (isErr(error) && 'status' in error && error.status === 409)
      return new Error(
        'This project cannot be moved. Check its ownership and any existing Zoo Manufacturing jobs.'
      )
    return new Error(
      'Could not confirm the move. Check the project owner before trying again. No job was submitted.'
    )
  } finally {
    if (!account.lifetime.aborted)
      void storage.listProjects().catch(reportRejection)
  }
  return {
    ...order,
    parts: mapParts(order.parts, (part) => ({
      ...part,
      project: {
        ...part.project,
        transferToOrgId: undefined,
        destinationLibrary: selected.name,
      },
    })),
  }
}

export type LocalCopy = LibraryChoice & {
  root: string
  files: ProjectArchiveFile[]
}

export type LibraryChoice = {
  libraries: { id: string; name: string }[]
  libraryId?: string
}

async function savedFiles(app: App, root: string) {
  const { collectProjectFilesForUpload } = await import(
    '@src/lib/projectSession/projectFiles'
  )
  return collectProjectFilesForUpload({
    projectRoot: root,
    fileOperations: app.fileOperations,
  })
}
async function destinations(client: Client, orgId?: string) {
  if (!orgId) return []
  const { listRemoteProjectLibraries } = await import(
    '@src/lib/cloudProjects/runtime/api'
  )
  return (
    await listRemoteProjectLibraries({
      enabled: true,
      token: client.token,
      baseUrl: client.baseUrl,
    })
  )
    .filter((l) => l.org_id === orgId && (l.source ?? 'zds') === 'zds')
    .map(({ id, name }) => ({ id, name }))
}

async function verifiedDestination(
  client: Client,
  orgId: string,
  choice: LibraryChoice
) {
  const selected = choice.libraries.find((l) => l.id === choice.libraryId)
  if (!selected) return
  return (await destinations(client, orgId)).find(
    (l) => l.id === selected.id && l.name === selected.name
  )
}

export async function reviewDestination(
  client: Client,
  orgId?: string
): Promise<LibraryChoice | Error> {
  const libraries = await destinations(client, orgId)
  if (orgId && !libraries.length)
    return new Error('No Zoo Cloud library is available in your organization.')
  return { libraries }
}

function localProjectOpen(session: OpenProjectSession, root: string) {
  if (!session || session.signal.aborted) return false
  const project = session.project.peek()
  // Version history mounts its archives without a writable Cloud storage address.
  return !project.version && !project.storage && project.contents.path === root
}

export async function reviewCopy(
  app: App,
  client: Client,
  orgId: string | undefined,
  parts: readonly Part[],
  root: string,
  opening: OpenProjectSession
): Promise<LocalCopy | Error> {
  if (
    parts.some(({ project }) => project.id || project.root !== root) ||
    !localProjectOpen(opening, root)
  )
    return new Error('Return to the original local project to review this job.')
  const [files, destination] = await Promise.all([
    savedFiles(app, root),
    reviewDestination(client, orgId),
  ])
  if (isErr(destination)) return destination
  return { root, files, ...destination }
}

export function resolveLocalOrder(
  order: NewOrder,
  copy: LocalCopy
): SavedOrder | Error {
  const project = order.parts[0].project
  if (project.id || project.root !== copy.root)
    return new Error('Choose models from the original local project.')
  const files = new Map(copy.files.map((f) => [f.relativePath, f.data]))
  const pdfs = [...files.keys()].filter(isProjectPdf)
  return resolveSaved(order, 'local', files, (part, data) => ({
    ...part,
    project: {
      root: part.project.root,
      fileCount: files.size,
      size: data.byteLength,
      pdfs,
    },
    files: [{ path: part.entry, data: new Blob([data.slice()]) }],
  }))
}

export async function saveCopy(
  app: App,
  client: Client,
  orgId: string | undefined,
  order: SavedOrder,
  copy: LocalCopy,
  opening: OpenProjectSession,
  current: () => boolean
): Promise<NewOrder | Error | 'uncertain'> {
  if (order.source !== 'local')
    return new Error('Choose saved models from the original local project.')
  const storage = app.registry.required(cloudStorageService)
  const first = order.parts[0]
  const root = first.project.root
  if (!root || root !== copy.root || !localProjectOpen(opening, root))
    return new Error('Return to the original local project to submit this job.')
  const dest = orgId
    ? await verifiedDestination(client, orgId, copy)
    : undefined
  if (orgId && !dest) return new Error('Review the destination library again.')
  const files = await savedFiles(app, root)
  if (!isEqual(files, copy.files))
    return new Error(
      'Saved files changed. Edit details and review the job again. Nothing was uploaded.'
    )
  const {
    withUpdatedProjectTomlInArchiveFiles,
    getProjectArchiveEntrypointPath,
  } = await import('@src/lib/cloudProjects/runtime/archive')
  const archive = withUpdatedProjectTomlInArchiveFiles(files, (toml) => {
    const copy = prepareProjectTomlForDuplication(toml, first.source, v4())
    // A STEP-only folder can lack a default file. Set it on the cloud copy only.
    if (isErr(copy) || getProjectArchiveEntrypointPath(files)) return copy
    return setProjectDefaultFileInProjectTomlContents(copy, first.entry)
  })
  if (isErr(archive))
    return new Error('Check project.toml before copying this project.')
  const { createRemoteProject, CloudApiError } = await import(
    '@src/lib/cloudProjects/runtime/api'
  )
  if (!current() || !localProjectOpen(opening, root))
    return new Error('The project changed. Review the job again.')
  try {
    const result = await createRemoteProject(
      { enabled: true, token: client.token, baseUrl: client.baseUrl },
      first.source,
      archive,
      { libraryId: dest?.id }
    )
    if (
      !result.id ||
      !result.revision ||
      !result.access?.can_edit ||
      result.access.scope !== (orgId ? 'organization' : 'personal') ||
      (result.access.organization_id ?? undefined) !== orgId ||
      (dest && dest.id !== result.library_id)
    )
      return 'uncertain'
    const version = String(result.revision)
    return {
      ...order,
      parts: mapParts(order.parts, (part) => ({
        ...part,
        files: [],
        project: {
          ...part.project,
          root: storage.pathFor(result.id),
          destinationLibrary:
            dest?.name ?? PERSONAL_CLOUD_PROJECT_LIBRARY_TITLE,
          id: result.id,
          version,
          size: part.files[0]?.data.size,
        },
        drawings: part.drawings?.map((d) => ({ ...d, version })),
      })),
    }
  } catch (error) {
    if (
      (error instanceof ApiError || error instanceof CloudApiError) &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408
    )
      return new Error(
        'Zoo Cloud rejected the copy. Check the project and library.'
      )
    return 'uncertain'
  }
}
