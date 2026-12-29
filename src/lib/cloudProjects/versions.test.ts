import { posix } from '@chainner/node-path'
import { signal } from '@preact/signals-core'
import {
  type CreateWorkspace,
  historyAccess,
  historyTools,
  type RunHistoryQuery,
} from '@src/lib/cloudProjects/historyTools'
import { versionPreview } from '@src/lib/cloudProjects/runtime/api'
import { createCloudVersions } from '@src/lib/cloudProjects/versions'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import nodefs from '@src/lib/fs-zds/nodefs'
import { SaveBlocked } from '@src/lib/versionControl/registry/contract'
import JSZip from 'jszip'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const config = {
  token: 'test-token',
  enabled: true,
  baseUrl: 'https://example.test',
  accountId: 'owner',
}
const access = {
  scope: 'organization' as const,
  organization_id: 'org',
  can_edit: true,
  can_delete: false,
  can_manage_organization: false,
}
const remote = { id: 'valve', library_id: 'engineering', access }
const data = {
  'project.toml': 'title = "Valve"',
  'main.kcl': 'height = 3',
  'notes/plan.txt': 'inspect',
}
const details = {
  id: 'v2',
  entrypoint_path: 'main.kcl',
  project_toml_path: 'project.toml',
  files: Object.entries(data).map(([relative_path, text], i) => ({
    id: String(i),
    relative_path,
    byte_size: text.length,
  })),
}
const request = {
  kind: 'checkpoint' as const,
  title: ' Review ',
  description: ' Note ',
  requestId: 'attempt-1',
  revision: 'v2',
  target: historyAccess(remote).target,
}
const http = vi.fn<typeof fetch>()
const run: RunHistoryQuery = (abort, query) => query(config, abort)
const create = vi.fn<CreateWorkspace>()
const api = historyTools('valve', run, create)
const abort = new AbortController().signal
async function archive(contents: Record<string, string> = data) {
  const zip = new JSZip()
  for (const [k, v] of Object.entries(contents)) {
    zip.file(k, v)
  }
  return new Response(await zip.generateAsync({ type: 'arraybuffer' }))
}
beforeAll(() =>
  moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
)
afterEach(() => {
  vi.unstubAllGlobals()
  http.mockReset()
  create.mockReset()
})

