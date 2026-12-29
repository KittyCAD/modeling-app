import { createHash } from 'node:crypto'
import { posix } from '@chainner/node-path'
import type { ProjectArtifact } from '@kittycad/lib'
import { IDBFactory } from 'fake-indexeddb'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createProjectArtifacts } from '@src/lib/cloudProjects/runtime/artifacts'
import noopfs from '@src/lib/fs-zds/noopfs'
import {
  createPreviewCache,
  type PreviewModel,
} from '@src/lib/kcl/previews/cache'
import { createPreviewStore } from '@src/lib/kcl/previews/store'

const signal = new AbortController().signal
const root = '/__zoo_cloud__/one'
const src = root + '/parts/arm.kcl'
const child = root + '/parts/pin.kcl'
const files = new Map([
  [src, new Uint8Array([1])],
  [child, new Uint8Array([2])],
])
const inputs = { src, files, revision: 'mm' }
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const sha = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')

function scene(): PreviewModel {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"}} ')
  const glb = new Uint8Array(20 + json.length)
  new Uint32Array(glb.buffer, 0, 5).set([
    0x46546c67,
    2,
    glb.length,
    json.length,
    0x4e4f534a,
  ])
  glb.set(json, 20)
  return {
    glb,
    unit: 'mm',
    members: new Map([[child, ['solid']]]),
    artifacts: new Map([
      [
        'segment',
        {
          type: 'segment',
          id: 'segment',
          pathId: 'sketch',
          edgeIds: [],
          commonSurfaceIds: [],
          codeRef: {
            range: [10, 20, 0],
            pathToNode: [],
            nodePath: { steps: [] },
          },
        },
      ],
    ]),
    defaultPlanes: null,
    defaultView: { solid: false },
  }
}

// Exercise the installed SDK, including multipart filenames and authenticated
// download routes. Every open has a new catalog and an empty IndexedDB.
function fixture() {
  const entries: ProjectArtifact[] = []
  const data = new Map<string, Uint8Array<ArrayBuffer>>()
  const uploads: string[][] = []
  const base = '/user/projects/one/versions/version/artifacts'
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const path = url.pathname
    if (path === base && init?.method === 'POST') {
      const form = init.body as FormData
      const { artifacts } = JSON.parse(
        await (form.get('body') as Blob).text()
      ) as { artifacts: ProjectArtifact[] }
      uploads.push(artifacts.map((file) => file.kind))
      const results = []
      for (const file of artifacts) {
        const part = form.get(file.name) as File
        if (!(part instanceof Blob) || part.type !== file.content_type)
          return new Response(null, { status: 400 })
        const bytes = new Uint8Array(await part.arrayBuffer())
        const id = String(data.size)
        data.set(id, bytes)
        results.push({
          ...file,
          id,
          byte_size: bytes.length,
          sha256: sha(bytes),
          project_id: 'one',
          version_id: 'version',
          created_by: 'alice',
          producer: 'user_upload',
        })
      }
      entries.unshift(...results)
      return Response.json(results)
    }
    if (path === base) return Response.json({ items: entries })
    const file = entries.find(
      (item) => path === base + '/' + item.id + '/contents'
    )
    return file
      ? new Response(data.get(file.id), {
          headers: { 'content-type': file.content_type },
        })
      : new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const current = vi.fn(() => true)
  function open(can_edit = true) {
    const artifactsFor = createProjectArtifacts(
      { ...noopfs.impl, ...posix },
      root,
      {
        id: 'one',
        revision: 'version',
        entrypoint_path: 'main.kcl',
        access: {
          can_edit,
          can_delete: false,
          can_manage_organization: false,
          scope: 'personal',
        },
        files: [
          ...files,
          [root + '/main.kcl', new Uint8Array([3])] as const,
        ].map(([path, bytes]) => ({
          id: path,
          relative_path: posix.relative(root, path),
          byte_size: bytes.length,
          sha256: sha(bytes),
        })),
      },
      () => ({
        accountId: 'alice',
        enabled: true,
        baseUrl: 'https://api.dev.zoo.dev',
      }),
      current
    )
    const cache = createPreviewCache(
      'alice',
      createPreviewStore(new IDBFactory()),
      artifactsFor
    )
    onTestFinished(cache.dispose)
    return cache
  }
  return { open, current, fetch, uploads, entries, data }
}

