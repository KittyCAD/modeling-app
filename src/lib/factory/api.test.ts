import { Client } from '@kittycad/lib'
import { expect, it, vi } from 'vitest'
import {
  loadFactoryOptions,
  loadSubmittedJob,
  writeFactoryJob,
} from '@src/lib/factory/api'
import { replacePartSource, type FactoryPart } from '@src/lib/factory/jobs'

const bracket: FactoryPart = {
  path: 'frame/bracket.kcl',
  project_version_id: 'first-save',
  material: '6061 Aluminum',
  finish: 'As machined',
  quantity: 3,
  supporting_files: [{ path: 'drawing.pdf', project_version_id: 'first-save' }],
}
const shaft: FactoryPart = {
  ...bracket,
  path: 'shaft.kcl',
  material: 'Stainless Steel',
  quantity: 2,
  supporting_files: [],
}
const delivery = {
  shipping_address_revision_id: 'saved-address',
  is_expedited: false,
}

function mockFactory(body: unknown, status = 201) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json(body, { status })
  )
  const client = new Client({ baseUrl: 'https://example.test', fetch })
  return { client, fetch }
}

async function postedBody(fetch: ReturnType<typeof mockFactory>['fetch']) {
  const form = fetch.mock.calls[0][1]?.body as FormData
  expect(Array.from(form.keys())).toEqual(['body'])
  const part = form.get('body')
  expect(part).toBeInstanceOf(Blob)
  return JSON.parse(await (part as Blob).text()) as unknown
}

it('submits two independently specified KCL parts in one job request', async () => {
  const { client, fetch } = mockFactory({ id: 'one-job', status: 'new' })
  expect(
    await writeFactoryJob(client, 'project', [bracket, shaft], { delivery })
  ).toEqual({
    ok: true,
    job: { id: 'one-job', status: 'new' },
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toBe('https://example.test/user/factory/jobs')
  expect(await postedBody(fetch)).toEqual({
    project_id: 'project',
    parts: [bracket, shaft],
    fields: {},
    ...delivery,
  })
})

it('replaces only the selected model and preserves all other pins and attachments in the complete revision', async () => {
  const { client, fetch } = mockFactory({ id: 'one-job', status: 'quoting' })
  // The server resolves helpers from the pinned model version, without accepting client dependency paths.
  const shaftWithHelpers = {
    ...shaft,
    dependencies: ['shared/shaft-profile.kcl'],
  }
  const parts = replacePartSource([bracket, shaftWithHelpers], bracket.path, {
    path: 'bracket.kcl',
    project_version_id: 'next-save',
  })
  expect(parts[1]).toBe(shaftWithHelpers)
  expect(parts[0].supporting_files).toBe(bracket.supporting_files)
  expect(
    await writeFactoryJob(client, 'project', parts, {
      owner: 'org',
      jobId: 'one-job',
    })
  ).toMatchObject({ ok: true })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toBe(
    'https://example.test/org/factory/jobs/one-job/versions'
  )
  expect(await postedBody(fetch)).toEqual({
    project_id: 'project',
    parts: [
      { ...bracket, path: 'bracket.kcl', project_version_id: 'next-save' },
      shaft,
    ],
  })
})

it('refuses to open another project’s job in this project', async () => {
  const { client } = mockFactory(
    {
      project_id: 'other',
      job: { id: 'one-job', status: 'new' },
      current_version: { submitted_inputs: { parts: [bracket] } },
    },
    200
  )
  expect(await loadSubmittedJob(client, 'user', 'project', 'one-job')).toEqual(
    new Error('That job does not belong to this saved project.')
  )
})

it('blocks invalid draft inputs without writing and does not retry an uncertain response', async () => {
  const { client, fetch } = mockFactory({}, 500)
  expect(
    await writeFactoryJob(client, 'project', [bracket, bracket], { delivery })
  ).toMatchObject({ ok: false, uncertain: false })
  expect(fetch).not.toHaveBeenCalled()
  expect(
    await writeFactoryJob(client, 'project', [bracket], { delivery })
  ).toMatchObject({ ok: false, uncertain: true })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('loads organization jobs and saved versions without looking up shipping for revision-only access', async () => {
  const { client, fetch } = mockFactory({ items: [] }, 200)
  const result = await loadFactoryOptions(client, 'org', 'project', false)
  expect(result.addresses).toEqual([])
  expect(fetch).toHaveBeenCalledTimes(4)
  const paths = fetch.mock.calls.map(([url]) => String(url))
  expect(paths.some((path) => path.includes('/org/factory/jobs'))).toBe(true)
  expect(
    paths.some((path) => path.includes('/projects/project/versions'))
  ).toBe(true)
  expect(paths.some((path) => path.includes('/addresses'))).toBe(false)
})
