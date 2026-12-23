import { afterEach, expect, it, vi } from 'vitest'
import { Client } from '@kittycad/lib'
import { submitJob, type Order } from '@src/lib/manufacturing/api'
import { createFactoryAccount, summary } from '@src/lib/manufacturing/account'

vi.mock('@src/lib/kcClient', () => ({
  createKCClient: (token: string) =>
    new Client({
      token,
      baseUrl: 'https://test.invalid',
      fetch: globalThis.fetch,
    }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

it('distinguishes new jobs from pending quotes before formatting the label', () => {
  expect(summary({ id: 'job', status: 'new' }).tone).toBe('new')
})

const order: Order = {
  parts: [
    {
      specs: {
        material: '6061 Aluminum',
        finish: 'As machined',
        quantity: 2,
        notes: 'Round corners',
      },
      source: 'Plate',
      entry: 'main.kcl',
      files: [],
      project: {
        root: '/example',
        id: 'assembly',
        version: 'one',
        pdfs: ['drawings/plate.pdf'],
      },
      drawings: [{ path: 'drawings/plate.pdf', version: 'one' }],
    },
  ],
  delivery: {
    revision_id: 'saved-revision',
    contact: { recipient: 'Test', phone: '2025550100' },
    postal: {
      street1: '100 Sample Street',
      street2: '',
      city: 'Example',
      state: 'CA',
      zip: '90001',
      country: 'US',
    },
  },
  expedited: false,
}

it.each([
  { phone: 'invalid', state: 'CA' },
  { phone: '2025550100', state: 'ZZ' },
  { phone: '2025550100', state: 'PR' },
  { phone: '123', state: 'CA' },
])(
  'rejects a one-time address with $phone and $state before any write',
  async ({ phone, state }) => {
    const request = vi.fn<typeof fetch>()
    const delivery = {
      contact: { ...order.delivery!.contact, phone },
      postal: { ...order.delivery!.postal, state },
    }
    expect(
      await submitJob(
        new Client({ fetch: request }),
        false,
        { ...order, delivery },
        new AbortController().signal
      )
    ).toMatchObject({ kind: 'rejected' })
    expect(request).not.toHaveBeenCalled()
  }
)

async function readBody(init?: RequestInit) {
  const data = init?.body
  if (!(data instanceof FormData)) throw new Error('Expected multipart body')
  expect([...data.keys()]).toEqual(['body'])
  const body = data.get('body')
  if (!(body instanceof Blob)) throw new Error('Expected body part')
  expect(body.type).toBe('application/json')
  const payload: unknown = JSON.parse(await body.text())
  return payload
}

it('sends the reviewed project pins, exact catalog choices and saved address in one JSON body', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json({ id: 'job-1', status: 'new' }, { status: 201 })
    )
  const client = new Client({
    token: 'test',
    baseUrl: 'https://test.invalid',
    fetch: request,
  })
  const result = await submitJob(
    client,
    true,
    order,
    new AbortController().signal
  )
  expect(result).toMatchObject({
    kind: 'submitted',
    id: 'job-1',
    status: 'new',
    submittedFile: 'main.kcl',
  })
  expect(request).toHaveBeenCalledTimes(1)
  const [url, init] = request.mock.calls[0]
  expect(url).toBe('https://test.invalid/user/factory/jobs')
  expect(init?.method).toBe('POST')
  expect(init?.headers).toEqual({ Authorization: 'Bearer test' })
  expect(await readBody(init)).toEqual({
    project_id: 'assembly',
    parts: [
      {
        path: 'main.kcl',
        project_version_id: 'one',
        material: '6061 Aluminum',
        finish: 'As machined',
        quantity: 2,
        notes: 'Round corners',
        supporting_files: [
          { path: 'drawings/plate.pdf', project_version_id: 'one' },
        ],
      },
    ],
    fields: {},
    shipping_address_revision_id: 'saved-revision',
    is_expedited: false,
  })
})

const platePart = order.parts[0]
function rawPart(entry: string) {
  const part = {
    ...platePart,
    entry,
    drawings: undefined,
    files: [{ path: entry, data: new Blob(['model bytes']) }],
  }
  Reflect.deleteProperty(part, 'project')
  return part
}
const withPart = (part: Partial<typeof platePart>) => ({
  ...platePart,
  ...part,
})
const rawDrawing = {
  path: 'drawings/plate.pdf',
  version: 'one',
  data: new Blob(['PDF bytes']),
}

it.each([
  { name: 'a standalone KCL upload', parts: [rawPart('main.kcl')] },
  { name: 'a standalone STEP upload', parts: [rawPart('plate.step')] },
  {
    name: 'a multi-part raw upload',
    parts: [rawPart('plate.step'), rawPart('shaft.stp')],
  },
  {
    name: 'a cloud project mixed with a raw part',
    parts: [platePart, rawPart('shaft.kcl')],
  },
  {
    name: 'a STEP entry inside a cloud project',
    parts: [withPart({ entry: 'plate.step' })],
  },
  {
    name: 'an unsaved local project',
    parts: [
      withPart({
        project: { ...platePart.project, id: undefined, version: undefined },
      }),
    ],
  },
  {
    name: 'an unpinned cloud project',
    parts: [
      withPart({ project: { ...platePart.project, version: undefined } }),
    ],
  },
  {
    name: 'a transfer that has not finished',
    parts: [
      withPart({ project: { ...platePart.project, transferToOrgId: 'org' } }),
    ],
  },
  {
    name: 'model bytes alongside a cloud project',
    parts: [withPart({ files: rawPart('main.kcl').files })],
  },
  {
    name: 'a drawing with no version pin',
    parts: [withPart({ drawings: [{ path: 'drawings/plate.pdf' }] })],
  },
  {
    name: 'a new job with a drawing from a different version',
    parts: [
      withPart({ drawings: [{ path: 'drawings/plate.pdf', version: 'two' }] }),
    ],
  },
  {
    name: 'a stale drawing that still carries bytes',
    parts: [withPart({ drawings: [rawDrawing] })],
  },
  {
    name: 'a revision with a raw KCL replacement',
    parts: [rawPart('main.kcl')],
    jobId: 'job',
    jobVersionId: 'job-save',
  },
  {
    name: 'a revision without a starting job version',
    parts: [platePart],
    jobId: 'job',
  },
])(
  'rejects $name before writing an address or a job',
  async ({ parts, jobId, jobVersionId }) => {
    const request = vi.fn<typeof fetch>(async () =>
      Response.json({
        id: 'unexpected',
        revision_id: 'unexpected',
        status: 'new',
      })
    )
    const draft = {
      ...order,
      parts,
      jobId,
      jobVersionId,
      delivery: { ...order.delivery!, revision_id: undefined },
    }
    expect(
      await submitJob(
        new Client({ fetch: request }),
        true,
        draft,
        new AbortController().signal
      )
    ).toMatchObject({ kind: 'rejected' })
    expect(request).not.toHaveBeenCalled()
  }
)

it('creates an order-only org address at confirmation and stops before upload on account change', async () => {
  const account = createFactoryAccount('test', true, 'Organization')
  const request = vi.fn<typeof fetch>().mockImplementation(async () => {
    account.dispose()
    return Response.json({ id: 'card', revision_id: 'rev-2' }, { status: 201 })
  })
  vi.stubGlobal('fetch', request)
  const draft = {
    ...order,
    delivery: { ...order.delivery!, revision_id: undefined },
  }
  await account.submit({
    ...draft,
    parts: [{ ...platePart, specs: { ...platePart.specs, quantity: 0 } }],
  })
  expect(request).not.toHaveBeenCalled()
  await account.submit(draft)
  expect(request).toHaveBeenCalledTimes(1)
  expect(String(request.mock.calls[0][0])).toContain('/org/addresses')
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    is_saved: false,
  })
  expect(account.history.value).toEqual([])
})

