import { setProactiveWorkspaceChanges } from '@src/lib/zookeeper/workspacePreferences'
import { signal } from '@preact/signals-core'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { watch, type FSWatcher } from 'chokidar'
import { expect, it, vi } from 'vitest'
import { getAppSettingsFilePath } from '@src/lib/desktop'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { ZookeeperSettings } from '@src/lib/zookeeper/components/ZookeeperSettings'
import {
  defaultInstructions,
  getApplicationInstructions,
  loadInstructionSettings,
  saveInstructionSettings,
} from '@src/lib/zookeeper/applicationInstructions'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))

it('keeps separate desktop files per account, reloads external edits and warns on deletion', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const root = await mkdtemp(fsZds.join(tmpdir(), 'zds-instructions-'))
  let ready = Promise.withResolvers<undefined>()
  let watcher: FSWatcher | undefined
  const closed: Promise<void>[] = []
  vi.spyOn(fsZds, 'getPath').mockResolvedValue(root)
  vi.stubGlobal('electron', {
    packageJson: { name: 'zds-test' },
    platform: process.platform,
    getAppTestProperty: () => undefined,
    watchFileOn(path: string, _key: string, refresh: () => void) {
      watcher = watch(path, { ignoreInitial: true })
        .on('all', refresh)
        .on('ready', () => ready.resolve(undefined))
    },
    watchFileOff() {
      if (watcher) closed.push(watcher.close())
      watcher = undefined
    },
  })
  try {
    const directory = fsZds.dirname(await getAppSettingsFilePath())
    const path = fsZds.join(directory, 'user-alice', 'zookeeper.md')
    const files = testFileOperations
    const account = signal('alice')
    setProactiveWorkspaceChanges(account.value, false)
    const initial = await loadInstructionSettings(account.value, files)
    expect(initial.path).toBe(path)
    expect(
      await saveInstructionSettings(initial, 'replace', 'Prefer M3.', files)
    ).toBeUndefined()
    expect(await readFile(path, 'utf8')).toBe('Prefer M3.')
    const unscoped = fsZds.join(directory, 'zookeeper.md')
    await writeFile(unscoped, 'Unknown owner')
    account.value = 'bob'
    const bob = await loadInstructionSettings(account.value, files)
    const bobPath = fsZds.join(directory, 'user-bob', 'zookeeper.md')
    expect(bob.path).toBe(bobPath)
    expect(bob.text).toBeUndefined()
    expect(bob.mode).toBe('default')
    expect(
      await saveInstructionSettings(bob, 'append', 'Prefer M5.', files)
    ).toBeUndefined()
    expect(
      (await getApplicationInstructions(account, files)).personalText
    ).toBe('Prefer M5.')
    expect(await readFile(unscoped, 'utf8')).toBe('Unknown owner')
    account.value = 'alice'
    expect(
      (await getApplicationInstructions(account, files)).personalText
    ).toBe('Prefer M3.')
    expect((await getApplicationInstructions(account, files)).proactive).toBe(
      false
    )
    const { rerender } = render(
      <ZookeeperSettings accountId={account.value} files={files} />
    )
    const field = await screen.findByRole('textbox', {
      name: 'Personal instructions',
    })
    await ready.promise
    await writeFile(path, 'Prefer M4.')
    await waitFor(() => expect(field).toHaveValue('Prefer M4.'))
    expect(
      (await getApplicationInstructions(account, files)).personalText
    ).toBe('Prefer M4.')
    ready = Promise.withResolvers<undefined>()
    account.value = 'bob'
    rerender(<ZookeeperSettings accountId={account.value} files={files} />)
    await ready.promise
    expect(screen.getByRole('textbox')).toHaveValue('Prefer M5.')
    expect(closed).toHaveLength(1)
    await rm(bobPath)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /using the default/i
    )
    const fallback = await getApplicationInstructions(account, files)
    expect(fallback.mode).toBe('default')
    expect(fallback.instructions).toContain(defaultInstructions)
    expect(fallback.proactive).toBe(true)
    expect(await readFile(path, 'utf8')).toBe('Prefer M4.')
  } finally {
    cleanup()
    await Promise.all(closed)
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  }
})
