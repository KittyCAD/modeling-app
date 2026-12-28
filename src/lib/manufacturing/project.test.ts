import { Client } from '@kittycad/lib'
import type { App } from '@src/lib/app'
import type * as CloudApi from '@src/lib/cloudProjects/runtime/api'
import type { ConfiguredPart } from '@src/lib/manufacturing/api'
import { type NewOrder, reviewOrder } from '@src/lib/manufacturing/draft'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { expect, it, vi } from 'vitest'

function quote(parts: ConfiguredPart[], expedited = false): NewOrder {
  const result = reviewOrder(
    {
      parts,
      delivery: {
        recipient: 'Test',
        phone: '2025550100',
        street1: 'Street',
        city: 'City',
        state: 'CA',
        zip: '90210',
        expedited: expedited ? 'on' : '',
      },
    },
    { materials: ['Steel'], finishes: ['Plain'], addresses: [] }
  )
  if (result instanceof Error) throw result
  if (result.jobId !== undefined) throw new Error('Expected a new quote')
  return result
}

import {
  cloudProjectLabel,
  resolveCloudOrder,
  resolveLocalOrder,
  reviewCopy,
  saveCopy,
  savedPart,
} from '@src/lib/manufacturing/project'

it('identifies a cloud project by its title or the last eight ID characters', () => {
  const id = 'project-12345678'
  expect(cloudProjectLabel(id, 'Bracket')).toBe('Bracket')
  expect(cloudProjectLabel(id, '')).toBe('Cloud project · 12345678')
  expect(cloudProjectLabel(id)).toBe('Cloud project · 12345678')
})

const { collect, create } = vi.hoisted(() => ({
  collect: vi.fn(),
  create: vi.fn(),
}))
vi.mock('@src/lib/projectSession/projectFiles', () => ({
  collectProjectFilesForUpload: collect,
}))
vi.mock('@src/lib/cloudProjects/runtime/api', async (importOriginal) => ({
  ...(await importOriginal<typeof CloudApi>()),
  createRemoteProject: create,
  listRemoteProjectLibraries: async () => [
    { id: 'library', name: 'Workshop', org_id: 'company' },
  ],
}))

