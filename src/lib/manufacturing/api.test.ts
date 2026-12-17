import { afterEach, expect, it, vi } from 'vitest'
import { Client } from '@kittycad/lib'
import { capturePart } from '@src/lib/manufacturing/part'
import { submitJob, type Order } from '@src/lib/manufacturing/api'
import { createFactoryAccount } from '@src/lib/manufacturing/account'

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

const order: Order = {
  part: {
    source: 'Plate',
    entry: 'main.kcl',
    capturedAt: new Date(),
    files: [
      { path: 'main.kcl', data: new Blob(['plate']) },
      { path: 'components/insert.step', data: new Blob(['insert']) },
    ],
  },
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
  material: '6061 Aluminum',
  finish: 'As machined',
  quantity: 2,
  notes: 'Round corners',
}

it('captures only the selected entry and its relative imports once, without following a path outside the project', async () => {
  const read = vi.fn(async (path: string) => new Blob([path]))
  const imports = async (data: Blob) =>
    (await data.text()) === 'main.kcl'
      ? ['parts/pin.kcl', 'bolt.step']
      : ['../bolt.step']
  const result = await capturePart('Plate', 'main.kcl', read, imports)
  if (result instanceof Error) throw result
  expect(result.files.map((file) => file.path)).toEqual([
    'main.kcl',
    'parts/pin.kcl',
    'bolt.step',
  ])
  expect(read).toHaveBeenCalledTimes(3)
  for (const name of [
    '../other.kcl',
    '/outside.kcl',
    '.git/private.kcl',
    './secret.txt',
    'C:\\private.step',
  ]) {
    expect(
      await capturePart('Plate', 'main.kcl', read, async () => [name])
    ).toBeInstanceOf(Error)
    expect(read).not.toHaveBeenCalledWith(name)
  }
  expect(
    await capturePart('Plate', 'plate.kcl', read, async () => ['main.kcl'])
  ).toBeInstanceOf(Error)
  expect(
    await capturePart('Plate', 'part.kcl', async () => undefined, imports)
  ).toBeInstanceOf(Error)
  expect(
    await capturePart('Plate', 'part.step', async () => new Blob(), imports)
  ).toBeInstanceOf(Error)
})

it('keeps the selected assembly as the entry when its components sort before it', async () => {
  const part = await capturePart(
    'Assembly',
    'parts/plate.kcl',
    async (path) => new Blob([path]),
    async (file) =>
      (await file.text()) === 'parts/plate.kcl' ? ['bolt.kcl', 'base.kcl'] : []
  )
  if (part instanceof Error) throw part
  expect(part.entry).toBe('parts/plate.kcl')
  expect(part.files.map((file) => file.path)).toEqual([
    'main.kcl',
    'bolt.kcl',
    'base.kcl',
  ])
  expect(await part.files[0].data.text()).toBe('parts/plate.kcl')
})

it('sends one multipart request with the reviewed files, exact catalog choices and pinned address revision', async () => {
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
  expect(result).toEqual({ kind: 'submitted', id: 'job-1', status: 'new' })
  expect(request).toHaveBeenCalledTimes(1)
  const [url, init] = request.mock.calls[0]
  expect(url).toBe('https://test.invalid/user/factory/jobs')
  expect(init?.method).toBe('POST')
  expect(init?.headers).toEqual({ Authorization: 'Bearer test' })
  const data = init?.body
  if (!(data instanceof FormData)) throw new Error('Expected multipart body')
  const body = data.get('body')
  if (!(body instanceof Blob)) throw new Error('Expected body part')
  expect(JSON.parse(await body.text())).toEqual({
    fields: {
      material: '6061 Aluminum',
      finish: 'As machined',
      quantity: 2,
      notes: 'Round corners',
    },
    shipping_address_revision_id: 'saved-revision',
    is_expedited: false,
  })
  const files = [
    data.get('main.kcl'),
    data.get('components/insert.step'),
  ].filter((value): value is File => value instanceof File)
  expect(files.map((file) => file.name)).toEqual([
    'main.kcl',
    'components/insert.step',
  ])
  expect(await Promise.all(files.map((file) => file.text()))).toEqual([
    'plate',
    'insert',
  ])
})

it('creates an order-only org address at confirmation and stops before upload on account change', async () => {
  const account = createFactoryAccount('test', true, 'Organization')
  const request = vi.fn<typeof fetch>().mockImplementation(async () => {
    account.dispose()
    return Response.json({ id: 'card', revision_id: 'rev-2' }, { status: 201 })
  })
  vi.stubGlobal('fetch', request)
  const draft = {
    ...order,
    delivery: { ...order.delivery, revision_id: undefined },
  }
  await account.submit({ ...draft, quantity: 0 })
  expect(request).not.toHaveBeenCalled()
  await account.submit(draft)
  expect(request).toHaveBeenCalledTimes(1)
  expect(String(request.mock.calls[0][0])).toContain('/org/addresses')
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    is_saved: false,
  })
  expect(account.jobs.value).toEqual([])
})

it('lets the user correct a rejected job, but prevents a second submit during an upload or after an ambiguous response', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ message: 'Choose another material' }, { status: 400 })
    )
    .mockRejectedValueOnce(new Error('lost connection'))
  vi.stubGlobal('fetch', request)
  const account = createFactoryAccount('test', false, 'Personal')
  expect(await account.submit(order)).toMatchObject({
    kind: 'rejected',
    message: 'Choose another material',
  })
  const upload = account.submit(order)
  expect((await account.submit(order)).kind).toBe('rejected')
  expect((await upload).kind).toBe('uncertain')
  expect((await account.submit(order)).kind).toBe('rejected')
  expect(request).toHaveBeenCalledTimes(2)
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

it('reads the correct owner’s job list and excludes archived jobs', async () => {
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
    expect(account.jobs.value).toEqual([
      {
        id: 'abc12345',
        status: 'In production',
        title: 'Job abc12345',
        tone: 'active',
      },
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
  expect(account.jobs.value).toEqual([])
})
