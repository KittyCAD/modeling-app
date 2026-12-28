import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { parseProjectSettings } from '@src/lang/wasm'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import type { ProjectConfiguration } from '@rust/kcl-lib/bindings/ProjectConfiguration'
import * as desktop from '@src/lib/desktop'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { parseSettingsToml } from '@src/lib/settings/toml'
import {
  createCatalogSettings,
  createSettings,
} from '@src/lib/settings/initialSettings'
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

it('preserves typed and contributed TOML keys after their owners leave the catalog', async () => {
  const stored = {
    settings: {
      app: { stream_idle_mode: 60000, appearance: { theme: 'dark' as const } },
      modeling: { base_unit: 'cm' as const },
      text_editor: { blinking_cursor: false },
    },
  }
  vi.spyOn(desktop, 'readStoredUserSettings').mockResolvedValue(stored)
  const write = vi
    .spyOn(desktop, 'writeAppSettingsFile')
    .mockResolvedValue(undefined)
  await saveSettings(testFileOperations, createCatalogSettings({}), {})
  expect(parseSettingsToml(write.mock.calls[0][1])).toEqual(stored)
})

it('inherits later user unit changes after saving and reloading a project reset', async () => {
  const path = '/projects/first'
  vi.spyOn(desktop, 'getInitialDefaultDir').mockResolvedValue('/projects')
  vi.spyOn(desktop, 'readAppSettingsFile').mockResolvedValue({
    settings: { modeling: { base_unit: 'in' } },
  })
  const userRead = vi
    .spyOn(desktop, 'readStoredUserSettings')
    .mockRejectedValue(new Error('Invalid user TOML'))
  const userWrite = vi
    .spyOn(desktop, 'writeAppSettingsFile')
    .mockResolvedValue(undefined)
  const read = vi.spyOn(desktop, 'readProjectSettingsFile').mockResolvedValue({
    settings: { modeling: { base_unit: 'in' } },
  })
  const write = vi
    .spyOn(desktop, 'overwriteProjectTomlWithNewSettings')
    .mockResolvedValue(undefined)
  const load = async () =>
    (await readAndValidateSettings(testFileOperations, path)).settings
  const settings = await load()
  const unit = settings.modeling.defaultUnit
  expect(unit.user).toBe('in')
  expect(unit.project).toBe('in')
  unit.project = undefined
  await saveSettings(testFileOperations, settings, undefined, path)
  expect(userRead).not.toHaveBeenCalled()
  expect(userWrite).not.toHaveBeenCalled()
  const saved = parseProjectSettings(write.mock.calls[0][2], wasm)
  if (saved instanceof Error) throw saved
  expect(saved.settings?.modeling?.base_unit).toBeUndefined()

  read.mockResolvedValue(saved)
  const reopened = (await load()).modeling.defaultUnit
  expect(reopened.current).toBe('in')
  reopened.user = 'mm'
  expect(reopened.current).toBe('mm')

  read.mockResolvedValue({ settings: { modeling: { base_unit: 'cm' } } })
  const overridden = (await load()).modeling.defaultUnit
  overridden.user = 'mm'
  expect(overridden.current).toBe('cm')
})

it('does not write settings after the project session closes during a TOML read', async () => {
  vi.spyOn(desktop, 'readStoredUserSettings').mockResolvedValue({})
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
  const loading = loadAndValidateSettings(testFileOperations, {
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
  const loaded = await readAndValidateSettings(testFileOperations, {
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
  const loaded = await loadAndValidateSettings(testFileOperations, {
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
    vi.spyOn(desktop, 'readStoredUserSettings').mockResolvedValue({})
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

it('pins a project unit equal to the user unit across save and reopen', async () => {
  vi.spyOn(desktop, 'readStoredUserSettings').mockResolvedValue({})
  vi.spyOn(desktop, 'writeAppSettingsFile').mockResolvedValue(undefined)
  vi.spyOn(desktop, 'readProjectSettingsFile').mockResolvedValue({})
  const write = vi
    .spyOn(desktop, 'overwriteProjectTomlWithNewSettings')
    .mockResolvedValue(undefined)
  const settings = createSettings()
  settings.modeling.defaultUnit.user = 'cm'
  settings.modeling.defaultUnit.project = 'cm'
  await saveSettings(testFileOperations, settings, {}, '/projects/part')
  const saved = parseProjectSettings(write.mock.calls[0][2], wasm)
  expect(saved).toMatchObject({ settings: { modeling: { base_unit: 'cm' } } })
})