it('holds the acknowledged delivery address if membership verification begins before the job post', async () => {
  let verified = true
  const account = createFactoryAccount(
    'token',
    true,
    'Workshop',
    'workshop',
    () => verified
  )
  const request = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(async () => {
      verified = false
      return Response.json(
        { id: 'card', revision_id: 'one-time' },
        { status: 201 }
      )
    })
    .mockResolvedValueOnce(
      Response.json({ id: 'job-1', status: 'new' }, { status: 201 })
    )
  vi.stubGlobal('fetch', request)
  const result = await account.submit({
    ...order,
    delivery: { ...order.delivery!, revision_id: undefined },
  })
  expect(result).toMatchObject({ kind: 'rejected', revision: 'one-time' })
  expect(request).toHaveBeenCalledOnce()
  if (result.kind !== 'rejected') throw new Error('Expected a rejected job')
  verified = true
  const retry = await account.submit({
    ...order,
    delivery: { ...order.delivery!, revision_id: result.revision },
  })
  expect(retry.kind).toBe('submitted')
  expect(request).toHaveBeenCalledTimes(2)
  expect(await readBody(request.mock.calls[1][1])).toMatchObject({
    shipping_address_revision_id: 'one-time',
  })
  account.dispose()
})

it('lets the user correct a rejected job, but prevents a second submit during an upload or after an ambiguous response', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(
        { id: 'address', revision_id: 'saved-revision' },
        { status: 201 }
      )
    )
    .mockResolvedValueOnce(
      Response.json({ message: 'Choose another material' }, { status: 400 })
    )
    .mockRejectedValueOnce(new Error('lost connection'))
  vi.stubGlobal('fetch', request)
  const account = createFactoryAccount('test', false, 'Personal')
  expect(
    await account.submit({
      ...order,
      delivery: { ...order.delivery!, revision_id: undefined },
    })
  ).toMatchObject({
    kind: 'rejected',
    message: 'Choose another material',
    revision: 'saved-revision',
  })
  expect(String(request.mock.calls[0][0])).toContain('/user/addresses')
  const upload = account.submit(order)
  expect((await account.submit(order)).kind).toBe('rejected')
  expect((await upload).kind).toBe('uncertain')
  expect((await account.submit(order)).kind).toBe('rejected')
  expect(request).toHaveBeenCalledTimes(3)
  expect(await readBody(request.mock.calls[2][1])).toMatchObject({
    shipping_address_revision_id: 'saved-revision',
  })
  account.dispose()
})

