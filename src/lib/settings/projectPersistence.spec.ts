import type { ProjectConfiguration } from '@rust/kcl-lib/bindings/ProjectConfiguration'
import * as desktop from '@src/lib/desktop'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  loadAndValidateSettings,
  saveSettings,
} from '@src/lib/settings/settingsUtils'
import type { DeepPartial } from '@src/lib/types'
import { loadWasm } from '@src/unitTestUtils'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

let wasm: Awaited<ReturnType<typeof loadWasm>>
beforeAll(async () => {
  wasm = await loadWasm()
})
afterEach(() => vi.restoreAllMocks())

it('does not write project settings if their opening closes while its existing TOML is read', async () => {
  vi.spyOn(desktop, 'writeAppSettingsFile').mockResolvedValue(undefined)
  let finishRead!: (value: DeepPartial<ProjectConfiguration>) => void
  const reading = new Promise<DeepPartial<ProjectConfiguration>>((resolve) => {
    finishRead = resolve
  })
  const read = vi
    .spyOn(desktop, 'readProjectSettingsFile')
    .mockReturnValue(reading)
  const write = vi
    .spyOn(desktop, 'overwriteProjectTomlWithNewSettings')
    .mockResolvedValue(undefined)
  const opening = new AbortController()
  const settings = createSettings()
  settings.modeling.defaultUnit.project = 'in'
  const saving = saveSettings(
    testFileOperations,
    Promise.resolve(wasm),
    settings,
    {},
    '/projects/first',
    opening.signal
  )
  await vi.waitFor(() => expect(read).toHaveBeenCalled())
  opening.abort()
  finishRead({})
  await expect(saving).rejects.toBeInstanceOf(Error)
  expect(write).not.toHaveBeenCalled()
})

it('does not normalize a project file after its navigation is cancelled during loading', async () => {
  vi.spyOn(desktop, 'readAppSettingsFile').mockResolvedValue({})
  vi.spyOn(desktop, 'getInitialDefaultDir').mockResolvedValue('/projects')
  let finishRead!: (value: DeepPartial<ProjectConfiguration>) => void
  const reading = new Promise<DeepPartial<ProjectConfiguration>>((resolve) => {
    finishRead = resolve
  })
  const read = vi
    .spyOn(desktop, 'readProjectSettingsFile')
    .mockReturnValue(reading)
  const write = vi
    .spyOn(desktop, 'overwriteProjectTomlWithNewSettings')
    .mockResolvedValue(undefined)
  const navigation = new AbortController()
  const loading = loadAndValidateSettings(testFileOperations, wasm, {
    projectPath: '/projects/first',
    projectSignal: navigation.signal,
  })
  await vi.waitFor(() => expect(read).toHaveBeenCalled())
  navigation.abort()
  finishRead({})
  await expect(loading).rejects.toBeInstanceOf(Error)
  expect(write).not.toHaveBeenCalled()
})
