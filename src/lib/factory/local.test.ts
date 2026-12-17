import { afterEach, expect, it, vi } from 'vitest'
import type { App } from '@src/lib/app'
import { saveLocalCopy } from '@src/lib/factory/local'
import { parse } from 'smol-toml'

const { collect } = vi.hoisted(() => ({ collect: vi.fn() }))
vi.mock('@src/lib/projectSession/projectFiles', () => ({
  collectProjectFilesForUpload: collect,
}))

const app = { registry: { required: () => ({}) } } as unknown as App
const part = {
  path: 'bracket.kcl',
  project_version_id: 'Local files',
  material: '6061 Aluminum',
  finish: 'As machined',
  quantity: 2,
  supporting_files: [
    { path: 'drawing.pdf', project_version_id: 'Local files' },
  ],
}
const file = (relativePath: string, content = '') => ({
  relativePath,
  data: new TextEncoder().encode(content),
})
const source = [file(part.path), file('drawing.pdf', '%PDF')]
const save = () =>
  saveLocalCopy(
    app,
    '/local/Bracket',
    { enabled: true, baseUrl: 'https://api.example.test' },
    undefined,
    [part],
    () => true
  )

afterEach(() => {
  vi.unstubAllGlobals()
  collect.mockReset()
})

it.each([false, true])(
  'prepares a fresh cloud identity, with an existing manifest: %s',
  async (existing) => {
    const manifest = file(
      'project.toml',
      '[settings.meta]\nid = "old-id"\n[cloud]\nold = "old-project"\n[zookeeper]\nconversation = "old-chat"'
    )
    const files = existing ? [...source, manifest] : [...source]
    collect.mockResolvedValue(files)
    const send = vi.fn<typeof fetch>(async () =>
      Response.json({
        id: 'cloud-project',
        revision: 'saved-version',
        access: { can_edit: true, scope: 'personal' },
      })
    )
    vi.stubGlobal('fetch', send)
    vi.stubGlobal('confirm', () => true)
    await expect(save()).resolves.toEqual({
      id: 'cloud-project',
      version: 'saved-version',
    })
    expect(send).toHaveBeenCalledTimes(1)
    const body = send.mock.calls[0][1]?.body
    if (!(body instanceof FormData)) throw new Error('Missing upload form')
    const copy = body.get('project.toml')
    if (!(copy instanceof Blob)) throw new Error('Missing cloud manifest')
    const contents = parse(new TextDecoder().decode(await copy.arrayBuffer()))
    expect(contents).toMatchObject({
      title: 'Bracket',
      settings: { meta: { id: expect.stringMatching(/^[a-f0-9-]{36}$/) } },
    })
    expect(contents).not.toHaveProperty('cloud')
    expect(contents).not.toHaveProperty('zookeeper')
    expect(body.has(part.path)).toBe(true)
    expect(body.has('drawing.pdf')).toBe(true)
    expect(new TextDecoder().decode(manifest.data)).toContain('old-id')
    expect(files).toHaveLength(existing ? 3 : 2)
  }
)

it('does not confirm or upload if the selected drawing is missing', async () => {
  collect.mockResolvedValue([file(part.path)])
  const confirm = vi.fn()
  const send = vi.fn()
  vi.stubGlobal('confirm', confirm)
  vi.stubGlobal('fetch', send)
  await expect(save()).rejects.toThrow('Refresh')
  expect(confirm).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('will not submit a copy acknowledged for a different account scope', async () => {
  collect.mockResolvedValue(source)
  vi.stubGlobal('confirm', () => true)
  vi.stubGlobal('fetch', async () =>
    Response.json({
      id: 'unexpected',
      revision: 'saved',
      access: {
        can_edit: true,
        scope: 'organization',
        organization_id: 'wrong',
      },
    })
  )
  await expect(save()).resolves.toEqual({ uncertain: true })
})
