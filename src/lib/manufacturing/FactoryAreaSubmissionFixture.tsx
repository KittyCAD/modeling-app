import {
  checkBodies,
  collectFiles,
  uploadProject,
  registry,
  clickButton,
  chooseSupportingPdf,
  seedDraft,
  specified,
  fillFactoryShipping,
  advanceToShipping,
  testProjects,
  testCloud,
  cloudProjectId,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { type ProjectAccessResponse } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { contribute, provide } from 'plankton'
import { assert, onTestFinished, expect, vi } from 'vitest'
import { TestNavigation } from '@src/test-setup/navigation'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { savedPart } from '@src/lib/manufacturing/project'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { area } from '@src/lib/workspaces/presets'
import editors from '@src/lib/editors/registry'
import {
  editorCapabilityFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { createEditorSave } from '@src/lib/save/save'
import { JobFormView } from '@src/lib/manufacturing/ManufacturingJobs'
import {
  factoryService,
  createJobView,
} from '@src/lib/manufacturing/registry/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createArrangement } from '@src/lib/workspaces/layout'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { partsOf } from '@src/lib/manufacturing/draft'
import type { Part } from '@src/lib/manufacturing/part'

export async function prepareProjectSubmission({
  entries = ['plate.kcl', 'pin.kcl'],
  multiple = false,
  local = false,
  pendingDrawing = false,
  savedAfterReview = {},
  browseElsewhere = false,
}: {
  entries?: string[]
  multiple?: boolean
  local?: boolean
  pendingDrawing?: boolean
  savedAfterReview?: Record<string, string>
  browseElsewhere?: boolean
} = {}) {
  const org = { id: 'workshop', name: 'Prototype Workshop' }
  const account = createFactoryAccount('test', true, org.name, org.id)
  const root = '/Assembly'
  const id = cloudProjectId
  const revision = 'reviewed-save'
  const copyRevision = 'copied-save'
  const drawing = 'plate.pdf'
  const library = { id: 'shared', name: 'Shared Projects', org_id: org.id }
  const libraries = [
    library,
    { id: 'own', name: 'Personal', org_id: undefined },
    { id: 'other', name: 'Another org', org_id: 'other' },
    { id: 'portal', name: 'Portal', org_id: org.id, source: 'factory_portal' },
  ]
  if (multiple) libraries.push({ id: 'tools', name: 'Tooling', org_id: org.id })
  const access: ProjectAccessResponse = {
    scope: 'personal',
    can_edit: true,
    can_delete: true,
    can_manage_organization: true,
  }
  const personal = {
    id,
    title: 'Assembly',
    revision,
    metadata_revision: 'personal-metadata',
    library_id: undefined as string | undefined,
    access,
    files: [...entries, drawing, 'unselected.txt'].map((relative_path) => ({
      id: relative_path,
      relative_path,
      byte_size: 24,
      file_role: 'project_file',
    })),
  }
  const moved = {
    ...personal,
    metadata_revision: 'moved-metadata',
    access: {
      ...personal.access,
      scope: 'organization',
      organization_id: org.id,
    } satisfies ProjectAccessResponse,
  }
  let project = personal
  const transferProjectToOrganization = vi.fn(async () => {
    project = moved
    return moved
  })
  const changeProjectLibrary = vi.fn(
    async (
      _id: string,
      libraryId: string | undefined,
      _revision: string
    ): Promise<undefined> => {
      project = {
        ...project,
        library_id: libraryId,
        metadata_revision: 'assigned',
      }
    }
  )
  const router = createNavigationService()
  const navigate = vi.fn()
  router.connect(navigate)
  const projects = testProjects()
  const opening = projects.openProject({
    contents: { name: 'Assembly', path: root, children: [] },
    metadata: { title: 'Assembly', readWriteAccess: true },
    storage: local ? undefined : { type: 'cloud', projectId: id },
  })
  const saving = createEditorSave(() => [])
  const store = createWorkspaceTabs()
  const tabs = {
    ...store,
    ...createTabActions(
      store,
      () => router,
      () => registry.optional(editorsService),
      () => saving.service
    ),
  }
  tabs.visitProject(
    {
      scope: 'project',
      project: local ? { kind: 'local', path: root } : { kind: 'cloud', id },
    },
    opening,
    projects.retain,
    'manufacture'
  )
  const workspace = {
    id: 'manufacture',
    label: 'Manufacture',
    defaultScope: 'project' as const,
    defaultVersion: 1,
    layout: area('files', 'project'),
  }
  onTestFinished(
    tabs.connectSelection(() => ({
      workspace,
      arrangement: createArrangement(workspace),
      tabId: tabs.activeId.peek()!,
      options: [workspace],
      select: vi.fn(),
    }))
  )
  onTestFinished(() => {
    tabs.dispose()
    projects.closeProject()
    saving.dispose()
  })
  await registry.configure([
    editors,
    provide(editorSaveService, saving.service),
    contribute(editorCapabilityFacet, () => ({
      id: 'test-save',
      matches: '*' as const,
      setup: saving.setup,
    })),
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, router),
    provide(workspaceTabsService, tabs),
    provide(projectSessionService, projects),
    provide(cloudStorageService, {
      ...testCloud(),
      pathFor: (projectId: string) => '/cloud/' + projectId,
      savedRevision: () => project.revision,
      transferProjectToOrganization,
      changeProjectLibrary,
      listProjects: vi.fn(async () => [project]),
    }),
  ])
  const createJob = vi.fn(async () =>
    Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
  )
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === '/user/org') return Response.json(org)
      if (path === '/user/project-libraries')
        return Response.json({ items: libraries })
      if (path === '/user/projects/' + id) return Response.json(project)
      if (local && path === '/user/projects/copy')
        return Response.json({
          ...moved,
          id: 'copy',
          revision: copyRevision,
          library_id: 'shared',
        })
      if (path.endsWith('/materials'))
        return Response.json({ items: [{ name: 'Aluminum' }] })
      if (path.endsWith('/finishes'))
        return Response.json({ items: [{ name: 'Anodized' }] })
      if (path === '/org/addresses' && init?.method === 'POST')
        return Response.json(
          { id: 'card', revision_id: 'address-revision' },
          { status: 201 }
        )
      if (path === '/org/addresses') return Response.json({ items: [] })
      if (path === '/org/factory/jobs/job-5')
        return Response.json({ job: { id: 'job-5', status: 'new' } })
      if (path === '/user/factory/jobs' && init?.method === 'POST')
        return createJob()
      return new Response(null, { status: 404 })
    })
  vi.stubGlobal('fetch', request)
  const client = account.clientFor(account.lifetime)
  collectFiles.mockReset()
  uploadProject.mockReset()
  if (local) {
    collectFiles.mockResolvedValue(
      personal.files.map(({ relative_path }) => ({
        relativePath: relative_path,
        data: new TextEncoder().encode(relative_path),
      }))
    )
    uploadProject.mockResolvedValue({
      ...moved,
      id: 'copy',
      revision: copyRevision,
      library_id: 'shared',
    })
  }
  const parts = await Promise.all(
    entries.map(async (entry): Promise<Part> => {
      if (local)
        return {
          source: personal.title,
          entry,
          files: [{ path: entry, data: new Blob([entry]) }],
          project: { root, pdfs: [drawing] },
          drawings: entry === 'plate.kcl' ? [{ path: drawing }] : undefined,
        }
      const part = await savedPart(
        client,
        account.orgId,
        id,
        root,
        entry,
        false
      )
      if (part instanceof Error) assert.fail(part.message)
      if (entry === 'plate.kcl')
        part.drawings = [
          {
            path: drawing,
            version: revision,
            ...(pendingDrawing && { pending: true }),
          },
        ]
      return part
    })
  )
  if (browseElsewhere) {
    projects.openProject({
      contents: { name: 'Other', path: '/Other', children: [] },
      metadata: { title: 'Other', readWriteAccess: true },
    })
    tabs.visitHome('/home?workspace=manufacture', 'home')
  }
  seedDraft(account, {
    opening: browseElsewhere ? opening : undefined,
    parts: parts.map((part) => specified(part)),
  })
  render(
    <TestNavigation>
      <JobFormView />
    </TestNavigation>
  )
  await screen.findByRole('button', { name: 'Next: Shipping' })
  if (pendingDrawing) {
    clickButton('Next: Shipping')
    expect(screen.queryByLabelText('Recipient')).toBeNull()
    clickButton('Edit plate.kcl')
    const pdf = chooseSupportingPdf(drawing)
    if (!pdf.checked) fireEvent.click(pdf)
    clickButton('Update Part')
    expect(partsOf(account.draft.peek())[0].drawings).toEqual([
      { path: drawing },
    ])
  }
  await advanceToShipping()
  fillFactoryShipping()
  expect(screen.queryByText(/to keep your project personal/i)).toBeNull()
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /3\s*Review/
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText(/to keep your project personal/i)).toBeNull()
  const draft = account.draft.peek()
  onTestFinished(() => account.dispose())

  const dialogName = local
    ? 'Save to Zoo Cloud to request a quote'
    : 'Move project to request a quote'
  const actionName = local ? 'Save and submit' : 'Move and submit'
  const writes = () =>
    request.mock.calls.filter(([, init]) => init?.method === 'POST')
  const jobs = () =>
    writes().filter(([input]) =>
      new URL(String(input)).pathname.endsWith('/factory/jobs')
    )
  const openDialog = () => {
    clickButton('Confirm and submit')
    return screen.findByRole('dialog', { name: dialogName })
  }
  async function approve() {
    const dialog =
      screen.queryByRole('dialog', { name: dialogName }) ?? (await openDialog())
    const button = within(dialog).getByRole('button', { name: actionName })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
  }
  const expectUnsubmitted = () => {
    expect(transferProjectToOrganization).not.toHaveBeenCalled()
    expect(changeProjectLibrary).not.toHaveBeenCalled()
    expect(uploadProject).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
  }
  expectUnsubmitted()
  if (local) {
    expect(checkBodies).not.toHaveBeenCalled()
    expect(collectFiles).not.toHaveBeenCalled()
    if (Object.keys(savedAfterReview).length)
      collectFiles.mockResolvedValue(
        Object.entries({
          ...Object.fromEntries(
            personal.files.map(({ relative_path }) => [
              relative_path,
              relative_path,
            ])
          ),
          ...savedAfterReview,
        }).map(([relativePath, contents]) => ({
          relativePath,
          data: new TextEncoder().encode(contents),
        }))
      )
  }
  const openingDialog = openDialog()
  expect(
    screen.getByRole('button', { name: 'Preparing request…' })
  ).toBeDisabled()
  const dialog = await openingDialog
  expect(dialog).toHaveTextContent('Project: Assembly')
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  expect(account.draft.peek()).toBe(draft)
  expectUnsubmitted()
  return {
    account,
    approve,
    createJob,
    dialog,
    draft,
    navigate,
    tabs,
    writes,
    jobs,
    transferProjectToOrganization,
    changeProjectLibrary,
    library,
    closeProject: projects.closeProject,
    org,
    personal,
    moved,
    copyRevision,
  }
}