describe('Saved cloud projects', () => {
  it('uploads the complete parent snapshot once to the alternate-version API', async () => {
    vi.stubGlobal('fetch', http)
    http
      .mockResolvedValueOnce(Response.json(details))
      .mockResolvedValueOnce(await archive())
      .mockResolvedValueOnce(Response.json(remote))
      .mockResolvedValueOnce(
        Response.json({ version_id: 'child', current_version_id: 'current' })
      )
    await expect(api.save(request, abort)).resolves.toEqual({
      kind: 'checkpoint',
      id: 'child',
      current: 'current',
    })
    const calls = http.mock.calls
    expect(calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/user/projects/valve/versions/v2',
      '/user/projects/valve/versions/v2/download',
      '/user/projects/valve',
      '/user/projects/valve/versions',
    ])
    const submission = calls.at(-1)?.[1]
    expect(submission?.method).toBe('POST')
    expect(new Headers(submission?.headers).get('Idempotency-Key')).toBe(
      'attempt-1'
    )
    const form = submission?.body as FormData
    expect(JSON.parse(await (form.get('body') as Blob).text())).toEqual({
      title: 'Review',
      description: 'Note',
      parent_version_id: 'v2',
      entrypoint_path: 'main.kcl',
      deleted_paths: [],
    })
    for (const [path, text] of Object.entries(data)) {
      const file = form.get(path) as File
      expect(file.name).toBe(path)
      expect(await file.text()).toBe(text)
    }
    expect(create).not.toHaveBeenCalled()
  })
  it('uses the existing project duplication path within the original library', async () => {
    vi.stubGlobal('fetch', http)
    http
      .mockResolvedValueOnce(Response.json(details))
      .mockResolvedValueOnce(await archive())
      .mockResolvedValueOnce(Response.json(remote))
    create.mockResolvedValue({ id: 'new', path: 'new' })
    await expect(
      api.save({ ...request, kind: 'workspace' }, abort)
    ).resolves.toEqual({ kind: 'workspace', id: 'new' })
    expect(create).toHaveBeenCalledExactlyOnceWith(
      'Review',
      expect.arrayContaining([
        expect.objectContaining({ relativePath: 'notes/plan.txt' }),
      ]),
      { libraryId: 'engineering' }
    )
  })
  it.each([
    { ...remote, library_id: 'another' },
    { ...remote, access: { ...access, can_edit: false } },
    { ...remote, access: { ...access, organization_id: 'another' } },
  ])('rechecks access before saving a copy', async (moved) => {
    vi.stubGlobal('fetch', http)
    http
      .mockResolvedValueOnce(Response.json(details))
      .mockResolvedValueOnce(await archive())
      .mockResolvedValueOnce(Response.json(moved))
    await expect(
      api.save({ ...request, kind: 'workspace' }, abort)
    ).rejects.toThrow('access or destination')
    expect(create).not.toHaveBeenCalled()
  })
  it('distinguishes preflight rejection from a lost response after sending', async () => {
    vi.stubGlobal('fetch', http)
    http.mockResolvedValueOnce(
      Response.json({
        ...details,
        files: [
          ...details.files,
          { id: 'reserved', relative_path: 'body', byte_size: 7 },
        ],
      })
    )
    await expect(api.save(request, abort)).rejects.toBeInstanceOf(SaveBlocked)
    expect(http).toHaveBeenCalledTimes(1)
    http
      .mockResolvedValueOnce(Response.json(details))
      .mockResolvedValueOnce(await archive())
      .mockResolvedValueOnce(Response.json(remote))
      .mockRejectedValueOnce(new TypeError('Connection closed'))
    await expect(api.save(request, abort)).rejects.not.toBeInstanceOf(
      SaveBlocked
    )
    expect(http.mock.calls.at(-1)?.[1]?.method).toBe('POST')
  })
  it('never falls back to a personal workspace for an unknown or organization library', () => {
    expect(historyAccess({ id: 'p', access }).workspace).toBe(false)
    expect(historyAccess({ id: 'p' }).workspace).toBe(false)
    expect(
      historyAccess({
        id: 'p',
        access: { ...access, scope: 'personal', organization_id: undefined },
      }).workspace
    ).toBe(true)
  })
  it('refuses a different revision, invalid paths or an incomplete archive', async () => {
    vi.stubGlobal('fetch', http)
    http.mockResolvedValueOnce(Response.json({ ...details, id: 'v3' }))
    await expect(api.inspect('v2', abort)).rejects.toThrow()
    http.mockResolvedValueOnce(
      Response.json({
        ...details,
        files: [{ id: 'a', byte_size: 1, relative_path: '../part.kcl' }],
      })
    )
    await expect(api.inspect('v2', abort)).rejects.toThrow()
    http
      .mockResolvedValueOnce(Response.json(details))
      .mockResolvedValueOnce(
        await archive({ 'project.toml': data['project.toml'] })
      )
    await expect(api.save(request, abort)).rejects.toThrow('did not match')
    expect(http).toHaveBeenCalledTimes(4)
  })
  it('checks a selected file against the server digest including same-length edits', async () => {
    vi.stubGlobal('fetch', http)
    http
      .mockResolvedValueOnce(await archive({ 'main.kcl': 'Part A' }))
      .mockResolvedValueOnce(await archive({ 'main.kcl': 'Part B' }))
    const file = { id: 'f1', path: 'main.kcl', bytes: 6 }
    const bytes = await api.contents('v2', file, abort)
    expect(new TextDecoder().decode(bytes)).toBe('Part A')
    expect(String(http.mock.calls[0][0])).toContain(
      '/versions/v2/download?format=zip&file_ids=f1'
    )
    await expect(
      api.contents('v2', { ...file, hash: '0'.repeat(64) }, abort)
    ).rejects.toThrow('did not match')
  })
  it('opens only bounded raster thumbnails for the requested revision', async () => {
    vi.stubGlobal('fetch', http)
    const image = (type: string) =>
      new Response(new Uint8Array([1]), { headers: { 'Content-Type': type } })
    http
      .mockResolvedValueOnce(image('image/png'))
      .mockResolvedValueOnce(image('text/html'))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
    expect((await versionPreview(config, 'p', 'v1', abort))?.size).toBe(1)
    expect(String(http.mock.calls[0][0])).toContain(
      '/user/projects/p/versions/v1/thumbnail'
    )
    await expect(
      versionPreview(config, 'p', 'v2', abort)
    ).resolves.toBeUndefined()
    await expect(
      versionPreview(config, 'p', 'v3', abort)
    ).resolves.toBeUndefined()
  })
  it('retires pending and retained requests across an account change, including signing back in', async () => {
    const owner = signal('a')
    vi.stubGlobal('fetch', http)
    const pending = Promise.withResolvers<Response>()
    http.mockReturnValueOnce(pending.promise)
    const store = createCloudVersions(
      { ...nodefs.impl, ...posix },
      () => ({ ...config, accountId: owner.value }),
      create
    )
    try {
      const read = store.versions.queries()
      const loading = read.tools('valve').inspect('v2', abort)
      owner.value = 'b'
      owner.value = 'a'
      pending.resolve(Response.json(details))
      await expect(loading).rejects.toThrow()
      await expect(read.projects(abort)).rejects.toThrow()
      expect(http).toHaveBeenCalledTimes(1)
    } finally {
      await store.dispose()
    }
  })
})
