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
  setProactiveWorkspaceChanges,
} from '@src/lib/zookeeper/applicationInstructions'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))

it('uses zookeeper.md beside desktop settings, reloads external edits and warns on deletion', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const root = await mkdtemp(fsZds.join(tmpdir(), 'zds-instructions-'))
  const ready = Promise.withResolvers<undefined>()
  let watcher: FSWatcher | undefined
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
    watchFileOff: vi.fn(),
  })
  try {
    const directory = fsZds.dirname(await getAppSettingsFilePath())
    const path = fsZds.join(directory, 'zookeeper.md')
    const files = testFileOperations
    setProactiveWorkspaceChanges(false)
    const initial = await loadInstructionSettings(files)
    expect(initial.path).toBe(path)
    expect(
      await saveInstructionSettings(initial, 'replace', 'Prefer M3.', files)
    ).toBeUndefined()
    expect(await readFile(path, 'utf8')).toBe('Prefer M3.')
    render(<ZookeeperSettings files={files} />)
    const field = await screen.findByRole('textbox', {
      name: 'Personal instructions',
    })
    await ready.promise
    await writeFile(path, 'Prefer M4.')
    await waitFor(() => expect(field).toHaveValue('Prefer M4.'))
    expect((await getApplicationInstructions(files)).personalText).toBe(
      'Prefer M4.'
    )
    await rm(path)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /using the default/i
    )
    const fallback = await getApplicationInstructions(files)
    expect(fallback.mode).toBe('default')
    expect(fallback.instructions).toContain(defaultInstructions)
    expect(fallback.proactive).toBe(false)
  } finally {
    cleanup()
    await watcher?.close()
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  }
})