it('compares all saved files before a single organization copy and uses its acknowledged revision for the models and drawing', async () => {
  const root = '/Assembly'
  let version:
    | { origin: { type: 'cloud'; projectId: string }; versionId: string }
    | undefined
  const app = {
    fileOperations: {},
    registry: {
      required: () => ({
        pathFor: (id: string) => '/cloud/' + id,
        currentSession: {
          peek: () => ({
            signal: new AbortController().signal,
            project: { peek: () => ({ contents: { path: root }, version }) },
          }),
        },
      }),
    },
  } as unknown as App
  const client = new Client({ baseUrl: 'https://test.invalid' })
  const parts = ['plate.kcl', 'pin.StEp'].map((entry) => ({
    specs: { material: 'Steel', finish: 'Plain', quantity: 1, notes: '' },
    entry,
    source: 'Assembly',
    project: { root, pdfs: ['drawing.pdf'] },
    files:
      entry === 'plate.kcl'
        ? [
            { path: entry, data: new Blob(['stale model']) },
            { path: 'staleHelper.kcl', data: new Blob(['stale helper']) },
          ]
        : [],
    drawings: entry === 'plate.kcl' ? [{ path: 'drawing.pdf' }] : [],
  }))
  const files = ['plate.kcl', 'pin.StEp', 'drawing.pdf', 'other.txt'].map(
    (relativePath) => ({
      relativePath,
      data: new TextEncoder().encode(relativePath),
    })
  )
  collect.mockResolvedValue(files)
  const opening = app.registry
    .required(projectSessionService)
    .currentSession.peek()
  if (!opening) throw new Error('Expected an open project')
  const copy = await reviewCopy(app, client, 'company', parts, root, opening)
  if (copy instanceof Error) throw copy
  expect(copy.libraryId).toBeUndefined()
  copy.libraryId = 'library'
  expect(create).not.toHaveBeenCalled()
  const draft = {
    ...quote(parts),
    helpers: new Map([['plate.kcl', [{ path: 'staleHelper.kcl', size: 12 }]]]),
  }
  expect(
    resolveLocalOrder(draft, { ...copy, root: '/another' })
  ).toBeInstanceOf(Error)
  expect(
    resolveLocalOrder(draft, {
      ...copy,
      files: copy.files.filter((file) => file.relativePath !== 'drawing.pdf'),
    })
  ).toMatchObject({ message: expect.stringContaining('drawing.pdf') })
  const order = resolveLocalOrder(draft, copy)
  if (order instanceof Error) throw order
  expect(order.helpers).toBeUndefined()
  expect(
    await Promise.all(
      order.parts.map((part) =>
        Promise.all(part.files.map(({ data }) => data.text()))
      )
    )
  ).toEqual([['plate.kcl'], ['pin.StEp']])
  collect.mockResolvedValueOnce(files.slice(0, 3))
  await expect(
    saveCopy(app, client, 'company', order, copy, opening, () => true)
  ).resolves.toBeInstanceOf(Error)
  expect(create).not.toHaveBeenCalled()
  create.mockResolvedValue({
    id: 'copy',
    revision: 'confirmed',
    access: {
      scope: 'organization',
      organization_id: 'company',
      can_edit: true,
    },
    library_id: 'library',
  })
  // A stale local selection cannot be reused for a read-only cloud version.
  version = {
    origin: { type: 'cloud', projectId: 'source' },
    versionId: 'previous-save',
  }
  await expect(
    saveCopy(app, client, 'company', order, copy, opening, () => true)
  ).resolves.toBeInstanceOf(Error)
  expect(create).not.toHaveBeenCalled()
  version = undefined
  const saved = await saveCopy(
    app,
    client,
    'company',
    order,
    copy,
    opening,
    () => true
  )
  expect(create).toHaveBeenCalledTimes(1)
  expect(create.mock.calls[0][2]).toContainEqual(
    expect.objectContaining({ relativePath: 'project.toml' })
  )
  expect(saved).toMatchObject({
    parts: [
      {
        project: {
          id: 'copy',
          version: 'confirmed',
          destinationLibrary: 'Workshop',
        },
        drawings: [{ path: 'drawing.pdf', version: 'confirmed' }],
      },
      {
        project: {
          id: 'copy',
          version: 'confirmed',
          destinationLibrary: 'Workshop',
        },
      },
    ],
  })
})

it('does not fetch an unsupported model from a cloud project or prepare it for transfer', async () => {
  const request = vi.fn<typeof fetch>()
  const client = new Client({ baseUrl: 'https://test.invalid', fetch: request })
  await expect(
    savedPart(client, 'org', 'project', '/root', 'arm.stl', false)
  ).resolves.toBeInstanceOf(Error)
  expect(request).not.toHaveBeenCalled()
})

it('reads the exact saved model from the active organization and never uses a foreign project', async () => {
  const client = new Client({
    baseUrl: 'https://test.invalid',
    fetch: async () =>
      Response.json({
        id: 'project',
        title: 'Design',
        revision: 'save',
        access: {
          scope: 'organization',
          organization_id: 'org',
          can_edit: true,
        },
        files: [
          {
            relative_path: 'main.kcl',
            byte_size: 24,
            file_role: 'project_file',
          },
          {
            relative_path: 'parts/arm.STP',
            byte_size: 42,
            file_role: 'project_file',
          },
        ],
      }),
  })
  await expect(
    savedPart(client, 'other', 'project', '/root', 'main.kcl', false)
  ).resolves.toBeInstanceOf(Error)
  await expect(
    savedPart(client, 'org', 'project', '/root', 'main.kcl', false)
  ).resolves.toMatchObject({
    files: [],
    project: { id: 'project', version: 'save', size: 24 },
  })
  await expect(
    savedPart(client, 'org', 'project', '/root', 'parts/arm.STP', false)
  ).resolves.toMatchObject({
    entry: 'parts/arm.STP',
    files: [],
    project: { id: 'project', version: 'save', size: 42 },
  })
})