it.each([408, 500, 201])(
  'does not retry unconfirmed uploads after status %i',
  async (status) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('invalid response', { status }))
    expect(
      await submitJob(
        new Client({ fetch: request }),
        false,
        order,
        new AbortController().signal
      )
    ).toEqual({ kind: 'uncertain' })
    expect(request).toHaveBeenCalledTimes(1)
  }
)

it('reads the correct owner’s history including archived jobs', async () => {
  const request = vi.fn<typeof fetch>().mockImplementation(async () =>
    Response.json({
      items: [
        { id: 'abc12345', status: 'in_production' },
        { id: 'hidden', status: 'archived' },
      ],
    })
  )
  vi.stubGlobal('fetch', request)
  for (const org of [true, false]) {
    const account = createFactoryAccount('test', org, 'Test')
    await account.refresh()
    expect(String(request.mock.lastCall?.[0])).toContain(
      org ? '/org/factory/jobs' : '/user/factory/jobs'
    )
    expect(account.history.value).toEqual([
      {
        id: 'abc12345',
        status: 'In production',
        title: 'Job abc12345',
        tone: 'active',
      },
      { id: 'hidden', title: 'Job hidden', status: 'Archived', tone: 'active' },
    ])
    account.dispose()
  }
})

it('discards late job lists when the owner changes', async () => {
  const account = createFactoryAccount('test', false, 'Personal')
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ items: [{ id: 'old', status: 'new' }] })
      )
  )
  const pending = account.refresh()
  account.dispose()
  await pending
  expect(account.history.value).toEqual([])
})

