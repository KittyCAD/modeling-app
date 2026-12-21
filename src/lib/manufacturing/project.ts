import type {
  Client,
  ProjectAccessResponse,
  ProjectResponse,
} from '@kittycad/lib'
import { projects, orgs, ApiError } from '@kittycad/lib'
import { v4 } from 'uuid'
import isEqual from 'react-fast-compare'
import type { App } from '@src/lib/app'
import { PERSONAL_CLOUD_PROJECT_LIBRARY_TITLE } from '@src/lib/projectLibraries'
import type {
  ProjectArchiveFile,
  RemoteProject,
} from '@src/lib/cloudProjects/runtime/types'
import { prepareProjectTomlForDuplication } from '@src/lib/projectTomlMetadata'
import {
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import {
  isProjectPdf,
  partExtension,
  selectionError,
  type Part,
} from '@src/lib/manufacturing/part'
import type { Order } from '@src/lib/manufacturing/api'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import { isErr, reportRejection } from '@src/lib/trap'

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

export async function savedPart(
  client: Client,
  orgId: string | undefined,
  id: string,
  root: string,
  entry: string,
  revising: boolean
): Promise<Part | Error> {
  if (!partExtension.test(entry))
    return new Error('Choose a KCL model from Project Files.')
  const project = await projects.get_project({ client, id })
  const saved = savedProjectDetails(project, orgId, id, revising)
  if (isErr(saved)) return saved
  const model = saved.files.get(entry)
  if (!model)
    return new Error('Save this model to Zoo Cloud before choosing it.')
  return {
    source: project.title,
    entry,
    files: [],
    project: {
      ...saved.metadata,
      root,
      size: model.byte_size,
    },
  }
}

function modelMissing(entry: string) {
  return new Error(
    'The saved project no longer contains ' +
      entry +
      '. Save the model or choose another model from Project Files.'
  )
}

function checkDrawings(part: Part, hasFile: (path: string) => boolean) {
  for (const drawing of part.drawings ?? []) {
    if (drawing.pending)
      return new Error(
        'Decide which supporting PDFs to keep before submitting.'
      )
    if (!hasFile(drawing.path))
      return new Error(
        'The saved project no longer contains ' +
          drawing.path +
          '. Save the PDF, choose another one, or remove it from this job.'
      )
  }
}

export async function resolveCloudOrder(
  client: Client,
  orgId: string | undefined,
  order: Order
): Promise<Order | Error> {
  if (order.jobId !== undefined)
    return new Error('Revisions use their selected saved versions.')
  const issue = selectionError(
    order.lines.map(({ part }) => part),
    'draft'
  )
  if (issue) return new Error(issue)
  const id = order.lines[0].part.project.id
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
    order.lines.some(({ part }) => part.project.transferToOrgId === orgId)
  )
    saved.metadata.transferToOrgId = orgId
  const lines: Order['lines'] = []
  for (const line of order.lines) {
    const { part } = line
    const model = saved.files.get(part.entry)
    if (!model) return modelMissing(part.entry)
    const drawingIssue = checkDrawings(part, (path) => saved.files.has(path))
    if (drawingIssue) return drawingIssue
    lines.push({
      ...line,
      part: {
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
      },
    })
  }
  return { ...order, lines, helpers: undefined }
}

// Verify the ownership transfer and library assignment before requesting the quote.
export async function moveReviewedProject(
  app: App,
  account: FactoryAccount,
  order: Order,
  destination: LibraryChoice,
  currentDraft: () => boolean
): Promise<Order | Error> {
  const project = order.lines[0]?.part.project
  const id = project?.id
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
    order.jobId ||
    !current() ||
    project.transferToOrgId !== orgId ||
    order.lines.some(({ part }) =>
      part.drawings?.some((file) => file.pending)
    ) ||
    selectionError(order.lines.map(({ part }) => part))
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
    saved.title !== order.lines[0].part.source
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
    lines: order.lines.map((line) => ({
      ...line,
      part: {
        ...line.part,
        project: {
          ...line.part.project,
          transferToOrgId: undefined,
          destinationLibrary: selected.name,
        },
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
  const issue = selectionError(parts, 'draft')
  if (issue) return new Error(issue)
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
  order: Order,
  copy: LocalCopy
): Order | Error {
  if (order.jobId !== undefined)
    return new Error('Revisions use their selected saved versions.')
  const parts = order.lines.map(({ part }) => part)
  const issue = selectionError(parts, 'draft')
  if (issue) return new Error(issue)
  if (parts[0].project.id || parts[0].project.root !== copy.root)
    return new Error('Choose models from the original local project.')
  const files = new Map(copy.files.map((f) => [f.relativePath, f.data]))
  const pdfs = [...files.keys()].filter(isProjectPdf)
  const lines: Order['lines'] = []
  for (const line of order.lines) {
    const { part } = line
    const data = files.get(part.entry)
    if (!data) return modelMissing(part.entry)
    const drawingIssue = checkDrawings(part, (path) => files.has(path))
    if (drawingIssue) return drawingIssue
    lines.push({
      ...line,
      part: {
        ...part,
        project: {
          root: part.project.root,
          fileCount: files.size,
          size: data.byteLength,
          pdfs,
        },
        files: [{ path: part.entry, data: new Blob([data.slice()]) }],
      },
    })
  }
  return { ...order, lines, helpers: undefined }
}

export async function saveCopy(
  app: App,
  client: Client,
  orgId: string | undefined,
  order: Order,
  copy: LocalCopy,
  opening: OpenProjectSession,
  current: () => boolean
): Promise<Order | Error | 'uncertain'> {
  if (
    order.jobId ||
    selectionError(order.lines.map(({ part }) => part)) ||
    order.lines.some(
      ({ part }) =>
        part.project.id || part.drawings?.some((file) => file.pending)
    )
  )
    return new Error('Choose saved KCL models from the original local project.')
  const storage = app.registry.required(cloudStorageService)
  const first = order.lines[0].part
  const root = first.project?.root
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
  const { withUpdatedProjectTomlInArchiveFiles } = await import(
    '@src/lib/cloudProjects/runtime/archive'
  )
  const archive = withUpdatedProjectTomlInArchiveFiles(files, (toml) =>
    prepareProjectTomlForDuplication(toml, first.source, v4())
  )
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
      lines: order.lines.map((line) => ({
        ...line,
        part: {
          ...line.part,
          files: [],
          project: {
            ...line.part.project,
            root: storage.pathFor(result.id),
            destinationLibrary:
              dest?.name ?? PERSONAL_CLOUD_PROJECT_LIBRARY_TITLE,
            id: result.id,
            version,
            size: line.part.files[0]?.data.size,
          },
          drawings: line.part.drawings?.map((d) => ({ ...d, version })),
        },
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
