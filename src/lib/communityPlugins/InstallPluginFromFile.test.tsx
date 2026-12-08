import { afterEach, expect, it, vi } from 'vitest'
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    settings: { useSettings: () => ({}) },
    userFeatures: { useContext: () => ({}) },
  }),
}))
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Registry } from 'plankton'
import { PluginsList } from '@src/components/PluginList'
import { commandsFacet } from '@src/registry/contracts/commands'
import { editorViewsFacet } from '@src/lib/editors/registry/contract'
import { createCommunityPluginsExtension } from '@src/lib/communityPlugins/registry'
import { communityPluginsService } from '@src/lib/communityPlugins/registry/contract'
import {
  helloPlugin,
  pluginStorageFixture,
} from '@src/lib/communityPlugins/testSupport'

let registry: Registry | undefined
afterEach(async () => {
  cleanup()
  await registry?.dispose()
})

it('reads a project file only for review and saves the reviewed contents after approval', async () => {
  const fixture = pluginStorageFixture()
  const host = new Registry()
  registry = host
  await host.configure([createCommunityPluginsExtension(fixture.storage)])
  const manager = host.required(communityPluginsService)
  await manager.settled()

  const pending = Promise.withResolvers<string>()
  let firstProjectIsCurrent = true
  const readFirst = vi.fn(() => pending.promise)
  const { rerender } = render(
    <PluginsList
      registry={host}
      plugins={[]}
      project={{
        paths: ['tools/first.zds.js'],
        read: readFirst,
        isCurrent: () => firstProjectIsCurrent,
      }}
    />
  )
  expect(readFirst).not.toHaveBeenCalled()
  fireEvent.click(
    screen.getByRole('button', { name: 'Review tools/first.zds.js' })
  )
  expect(readFirst).toHaveBeenCalledWith('tools/first.zds.js')
  firstProjectIsCurrent = false

  const reviewed = helloPlugin('Reviewed contents')
  let savedFile = reviewed
  const readSecond = vi.fn(async () => savedFile)
  rerender(
    <PluginsList
      registry={host}
      plugins={[]}
      project={{
        paths: ['tools/hello.zds.ts'],
        read: readSecond,
        isCurrent: () => true,
      }}
    />
  )
  pending.resolve(helloPlugin('Previous project'))
  const reviewButton = screen.getByRole('button', {
    name: 'Review tools/hello.zds.ts',
  })
  await waitFor(() => expect(reviewButton).toBeEnabled())
  expect(
    screen.queryByRole('region', { name: 'Review plugin installation' })
  ).toBeNull()
  expect(readSecond).not.toHaveBeenCalled()

  fireEvent.click(reviewButton)
  expect(await screen.findByText('Show notifications in ZDS')).toBeVisible()
  expect(fixture.contents).toBeUndefined()
  savedFile = helloPlugin('Saved after review')
  fireEvent.click(
    screen.getByRole('button', { name: 'Approve and install snapshot' })
  )
  await screen.findByRole('article', { name: 'Hello' })
  await manager.settled()
  expect(manager.entries.value[0].installation.source).toEqual({
    kind: 'snapshot',
    contents: reviewed,
  })
})

function chooseFile(source: string) {
  const file = Object.assign(new File([source], 'hello.zds.ts'), {
    text: async () => source,
  })
  fireEvent.change(screen.getByLabelText('Choose plugin file'), {
    target: { files: [file] },
  })
}

it('reviews access and installs the selected snapshot from legacy Settings', async () => {
  const fixture = pluginStorageFixture()
  async function startLegacyHost() {
    const host = new Registry()
    registry = host
    await host.configure([createCommunityPluginsExtension(fixture.storage)])
    await host.required(communityPluginsService).settled()
    return host
  }
  const host = await startLegacyHost()
  render(<PluginsList registry={host} plugins={[]} />)
  expect(host.get(editorViewsFacet)).toEqual([])
  expect(
    screen.getByRole('button', { name: 'Install from file…' })
  ).toBeEnabled()

  chooseFile(helloPlugin('Hello!', ['unsupported']))
  const review = () =>
    within(screen.getByRole('region', { name: 'Review plugin installation' }))
  await screen.findByText('Unsupported permission: unsupported')
  expect(
    review().getByRole('button', { name: 'Approve and install snapshot' })
  ).toBeDisabled()
  fireEvent.click(review().getByRole('button', { name: 'Cancel' }))
  expect(fixture.contents).toBeUndefined()

  const source = helloPlugin()
  chooseFile(source)
  expect(await screen.findByText('Show notifications in ZDS')).toBeVisible()
  expect(fixture.contents).toBeUndefined()
  expect(host.get(commandsFacet)).toHaveLength(0)
  fireEvent.click(
    review().getByRole('button', { name: 'Approve and install snapshot' })
  )
  await screen.findByRole('article', { name: 'Hello' })
  await host.required(communityPluginsService).settled()
  expect(host.get(commandsFacet).map(({ displayName }) => displayName)).toEqual(
    ['Hello: Say hello']
  )

  cleanup()
  await host.dispose()
  const restarted = await startLegacyHost()
  const [entry] = restarted.required(communityPluginsService).entries.value
  expect(entry.installation.source).toEqual({
    kind: 'snapshot',
    contents: source,
  })
  expect(entry.granted.value).toEqual(['ui.notify'])
  expect(restarted.get(commandsFacet)).toHaveLength(1)
})