it('sends only versioned model and drawing paths for a Studio job and its complete mixed-version revision', async () => {
  const request = vi.fn<typeof fetch>(async () =>
    Response.json({ id: 'job', status: 'quoting' })
  )
  const client = new Client({ fetch: request, baseUrl: 'https://test.invalid' })
  const signal = new AbortController().signal
  const source = (entry: string, version: string) => ({
    specs: platePart.specs,
    entry,
    source: 'Project',
    files: [],
    project: { root: '/example', id: 'assembly', version, pdfs: [] },
  })
  const plate = source('plate.kcl', 'one')
  const shaft = source('shaft.kcl', 'one')
  const pins = [{ path: 'plate.pdf', version: 'one' }]
  const changed = { ...source('plate.kcl', 'two'), drawings: pins }
  await submitJob(client, true, { ...order, parts: [changed, shaft] }, signal)
  expect(request).not.toHaveBeenCalled()
  await submitJob(client, true, { ...order, parts: [plate, shaft] }, signal)
  await submitJob(
    client,
    true,
    {
      jobId: 'job',
      jobVersionId: 'job-save',
      parts: [changed, shaft],
      expedited: false,
    },
    signal
  )
  expect(request).toHaveBeenCalledTimes(2)
  const creation = await readBody(request.mock.calls[0][1])
  expect(creation).not.toHaveProperty('expected_version_id')
  expect(creation).toMatchObject({
    project_id: 'assembly',
    shipping_address_revision_id: 'saved-revision',
    parts: [
      { path: 'plate.kcl', project_version_id: 'one' },
      { path: 'shaft.kcl', project_version_id: 'one' },
    ],
  })
  expect(request.mock.calls[1][0]).toBe(
    'https://test.invalid/org/factory/jobs/job/versions'
  )
  const revision = await readBody(request.mock.calls[1][1])
  expect(revision).not.toHaveProperty('shipping_address_revision_id')
  expect(revision).toMatchObject({
    expected_version_id: 'job-save',
    project_id: 'assembly',
    parts: [
      {
        path: 'plate.kcl',
        project_version_id: 'two',
        supporting_files: [{ path: 'plate.pdf', project_version_id: 'one' }],
      },
      { path: 'shaft.kcl', project_version_id: 'one' },
    ],
  })
})

it('keeps the server message for unrelated revision conflicts', async () => {
  const message = 'This job is no longer editable.'
  const request = vi.fn<typeof fetch>(async () =>
    Response.json({ error_code: 'conflict', message }, { status: 409 })
  )
  const result = await submitJob(
    new Client({ fetch: request }),
    true,
    { ...order, jobId: 'job', jobVersionId: 'job-save' },
    new AbortController().signal
  )
  expect(result).toMatchObject({ kind: 'rejected', message })
  expect(request).toHaveBeenCalledOnce()
})

it('retains the loaded search range on refresh up to one bounded request', async () => {
  const first = Array.from({ length: 30 }, (_, i) => ({
    id: String(i),
    status: 'new',
  }))
  const extra = { id: 'older-id', status: 'new' }
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ items: first, next_page: 'more' }))
    .mockResolvedValueOnce(Response.json({ items: [extra] }))
    .mockImplementation(async (input) => {
      const limit = Number(new URL(String(input)).searchParams.get('limit'))
      return Response.json({ items: [...first, extra].slice(0, limit) })
    })
  vi.stubGlobal('fetch', request)
  const account = createFactoryAccount('test', false, 'Personal')
  await account.refresh()
  await account.refresh(account.nextPage.peek())
  await account.refresh()
  expect(account.history.peek().at(-1)?.id).toBe(extra.id)
  expect(request).toHaveBeenCalledTimes(3)
  account.dispose()
})

it('fills in job dates from the server after an undated receipt', async () => {
  const receipt = { id: 'new-job', status: 'new', current_version_id: 'save' }
  const job = {
    ...receipt,
    created_at: '2026-12-19T12:00:00Z',
    updated_at: '2026-12-20T12:00:00Z',
  }
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(receipt, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ job }))
  vi.stubGlobal('fetch', request)
  const account = createFactoryAccount('test', false, 'Personal')
  expect((await account.submit(order)).kind).toBe('submitted')
  await vi.waitFor(() =>
    expect(account.history.peek()[0]).toMatchObject({
      createdAt: job.created_at,
      updatedAt: job.updated_at,
      submittedFile: 'main.kcl',
    })
  )
  expect(request).toHaveBeenCalledTimes(2)
  account.dispose()
})
