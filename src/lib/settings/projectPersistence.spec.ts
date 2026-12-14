import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { parseProjectSettings } from '@src/lang/wasm'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import type { ProjectConfiguration } from '@rust/kcl-lib/bindings/ProjectConfiguration'
import * as desktop from '@src/lib/desktop'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  loadAndValidateSettings,
  readAndValidateSettings,
  saveSettings,
} from '@src/lib/settings/settingsUtils'
import type { DeepPartial } from '@src/lib/types'
import { loadWasm } from '@src/unitTestUtils'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

let wasm: Awaited<ReturnType<typeof loadWasm>>
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = await loadWasm()
})
afterEach(() => vi.restoreAllMocks())

it('does not write settings after the project session closes during a TOML read', async () => {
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
  const session = new AbortController()
  const settings = createSettings()
  settings.modeling.defaultUnit.project = 'in'
  const saving = saveSettings(
    testFileOperations,
    Promise.resolve(wasm),
    settings,
    {},
    '/projects/first',
    session.signal
  )
  await vi.waitFor(() => expect(read).toHaveBeenCalled())
  session.abort()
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

it('leaves a local project file untouched when reading settings without an identity', async () => {
  vi.spyOn(desktop, 'readAppSettingsFile').mockResolvedValue({})
  vi.spyOn(desktop, 'getInitialDefaultDir').mockResolvedValue('/projects')
  vi.spyOn(desktop, 'readProjectSettingsFile').mockResolvedValue({
    settings: { modeling: { base_unit: 'in' } },
  })
  const write = vi
    .spyOn(desktop, 'overwriteProjectTomlWithNewSettings')
    .mockResolvedValue(undefined)
  const loaded = await readAndValidateSettings(testFileOperations, wasm, {
    projectPath: '/projects/first',
  })
  expect(loaded.settings.modeling.defaultUnit.current).toBe('in')
  expect(loaded.settings.meta.id.project).toBeUndefined()
  expect(write).not.toHaveBeenCalled()
})

it('keeps identity initialization confined to the legacy settings adapter', async () => {
  vi.spyOn(desktop, 'readAppSettingsFile').mockResolvedValue({})
  vi.spyOn(desktop, 'getInitialDefaultDir').mockResolvedValue('/projects')
  vi.spyOn(desktop, 'readProjectSettingsFile').mockResolvedValue({})
  const write = vi
    .spyOn(desktop, 'overwriteProjectTomlWithNewSettings')
    .mockResolvedValue(undefined)
  const loaded = await loadAndValidateSettings(testFileOperations, wasm, {
    projectPath: '/projects/first',
  })
  const identity = loaded.settings.meta.id.project
  expect(identity).toMatch(REGEXP_UUIDV4)
  expect(write).toHaveBeenCalledTimes(1)
  const [, path, contents] = write.mock.calls[0]
  expect(path).toBe('/projects/first')
  expect(parseProjectSettings(contents, wasm)).toMatchObject({
    settings: { meta: { id: identity } },
  })
})

it.each(['metadata read', 'directory creation'] as const)(
  'does not start a project write after the session closes during %s inside the writer',
  async (boundary) => {
    vi.spyOn(desktop, 'writeAppSettingsFile').mockResolvedValue(undefined)
    vi.spyOn(desktop, 'readProjectSettingsFile').mockResolvedValue({})
    const entered = Promise.withResolvers<undefined>()
    const resume = Promise.withResolvers<undefined>()
    const oldContents =
      'title = "Part"\n[settings.modeling]\nbase_unit = "mm"\n'
    const writeFile = vi.fn(async () => {})
    const operations = {
      ...testFileOperations,
      readFile: async () => {
        if (boundary === 'metadata read') {
          entered.resolve(undefined)
          await resume.promise
        }
        return new TextEncoder().encode(oldContents)
      },
      createDirectory: async () => {
        if (boundary === 'directory creation') {
          entered.resolve(undefined)
          await resume.promise
        }
      },
      writeFile,
    }
    const session = new AbortController()
    const settings = createSettings()
    settings.modeling.defaultUnit.project = 'in'
    const saving = saveSettings(
      operations,
      Promise.resolve(wasm),
      settings,
      {},
      '/projects/part',
      session.signal
    )
    await entered.promise
    session.abort()
    resume.resolve(undefined)
    await expect(saving).rejects.toBeInstanceOf(Error)
    expect(writeFile).not.toHaveBeenCalled()
  }
)