it('restores a part snapshot and the matching GLB and graph on a cold device without executing', async () => {
  const { open, fetch, uploads, entries, data } = fixture()
  const first = open()
  const preview = scene()
  const capture = vi.fn(async () => png)
  const execute = vi.fn(async () => preview)
  await Promise.all([
    first.image(inputs, signal, capture),
    first.model(inputs, signal, execute),
  ])
  await vi.waitFor(() => expect(entries).toHaveLength(3))
  expect(uploads).toContainEqual(['assembly_glb', 'assembly_scene'])
  expect(uploads).toContainEqual(['assembly_snapshot'])
  expect(fetch).toHaveBeenCalledTimes(3)
  const details = entries.find((file) => file.kind === 'assembly_scene')!
  expect(details.metadata).toEqual({ source: 'parts/arm.kcl' })
  const json = new TextDecoder().decode(data.get(details.id))
  expect(json).toContain('parts/pin.kcl')
  expect(json).not.toContain(root)
  const next = open()
  expect(await next.image(inputs, signal, capture)).toEqual(png)
  expect(await next.model(inputs, signal, execute)).toEqual(preview)
  expect(fetch).toHaveBeenCalledTimes(7)
  expect(capture).toHaveBeenCalledOnce()
  expect(execute).toHaveBeenCalledOnce()
  await next.model(inputs, signal, execute)
  expect(fetch).toHaveBeenCalledTimes(7)
  await next.model({ ...inputs, refresh: true }, signal, execute)
  expect(execute).toHaveBeenCalledTimes(2)
  expect(uploads).toHaveLength(2)
})

it('skips unsaved imports, local paths and the server-generated entrypoint', async () => {
  const { open, fetch } = fixture()
  const cache = open()
  const capture = vi.fn(async () => png)
  const main = root + '/main.kcl'
  await cache.image(
    { ...inputs, files: new Map(files).set(child, new Uint8Array([9])) },
    signal,
    capture
  )
  await cache.image(
    {
      ...inputs,
      src: main,
      files: new Map(files).set(main, new Uint8Array([3])),
    },
    signal,
    capture
  )
  await cache.image({ ...inputs, src: '/local/arm.kcl' }, signal, capture)
  expect(fetch).not.toHaveBeenCalled()
  expect(capture).toHaveBeenCalledTimes(3)
})

it('does not append artifacts on a failed lookup, lost access or a changed revision', async () => {
  const { open, current, fetch, uploads } = fixture()
  fetch.mockRejectedValueOnce(new Error('offline'))
  const capture = vi.fn(async () => png)
  expect(await open().image(inputs, signal, capture)).toEqual(png)
  expect(await open(false).image(inputs, signal, capture)).toEqual(png)
  expect(
    await open().image(inputs, signal, async () => {
      current.mockReturnValue(false)
      return png
    })
  ).toEqual(png)
  expect(uploads).toHaveLength(0)
})

it('executes again for incomplete downloads, unmatched scene IDs or a different creator', async () => {
  const { open, entries, data, uploads } = fixture()
  const execute = vi.fn(async () => scene())
  const capture = vi.fn(async () => png)
  const cache = open()
  await cache.image(inputs, signal, capture)
  await cache.model(inputs, signal, execute)
  await vi.waitFor(() => expect(entries).toHaveLength(3))
  const binary = entries.find((file) => file.kind === 'assembly_glb')!
  binary.sha256 = 'different-execution'
  await open().model(inputs, signal, execute)
  const snapshot = entries.find((file) => file.kind === 'assembly_snapshot')!
  data.set(snapshot.id, png.slice(1))
  await open().image(inputs, signal, capture)
  data.set(snapshot.id, png)
  snapshot.created_by = 'someone-else'
  await open(false).image(inputs, signal, capture)
  expect(execute).toHaveBeenCalledTimes(2)
  expect(capture).toHaveBeenCalledTimes(3)
  expect(uploads).toHaveLength(2)
})