it('offers a move only for new submissions from transferable personal projects', async () => {
  const access = {
    scope: 'personal',
    can_edit: true,
    can_manage_organization: true,
  }
  const client = new Client({
    baseUrl: 'https://test.invalid',
    fetch: async () =>
      Response.json({
        id: 'project',
        title: 'Design',
        revision: 'save',
        access,
        files: [
          {
            relative_path: 'main.kcl',
            byte_size: 24,
            file_role: 'project_file',
          },
        ],
      }),
  })
  const choose = (orgId?: string, revising = false) =>
    savedPart(client, orgId, 'project', '/root', 'main.kcl', revising)
  await expect(choose()).resolves.toMatchObject({
    project: { id: 'project', transferToOrgId: undefined },
  })
  await expect(choose('org')).resolves.toMatchObject({
    project: { transferToOrgId: 'org' },
  })
  await expect(choose('org', true)).resolves.toBeInstanceOf(Error)
  access.can_manage_organization = false
  await expect(choose('org')).resolves.toBeInstanceOf(Error)
})

function cloudDraft() {
  return quote(
    ['plate.kcl', 'pin.kcl'].map((entry, index) => ({
      specs: {
        material: 'Steel',
        finish: 'Plain',
        quantity: 2,
        notes: 'Leave sharp edges',
      },
      entry,
      source: 'Old title',
      files: [],
      project: {
        root: '/cloud/assembly',
        id: 'assembly',
        version: index === 0 ? 'older' : undefined,
        transferToOrgId: index === 0 ? 'previous-org' : undefined,
        pdfs: ['drawings/plate.pdf'],
      },
      drawings:
        index === 0
          ? [{ path: 'drawings/plate.pdf', version: 'older' }]
          : undefined,
    })),
    true
  )
}

const cloudProject = {
  id: 'assembly',
  title: 'Assembly',
  revision: 'new-save',
  access: {
    scope: 'personal',
    can_edit: true,
    can_manage_organization: true,
  },
  files: ['plate.kcl', 'pin.kcl', 'drawings/plate.pdf'].map(
    (relative_path) => ({
      relative_path,
      byte_size: 24,
      file_role: 'project_file',
    })
  ),
}

it('resolves all selected models and PDFs from one latest save', async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json(cloudProject))
  const client = new Client({ baseUrl: 'https://test.invalid', fetch: request })
  const draft = cloudDraft()
  const order = await resolveCloudOrder(client, 'company', draft)
  expect(request).toHaveBeenCalledTimes(1)
  expect(order).toMatchObject({
    expedited: true,
    parts: draft.parts.map((part) => ({
      specs: part.specs,
      entry: part.entry,
      source: 'Assembly',
      project: {
        id: 'assembly',
        version: 'new-save',
        size: 24,
        fileCount: 3,
        pdfs: ['drawings/plate.pdf'],
        transferToOrgId: 'company',
      },
      drawings: part.drawings?.map((d) => ({ ...d, version: 'new-save' })),
    })),
  })
})

it.each(['pin.kcl', 'drawings/plate.pdf'])(
  'rejects a cloud draft whose selected %s is absent from the latest project files',
  async (missing) => {
    const request = vi.fn<typeof fetch>(async () =>
      Response.json({
        ...cloudProject,
        files: cloudProject.files.filter((f) => f.relative_path !== missing),
      })
    )
    const client = new Client({
      baseUrl: 'https://test.invalid',
      fetch: request,
    })
    await expect(
      resolveCloudOrder(client, 'company', cloudDraft())
    ).resolves.toMatchObject({ message: expect.stringContaining(missing) })
    expect(request).toHaveBeenCalledTimes(1)
  }
)

it('rejects mixed projects before resolving any saved files', () => {
  const draft = cloudDraft()
  draft.parts[1].project.id = 'another'
  expect(() => quote(draft.parts)).toThrow(/same saved project/)
})
