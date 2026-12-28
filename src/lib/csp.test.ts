import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { platform, tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { getAppFolderNameFromBuild } from '@src/lib/appFolderName'
import packageJson from '@root/package.json'
import { registerFileProtocolCsp } from '@src/lib/csp'
import { expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { getPath: vi.fn() },
  net: { fetch: vi.fn() },
  session: { defaultSession: { protocol: { handle: vi.fn() } } },
}))
vi.mock('electron', () => electron)

it('allows the configured API preview and removes it after clearing', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'zds-api-csp-'))
  try {
    const profile = path.join(
      root,
      getAppFolderNameFromBuild({
        packageName: packageJson.name,
        packageVersion: packageJson.version,
        platform: platform(),
      })
    )
    electron.app.getPath.mockImplementation((name) =>
      name === 'userData' ? profile : root
    )
    electron.net.fetch.mockResolvedValue(new Response('default policy'))
    await mkdir(path.join(profile, 'envs'), { recursive: true })
    await writeFile(path.join(profile, 'environment.txt'), 'dev.zoo.dev')
    const config = path.join(profile, 'envs/dev.zoo.dev.json')
    const index = path.join(root, 'index.html')
    await writeFile(index, '<html><head></head></html>')
    await writeFile(config, JSON.stringify({ apiSubdomain: 'api-pr-3072' }))

    registerFileProtocolCsp()
    const handle = electron.session.defaultSession.protocol.handle.mock
      .calls[0][1] as (request: Request) => Promise<Response>
    const request = new Request(pathToFileURL(index))
    const html = await (await handle(request)).text()
    expect(html).toContain('https://api-pr-3072.dev.zoo.dev')
    expect(html).toContain("media-src 'self' https://zoo.dev;")

    await writeFile(config, JSON.stringify({ apiSubdomain: '' }))
    expect(await (await handle(request)).text()).toBe('default policy')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
